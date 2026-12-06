import { DEVICE_PROTOCOL, OPERATION_ID } from '../../src/shared/devices.ts';
import type { DeviceStatus, WindowsReplicationStatus } from '../../src/shared/devices.ts';
import { sharedRoute } from '../../src/shared/device-routes.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { localBrowserRequest } from './browser-workspace.ts';

export const deviceRefresh = 'focusflow-device-refresh';
export const remoteWorkspace = () => typeof document !== 'undefined' && document.documentElement.dataset.remote === 'true';
const connectionError = 'The Mac is unreachable. Your change has not been confirmed.';
const pendingKey = 'focusflow-unconfirmed';
async function timedFetch(path: string, init: RequestInit = {}, transport = fetch) {
  if (init.signal) return transport(path, init);
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await transport(path, { ...init, signal: controller.signal });
    await response.clone().arrayBuffer();
    return response;
  } finally { clearTimeout(id); }
}
let state: DeviceStatus | undefined;
let reachable = true;
type Operation = { id: string; epoch: string };
const unresolved = new Map<string, Operation & { body: RequestInit['body'] }>();

let replicaZone = '';
let replicaRevision: number | undefined;
export function updateReplicaCalendar(status: Pick<WindowsReplicationStatus, 'timeZone' | 'ready' | 'revision'>) {
  const changed = replicaZone !== status.timeZone || replicaRevision !== status.revision;
  replicaZone = status.timeZone;
  replicaRevision = status.revision;
  if (changed && status.ready) window.dispatchEvent(new Event(deviceRefresh));
}
export const workspaceToday = () => replicaZone ? localDay(new Date(), replicaZone) : state?.today;
export function workspaceClock(date = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: replicaZone || state?.timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(date);
}

function pendingIds(): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(pendingKey) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && OPERATION_ID.test(id)).slice(-20) : [];
  } catch { return []; }
}

function remember(ids: string[]) {
  try { sessionStorage.setItem(pendingKey, JSON.stringify(ids.slice(-20))); } catch { /* Browser storage is optional. */ }
}

export async function readDeviceStatus(force = false): Promise<'connected' | 'offline' | 'unpaired' | 'refresh'> {
  try {
    const response = await timedFetch('/api/device-status', { cache: 'no-store' });
    if (response.status === 401) { state = undefined; reachable = false; return 'unpaired'; }
    if (!response.ok) throw new Error();
    const next = await response.json() as DeviceStatus;
    if (next.protocol !== DEVICE_PROTOCOL) { reachable = false; return 'refresh'; }
    const changed = !state || !reachable || next.epoch !== state.epoch || next.revision !== state.revision || next.today !== state.today;
    state = next;
    reachable = true;
    if (changed || force) window.dispatchEvent(new Event(deviceRefresh));
    return 'connected';
  } catch {
    reachable = false;
    return 'offline';
  }
}

export async function recoverReceipts() {
  const ids = pendingIds();
  const missing = new Set<string>();
  let received = 0;
  for (const id of ids) {
    try {
      const response = await timedFetch('/api/device-receipts/' + id);
      if (!response.ok) continue;
      const value = await response.json() as { received: boolean };
      if (value.received) { received++; remember(pendingIds().filter(entry => entry !== id)); }
      else missing.add(id);
    } catch { break; }
  }
  return { received, unconfirmed: missing.size };
}

export async function sendWorkspaceRequest(transport: typeof fetch, path: string, init: RequestInit): Promise<Response> {
  if (transport === globalThis.fetch) {
    const local = localBrowserRequest(path, init);
    if (local) return local;
  }
  if (typeof window === 'undefined' || transport !== globalThis.fetch || init.method !== 'POST' || !sharedRoute('POST', path)) {
    return transport(path, init);
  }
  if (document.documentElement.dataset.windowsClient === 'true') return transport(path, init);
  if (!state && !remoteWorkspace()) return transport(path, init);
  if (!state || !reachable) throw new Error(connectionError);
  // Keep an unanswered request stable during this page session. A reload only checks receipts.
  let fields = init.body;
  if (/^\/api\/personal\/(?:log|redeem|reverse|edit)$/.test(path) && typeof fields === 'string') {
    const value = JSON.parse(fields) as Record<string, unknown>;
    delete value.id;
    fields = JSON.stringify(value);
  }
  const key = JSON.stringify([path, fields]);
  const operation = unresolved.get(key) ?? { id: Date.now() + '.' + crypto.randomUUID(), epoch: state.epoch, body: init.body };
  unresolved.set(key, operation);
  remember([...pendingIds().filter(id => id !== operation.id), operation.id]);
  const headers = new Headers(init.headers);
  headers.set('X-FocusFlow-Operation', operation.id);
  headers.set('X-FocusFlow-Epoch', operation.epoch);
  const send = () => timedFetch(path, { ...init, headers, body: operation.body ?? null }, transport);
  const isBusy = async (reply: Response) => reply.status === 503
    && (await reply.clone().json().catch(() => null))?.retry === true;
  let response: Response;
  let busy: boolean;
  try {
    response = await send().catch(send);
    busy = await isBusy(response);
    if (busy) {
      await new Promise(resolve => setTimeout(resolve, 250));
      response = await send();
      busy = await isBusy(response);
    }
  }
  catch {
    reachable = false;
    window.dispatchEvent(new Event('focusflow-connection-lost'));
    throw new Error(connectionError);
  }
  // A transport error can arrive after the Mac has committed the write.
  if (response.status >= 500 && !busy) {
    reachable = false;
    window.dispatchEvent(new Event('focusflow-connection-lost'));
    throw new Error(connectionError);
  }
  if (response.status !== 401 && response.status !== 403 && !busy) {
    unresolved.delete(key);
    remember(pendingIds().filter(id => id !== operation.id));
  }
  return response;
}
