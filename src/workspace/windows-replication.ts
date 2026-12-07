import { createHash, randomUUID } from 'node:crypto';
import { REPLICA_HASH, REPLICA_LIMIT, REPLICA_VERSION, ReplicaConflict, type ReplicaImage } from '../database/windows-replica.ts';
import { replicaHash } from '../database/replica-hash.ts';
import { BROWSER_CHUNK_BYTES, BROWSER_MAX_CHUNKS, parseBrowserHead, upgradeReplicaImage } from '../shared/browser-workspace.ts';
import type { BrowserHead } from '../shared/browser-workspace.ts';
import { pruneSnapshots } from '../database/backup.ts';
import { HttpError } from '../http/request.ts';
import type { WindowsReplicationStatus } from '../shared/devices.ts';
import type { openWorkspaceStore } from './store.ts';
import type { createWindowsClient } from './windows-client.ts';

type Store = Awaited<ReturnType<typeof openWorkspaceStore>>;
const own = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const version = REPLICA_VERSION;
const idPattern = /^[a-f0-9-]{36}$/;

export function createReplicaHost(store: Store, authority: string, timeZone: string) {
  const repository = store.replica();
  let snapshotAt = -Infinity;
  let snapshot: Promise<void> | undefined;
  function backUp() {
    return snapshot ??= store.replicaBackup('before-windows-sync').then(async () => {
      await pruneSnapshots(store.backupDirectory, 'before-windows-sync-', 30);
      snapshotAt = Date.now();
    }).finally(() => { snapshot = undefined; });
  }
  let cached: ReturnType<typeof buildHead> | undefined;
  function buildHead(revision: number) {
    const image = repository.image();
    return { revision, version, authority, timeZone, digest: replicaHash(image), image };
  }
  function head() {
    const revision = store.devices.revision();
    if (cached?.revision !== revision) cached = buildHead(revision);
    return cached;
  }
  return {
    head,
    read(known: string) {
      const { image, revision: _revision, ...info } = head();
      if (info.digest === known) return info;
      if (Buffer.byteLength(JSON.stringify(image)) > REPLICA_LIMIT - 1024) throw new HttpError(413, 'The shared workspace is too large to sync.');
      return { ...info, image };
    },
    async push(value: unknown, authorize: () => void) {
      store.checkAvailable();
      const input = own(value);
      const { id, expected } = input;
      if (input.version !== version) throw new HttpError(426, 'Update FocusFlow on both computers.');
      if (input.authority !== authority) throw new HttpError(412, 'The Mac workspace changed.');
      if (typeof id !== 'string' || !idPattern.test(id) || typeof expected !== 'string' || !REPLICA_HASH.test(expected)) {
        throw new HttpError(400, 'Invalid Windows sync request.');
      }
      let image: ReplicaImage;
      try { image = repository.parse(input.image); } catch { throw new HttpError(400, 'Invalid Windows sync data.'); }
      const digest = replicaHash(image);
      const fingerprint = createHash('sha256').update(expected + ':' + digest).digest('hex');
      const result = { version, authority, digest };
      function received() {
        const prior = repository.receipt(id as string);
        if (prior === undefined) return false;
        if (prior !== fingerprint) throw new HttpError(400, 'Invalid Windows sync receipt.');
        return true;
      }
      if (received()) return result;
      if (head().digest !== expected) throw new HttpError(409, 'The Mac changed during sync. Try again.');
      if (Date.now() - snapshotAt >= 600_000) await backUp();
      authorize();
      store.checkAvailable();
      if (received()) return result;
      const before = head();
      if (before.digest !== expected) throw new HttpError(409, 'The Mac changed during sync. Try again.');
      try { repository.update(before.image, image, () => repository.saveReceipt(id, fingerprint), true); }
      catch (error) {
        if (error instanceof ReplicaConflict
          || error instanceof Error && 'errcode' in error && typeof error.errcode === 'number' && (error.errcode & 0xff) === 19) {
          throw new HttpError(422, 'The Windows changes need review. Both copies were kept.');
        }
        throw error;
      }
      return result;
    },
  };
}

type Pending = { id: string; expected: string; local: ReplicaImage; image: ReplicaImage };
type Saved = { version: number; authority: string; timeZone: string; base: ReplicaImage; syncedAt: number; pending?: Pending; held?: string[] };

export function createReplicaClient(store: Store, link: Awaited<ReturnType<typeof createWindowsClient>>) {
  const repository = store.replica();
  const raw = repository.state();
  let saved: Saved | undefined;
  let recovery = false, upgrading = false;
  if (typeof raw === 'string') {
    try {
      const value = JSON.parse(raw) as Saved;
      if (typeof value.authority !== 'string' || !REPLICA_HASH.test(value.authority) || typeof value.timeZone !== 'string') throw new Error('INVALID_REPLICA_STATE');
      new Intl.DateTimeFormat('en', { timeZone: value.timeZone });
      if (value.version === 42) {
        saved = { ...value, version, base: repository.parse(upgradeReplicaImage(value.base)) };
        upgrading = true;
        // The previous request is still in the migration backup. Reconcile the
        // live copy with the new Mac image before issuing a fresh receipt.
        delete saved.pending;
      } else {
        repository.parse(value.base);
        if (value.version !== version) throw new Error('INVALID_REPLICA_VERSION');
        saved = value;
      }
      if (value.pending && value.version !== 42) {
        repository.parse(value.pending.local);
        repository.parse(value.pending.image);
      }
    } catch { recovery = true; }
  }
  let phase: WindowsReplicationStatus['phase'] = recovery ? 'error' : 'connecting';
  let revision = -1, dirty = false;
  let running: Promise<void> | undefined;
  let backingUp: Promise<unknown> | undefined;
  let backupAt = -Infinity;
  let localVersion = 0, lastContact = 0;
  const detected = () => store.devices.revision();
  const set = (next: Saved) => { repository.save(next); saved = next; };
  const ready = () => !!saved;
  const localImage = () => repository.image();
  let transfer: { head: BrowserHead; parts: Buffer[] } | undefined;
  async function download(replace: boolean) {
    const answer = await link.forward('/api/windows-replica/head', undefined, {});
    if (phaseFor(answer.status)) throw new ReplicaReply();
    const head = parseBrowserHead(answer.body);
    if (!replace && saved && head.authority !== saved.authority) { phase = 'different'; throw new ReplicaReply(); }
    if (transfer?.head.digest !== head.digest) transfer = { head, parts: [] };
    while (transfer.parts.length < head.chunks) {
      const index = transfer.parts.length;
      const reply = await link.forward('/api/windows-replica/part/' + head.digest + '/' + index, undefined, {});
      if (phaseFor(reply.status)) throw new ReplicaReply();
      const { data } = own(reply.body);
      if (typeof data !== 'string') throw new Error('INVALID_REPLICA_CHUNK');
      const part = Buffer.from(data, 'base64');
      if (part.length !== Math.min(BROWSER_CHUNK_BYTES, head.size - index * BROWSER_CHUNK_BYTES)) throw new Error('INVALID_REPLICA_CHUNK');
      transfer.parts.push(part);
    }
    const bytes = Buffer.concat(transfer.parts);
    transfer = undefined;
    if (createHash('sha256').update(bytes).digest('hex') !== head.digest) throw new Error('INVALID_REPLICA_DIGEST');
    return { ...head, image: JSON.parse(bytes.toString('utf8')) as unknown };
  }
  function backupPending(force = false) {
    if (backingUp) return backingUp;
    if (!status().pending || !force && Date.now() - backupAt < 3_600_000) return Promise.resolve();
    return backingUp = store.replicaBackup('windows-pending').then(async () => {
      backupAt = Date.now();
      await pruneSnapshots(store.backupDirectory, 'windows-pending-', 30);
    }).finally(() => { backingUp = undefined; });
  }

  function status(): WindowsReplicationStatus {
    if (saved && revision !== detected()) {
      dirty = replicaHash(localImage()) !== replicaHash(saved.base) || !!saved.pending;
      revision = detected();
    }
    const notes = saved?.held?.length ? repository.noteReview(saved.base, localImage(), saved.base, saved.held).slice(0, 30) : [];
    return { phase, ready: ready(), pending: dirty || recovery, lastSync: Math.max(saved?.syncedAt ?? 0, lastContact), revision: localVersion + detected(),
      timeZone: saved?.timeZone ?? '', ...(notes.length ? { notes } : {}) };
  }

  async function exchange(replace: boolean) {
    if (!link.status().configured || recovery && !replace) return;
    try {
      const replacementBase = replace && replicaHash(localImage());
      if (saved?.pending && !replace) {
        await sendPending(saved);
        if (saved?.pending) return;
      }
      const baseDigest = saved && replicaHash(saved.base);
      // Request the full image when resolving a conflict, even if the Mac is on the same baseline.
      const known = !replace && baseDigest || '-';
      const answer = await link.forward('/api/windows-replica/' + known, undefined, {});
      if (answer.status !== 413 && phaseFor(answer.status)) return;
      const response = answer.status === 413 ? await download(replace) : own(answer.body);
      if (response.version !== version) { phase = 'update'; return; }
      const { authority, timeZone, digest } = response;
      if (typeof authority !== 'string' || !REPLICA_HASH.test(authority)
        || typeof timeZone !== 'string' || !timeZone || typeof digest !== 'string' || !REPLICA_HASH.test(digest)) {
        throw new Error('INVALID_REPLICA_REPLY');
      }
      new Intl.DateTimeFormat('en', { timeZone });
      if (saved && authority !== saved.authority && !replace) { phase = 'different'; return; }
      const host = response.image === undefined && digest === baseDigest && saved
        ? saved.base : repository.parse(response.image);
      if (replicaHash(host) !== digest) throw new Error('INVALID_REPLICA_DIGEST');

      if (replace) {
        const beforeBackup = replicaHash(localImage());
        if (replacementBase !== beforeBackup) throw new ReplicaConflict();
        if (saved || recovery) await store.replicaBackup('before-using-mac-copy');
        const current = localImage();
        if (replicaHash(current) !== beforeBackup) throw new ReplicaConflict();
        install(current, host, { version, authority, timeZone, base: host, syncedAt: Date.now() });
        recovery = false;
        return;
      }
      const current = localImage();
      const held = saved ? repository.noteReview(saved.base, current, host, saved.held ?? []).map(note => note.key) : [];
      const cleared = repository.takeNotes(current, host, held);
      const merged = saved ? repository.merge(saved.base, cleared, host) : host;
      if (replicaHash(merged) === digest) {
        lastContact = Date.now();
        if (!upgrading && saved && baseDigest === digest && saved.timeZone === timeZone && !saved.pending
          && JSON.stringify(saved.held ?? []) === JSON.stringify(held) && replicaHash(current) === replicaHash(repository.takeNotes(host, current, held))) {
          phase = held.length ? 'conflict' : 'connected';
          return;
        }
        install(current, repository.takeNotes(host, current, held), { version, authority, timeZone, base: host, syncedAt: Date.now(), held });
        return;
      }
      const staged: Saved = { version, authority, timeZone, base: saved!.base, syncedAt: saved!.syncedAt, held,
        pending: { id: randomUUID(), expected: digest, local: cleared, image: merged } };
      set(staged);
      await sendPending(staged);
    } catch (failure) {
      if (failure instanceof ReplicaReply) return;
      if (failure instanceof ReplicaConflict) phase = 'conflict';
      else if (failure instanceof HttpError && failure.status === 401) phase = 'pair';
      else if (failure instanceof HttpError && failure.status === 423) phase = 'credentials';
      else if (failure instanceof HttpError && failure.status === 495) phase = 'identity';
      else if (failure instanceof HttpError && failure.status === 503) phase = 'offline';
      else phase = 'error';
    } finally {
      // An offline copy is also backed up while it is waiting to be sent.
      await backupPending().catch(() => { phase = 'error'; });
    }
  }

  function install(before: ReplicaImage, image: ReplicaImage, next: Saved) {
    repository.update(before, image, () => repository.save(next));
    saved = next;
    upgrading = false;
    revision = -1;
    localVersion++;
    phase = next.held?.length ? 'conflict' : 'connected';
  }

  function phaseFor(code: number) {
    if (code === 200) return false;
    phase = code === 401 ? 'pair' : code === 404 || code === 426 ? 'update'
      : code === 412 ? 'different' : code === 422 ? 'conflict' : code === 503 ? 'offline' : 'error';
    return true;
  }

  async function sendPending(prior: Saved) {
    const pending = prior.pending!;
    const { id, expected, image } = pending;
    const value = { version, authority: prior.authority, id, expected, image };
    const bytes = Buffer.from(JSON.stringify(value));
    const answer = bytes.length > REPLICA_LIMIT ? await upload(id, bytes) : await link.forward('/api/windows-replica', value, {});
    if (answer.status === 409) {
      const { pending: _pending, ...baseline } = prior;
      set(baseline);
      phase = 'connecting';
      return;
    }
    if (phaseFor(answer.status)) throw new ReplicaReply();
    const response = own(answer.body);
    if (response.version !== version || response.authority !== prior.authority || response.digest !== replicaHash(image)) {
      throw new Error('INVALID_REPLICA_RECEIPT');
    }
    const current = localImage();
    // Edits saved while the network request was in flight are still based on pending.local.
    const held = prior.held ?? [];
    const rebased = repository.merge(pending.local, repository.takeNotes(current, pending.local, held), image);
    install(current, repository.takeNotes(rebased, current, held), {
      version, authority: prior.authority, timeZone: prior.timeZone, base: image, syncedAt: Date.now(), held,
    });
  }

  async function upload(id: string, bytes: Buffer) {
    const length = Math.ceil(bytes.length / BROWSER_CHUNK_BYTES);
    if (length > BROWSER_MAX_CHUNKS) throw new Error('WINDOWS_WORKSPACE_TOO_LARGE');
    const send = (action: string, data: object) => link.forward('/api/windows-replica/' + action, { id, ...data }, {});
    const beginning = await send('upload', { size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') });
    if (beginning.status !== 200) return beginning;
    const first = Number(own(beginning.body).next);
    if (!Number.isInteger(first) || first < 0 || first > length) throw new Error('INVALID_REPLICA_CHUNK');
    for (let index = first; index < length; index++) {
      const data = bytes.subarray(index * BROWSER_CHUNK_BYTES, (index + 1) * BROWSER_CHUNK_BYTES).toString('base64');
      const reply = await send('chunk', { index, data });
      if (reply.status !== 200) return reply;
    }
    return send('commit', {});
  }

  function sync(replace = false): Promise<void> {
    if (running) {
      if (replace) return running.then(() => sync(true));
      return running;
    }
    // Keep one exchange at a time. A push is saved before sending so a lost response
    // cannot make a retry duplicate an activity or forget its original baseline.
    const done = exchange(replace).finally(() => { running = undefined; });
    running = done;
    return done;
  }

  async function resolveNote(input: unknown) {
    const { key, take, windows, mac } = own(input);
    if (typeof key !== 'string' || take !== 'windows' && take !== 'mac' || !link.status().configured) throw new HttpError(400, 'Choose a version of this note.');
    await running;
    const prior = saved, image = localImage();
    const entry = prior && repository.noteReview(prior.base, image, prior.base, prior.held ?? []).find(item => item.key === key);
    if (!prior || !entry || prior.pending || entry.windows !== windows || entry.mac !== mac) {
      throw new HttpError(409, 'The note changed. Compare its latest versions.');
    }
    const fingerprint = replicaHash(image);
    await store.replicaBackup('windows-note-review');
    if (prior !== saved || running || replicaHash(localImage()) !== fingerprint) throw new HttpError(409, 'The note changed. Compare its latest versions.');
    const next = { ...prior, held: (prior.held ?? []).filter(item => item !== key) };
    install(image, take === 'mac' ? repository.takeNotes(image, prior.base, [key]) : image, next);
    await sync();
  }

  return { status, ready, sync, resolveNote, timeZone: () => saved?.timeZone ?? '', close: async (backup = false) => {
    await running;
    if (backup) await backupPending(true);
  } };
}

class ReplicaReply extends Error {}
