import type { BrowserChange, BrowserSeed } from '../shared/browser-workspace.ts';

export interface Journal {
  revision: number;
  seedRevision: number;
  entries: { change: BrowserChange; failure?: { reason: string; current?: unknown } }[];
}
export interface SavedWorkspace { seed: BrowserSeed | null; journal: Journal }
const initial: Journal = { revision: 0, seedRevision: 0, entries: [] };
export class BrowserWorkspaceChanged extends Error {}

export function browserWorkspaceStorage() {
  return new Promise<{
    read(known?: SavedWorkspace): Promise<SavedWorkspace>;
    commit(previous: number, entries: Journal['entries'], seed?: BrowserSeed): Promise<Journal>;
  }>((resolve, reject) => {
    const request = indexedDB.open('focusflow-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspace');
    request.onblocked = () => reject(new Error('Close the other FocusFlow tabs and reopen this one.'));
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve({
        read: known => new Promise((finish, fail) => {
          const tx = db.transaction('workspace', 'readonly'), table = tx.objectStore('workspace');
          const request = table.get('journal');
          let journal = initial, seed = known?.seed ?? null;
          request.onsuccess = () => {
            journal = request.result as Journal | undefined ?? initial;
            if (known && known.journal.seedRevision === journal.seedRevision) return;
            const load = table.get('confirmed');
            load.onsuccess = () => { seed = load.result as BrowserSeed | undefined ?? null; };
          };
          tx.oncomplete = () => finish({ seed, journal });
          tx.onabort = () => fail(tx.error);
        }),
        commit: (previous, entries, seed) => new Promise((finish, fail) => {
          const tx = db.transaction('workspace', 'readwrite', { durability: 'strict' }), table = tx.objectStore('workspace');
          const known = table.get('journal'), journal = { revision: previous + 1, seedRevision: 0, entries };
          let stale = false;
          known.onsuccess = () => {
            const current = known.result as Journal | undefined ?? initial;
            if (previous !== current.revision) { stale = true; tx.abort(); return; }
            journal.seedRevision = seed ? journal.revision : current.seedRevision;
            table.put(journal, 'journal');
            if (seed) table.put(seed, 'confirmed');
          };
          tx.oncomplete = () => finish(journal);
          tx.onabort = () => fail(stale ? new BrowserWorkspaceChanged() : tx.error);
        }),
      });
    };
  });
}
