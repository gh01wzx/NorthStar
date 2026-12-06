import { BROWSER_CHUNK_BYTES, parseBrowserHead } from '../../src/shared/browser-workspace.ts';
import type { BrowserChange, BrowserHead, BrowserSyncState } from '../../src/shared/browser-workspace.ts';
import { sharedRoute } from '../../src/shared/device-routes.ts';

export const browserWorkspace = () => typeof document !== 'undefined'
  && document.documentElement.dataset.remote === 'true' && document.documentElement.dataset.browserAddress === 'true';
export const browserSaved = 'focusflow-browser-saved';
export class BrowserLocalFailure extends Error {}
type WorkerReply = { id: number; reply?: unknown; error?: string };
let worker: Worker | undefined, sequence = 0;
const inflight = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
function useWorker() {
  if (worker) return worker;
  const next = new Worker('/browser-workspace.js');
  next.onmessage = (event: MessageEvent<WorkerReply>) => {
    const { id, error, reply } = event.data, request = inflight.get(id);
    if (!request) return;
    clearTimeout(request.timer);
    inflight.delete(id);
    if (error) request.reject(new BrowserLocalFailure(error)); else request.resolve(reply);
  };
  next.onerror = () => {
    for (const request of inflight.values()) {
      clearTimeout(request.timer);
      request.reject(new BrowserLocalFailure('This device could not open its saved workspace.'));
    }
    inflight.clear();
    next.terminate();
    worker = undefined;
  };
  return worker = next;
}
function call<T>(request: object): Promise<T> {
  return new Promise((resolve, reject) => {
    const active = useWorker(), id = ++sequence;
    const timer = setTimeout(() => {
      inflight.delete(id);
      reject(new BrowserLocalFailure('This device took too long to open or save data. Check the saved copy before retrying.'));
    }, 30_000);
    inflight.set(id, { resolve: value => resolve(value as T), reject, timer });
    active.postMessage({ id, request });
  });
}
export const readBrowserWorkspace = () => call<BrowserSyncState>({ kind: 'status' });

export function localBrowserRequest(path: string, init: RequestInit): Promise<Response> | undefined {
  const method = init.method ?? 'GET';
  if (!browserWorkspace() || !sharedRoute(method, path) || path === '/api/build' || path.endsWith('/linked-work')) return undefined;
  const reply = method === 'POST' ? call<{ status: number; body: unknown }>({
    kind: 'save', change: { id: crypto.randomUUID(), at: Date.now(), path, input: JSON.parse(String(init.body ?? '{}')), guards: [] },
  }) : call<{ status: number; body: unknown }>({ kind: 'read', path });
  return reply.then(result => {
    if (method === 'POST' && result.status < 300) window.dispatchEvent(new Event(browserSaved));
    return new Response(JSON.stringify(result.body), { status: result.status, headers: { 'Content-Type': 'application/json' } });
  });
}

export class BrowserSyncFailure extends Error {
  readonly status: number;
  readonly current: unknown;
  constructor(status: number, message: string, current?: unknown) { super(message); this.status = status; this.current = current; }
}
async function network(path: string, body?: unknown) {
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('/api/browser-workspace/' + path, {
      cache: 'no-store', signal: controller.signal, ...(body === undefined ? {} : {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
      }),
    });
    if (!response.ok) {
      const value = await response.json().catch(() => ({})) as { error?: string; current?: unknown };
      throw new BrowserSyncFailure(response.status, value.error ?? 'The Mac could not sync this device.', value.current);
    }
    return path.includes('/') ? await response.arrayBuffer() : await response.json() as unknown;
  } finally { clearTimeout(timer); }
}

let staged: { head: BrowserHead; bytes: Uint8Array<ArrayBuffer>; next: number } | undefined;
async function download(head: BrowserHead): Promise<unknown> {
  if (staged?.head.digest !== head.digest || staged.head.authority !== head.authority) {
    staged = { head, bytes: new Uint8Array(head.size), next: 0 };
  }
  const transfer = staged;
  while (transfer.next < head.chunks) {
    const from = transfer.next * BROWSER_CHUNK_BYTES;
    const part = await network(head.digest + '/' + transfer.next) as ArrayBuffer;
    if (part.byteLength !== Math.min(BROWSER_CHUNK_BYTES, head.size - from)) throw new Error('The Mac sent an incomplete part.');
    transfer.bytes.set(new Uint8Array(part), from);
    transfer.next++;
  }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', transfer.bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  staged = undefined;
  if (digest !== head.digest) throw new Error('The downloaded workspace did not pass its check.');
  return JSON.parse(new TextDecoder().decode(transfer.bytes)) as unknown;
}

export async function syncBrowserWorkspace(): Promise<BrowserSyncState> {
  let head = parseBrowserHead(await network('head'));
  const pending = await call<{ head: BrowserHead | null; entries: { change: BrowserChange; failure?: unknown }[] }>({ kind: 'pending' });
  if (pending.head && head.authority !== pending.head.authority) throw new BrowserSyncFailure(412, 'The Mac workspace changed. Your copy is still saved on this device.');
  const complete: string[] = [], held: BrowserSyncState['held'] = [];
  for (const { change, failure } of pending.entries) {
    if (failure) continue;
    try {
      await network('change', { version: pending.head?.version ?? head.version, authority: head.authority, change });
      complete.push(change.id);
    } catch (error) {
      if (!(error instanceof BrowserSyncFailure) || ![400, 404, 409, 412].includes(error.status)) throw error;
      held.push({ id: change.id, path: change.path, input: change.input, reason: error.message, current: error.current });
    }
  }
  if (complete.length) head = parseBrowserHead(await network('head'));
  if (!pending.head || pending.head.digest !== head.digest || pending.head.timeZone !== head.timeZone || complete.length || held.length) {
    if (pending.head && head.authority !== pending.head.authority) throw new BrowserSyncFailure(412, 'The Mac workspace changed. Your copy is still saved on this device.');
    const image = await download(head);
    const state = await call<BrowserSyncState>({ kind: 'install', previous: pending.head?.digest ?? null,
      seed: { head, image, verifiedAt: Date.now() }, complete, held });
    if (navigator.storage?.persist) void navigator.storage.persist().catch(() => {});
    return state;
  }
  return readBrowserWorkspace();
}

export function settleBrowserChange(id: string, useMac: boolean) {
  return call<BrowserSyncState>({ kind: 'resolve', id, useMac });
}

export async function exportBrowserWorkspace(full = false) {
  const file = full
    ? new File([await call<Uint8Array<ArrayBuffer>>({ kind: 'export-data' })], 'FocusFlow-working-copy.focusflow', { type: 'application/octet-stream' })
    : new File([JSON.stringify(await call<unknown>({ kind: 'export' }), null, 2)], 'FocusFlow-recovery.json', { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (error) { if (error instanceof Error && error.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file), download = document.createElement('a');
  download.href = url;
  download.download = file.name;
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
