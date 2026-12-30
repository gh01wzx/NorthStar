import { createHash, randomUUID } from 'node:crypto';
import { REPLICA_HASH, REPLICA_LIMIT, REPLICA_VERSION, ReplicaConflict, type ReplicaImage } from '../database/windows-replica.ts';
import { replicaHash } from '../database/replica-hash.ts';
import { BROWSER_CHUNK_BYTES, BROWSER_MAX_CHUNKS, BROWSER_WRITE_BYTES, UPGRADABLE_IMAGES, browserNotePath, changeConflict, parseBrowserHead,
  upgradeReplicaImage } from '../shared/browser-workspace.ts';
import type { BrowserChange, BrowserHead } from '../shared/browser-workspace.ts';
import { pruneSnapshots } from '../database/backup.ts';
import { SQLITE_CONSTRAINT, sqliteCode } from '../database/sqlite-codes.ts';
import { HttpError } from '../http/request.ts';
import type { WindowsReplicationStatus } from '../shared/devices.ts';
import { dispatchWorkspace } from './dispatch.ts';
import type { openWorkspaceStore } from './store.ts';
import type { createWindowsClient } from './windows-client.ts';

type Store = Awaited<ReturnType<typeof openWorkspaceStore>>;
const own = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const version = REPLICA_VERSION;
const idPattern = /^[a-f0-9-]{36}$/;

// A Windows PC that asked for news within this time counts as connected.
const ONLINE_MS = 20_000;
const ASK_MS = 45_000;
// How long Windows waits between two questions while nobody uses the Mac. Each one wakes a sleeping Mac.
export const REST_MS = 5 * 60_000;
type ReplicaRequest = 'use-mac' | 'send-windows';

export function createReplicaHost(store: Store, authority: string, timeZone: string, ownerAway: () => boolean = () => false) {
  const repository = store.replica();
  // What the owner asked one Windows PC to do from the Mac. A request lives only while the
  // Mac waits for it, so an old choice can never replace newer data later.
  const asks = new Map<string, { kind: ReplicaRequest; done(): void; fail(error: Error): void }>();
  const seen = new Map<string, number>();
  // The Windows PCs that were told to ask rarely.
  const resting = new Set<string>();
  function finish(device: string, kind: ReplicaRequest) {
    const ask = asks.get(device);
    if (ask?.kind !== kind) return;
    asks.delete(device);
    ask.done();
  }
  let snapshot: Promise<void> | undefined;
  function backUp() {
    return snapshot ??= store.replicaBackup('before-windows-sync').then(async () => {
      await pruneSnapshots(store.backupDirectory, 'before-windows-sync-', 30);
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
    seen(device: string) { seen.set(device, Date.now()); },
    online: (device: string) => Date.now() - (seen.get(device) ?? 0) < ONLINE_MS + (resting.has(device) ? REST_MS : 0),
    // The answer to a Windows PC that asks for news: what the owner wants from it, and whether it can ask rarely now.
    request(device: string): { request: ReplicaRequest | null; rest: boolean } {
      const request = asks.get(device)?.kind ?? null, rest = !request && ownerAway();
      if (rest) resting.add(device); else resting.delete(device);
      return { request, rest };
    },
    ask(device: string, kind: ReplicaRequest) {
      // A PC that asks rarely hears of this only when it asks again.
      const wait = ASK_MS + (resting.has(device) ? Math.max(0, (seen.get(device) ?? 0) + REST_MS - Date.now()) : 0);
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (asks.get(device) === ask) asks.delete(device);
          reject(new HttpError(504, 'Windows did not answer. Open NorthStar on Windows and try again.'));
        }, wait);
        timer.unref();
        const ask = {
          kind,
          done() { clearTimeout(timer); resolve(); },
          fail(error: Error) { clearTimeout(timer); reject(error); },
        };
        asks.get(device)?.fail(new HttpError(409, 'A newer sync request replaced this one.'));
        asks.set(device, ask);
      });
    },
    // Windows loaded the Mac copy. It counts only if Windows now has the current Mac data.
    // Whether a whole Windows copy with this id was used, for a Windows PC that lost the reply.
    received: (id: string) => repository.receipt(id) !== undefined,
    loaded(device: string, digest: unknown) {
      if (digest === head().digest) finish(device, 'use-mac');
    },
    cancel() {
      for (const ask of asks.values()) ask.fail(new HttpError(503, 'NorthStar is closing.'));
      asks.clear();
    },
    read(known: string) {
      const { image, revision: _revision, ...info } = head();
      if (info.digest === known) return info;
      if (Buffer.byteLength(JSON.stringify(image)) > REPLICA_LIMIT - 1024) throw new HttpError(413, 'The shared workspace is too large to sync.');
      return { ...info, image };
    },
    // A whole Windows copy, sent only when the owner chose it as the latest, on Windows or on the Mac.
    // It replaces the Mac records. Everyday changes come one by one, as commands.
    async push(value: unknown, authorize: () => void, device?: string) {
      store.checkAvailable();
      const input = own(value);
      const { id, expected } = input;
      if (input.version !== version) throw new HttpError(426, 'Update NorthStar on both computers.');
      if (input.authority !== authority) throw new HttpError(412, 'The Mac workspace changed.');
      if (input.replace !== true || typeof id !== 'string' || !idPattern.test(id) || typeof expected !== 'string' || !REPLICA_HASH.test(expected)) {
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
      const accepted = () => {
        if (device) finish(device, 'send-windows');
        return result;
      };
      if (received()) return accepted();
      if (head().digest !== expected) throw new HttpError(409, 'The Mac changed during sync. Try again.');
      // Replacing Mac records always starts from a fresh backup of them.
      await backUp();
      authorize();
      store.checkAvailable();
      if (received()) return accepted();
      const before = head();
      if (before.digest !== expected) throw new HttpError(409, 'The Mac changed during sync. Try again.');
      try { repository.update(before.image, image, () => repository.saveReceipt(id, fingerprint), true); }
      catch (error) {
        if (error instanceof ReplicaConflict || sqliteCode(error) === SQLITE_CONSTRAINT) {
          throw new HttpError(422, 'The Mac could not use the Windows copy. Its data was kept.');
        }
        throw error;
      }
      return accepted();
    },
  };
}

// What Windows keeps about the Mac copy it installed last. Its own changes are commands in the
// journal, sent in order and dropped once the Mac confirms them. `replay` marks an install whose
// waiting commands were not applied on top yet, in case NorthStar stopped in between. `older`
// marks changes an older NorthStar saved without commands: only the owner's choice of a copy can
// settle them. `push` is a whole copy sent to the Mac whose reply was not read.
type Saved = { version: number; authority: string; timeZone: string; digest: string; syncedAt: number;
  replay?: true; older?: true; push?: { id: string; authority: string; sent: string[] } };
// merge: the usual sync. mac: load the Mac copy. windows: send this copy to replace the Mac's.
type ReplicaSyncMode = 'merge' | 'mac' | 'windows';
type Reply = { status: number; body: unknown };
type HostReply = { authority: string; timeZone: string; digest: string; image?: ReplicaImage };
const turnedDown = [400, 404, 409, 412, 413];

export function createReplicaClient(store: Store, link: Awaited<ReturnType<typeof createWindowsClient>>, now: () => number = Date.now) {
  const repository = store.replica();
  const localImage = () => repository.image();
  let saved: Saved | undefined;
  let recovery = false;
  const set = (next: Saved) => { repository.save(next); saved = next; };
  const raw = repository.state();
  if (typeof raw === 'string') {
    try { saved = readSaved(own(JSON.parse(raw))); } catch { recovery = true; }
  }
  function readSaved(value: Record<string, unknown>): Saved {
    if (typeof value.authority !== 'string' || !REPLICA_HASH.test(value.authority) || typeof value.timeZone !== 'string'
      || !Number.isSafeInteger(value.version)) throw new Error('INVALID_REPLICA_STATE');
    new Intl.DateTimeFormat('en', { timeZone: value.timeZone });
    if (typeof value.digest === 'string') return value as unknown as Saved;
    // Saved by an older NorthStar, which merged whole copies. Changes it made since its last sync
    // have no commands, so they wait for the owner's choice.
    const older = Number(value.version);
    if (older !== version && !UPGRADABLE_IMAGES.includes(older)) throw new Error('INVALID_REPLICA_VERSION');
    const base = repository.parse(older === version ? value.base : upgradeReplicaImage(value.base as ReplicaImage, older));
    const next: Saved = { version, authority: value.authority, timeZone: value.timeZone, digest: replicaHash(base),
      syncedAt: Number(value.syncedAt) || 0, ...(value.pending || replicaHash(localImage()) !== replicaHash(base) ? { older: true } : {}) };
    set(next);
    return next;
  }
  let phase: WindowsReplicationStatus['phase'] = recovery ? 'error' : 'connecting';
  let running: Promise<void> | undefined;
  let backingUp: Promise<unknown> | undefined;
  let backupAt = -Infinity;
  let localVersion = 0, lastContact = 0;
  // Whether the Mac said, when it was asked last, that nobody uses it now.
  let resting = false, askedAt = 0;
  const held = () => repository.journal.entries().some(entry => entry.failure);

  // A change saved on Windows. It is applied to this copy and kept as a command for the Mac in the
  // same transaction, with the record IDs and the time it got here, so the Mac makes the same records.
  function record(path: string, input: unknown, make: () => Reply): Reply {
    const id = randomUUID(), at = now();
    return store.devices.commit(() => store.atCommand(id, at, () => {
      store.catchUp();
      const log = path === '/api/personal/log' && input && typeof input === 'object' ? input as Record<string, unknown> : undefined;
      // The Mac uses the points rate this copy used, so both give the same points.
      const rate = log && log.recordedRate === undefined ? store.personal.logRate(log.subject) : undefined;
      const before = localImage(), reply = make();
      if (reply.status < 200 || reply.status >= 300) return reply;
      const change: BrowserChange = { id, at, path, input: rate === undefined ? input : { ...log, recordedRate: rate },
        guards: repository.changes(before, localImage()) };
      if (Buffer.byteLength(JSON.stringify(change)) > BROWSER_WRITE_BYTES - 1024) {
        return { status: 413, body: { error: 'This change is too large to sync. Save it in smaller parts.' } };
      }
      repository.journal.add(change);
      return reply;
    }));
  }

  // Applies a waiting command again on top of a newly installed Mac copy. One that no longer fits
  // stays waiting without effect here: the Mac decides when it arrives.
  function replayOne(change: BrowserChange) {
    try {
      return store.devices.commit(() => store.atCommand(change.id, change.at, () => {
        store.catchUp();
        const before = localImage();
        const reply = dispatchWorkspace(store, 'POST', change.path, change.input, true, true) ?? { status: 404, body: {} };
        if (reply.status < 200 || reply.status >= 300) return reply;
        return changeConflict(change, repository.changes(before, localImage())) ? { status: 412, body: {} } : reply;
      })).status < 300;
    } catch { return false; }
  }
  function replay() {
    for (const { change, failure } of repository.journal.entries()) if (!failure) replayOne(change);
    const { replay: _replayed, ...next } = saved!;
    set(next);
    localVersion++;
  }
  if (saved?.replay) replay();

  // Puts a Mac copy in place, then applies the commands still waiting on top of it.
  function install(image: ReplicaImage, next: Saved, settle: () => void = () => {}) {
    repository.update(localImage(), image, () => { settle(); set({ ...next, replay: true }); });
    replay();
    phase = held() ? 'conflict' : 'connected';
  }

  let transfer: { head: BrowserHead; parts: Buffer[] } | undefined;
  async function download() {
    const head = await macHead();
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
  async function macHead() {
    const answer = await link.forward('/api/windows-replica/head', undefined, {});
    if (phaseFor(answer.status)) throw new ReplicaReply();
    return parseBrowserHead(answer.body);
  }
  // Reads the Mac copy. The Mac leaves the records out when they match `known`.
  async function readMac(known = '-'): Promise<HostReply | undefined> {
    const answer = await link.forward('/api/windows-replica/' + known, undefined, {});
    if (answer.status !== 413 && phaseFor(answer.status)) return undefined;
    const response = answer.status === 413 ? await download() : own(answer.body);
    if (response.version !== version) { phase = 'update'; return undefined; }
    const { authority, timeZone, digest } = response;
    if (typeof authority !== 'string' || !REPLICA_HASH.test(authority)
      || typeof timeZone !== 'string' || !timeZone || typeof digest !== 'string' || !REPLICA_HASH.test(digest)) {
      throw new Error('INVALID_REPLICA_REPLY');
    }
    new Intl.DateTimeFormat('en', { timeZone });
    if (response.image === undefined && digest === known) return { authority, timeZone, digest };
    const image = repository.parse(response.image);
    if (replicaHash(image) !== digest) throw new Error('INVALID_REPLICA_DIGEST');
    return { authority, timeZone, digest, image };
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
    const entries = repository.journal.entries();
    const turned = entries.flatMap(({ change, failure }) => failure
      ? [{ id: change.id, path: change.path, input: change.input, reason: failure.reason, ...(failure.current === undefined ? {} : { current: failure.current }) }] : []);
    return { phase, ready: !!saved, pending: recovery || !!saved?.older || entries.some(entry => !entry.failure),
      lastSync: Math.max(saved?.syncedAt ?? 0, lastContact), revision: localVersion + store.devices.revision(),
      timeZone: saved?.timeZone ?? '', ...(turned.length ? { held: turned.slice(0, 30) } : {}) };
  }

  // What the owner asked for on the Mac, if anything.
  async function requested(): Promise<ReplicaSyncMode> {
    resting = false;
    askedAt = Date.now();
    const answer = await link.forward('/api/windows-replica/request', undefined, {});
    const { request, rest } = own(answer.body);
    resting = answer.status === 200 && rest === true;
    return answer.status !== 200 ? 'merge' : request === 'use-mac' ? 'mac' : request === 'send-windows' ? 'windows' : 'merge';
  }

  // Loads the Mac copy in place of this one. This copy and its waiting changes are backed up first.
  async function useMac() {
    const reply = await readMac();
    if (!reply?.image) return;
    const before = replicaHash(localImage());
    if (saved || recovery) await store.replicaBackup('before-using-mac-copy');
    if (replicaHash(localImage()) !== before) throw new ReplicaConflict();
    install(reply.image, { version, authority: reply.authority, timeZone: reply.timeZone, digest: reply.digest, syncedAt: Date.now() },
      () => repository.journal.clear());
    recovery = false;
    // Tell the Mac, in case the owner chose the Mac copy there.
    await link.forward('/api/windows-replica/loaded', { digest: reply.digest }, {}).catch(() => undefined);
    // Keep the newest 30 of these backups, like the daily ones.
    await pruneSnapshots(store.backupDirectory, 'before-using-mac-copy-', 30).catch(() => undefined);
  }

  // Sends this copy to replace the Mac's. Publication records stay as the Mac has them. The owner
  // chose it, so it also goes to a Mac whose workspace changed since the last sync; the Mac backs
  // up what it replaces. Changes turned down earlier are not in this copy and stay for review.
  async function sendWindows() {
    if (!saved) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      const reply = await readMac();
      if (!reply?.image) return;
      const id = randomUUID(), image = repository.adopt(localImage(), reply.image);
      const sent = repository.journal.entries().flatMap(({ change, failure }) => failure ? [] : [change.id]);
      // Saved before sending, so a lost reply can be checked against the Mac's receipt.
      set({ ...saved, push: { id, authority: reply.authority, sent } });
      const value = { version, authority: reply.authority, id, expected: reply.digest, image, replace: true };
      const bytes = Buffer.from(JSON.stringify(value));
      const answer = bytes.length > REPLICA_LIMIT ? await upload(id, bytes) : await link.forward('/api/windows-replica', value, {});
      if (answer.status === 409) {
        // The Mac changed while the copy was on its way: read it again and resend.
        const { push: _push, ...next } = saved;
        set(next);
        continue;
      }
      if (phaseFor(answer.status)) throw new ReplicaReply();
      const response = own(answer.body);
      if (response.version !== version || response.authority !== reply.authority || response.digest !== replicaHash(image)) {
        throw new Error('INVALID_REPLICA_RECEIPT');
      }
      install(image, { version, authority: reply.authority, timeZone: reply.timeZone, digest: replicaHash(image), syncedAt: Date.now() },
        () => { for (const sentId of sent) repository.journal.remove(sentId); });
      return;
    }
    throw new HttpError(409, 'The Mac changed during sync. Try again.');
  }

  // The reply to a whole copy was lost. If the Mac has its receipt, the commands in it are done.
  async function settlePush(push: NonNullable<Saved['push']>) {
    const answer = await link.forward('/api/windows-replica/receipt/' + push.id, undefined, {});
    if (phaseFor(answer.status)) throw new ReplicaReply();
    const { push: _push, ...next } = saved!;
    if (own(answer.body).received !== true) { set(next); return; }
    inTransaction(() => {
      for (const id of push.sent) repository.journal.remove(id);
      set({ ...next, authority: push.authority, digest: '' });
    });
  }

  // The usual sync. The waiting commands go to the Mac in order; one it turns down is kept for
  // review and the rest go on. Then the Mac copy, which now has them, is installed, with what is
  // still waiting applied on top.
  async function merge() {
    if (saved?.older) { phase = 'choose'; return; }
    const waiting = saved ? repository.journal.entries().filter(entry => !entry.failure) : [];
    const sent: string[] = [];
    let turnedDownNow = false;
    if (saved && waiting.length) {
      const head = await macHead();
      if (head.version !== version) { phase = 'update'; return; }
      if (head.authority !== saved.authority) { phase = 'different'; return; }
      for (const { change } of waiting) {
        const answer = await link.forward('/api/windows-replica/change', { version, authority: saved.authority, change }, {});
        if (answer.status === 200) { sent.push(change.id); continue; }
        if (!turnedDown.includes(answer.status)) { phaseFor(answer.status); throw new ReplicaReply(); }
        if (answer.status === 412) {
          // The Mac also answers 412 when its workspace changed on the way: then nothing is turned down.
          const now = await macHead();
          if (now.version !== version) { phase = 'update'; return; }
          if (now.authority !== saved.authority) { phase = 'different'; return; }
        }
        const body = own(answer.body);
        repository.journal.hold(change.id, { reason: typeof body.error === 'string' ? body.error : 'The Mac could not use this change.',
          ...(body.current === undefined ? {} : { current: body.current }) });
        turnedDownNow = true;
      }
    }
    // Without news, only an unchanged Mac copy is left out of the reply.
    const known = saved?.digest && !sent.length && !turnedDownNow ? saved.digest : '-';
    const reply = await readMac(known);
    if (!reply) return;
    if (saved && reply.authority !== saved.authority) { phase = 'different'; return; }
    lastContact = Date.now();
    const next = { version, authority: reply.authority, timeZone: reply.timeZone, digest: reply.digest, syncedAt: Date.now() };
    if (reply.image) install(reply.image, next, () => { for (const id of sent) repository.journal.remove(id); });
    else {
      if (saved!.timeZone !== reply.timeZone) set({ ...saved!, timeZone: reply.timeZone });
      phase = held() ? 'conflict' : 'connected';
    }
  }

  function inTransaction(work: () => void) { store.devices.commit(() => { work(); return { status: 200, body: null }; }); }

  async function exchange(requestedMode: ReplicaSyncMode) {
    let mode = requestedMode;
    if (!link.status().configured || recovery && mode !== 'mac') return;
    resting = false;
    try {
      if (saved?.push) await settlePush(saved.push);
      if (mode === 'merge') mode = await requested();
      if (mode === 'mac') await useMac();
      else if (mode === 'windows') await sendWindows();
      else await merge();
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

  function phaseFor(code: number) {
    if (code === 200) return false;
    phase = code === 401 ? 'pair' : code === 404 || code === 426 ? 'update'
      : code === 412 ? 'different' : code === 422 ? 'conflict' : code === 503 ? 'offline' : 'error';
    return true;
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

  // Full syncs wait longer after a conflict, an error or a changed Mac workspace. Asking whether the
  // owner chose a copy on the Mac is small, so it keeps going and the Mac still sees this PC as
  // connected; the Mac waits only 45 seconds for an answer. While nobody uses the Mac, this is rare too.
  async function answer() {
    if (!link.status().configured || running || !['conflict', 'error', 'different', 'choose'].includes(phase)) return;
    if (resting && Date.now() - askedAt < REST_MS) return;
    let mode: ReplicaSyncMode;
    try { mode = await requested(); } catch { return; }
    if (mode !== 'merge') await sync(mode);
  }

  function sync(mode: ReplicaSyncMode = 'merge'): Promise<void> {
    if (running) {
      if (mode !== 'merge') return running.then(() => sync(mode));
      return running;
    }
    // One exchange at a time. Commands are saved before they are sent, and the Mac keeps a receipt
    // for each, so a lost reply never applies a change twice.
    const done = exchange(mode).finally(() => { running = undefined; });
    running = done;
    return done;
  }

  // The owner's answer to a change the Mac turned down: send it again, drop it for the Mac's
  // version, or, for a note, save this device's text over the Mac's.
  async function settle(input: unknown) {
    const { id, take, previous } = own(input);
    await running;
    const entry = repository.journal.entries().find(item => item.change.id === id);
    if (!entry?.failure || take !== 'retry' && take !== 'mac' && take !== 'local') throw new HttpError(409, 'This saved change has already been reviewed.');
    if (take === 'mac') repository.journal.remove(entry.change.id);
    else if (take === 'retry') {
      repository.journal.hold(entry.change.id, null);
      replayOne(entry.change);
    } else {
      if (!browserNotePath(entry.change.path) || typeof previous !== 'string' || previous !== entry.failure.current) {
        throw new HttpError(409, 'Compare both versions of the note again.');
      }
      const note = { ...own(entry.change.input), previous };
      const reply = record(entry.change.path, note, () => dispatchWorkspace(store, 'POST', entry.change.path, note, true) ?? { status: 404, body: {} });
      if (reply.status >= 300) throw new HttpError(409, 'The note changed again. Refresh it before choosing a version.');
      repository.journal.remove(entry.change.id);
    }
    localVersion++;
    await sync();
  }

  return { status, ready: () => !!saved, resting: () => resting, record, sync, answer, settle, timeZone: () => saved?.timeZone ?? '', close: async (backup = false) => {
    await running;
    if (backup) await backupPending(true);
  } };
}

class ReplicaReply extends Error {}
