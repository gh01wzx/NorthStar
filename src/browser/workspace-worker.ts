import { browserWorkspaceEngine } from './workspace-engine.ts';
import type { SQLiteModule } from './workspace-engine.ts';
import { BrowserWorkspaceChanged, browserWorkspaceStorage } from './workspace-storage.ts';
import type { Journal, SavedWorkspace } from './workspace-storage.ts';
import type { BrowserChange, BrowserSeed, BrowserSyncState } from '../shared/browser-workspace.ts';

type Request =
  | { kind: 'status' | 'pending' | 'export' | 'export-data' }
  | { kind: 'read'; path: string }
  | { kind: 'save'; change: BrowserChange }
  | { kind: 'install'; previous: string | null; seed: BrowserSeed; complete: string[]; held: BrowserSyncState['held'] }
  | { kind: 'resolve'; id: string; useMac: boolean };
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
  return loading = scope.initSqlJs({ locateFile: () => '/browser-sql.wasm' });
}
let cached: SavedWorkspace | undefined;
let working: ReturnType<typeof browserWorkspaceEngine> | undefined;
async function refresh() {
  const current = await (await storage).read(cached);
  if (cached?.journal.revision === current.journal.revision) return current;
  const next = current.seed ? browserWorkspaceEngine(await runtime(), current.seed) : undefined;
  for (const { change } of current.journal.entries) next?.apply(change, true);
  working?.close();
  working = next;
  cached = current;
  return current;
}
const state = (current: SavedWorkspace): BrowserSyncState => ({
  ready: !!working, timeZone: current.seed?.head.timeZone ?? '', authority: current.seed?.head.authority ?? '', lastSync: current.seed?.verifiedAt ?? 0,
  pending: current.journal.entries.length,
  held: current.journal.entries.flatMap(({ change, failure }) => failure ? [{ id: change.id, path: change.path, input: change.input, ...failure }] : []),
});
async function apply(request: Request): Promise<unknown> {
  const current = await refresh(), local = await storage;
  switch (request.kind) {
    case 'status': return state(current);
    case 'pending': return { head: current.seed?.head ?? null, entries: current.journal.entries };
    case 'export': return { format: 'focusflow-browser-recovery', version: 1, ...current };
    case 'export-data': {
      if (!working) throw new Error('No verified copy is saved on this device.');
      return working.exportData();
    }
    case 'read': return working?.read(request.path) ?? { status: 503, body: { error: 'Waiting for the first copy from the Mac.' } };
    case 'install': {
      if (current.seed && request.seed.head.authority !== current.seed.head.authority) throw new Error('The Mac workspace changed. Your copy is still saved on this device.');
      if ((current.seed?.head.digest ?? null) !== request.previous) return state(current);
      // Validate the replacement before it becomes active.
      const verify = browserWorkspaceEngine(await runtime(), request.seed);
      verify.close();
      const complete = new Set(request.complete), held = new Map(request.held.map(item => [item.id, item]));
      const entries = current.journal.entries.filter(({ change }) => !complete.has(change.id)).map(entry => {
        const found = held.get(entry.change.id);
        return found ? { change: entry.change, failure: { reason: found.reason, current: found.current } } : entry;
      });
      await local.commit(current.journal.revision, entries, request.seed);
      return state(await refresh());
    }
    case 'resolve': {
      const entries = request.useMac ? current.journal.entries.filter(entry => entry.change.id !== request.id)
        : current.journal.entries.map(entry => entry.change.id === request.id ? { change: entry.change } : entry);
      await local.commit(current.journal.revision, entries);
      return state(await refresh());
    }
    case 'save': {
      if (!working) return { status: 503, body: { error: 'Waiting for the first copy from the Mac.' } };
      if (current.journal.entries.length >= 2000) return { status: 507, body: { error: 'This device has too many pending changes. Connect to the Mac before saving.' } };
      const { reply, guards } = working.apply(request.change, false);
      if (reply.status >= 300) return reply;
      const entries: Journal['entries'] = [...current.journal.entries, { change: { ...request.change, guards } }];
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
