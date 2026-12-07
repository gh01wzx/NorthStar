import { SCHEMA_VERSION } from '../database/schema.ts';
import { browserWorkspaceEngine } from './workspace-engine.ts';
import type { SQLiteModule } from './workspace-engine.ts';
import { BrowserWorkspaceChanged, browserWorkspaceStorage } from './workspace-storage.ts';
import type { Journal, RecoveryCopy, SavedWorkspace } from './workspace-storage.ts';
import { browserNotePath, BROWSER_WRITE_BYTES, parseBrowserChange, parseBrowserHead, type BrowserArchive, type BrowserChange, type BrowserSeed, type BrowserSyncState } from '../shared/browser-workspace.ts';

type Request =
  | { kind: 'status' | 'pending' | 'image' | 'export' | 'export-data' }
  | { kind: 'restore'; copy: unknown }
  | { kind: 'export-archived'; id: string; full: boolean }
  | { kind: 'read'; path: string }
  | { kind: 'save'; change: BrowserChange }
  | { kind: 'install'; previous: string | null; seed: BrowserSeed; complete: string[]; held: BrowserSyncState['held']; replace?: boolean }
  | { kind: 'resolve'; id: string; take: 'retry' | 'mac' | 'local'; previous?: string };
type Scope = {
  importScripts(path: string): void;
  initSqlJs(options: { locateFile(): string }): Promise<SQLiteModule>;
  addEventListener(type: 'message', handler: (event: MessageEvent<{ id: number; request: Request }>) => void): void;
  postMessage(value: unknown): void;
};
const scope = self as unknown as Scope;
const storage = browserWorkspaceStorage();
let loading: Promise<SQLiteModule> | undefined;
function runtime() {
  if (loading) return loading;
  scope.importScripts('/browser-sql.js');
  return loading = scope.initSqlJs({ locateFile: () => '/browser-sql.wasm' }).catch(error => { loading = undefined; throw error; });
}
let cached: SavedWorkspace | undefined;
let archives: BrowserArchive[] = [];
let upgraded = new Map<string, BrowserChange>();
let working: ReturnType<typeof browserWorkspaceEngine> | undefined;
async function refresh() {
  const current = await (await storage).read(cached);
  if (cached?.journal.revision === current.journal.revision && (working || !current.seed)) return current;
  let next: typeof working;
  if (current.seed) {
    try { next = browserWorkspaceEngine(await runtime(), current.seed); }
    catch { /* Export and a verified replacement must still be available. */ }
  }
  upgraded = new Map();
  for (const { change } of current.journal.entries) {
    const result = next?.apply(change, true);
    if (current.seed?.head.version === 42 && result?.input && change.path === '/api/personal/log') {
      upgraded.set(change.id, { ...change, input: result.input });
    }
  }
  archives = await (await storage).archives();
  working?.close();
  working = next;
  cached = current;
  return current;
}
const state = (current: SavedWorkspace): BrowserSyncState => ({
  ready: !!working, timeZone: current.seed?.head.timeZone ?? '', authority: current.seed?.head.authority ?? '', lastSync: current.seed?.verifiedAt ?? 0,
  pending: current.journal.entries.length, revision: current.journal.revision, archives,
  held: current.journal.entries.flatMap(({ change, failure }) => failure ? [{ id: change.id, path: change.path, input: change.input, ...failure }] : []),
});
async function apply(request: Request): Promise<unknown> {
  const current = await refresh(), local = await storage;
  switch (request.kind) {
    case 'status': return state(current);
    case 'pending': return { version: SCHEMA_VERSION, ready: !!working, head: current.seed?.head ?? null, entries: current.journal.entries.map(entry => ({
      ...entry, change: upgraded.get(entry.change.id) ?? entry.change,
    })) };
    case 'image': return current.seed?.image ?? null;
    case 'export-archived': {
      const copy = await local.archive(request.id);
      if (!copy?.seed) throw new Error('No verified copy is saved on this device.');
      if (!request.full) return copy;
      const old = browserWorkspaceEngine(await runtime(), copy.seed);
      try {
        for (const { change } of copy.journal.entries) old.apply(change, true);
        return old.exportData();
      } finally { old.close(); }
    }
    case 'export': return { format: 'focusflow-browser-recovery', version: 1, ...current };
    case 'restore': {
      const copy = request.copy as Partial<RecoveryCopy> | null;
      if (!copy || copy.format !== 'focusflow-browser-recovery' || copy.version !== 1 || !copy.seed
        || !Array.isArray(copy.journal?.entries)) throw new Error('Choose a FocusFlow browser recovery file.');
      const head = parseBrowserHead(copy.seed.head);
      const bytes = new TextEncoder().encode(JSON.stringify(copy.seed.image));
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const digest = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      if (digest !== head.digest || bytes.length !== head.size) throw new Error('The recovery file did not pass its check.');
      if (current.seed && head.authority !== current.seed.head.authority) throw new Error('This recovery file is from another Mac workspace.');
      const checked = browserWorkspaceEngine(await runtime(), copy.seed);
      checked.close();
      const existing = new Set(current.journal.entries.map(entry => entry.change.id));
      const recovered: Journal['entries'] = [];
      for (const entry of copy.journal.entries) {
        const change = parseBrowserChange(entry?.change);
        if (!change) throw new Error('The recovery file contains a change this version cannot read.');
        if (!existing.has(change.id)) { recovered.push({ change }); existing.add(change.id); }
      }
      await local.commit(current.journal.revision, [...current.journal.entries, ...recovered], current.seed ? undefined : copy.seed);
      return state(await refresh());
    }
    case 'export-data': {
      if (!working) throw new Error('No verified copy is saved on this device.');
      return working.exportData();
    }
    case 'read': return working?.read(request.path) ?? { status: 503, body: { error: 'Waiting for the first copy from the Mac.' } };
    case 'install': {
      const different = !!current.seed && request.seed.head.authority !== current.seed.head.authority;
      const archive = !!current.seed && (different || !working);
      if (archive && !request.replace) throw new Error('The Mac workspace changed. Your copy is still saved on this device.');
      if ((current.seed?.head.digest ?? null) !== request.previous) return state(current);
      // Validate the replacement before it becomes active.
      const verify = browserWorkspaceEngine(await runtime(), request.seed);
      verify.close();
      const complete = new Set(request.complete), held = new Map(request.held.map(item => [item.id, item]));
      const entries = archive ? [] : current.journal.entries.filter(({ change }) => !complete.has(change.id)).map(entry => {
        const found = held.get(entry.change.id);
        const change = upgraded.get(entry.change.id) ?? entry.change;
        return found ? { change, failure: { reason: found.reason, current: found.current } } : { ...entry, change };
      });
      await local.commit(current.journal.revision, entries, request.seed, archive ? current : undefined);
      return state(await refresh());
    }
    case 'resolve': {
      const entry = current.journal.entries.find(item => item.change.id === request.id);
      if (!entry?.failure) throw new Error('This saved change has already been reviewed.');
      let replacement: BrowserChange | undefined;
      if (request.take === 'local') {
        if (!working || !browserNotePath(entry.change.path) || typeof request.previous !== 'string'
          || request.previous !== entry.failure.current) throw new Error('Compare both versions of the note again.');
        const input = { ...(entry.change.input as Record<string, unknown>), previous: request.previous };
        const corrected = { ...entry.change, id: crypto.randomUUID(), at: Date.now(), input, guards: [] };
        const { reply, guards } = working.apply(corrected, false);
        if (reply.status >= 300) throw new Error('The note changed again. Refresh it before choosing a version.');
        replacement = { ...corrected, guards };
      }
      try {
        const entries = current.journal.entries.flatMap(item => item !== entry ? [item]
          : request.take === 'retry' ? [{ change: entry.change }] : replacement ? [{ change: replacement }] : []);
        await local.commit(current.journal.revision, entries);
      } finally { cached = undefined; await refresh(); }
      return state(await refresh());
    }
    case 'save': {
      if (!working) return { status: 503, body: { error: 'Waiting for the first copy from the Mac.' } };
      const { reply, guards, input } = working.apply(request.change, false);
      if (reply.status >= 300) return reply;
      const change = { ...request.change, input: input ?? request.change.input, guards };
      if (!parseBrowserChange(change) || new TextEncoder().encode(JSON.stringify({
        version: current.seed!.head.version, authority: current.seed!.head.authority, change,
      })).length > BROWSER_WRITE_BYTES) {
        cached = undefined; await refresh();
        return { status: 413, body: { error: 'This change is too large to sync. Save it in smaller parts.' } };
      }
      const entries: Journal['entries'] = [...current.journal.entries, { change }];
      try {
        const journal = await local.commit(current.journal.revision, entries);
        cached = { ...current, journal };
        return reply;
      } catch (error) {
        cached = undefined;
        await refresh();
        if (error instanceof BrowserWorkspaceChanged) throw error;
        return { status: 507, body: { error: 'This device could not save. Keep your edit and check the available storage.' } };
      }
    }
  }
}
let queue: Promise<unknown> = Promise.resolve();
scope.addEventListener('message', ({ data }) => {
  queue = queue.then(async () => {
    try {
      let reply: unknown;
      try { reply = await apply(data.request); }
      catch (error) { if (!(error instanceof BrowserWorkspaceChanged)) throw error; reply = await apply(data.request); }
      scope.postMessage({ id: data.id, reply });
    } catch (error) {
      scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : 'This device could not open its saved workspace.' });
    }
  });
});
