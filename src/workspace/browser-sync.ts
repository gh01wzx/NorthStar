import { createHash } from 'node:crypto';
import { HttpError } from '../http/request.ts';
import { BROWSER_CHUNK_BYTES, BROWSER_MAX_CHUNKS, BROWSER_WORKSPACE_PROTOCOL, changeConflict, parseBrowserChange } from '../shared/browser-workspace.ts';
import type { BrowserHead, ReplicaImage } from '../shared/browser-workspace.ts';
import { sharedRoute } from '../shared/device-routes.ts';
import { dispatchWorkspace } from './dispatch.ts';
import type { createReplicaHost } from './windows-replication.ts';
import type { openWorkspaceStore } from './store.ts';
import { BookDraftConflict } from '../projects/book-service.ts';
import { matchProjectRoute } from '../projects/routes.ts';
import { ProjectInputError, ProjectNotFoundError } from '../projects/validation.ts';
import { TaskInputError } from '../tasks/validation.ts';

// Changes from paired browsers and from Windows arrive here one by one, as commands.
// publishing: whether a step of this project is on its way to GitHub.
export function createBrowserSync(store: Awaited<ReturnType<typeof openWorkspaceStore>>, host: ReturnType<typeof createReplicaHost>, now: () => Date,
  publishing: (projectId: string) => boolean = () => false) {
  const replica = store.replica();
  const saved = new Map<string, { summary: BrowserHead; bytes: Buffer; image: ReplicaImage; expires: number }>();
  let last = '';
  const deltaLimit = BROWSER_CHUNK_BYTES;
  function head() {
    const { authority, version, timeZone, digest, image } = host.head();
    for (const [key, value] of saved) if (value.expires < Date.now() && key !== digest) saved.delete(key);
    const previous = saved.get(digest);
    if (previous) { previous.expires = Date.now() + 300_000; return previous.summary; }
    const bytes = Buffer.from(JSON.stringify(image));
    const chunks = Math.ceil(bytes.length / BROWSER_CHUNK_BYTES);
    if (chunks > BROWSER_MAX_CHUNKS) throw new HttpError(413, 'This workspace is too large for the browser copy.');
    const summary: BrowserHead = { protocol: BROWSER_WORKSPACE_PROTOCOL, version, authority, digest, timeZone, chunks, size: bytes.length };
    if (saved.size >= 3 && last !== digest) saved.delete(saved.keys().next().value!);
    saved.set(digest, { summary, bytes, image, expires: Date.now() + 300_000 });
    last = digest;
    return summary;
  }
  function delta(from: string, to: string): ReplicaImage | null {
    const base = saved.get(from)?.image, updated = saved.get(to)?.image;
    if (!base || !updated || Object.keys(base).length !== Object.keys(updated).length) return null;
    const patch = Object.fromEntries(Object.entries(updated).filter(([table, rows]) =>
      JSON.stringify(base[table]) !== JSON.stringify(rows)));
    return Buffer.byteLength(JSON.stringify(patch)) <= deltaLimit ? patch : null;
  }
  function chunk(digest: string, index: number) {
    const current = saved.get(digest);
    if (!current || current.expires < Date.now()) throw new HttpError(409, 'The Mac copy changed. Retry the download.');
    if (index < 0 || index >= current.summary.chunks) throw new HttpError(404, 'Workspace part not found.');
    return current.bytes.subarray(index * BROWSER_CHUNK_BYTES, (index + 1) * BROWSER_CHUNK_BYTES);
  }
  function apply(value: unknown, actor: string) {
    const fields = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const change = parseBrowserChange(fields.change);
    const current = host.head();
    if (fields.authority !== current.authority) throw new HttpError(412, 'The Mac workspace changed.');
    if (fields.version !== current.version) throw new HttpError(426, 'Update NorthStar before syncing this device.');
    if (!change || !sharedRoute('POST', change.path) || change.at > now().getTime() + 300_000 || change.at < 0) {
      throw new HttpError(400, 'This browser change could not be read.');
    }
    store.checkAvailable();
    const route = matchProjectRoute('POST', change.path);
    // The device keeps the deletion and sends it again.
    if (route?.kind === 'deleteProject' && publishing(route.id)) throw new HttpError(503, 'Wait for the current project work to finish, then retry deletion.');
    const key = 'browser:' + change.id, previousKey = 'browser:' + actor + ':' + change.id;
    const fingerprint = createHash('sha256').update(JSON.stringify(change)).digest('hex');
    return store.devices.commit(() => {
      const prior = replica.receipt(key), previous = replica.receipt(previousKey);
      if (prior !== undefined || previous !== undefined) {
        const input = change.path === '/api/personal/log' ? { ...change.input as Record<string, unknown> } : undefined;
        if (input) delete input.recordedRate;
        const previousFingerprint = input && createHash('sha256').update(JSON.stringify({ ...change, input })).digest('hex');
        if (prior !== fingerprint && previous !== fingerprint && (previousFingerprint === undefined || prior !== previousFingerprint && previous !== previousFingerprint)) throw new HttpError(409, 'This save request was already used for a different change.');
        return { status: 200, body: { received: true } };
      }
      try {
        return store.atCommand(change.id, change.at, () => {
          store.catchUp();
          const before = replica.image();
          const result = dispatchWorkspace(store, 'POST', change.path, change.input, true, true);
          if (!result || result.status < 200 || result.status >= 300) return result ?? { status: 404, body: { error: 'This change is unavailable.' } };
          const conflict = changeConflict(change, replica.changes(before, replica.image()));
          if (conflict) return { status: 412, body: { error: 'The Mac changed the same record. Both versions were kept.', current: conflict.before } };
          replica.saveReceipt(key, fingerprint);
          return { status: 200, body: { received: true } };
        });
      } catch (error) {
        if (error instanceof BookDraftConflict) return { status: 412, body: { error: error.message, current: error.current } };
        if (error instanceof ProjectInputError || error instanceof ProjectNotFoundError || error instanceof TaskInputError) {
          return { status: 412, body: { error: error.message } };
        }
        throw error;
      }
    });
  }
  return { head, delta, chunk, apply };
}
