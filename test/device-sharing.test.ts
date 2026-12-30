import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createSecureContext } from 'node:tls';
import { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { listenLocal, LocalHandler } from '../src/http/local-server.ts';
import type { DeviceSettings, DeviceStatus, WorkspaceTimer } from '../src/shared/devices.ts';
import type { Task, TaskView } from '../src/shared/tasks.ts';
import type { PersonalView } from '../src/shared/personal.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import type { ProjectSettings } from '../src/shared/project-settings.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openDatabase } from '../src/database/connection.ts';
import { createDeviceRepository, WriteBusy } from '../src/workspace/device-repository.ts';
import { createWindowsClient } from '../src/workspace/windows-client.ts';
import { pairingCommitment, pairingSecret } from '../src/workspace/windows-pair.ts';
import { DEVICE_COOKIE, type WindowsReplicationStatus } from '../src/shared/devices.ts';
import { HttpError } from '../src/http/request.ts';
import { snapshotsNamed } from '../src/database/backup.ts';
import { createReplicaRepository } from '../src/database/windows-replica.ts';

const address = '192.168.232.10', port = 42871;
const origin = 'https://' + address + ':' + port, today = '2026-12-05';
const browserHost = 'focus.example.com', browserOrigin = `https://${browserHost}:${port}`;
const firstNetwork = { name: 'en0', address, netmask: '255.255.255.0' };
const publicCertificate = Buffer.from('Public certificate for dispatcher tests');
const operation = () => Date.now() + '.' + randomUUID();
const post = (value: unknown, from: string) => ({
  method: 'POST', headers: { Origin: from, 'Content-Type': 'application/json' }, body: JSON.stringify(value),
});
const json = async <T>(response: Response | Promise<Response>) => await (await response).json() as T;

// Run the real dispatcher, database and access checks with in-process HTTP messages.
function simulatedTransport() {
  const handlers = new Map<string, LocalHandler>();
  const listen: typeof listenLocal = async (handler, dispose, cancel, ports, binding) => {
    const address = binding ? 'https://' + binding.address + ':' + ports?.[0] : 'http://127.0.0.1:' + (ports?.[0] ?? 20000);
    assert.ok(!handlers.has(address));
    handlers.set(address, handler);
    return { origin: address, async close() { handlers.delete(address); await cancel?.(); dispose(); } };
  };
  async function send(url: string, init: RequestInit = {}, socket?: { remoteAddress?: string; encrypted?: boolean; localAddress?: string; servername?: string | false }) {
    const path = new URL(url);
    const upstream = path.origin === browserOrigin ? `https://${socket?.localAddress ?? address}:${port}` : path.origin;
    const handler = handlers.get(upstream);
    if (!handler) throw new Error('Listener is closed');
    const headers = new Headers(init.headers);
    if (!headers.has('host')) headers.set('Host', path.host);
    const raw = Object.assign(Readable.from(init.body ? [Buffer.from(String(init.body))] : []), {
      url: path.pathname + path.search, method: init.method ?? 'GET', headers: Object.fromEntries(headers),
      socket: path.protocol === 'https:' ? { remoteAddress: '192.168.232.45', encrypted: true,
        localAddress: new URL(upstream).hostname, servername: path.origin === browserOrigin ? browserHost : false, ...socket }
        : { remoteAddress: '127.0.0.1', ...socket },
    });
    const responseHeaders = new Headers();
    let status = 200, body: string | undefined;
    const reply = {
      req: raw, destroyed: false, writableEnded: false, headersSent: false,
      setHeader(name: string, value: string) { responseHeaders.set(name, value); },
      writeHead(code: number, head: Record<string, string>) {
        status = code;
        for (const [name, value] of Object.entries(head)) responseHeaders.set(name, value);
        this.headersSent = true;
      },
      end(value?: string) { body = value; this.writableEnded = true; },
    };
    await handler(raw as unknown as IncomingMessage, reply as unknown as ServerResponse, upstream);
    return new Response(body, { status, headers: responseHeaders });
  }
  return { listen, send };
}

async function fixture(context: { after(fn: () => Promise<void>): void }, trustedBrowser = true) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-device-test-'));
  const { listen, send } = simulatedTransport();
  const dataDirectory = join(root, 'data');
  let now = new Date(today + 'T12:00:00');
  let networks = [firstNetwork], away = false;
  const options = { dataDirectory, profileDirectory: root, clock: () => now, ownerAway: () => away, deviceSharing: {
    port, networks: () => networks,
    certificate: async () => ({ key: Buffer.from('Test key'), cert: Buffer.from('Test leaf'),
      publicCertificate, fingerprint: 'Test fingerprint' }),
    browserAddress: () => trustedBrowser ? { hostname: browserHost, tls: createSecureContext() } : undefined,
  }, listen };
  let app = await startWorkspaceServer(options);
  context.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const local = (path: string, value?: unknown) => send(app.origin + path, value === undefined ? {} : post(value, app.origin));
  const remote = (path: string, cookie = '', input?: unknown, headers: Record<string, string> = {}) => {
    const request = input === undefined ? { headers: {} } : post(input, origin);
    return send(origin + path, { ...request, headers: { ...request.headers, ...(cookie ? { Cookie: cookie } : {}), ...headers } });
  };
  async function enable() {
    const response = await local('/api/device-settings', { address, enabled: true });
    assert.equal(response.status, 200);
    assert.equal((await json<DeviceSettings>(response)).enabled, true);
  }
  async function pair(name: string) {
    const { link } = await json<{ link: string }>(local('/api/device-settings/browser-link', {}));
    assert.equal(new URL(link).origin, browserOrigin);
    const input = { secret: new URLSearchParams(new URL(link).hash.slice(1)).get('pair'), name };
    const response = await send(browserOrigin + '/api/device-browser-pair', post(input, browserOrigin));
    assert.equal(response.status, 200);
    const header = response.headers.get('Set-Cookie');
    assert.match(header ?? '', /__Host-focusflow-device=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    assert.equal((await send(browserOrigin + '/api/device-browser-pair', post(input, browserOrigin))).status, 403);
    return header!.split(';')[0]!;
  }
  const epoch = async (cookie: string) => (await json<DeviceStatus>(remote('/api/device-status', cookie))).epoch;
  const submit = (cookie: string, version: string, path: string, input: unknown, id = operation()) =>
    remote(path, cookie, input, { 'X-FocusFlow-Epoch': version, 'X-FocusFlow-Operation': id });
  return { root, dataDirectory, local, remote, send, enable, pair, epoch, submit,
    setNetworks: (next: typeof networks) => { networks = next; },
    setTime: (next: Date) => { now = next; },
    setAway: (next: boolean) => { away = next; },
    restart: async (before?: () => Promise<void>) => { await app.close(); await before?.(); app = await startWorkspaceServer(options); } };
}

test('sharing starts closed, checks TLS, local subnet and origin, and revokes one device', async context => {
  const f = await fixture(context);
  await assert.rejects(f.send(origin + '/api/tasks'));
  assert.match(await (await f.local('/')).text(), /data-device-host="true"/);
  assert.equal((await f.local('/api/device-settings', { address: '0.0.0.0', enabled: true })).status, 400);
  assert.equal((await f.local('/api/device-settings', { address: '192.168.232.99', enabled: true })).status, 400);
  await f.enable();
  assert.equal((await f.send(origin + '/api/device-session')).status, 200);
  assert.doesNotMatch(await (await f.send(browserOrigin + '/')).text(), /data-device-host/);
  assert.equal((await f.send(origin + '/api/device-session', {}, { encrypted: false })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { remoteAddress: '192.168.233.45' })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { remoteAddress: '203.0.113.4' })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { localAddress: '127.0.0.1' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { 'X-Forwarded-For': '192.168.232.45' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { Host: 'outside.example' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { Origin: 'https://outside.example' })).status, 403);
  assert.equal((await f.remote('/api/tasks')).status, 401);
  assert.equal((await f.send(browserOrigin + '/api/device-session', {}, { servername: 'wrong.example.com' })).status, 403);
  assert.equal((await f.send(browserOrigin + '/api/device-session', {}, { remoteAddress: '203.0.113.4' })).status, 403);
  assert.equal((await f.send(browserOrigin + '/api/windows-pair/certificate')).status, 403);
  const { link } = await json<{ link: string }>(f.local('/api/device-settings/browser-link', {}));
  const input = { secret: new URLSearchParams(new URL(link).hash.slice(1)).get('pair'), name: 'Tests' };
  assert.equal((await f.remote('/api/device-browser-pair', '', input)).status, 403);
  assert.equal((await f.send(browserOrigin + '/api/device-browser-pair', post(input, 'https://outside.example'))).status, 403);
  assert.equal((await f.send(browserOrigin + '/api/device-browser-pair', post({ ...input, secret: 'invalid' }, browserOrigin))).status, 403);
  assert.equal((await f.send(browserOrigin + '/api/device-session')).headers.get('Referrer-Policy'), 'no-referrer');
  const phone = await f.pair('Phone'), tablet = await f.pair('Tablet');
  for (const path of ['/api/care', '/api/device-settings', '/api/notes/paste', '/api/ai-folder', '/api/reminders']) {
    assert.equal((await f.remote(path, phone)).status, 403, path);
  }
  for (const path of ['/api/tasks/backup', '/api/project-actions/check', '/api/notes/paste', '/api/runtime/ready']) {
    assert.equal((await f.remote(path, tablet, {})).status, 403, path);
  }
  assert.equal((await f.remote('/api/tasks', phone, {}, { Origin: 'https://outside.example' })).status, 403);
  assert.equal((await f.remote('/api/tasks', phone, {})).status, 400);
  assert.equal((await f.remote('/api/device-settings/certificate', tablet, { target: 'windows' })).status, 403);
  assert.equal((await f.local('/api/device-settings/certificate', { target: 'apple' })).status, 404);
  const state = await json<DeviceSettings>(f.local('/api/device-settings'));
  assert.equal(state.devices.length, 2);
  const saved = await readFile(join(f.root, 'devices.json'), 'utf8');
  assert.ok(!saved.includes(phone.split('=')[1]!));
  assert.equal((await f.local('/api/device-settings/revoke', { id: state.devices[0]!.id })).status, 200);
  assert.equal((await f.remote('/api/tasks', phone)).status, 401);
  assert.equal((await f.remote('/api/tasks', tablet)).status, 200);
  await f.restart();
  assert.equal((await f.remote('/api/tasks', tablet)).status, 200);
  assert.equal((await f.remote('/api/tasks', phone)).status, 401);
  assert.equal((await f.local('/api/device-settings', { enabled: false })).status, 200);
  await assert.rejects(f.send(origin + '/api/tasks'));
});

test('a shared write rolls back on failure, waits for the database lock, and can replay its receipt', async context => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-device-write-'));
  const path = join(root, 'tracker.db');
  const db = await openDatabase(path), other = new DatabaseSync(path);
  context.after(async () => { other.close(); db.close(); await rm(root, { recursive: true, force: true }); });
  db.exec('CREATE TABLE test_values (value TEXT); PRAGMA busy_timeout=0;');
  const add = db.prepare('INSERT INTO test_values VALUES (?)');
  const values = db.prepare('SELECT value FROM test_values');
  const repository = createDeviceRepository(db);
  const id = operation();
  const write = (handler: () => { status: number; body: unknown }, fresh = true) => repository.write('phone', id, '/api/tasks', {}, fresh, handler);
  assert.deepEqual(write(() => {
    add.run('part of a failed write');
    return { status: 409, body: { error: 'Conflict' } };
  }), { status: 409, body: { error: 'Conflict' } });
  assert.deepEqual(values.all(), []);
  assert.equal(repository.received('phone', id), false);
  assert.throws(() => repository.commit(() => {
    add.run('part of a desktop write');
    throw new Error('Failed');
  }), /Failed/);
  assert.deepEqual(values.all(), []);
  other.exec('BEGIN IMMEDIATE');
  try { assert.throws(() => write(() => assert.fail('Must not start writes while locked')), WriteBusy); }
  finally { other.exec('ROLLBACK'); }
  const success = write(() => { add.run('saved once'); return { status: 201, body: { saved: true } }; });
  assert.deepEqual(write(() => assert.fail('Must not repeat a saved write'), false), success);
  assert.deepEqual(values.all().map(row => row.value), ['saved once']);
});

test('one Apple link starts local HTTPS and gives the browser no Windows sync access', async context => {
  const f = await fixture(context, false);
  const { link } = await json<{ link: string }>(f.local('/api/device-settings/browser-link', {}));
  assert.equal(new URL(link).origin, origin);
  assert.equal((await json<DeviceSettings>(f.local('/api/device-settings'))).browserNeedsTrust, true);
  assert.match(await (await f.send(origin + '/')).text(), /data-browser-address="true"/);
  const secret = new URLSearchParams(new URL(link).hash.slice(1)).get('pair');
  const response = await f.remote('/api/device-browser-pair', '', { name: 'iPad', secret });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await f.remote('/api/tasks', cookie)).status, 200);
  assert.equal((await f.remote('/api/windows-replica/-', cookie)).status, 401);
  assert.equal((await f.remote('/api/windows-replica', cookie, {})).status, 401);
});

async function windowsFixture(context: { after(fn: () => Promise<void>): void }) {
  const f = await fixture(context);
  const { listen, send } = simulatedTransport();
  const windows = await mkdtemp(join(tmpdir(), 'focusflow-windows-copy-'));
  const dataDirectory = join(windows, 'data');
  let configured = false, online = true, disconnected = false, loseReply = false;
  let cookie = '', asked = 0;
  const client: Awaited<ReturnType<typeof createWindowsClient>> = {
    status: () => ({ configured, disconnected, address: configured ? address : '' }),
    async pair(action) {
      if (action === 'confirm') configured = true;
      if (action === 'disconnect') { configured = false; disconnected = true; }
      return this.status();
    },
    async forward(path, value) {
      if (path === '/api/windows-replica/request') asked++;
      if (!online) throw new HttpError(503, 'Offline test Mac');
      const reply = await f.remote(path, cookie, value);
      if (loseReply && (path === '/api/windows-replica' || path === '/api/windows-replica/change') && reply.ok) {
        loseReply = false;
        throw new HttpError(503, 'Dropped successful reply');
      }
      return { status: reply.status, body: await reply.json() as unknown };
    },
    stop() {},
  };
  let now = new Date(today + 'T12:00:00');
  const options = { dataDirectory, clock: () => now, profileDirectory: windows, listen, windowsClient: client };
  let app = await startWorkspaceServer(options);
  context.after(async () => { await app.close(); await rm(windows, { recursive: true, force: true }); });
  const local = (path: string, input?: unknown) => send(app.origin + path, input === undefined ? {} : post(input, app.origin));

  async function pair() {
    assert.equal((await f.local('/api/windows-pair/open', { address })).status, 200);
    const nonce = pairingSecret();
    const { id } = await json<{ id: string }>(f.remote('/api/windows-pair/start', '', {
      name: 'Windows', commitment: pairingCommitment(nonce),
    }));
    assert.equal((await f.remote('/api/windows-pair/show', '', { id, nonce })).status, 200);
    assert.equal((await f.local('/api/windows-pair/allow', {})).status, 200);
    const { token } = await json<{ token: string }>(f.remote('/api/windows-pair/claim', '', { id, nonce }));
    cookie = DEVICE_COOKIE + '=' + token;
    assert.equal((await local('/api/windows-link/confirm', {})).status, 200);
    return sync();
  }
  const sync = () => json<WindowsReplicationStatus>(local('/api/windows-link/sync', {}));
  async function add(target: typeof local, title: string) {
    const result = await target('/api/tasks', { title, frequency: 'none', plannedDate: today });
    assert.equal(result.status, 201, await result.clone().text());
    return (await json<{ task: Task }>(result)).task;
  }
  return { f, local, pair, sync, add, windows,
    goOffline: () => { online = false; },
    goOnline: () => { online = true; },
    dropNextReply: () => { loseReply = true; },
    asked: () => asked,
    setTime: (value: Date) => { now = value; },
    restart: async (before?: () => void) => { await app.close(); before?.(); app = await startWorkspaceServer(options); },
  };
}

test('Windows seeds a separate copy, survives an offline restart and retries a committed habit log once', async context => {
  const w = await windowsFixture(context);
  await w.add(w.local, 'Previous Windows workspace');
  await w.add(w.f.local, 'Original Mac task');
  const habitResponse = await w.f.local('/api/recurrences', {
    title: 'Reading', plannedDate: today, frequency: 'daily', category: 'habit', unit: 'minutes', mode: 'minutes',
    plan: { target: 5, rate: 100 },
  });
  assert.equal(habitResponse.status, 201, await habitResponse.clone().text());
  const habit = (await json<{ view: TaskView }>(habitResponse)).view.due.find(task => task.title === 'Reading')!;
  assert.equal((await w.pair()).phase, 'connected');
  assert.deepEqual((await json<TaskView>(w.local('/api/tasks'))).due.map(task => task.title).sort(), ['Original Mac task', 'Reading']);
  w.goOffline();
  assert.equal((await w.sync()).phase, 'offline');
  const request = { id: randomUUID(), day: today, subject: habit.id, minutes: 20, unit: 'minutes' };
  assert.equal((await w.local('/api/personal/log', request)).status, 200);
  await w.restart();
  const offline = await w.sync();
  assert.equal(offline.ready, true);
  assert.equal(offline.pending, true);
  assert.equal(offline.phase, 'offline');
  assert.equal((await json<PersonalView>(w.local('/api/personal'))).entries.find(entry => entry.id === request.id)?.minutes, 20);
  assert.equal((await json<PersonalView>(w.f.local('/api/personal'))).entries.length, 0);

  w.goOnline();
  w.dropNextReply();
  assert.equal((await w.sync()).phase, 'offline');
  assert.equal((await json<PersonalView>(w.f.local('/api/personal'))).entries.filter(entry => entry.id === request.id).length, 1);
  w.goOffline();
  await w.restart();
  assert.equal((await w.sync()).phase, 'offline');
  await w.add(w.local, 'Saved after the lost reply');
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
  assert.equal((await w.sync()).pending, false);
  assert.equal((await json<PersonalView>(w.f.local('/api/personal'))).entries.filter(entry => entry.id === request.id).length, 1);
  assert.ok((await json<TaskView>(w.f.local('/api/tasks'))).due.some(task => task.title === 'Saved after the lost reply'));
  const original = new DatabaseSync(join(w.windows, 'data', 'tracker.db'), { readOnly: true });
  try { assert.deepEqual(original.prepare('SELECT title FROM tasks').all().map(row => row.title), ['Previous Windows workspace']); }
  finally { original.close(); }
});

test('Windows sends independent tasks and keeps a note the Mac also changed for review', async context => {
  const w = await windowsFixture(context);
  const original = await w.add(w.f.local, 'Original');
  assert.equal((await w.pair()).phase, 'connected');
  w.goOffline();
  await w.add(w.local, 'Windows task');
  await w.add(w.f.local, 'Mac task');
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
  const names = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).due.map(task => task.title).sort();
  assert.deepEqual(await names(w.local), ['Mac task', 'Original', 'Windows task']);
  assert.deepEqual(await names(w.f.local), await names(w.local));

  const note = '/api/tasks/' + original.id + '/note';
  const noteOf = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).notes[original.id];
  w.goOffline();
  assert.equal((await w.local(note, { text: 'Windows note', previous: '' })).status, 200);
  assert.equal((await w.f.local(note, { text: 'Mac note', previous: '' })).status, 200);
  await w.add(w.local, 'Independent while the note is disputed');
  w.goOnline();
  const disputed = await w.sync();
  assert.equal(disputed.phase, 'conflict');
  assert.equal(disputed.pending, false);
  const held = disputed.held?.[0];
  assert.equal(disputed.held?.length, 1);
  assert.equal((held!.input as { text: string }).text, 'Windows note');
  assert.equal(held!.current, 'Mac note');
  // Windows shows the Mac copy; its own note waits in the review.
  assert.equal(await noteOf(w.local), 'Mac note');
  assert.ok((await names(w.f.local)).includes('Independent while the note is disputed'));

  assert.equal((await w.local('/api/windows-link/review-change', { id: held!.id, take: 'local', previous: 'Old text' })).status, 409);
  const settled = await json<WindowsReplicationStatus>(w.local('/api/windows-link/review-change', { id: held!.id, take: 'local', previous: 'Mac note' }));
  assert.equal(settled.phase, 'connected');
  assert.equal(settled.held, undefined);
  assert.equal(await noteOf(w.f.local), 'Windows note');
  assert.equal(await noteOf(w.local), 'Windows note');
});

test('offline project changes keep one trail and leave the Mac repository path private', async context => {
  const w = await windowsFixture(context);
  const { view } = await json<{ view: ProjectView }>(w.f.local('/api/projects', { title: 'Shared project', description: '' }));
  const project = view.selectedProjectId!;
  const settings = '/api/projects/' + project + '/settings';
  const sourcePath = join(w.f.root, 'private-project-folder');
  assert.equal((await w.f.local(settings, { revision: 0, requirements: '', decisions: '', references: '', sourcePath })).status, 200);
  assert.equal((await w.pair()).phase, 'connected');
  const initial = await json<ProjectSettings>(w.local(settings));
  assert.equal(initial.sourcePath, '');
  w.goOffline();
  assert.equal((await w.local(settings, { ...initial, requirements: 'Windows background', sourcePath: '' })).status, 200);
  assert.equal((await w.local('/api/milestones', { projectId: project, title: 'Offline stage', description: '' })).status, 201);
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
  const mac = await json<ProjectSettings>(w.f.local(settings));
  assert.equal(mac.sourcePath, sourcePath);
  assert.equal(mac.requirements, 'Windows background');
  const trail = await json<{ subject: string; change: string }[]>(w.f.local('/api/projects/' + project + '/trail'));
  assert.equal(trail.filter(entry => entry.subject === 'stage' && entry.change === 'add').length, 1);
});

test('a project deleted on Windows goes on the Mac too, unless the Mac worked on it meanwhile', async context => {
  const w = await windowsFixture(context);
  const add = async (target: typeof w.local, title: string) => (await json<{ view: ProjectView }>(target('/api/projects', { title, description: '' }))).view.selectedProjectId!;
  const names = async (target: typeof w.local) => (await json<ProjectView>(target('/api/projects'))).projects.map(project => project.title).sort();
  const experiment = await add(w.f.local, 'Experiment'), going = await add(w.f.local, 'Going on');
  assert.equal((await w.f.local('/api/milestones', { projectId: experiment, title: 'A stage', description: '' })).status, 201);
  assert.equal((await w.pair()).phase, 'connected');
  w.goOffline();
  // One that Windows made and dropped again while it was away leaves nothing on the Mac.
  const short = await add(w.local, 'Short');
  assert.equal((await w.local('/api/milestones', { projectId: short, title: 'A stage', description: '' })).status, 201);
  for (const id of [short, experiment, going]) assert.equal((await w.local('/api/projects/' + id + '/delete', { confirm: true })).status, 200);
  assert.deepEqual(await names(w.local), []);
  assert.equal((await w.f.local('/api/milestones', { projectId: going, title: 'Work on the Mac', description: '' })).status, 201);
  w.goOnline();
  const status = await w.sync();
  assert.deepEqual(await names(w.f.local), ['Going on']);
  assert.deepEqual(status.held?.map(item => item.path), ['/api/projects/' + going + '/delete'], 'The owner decides about it.');
  assert.equal((await w.f.local('/api/projects/' + experiment + '/trail')).status, 404);
  const phone = await w.f.pair('Phone');
  assert.equal((await w.f.submit(phone, await w.f.epoch(phone), '/api/projects/' + going + '/delete', { confirm: true })).status, 200);
  assert.deepEqual(await names(w.f.local), []);
});

test('a star on a repeating task reaches the Mac from Windows', async context => {
  const w = await windowsFixture(context);
  const today = (await json<TaskView>(w.f.local('/api/tasks'))).today;
  assert.equal((await w.f.local('/api/recurrences', { title: 'Lift', plannedDate: today, frequency: 'daily', category: 'task', mode: 'minutes', unit: 'count', plan: { rate: 10, target: 3 } })).status, 201);
  assert.equal((await w.pair()).phase, 'connected');
  const { due } = await json<TaskView>(w.local('/api/tasks'));
  assert.equal((await w.local('/api/focus', { day: today, taskIds: [due[0]!.id] })).status, 200);
  const status = await w.sync();
  assert.deepEqual([status.phase, status.held?.length ?? 0], ['connected', 0]);
  assert.deepEqual((await json<TaskView>(w.f.local('/api/tasks'))).focus.today, [due[0]!.id]);
});

test('Today keeps one order on both computers, and the later one counts', async context => {
  const w = await windowsFixture(context);
  const tasks: Task[] = [];
  for (const title of ['One', 'Two', 'Three']) tasks.push(await w.add(w.f.local, title));
  const names = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).due.map(task => task.title);
  const order = (target: typeof w.local, places: number[]) => target('/api/tasks/order', { subjects: places.map(index => tasks[index]!.id) });
  assert.equal((await w.pair()).phase, 'connected');
  assert.equal((await order(w.f.local, [2, 0, 1])).status, 200);
  await w.sync();
  assert.deepEqual(await names(w.local), ['Three', 'One', 'Two']);
  w.goOffline();
  assert.equal((await order(w.local, [1, 2, 0])).status, 200);
  assert.equal((await order(w.f.local, [0, 1, 2])).status, 200);
  assert.equal((await w.f.local('/api/tasks/' + tasks[2]!.id + '/resolve', { status: 'completed' })).status, 200);
  w.goOnline();
  const status = await w.sync();
  assert.deepEqual([status.phase, status.held?.length ?? 0], ['connected', 0], 'An order is never up for review.');
  assert.deepEqual(await names(w.f.local), ['Two', 'One']);
  assert.deepEqual(await names(w.local), ['Two', 'One']);
});

test('Windows keeps its unsynced copy when a replacement Mac database is paired', async context => {
  const w = await windowsFixture(context);
  await w.add(w.f.local, 'First Mac database');
  assert.equal((await w.pair()).phase, 'connected');
  w.goOffline();
  await w.add(w.local, 'Unsent Windows task');
  await w.f.restart(async () => {
    await rename(join(w.f.dataDirectory, 'tracker.db'), join(w.f.root, 'first.db'));
  });
  await w.add(w.f.local, 'Replacement Mac database');
  w.goOnline();
  assert.equal((await w.pair()).phase, 'different');
  assert.deepEqual((await json<TaskView>(w.local('/api/tasks'))).due.map(task => task.title).sort(),
    ['First Mac database', 'Unsent Windows task']);
  assert.deepEqual((await json<TaskView>(w.f.local('/api/tasks'))).due.map(task => task.title), ['Replacement Mac database']);
});

// After the Mac workspace changed, an ordinary sync never mixes the two. The owner's choice of a copy still works.
async function changedMac(context: { after(fn: () => Promise<void>): void }) {
  const w = await windowsFixture(context);
  await w.add(w.f.local, 'First Mac database');
  assert.equal((await w.pair()).phase, 'connected');
  await w.add(w.local, 'Unsent Windows task');
  w.goOffline();
  assert.equal((await w.sync()).pending, true);
  await w.f.restart(async () => {
    await rename(join(w.f.dataDirectory, 'tracker.db'), join(w.f.root, 'first.db'));
  });
  await w.add(w.f.local, 'Replacement Mac database');
  w.goOnline();
  assert.equal((await w.pair()).phase, 'different');
  const titles = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).due.map(task => task.title).sort();
  return { w, titles };
}

test('after the Mac workspace changed, choosing this Windows PC sends its copy to the Mac', async context => {
  const { w, titles } = await changedMac(context);
  const synced = await json<WindowsReplicationStatus>(w.local('/api/windows-link/use-windows', { confirm: true }));
  assert.equal(synced.phase, 'connected');
  assert.equal(synced.pending, false);
  assert.deepEqual(await titles(w.f.local), ['First Mac database', 'Unsent Windows task']);
  assert.deepEqual(await titles(w.local), await titles(w.f.local));
  assert.ok((await snapshotsNamed(join(w.f.dataDirectory, 'backups'), 'before-windows-sync-')).length);
  // Both now sync as usual.
  await w.add(w.local, 'After the choice');
  assert.equal((await w.sync()).phase, 'connected');
  assert.ok((await titles(w.f.local)).includes('After the choice'));
});

test('after the Mac workspace changed, a chosen Windows copy whose reply was lost is finished once', async context => {
  const { w, titles } = await changedMac(context);
  w.dropNextReply();
  assert.equal((await w.local('/api/windows-link/use-windows', { confirm: true })).status, 200);
  assert.deepEqual(await titles(w.f.local), ['First Mac database', 'Unsent Windows task']);
  const finished = await w.sync();
  assert.equal(finished.phase, 'connected');
  assert.equal(finished.pending, false);
  assert.deepEqual(await titles(w.local), ['First Mac database', 'Unsent Windows task']);
  assert.deepEqual(await titles(w.f.local), ['First Mac database', 'Unsent Windows task']);
});

test('after the Mac workspace changed, the Mac can still take the Windows copy', async context => {
  const { w, titles } = await changedMac(context);
  const device = (await json<DeviceSettings>(w.f.local('/api/device-settings'))).devices.find(item => item.kind === 'windows')!;
  assert.equal(device.online, true);
  const taking = w.f.local('/api/device-settings/latest', { source: device.id });
  assert.equal((await w.sync()).phase, 'connected');
  assert.deepEqual(await json<{ synced: string[] }>(taking), { synced: [device.name] });
  assert.deepEqual(await titles(w.f.local), ['First Mac database', 'Unsent Windows task']);
  assert.equal((await w.sync()).pending, false);
});

test('after the Mac workspace changed, the Mac can send its copy to Windows', async context => {
  const { w, titles } = await changedMac(context);
  const sending = w.f.local('/api/device-settings/latest', { source: 'mac' });
  assert.equal((await w.sync()).phase, 'connected');
  assert.equal((await sending).status, 200);
  assert.deepEqual(await titles(w.local), ['Replacement Mac database']);
  assert.ok((await snapshotsNamed(join(w.windows, 'mac-replica', 'backups'), 'before-using-mac-copy')).length);
});

// Lets this many seconds go by on the mocked clock and counts how often Windows asked the Mac.
function countAsks(context: TestContext, w: { asked(): number }) {
  return async (seconds: number) => {
    const before = w.asked();
    for (let second = 0; second < seconds; second++) {
      context.mock.timers.tick(1000);
      for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve));
    }
    return w.asked() - before;
  };
}

test('while nobody uses the Mac, Windows asks it rarely but still sends its changes at once', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date(today + 'T12:00:00') });
  const w = await windowsFixture(context);
  const asks = countAsks(context, w);
  const device = async () => (await json<DeviceSettings>(w.f.local('/api/device-settings'))).devices.find(item => item.kind === 'windows')!;
  assert.equal((await w.pair()).phase, 'connected');
  const busy = await asks(60);
  assert.ok(busy >= 9 && busy <= 13, 'Windows asked ' + busy + ' times in a minute.');

  w.f.setAway(true);
  await asks(10);
  const quiet = await asks(1200);
  assert.ok(quiet >= 3 && quiet <= 5, 'Windows asked ' + quiet + ' times in 20 minutes.');
  assert.equal((await device()).online, true);

  // A change saved on Windows does not wait.
  await w.add(w.local, 'Saved while nobody uses the Mac');
  assert.equal(await asks(2), 1);
  assert.ok((await json<TaskView>(w.f.local('/api/tasks'))).due.some(task => task.title === 'Saved while nobody uses the Mac'));

  // The owner is back at the Mac. Its request waits for the next question, which can be minutes away.
  w.f.setAway(false);
  await w.add(w.f.local, 'Saved on the Mac');
  const sending = w.f.local('/api/device-settings/latest', { source: 'mac' });
  await asks(310);
  assert.equal((await sending).status, 200);
  assert.ok((await json<TaskView>(w.local('/api/tasks'))).due.some(task => task.title === 'Saved on the Mac'));
  assert.ok(await asks(60) >= 9);

  // A Mac that cannot be reached is tried again within a minute, as before.
  w.f.setAway(true);
  await asks(10);
  w.goOffline();
  await asks(300);
  assert.ok(await asks(300) >= 4);
});

test('Windows also asks rarely while a changed Mac workspace waits for the owner', async context => {
  context.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: new Date(today + 'T12:00:00') });
  const { w } = await changedMac(context);
  assert.equal((await w.sync()).phase, 'different');
  const asks = countAsks(context, w);
  assert.ok(await asks(60) >= 11);
  w.f.setAway(true);
  await asks(65);
  const quiet = await asks(1200);
  assert.ok(quiet >= 3 && quiet <= 9, 'Windows asked ' + quiet + ' times in 20 minutes.');
});

test('Windows disconnect keeps old local data on disk without falling back to it', async context => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-device-windows-'));
  const dataDirectory = join(root, 'data');
  const { listen, send } = simulatedTransport();
  let saved: unknown;
  const client = await createWindowsClient({ exists: () => false, load: async () => saved, save: async value => { saved = value; } });
  const app = await startWorkspaceServer({ dataDirectory, listen, windowsClient: client });
  context.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const local = (path: string, input?: unknown) => send(app.origin + path, input === undefined ? {} : post(input, app.origin));
  const { today } = await json<DeviceStatus>(local('/api/device-status'));
  assert.equal((await local('/api/tasks', { title: 'Windows fixture', plannedDate: today, frequency: 'none' })).status, 201);
  assert.equal((await local('/api/windows-link/disconnect', {})).status, 200);
  assert.equal((await local('/api/tasks')).status, 401);
  assert.equal((await local('/api/windows-link')).status, 200);
  await app.close();
  const standalone = await startWorkspaceServer({ dataDirectory, listen });
  try { assert.deepEqual((await json<TaskView>(send(standalone.origin + '/api/tasks'))).due.map(task => task.title), ['Windows fixture']); }
  finally { await standalone.close(); }
});

test('four callers share tasks, results, points and one timer across lost replies', async context => {
  const f = await fixture(context);
  await f.enable();
  const phone = await f.pair('Phone'), tablet = await f.pair('Tablet'), windows = await f.pair('Windows');
  const epoch = await f.epoch(phone), id = operation();
  const draft = { title: 'Shared task', plannedDate: today, frequency: 'none' };
  const first = await f.submit(phone, epoch, '/api/tasks', draft, id);
  assert.equal(first.status, 201);
  const task = (await json<{ task: Task }>(first)).task;
  const repeated = await f.submit(phone, epoch, '/api/tasks', draft, id);
  assert.equal((await json<{ task: Task }>(repeated)).task.id, task.id);
  assert.equal((await f.submit(phone, epoch, '/api/tasks', { ...draft, title: 'Different task' }, id)).status, 409);
  assert.deepEqual(await (await f.remote('/api/device-receipts/' + id, phone)).json(), { received: true });
  assert.deepEqual(await (await f.remote('/api/device-receipts/' + id, tablet)).json(), { received: false });
  assert.equal((await json<TaskView>(f.local('/api/tasks'))).due.length, 1);
  assert.equal((await json<TaskView>(f.remote('/api/tasks', tablet))).due[0]!.id, task.id);
  assert.equal((await f.submit(windows, epoch, '/api/tasks/' + task.id + '/resolve', { status: 'completed' })).status, 200);

  const habitResponse = await f.submit(phone, epoch, '/api/recurrences', {
    title: 'Reading', plannedDate: today, frequency: 'daily', category: 'habit', unit: 'minutes', mode: 'minutes',
    plan: { starter: 'Open a book', target: 5, rate: 100 },
  });
  assert.equal(habitResponse.status, 201, await habitResponse.clone().text());
  const habit = (await json<{ view: TaskView }>(habitResponse)).view.due[0]!;
  const beforeLog = await json<DeviceStatus>(f.remote('/api/device-status', tablet));
  const log = { id: randomUUID(), day: today, subject: habit.id, minutes: 20, unit: 'minutes' };
  const logId = operation();
  assert.equal((await f.submit(phone, epoch, '/api/personal/log', log, logId)).status, 200);
  assert.equal((await f.submit(phone, epoch, '/api/personal/log', log, logId)).status, 200);
  assert.ok((await json<DeviceStatus>(f.remote('/api/device-status', tablet))).revision > beforeLog.revision);
  assert.equal((await f.submit(phone, epoch, '/api/personal/log', { ...log, id: randomUUID() })).status, 200);
  const started = await f.submit(phone, epoch, '/api/timer/start', { taskId: habit.id });
  assert.equal(started.status, 200, await started.clone().text());
  const timer = await json<WorkspaceTimer>(started);
  assert.deepEqual(await (await f.local('/api/timer')).json(), timer);
  const stops = await Promise.all([
    f.submit(windows, epoch, '/api/timer/stop', { id: timer.id, minutes: 10 }),
    f.submit(tablet, epoch, '/api/timer/stop', { id: timer.id, minutes: 10 }),
  ]);
  assert.deepEqual(stops.map(value => value.status).sort(), [200, 400]);
  assert.equal(await (await f.remote('/api/timer', phone)).json(), null);
  const data = await json<PersonalView>(f.remote('/api/personal', tablet));
  assert.deepEqual(data.entries.filter((entry: { minutes: number }) => entry.minutes > 0).map((entry: { minutes: number }) => entry.minutes).sort(), [10, 20, 20]);
  assert.equal((await f.remote('/api/insights/week', tablet)).status, 200);
  await f.restart();
  assert.notEqual(await f.epoch(phone), epoch);
  assert.equal((await f.submit(phone, epoch, '/api/tasks', draft, id)).status, 201);
  assert.equal((await f.submit(phone, epoch, '/api/tasks', draft)).status, 409);
  assert.equal((await json<TaskView>(f.local('/api/tasks'))).history.filter((item: { id: string }) => item.id === task.id).length, 1);
});

test('linked notes and project background reject stale edits and protect host settings', async context => {
  const f = await fixture(context);
  await f.enable();
  const phone = await f.pair('Phone'), tablet = await f.pair('Tablet'), epoch = await f.epoch(phone);
  const added = await json<{ view: ProjectView }>(f.submit(phone, epoch, '/api/projects', { title: 'A project', description: '' }));
  const project = added.view.selectedProjectId as string;
  const settings = '/api/projects/' + project + '/settings';
  assert.equal((await f.local(settings, { revision: 0, requirements: '', decisions: '', references: '', sourcePath: join(f.root, 'host-folder') })).status, 200);
  const initial = await json<ProjectSettings>(f.remote(settings, phone));
  assert.equal(initial.sourcePath, '');
  assert.equal((await f.submit(phone, epoch, settings, { ...initial, requirements: 'First copy', sourcePath: '/do-not-use' })).status, 200);
  const lost = await f.submit(tablet, epoch, settings, { ...initial, requirements: 'Second draft' });
  assert.equal(lost.status, 412);
  const conflict = await json<{ current: ProjectSettings }>(lost);
  assert.equal(conflict.current.requirements, 'First copy');
  assert.equal(conflict.current.sourcePath, '');
  assert.equal((await json<ProjectSettings>(f.local(settings))).sourcePath, join(f.root, 'host-folder'));

  const stageResponse = await f.submit(phone, epoch, '/api/milestones', { projectId: project, title: 'Stage', description: '' });
  assert.equal(stageResponse.status, 201, await stageResponse.clone().text());
  const stage = (await json<{ view: ProjectView }>(stageResponse)).view.milestones[0]!;
  const stepResponse = await f.submit(phone, epoch, '/api/project-tickets', { milestoneId: stage.id, title: 'Step', description: '' });
  assert.equal(stepResponse.status, 201, await stepResponse.clone().text());
  const step = (await json<{ view: ProjectView }>(stepResponse)).view.tickets[0]!;
  const linked = await f.submit(phone, epoch, '/api/project-tickets/' + step.id + '/today', {});
  assert.equal(linked.status, 200, await linked.clone().text());
  const task = (await json<TaskView>(f.local('/api/tasks'))).due[0]!;
  const note = '/api/tasks/' + task.id + '/note', result = '/api/project-tickets/' + step.id + '/result';
  assert.equal((await f.submit(phone, epoch, note, { text: 'One edit', previous: '' })).status, 200);
  const stale = await f.submit(tablet, epoch, result, { text: 'Other edit', previous: '' });
  assert.equal(stale.status, 412);
  assert.equal((await json<{ current: string }>(stale)).current, 'One edit');
  assert.equal((await f.submit(tablet, epoch, result, { text: 'Combined', previous: 'One edit' })).status, 200);
  assert.equal((await json<TaskView>(f.local('/api/tasks'))).notes[task.id], 'Combined');
});

test('project settings contract keeps paths private across Mac, browser, and Windows', async context => {
  const windows = await windowsFixture(context), { f } = windows;
  const added = await json<{ view: ProjectView }>(f.local('/api/projects', { title: 'Contract fixture' }));
  const projectId = added.view.selectedProjectId;
  const settings = '/api/projects/' + projectId + '/settings';
  const sourcePath = join(f.root, 'private-project');
  const saved = { revision: 1, requirements: 'Current', decisions: '', references: '', sourcePath };
  assert.equal((await f.local(settings, { ...saved, revision: 0 })).status, 200);
  const cookie = await f.pair('Browser'), epoch = await f.epoch(cookie);
  assert.equal((await windows.pair()).phase, 'connected');

  const participants = [
    { name: 'Mac desktop', local: f.local, path: sourcePath, care: 200 },
    { name: 'Paired browser', local: (path: string, value?: unknown) => value === undefined
      ? f.remote(path, cookie) : f.submit(cookie, epoch, path, value), path: '', care: 403 },
    { name: 'Windows replica', local: windows.local, path: '', care: 403 },
  ];
  for (const device of participants) {
    const expected = { ...saved, sourcePath: device.path };
    const read = await device.local(settings);
    assert.equal(read.status, 200, device.name);
    assert.deepEqual(await json(read), expected, device.name);
    const stale = await device.local(settings, { ...saved, revision: 0, requirements: 'Stale' });
    assert.equal(stale.status, 412, device.name);
    assert.deepEqual(await json(stale), {
      error: 'Settings changed on another device. Compare with the Mac before saving.', current: expected,
    }, device.name);
    assert.equal((await device.local('/api/tasks')).status, 200, device.name);
    const care = await device.local('/api/care');
    assert.equal(care.status, device.care, device.name);
    if (device.care === 403) assert.deepEqual(await json(care), { error: 'This action is available on the Mac only.' });
  }
});

test('replacement of the host database shuts sharing down and old sessions cannot access the new data', async context => {
  const f = await fixture(context);
  await f.enable();
  const phone = await f.pair('Phone');
  const id = await f.epoch(phone);
  await f.restart(async () => { await rename(join(f.dataDirectory, 'tracker.db'), join(f.root, 'preserved.db')); });
  const status = await json<DeviceSettings>(f.local('/api/device-settings'));
  assert.equal(status.enabled, false);
  assert.match(status.error, /database changed/);
  await assert.rejects(f.send(origin + '/api/tasks'));
  await f.enable();
  assert.equal((await f.remote('/api/tasks', phone)).status, 401);
  const paired = await f.pair('Phone again');
  assert.notEqual(await f.epoch(paired), id);
  assert.equal((await f.submit(paired, id, '/api/tasks', { title: 'Old change', plannedDate: today, frequency: 'none' })).status, 409);
});


// An older NorthStar kept the last Mac image and merged whole copies; it saved no commands.
function writeOlderState(windows: string, without?: string) {
  const db = new DatabaseSync(join(windows, 'mac-replica', 'tracker.db'));
  try {
    const state = JSON.parse(String(db.prepare('SELECT state FROM windows_replica WHERE singleton=1').get()!.state)) as Record<string, unknown>;
    const base = createReplicaRepository(db as unknown as Parameters<typeof createReplicaRepository>[0]).image();
    base.tasks = base.tasks!.filter(row => row[0] !== without);
    db.prepare('UPDATE windows_replica SET state=? WHERE singleton=1').run(JSON.stringify({
      version: 44, authority: state.authority, timeZone: state.timeZone, base, syncedAt: state.syncedAt }));
    db.prepare('DELETE FROM windows_journal').run();
  } finally { db.close(); }
}

test('Windows keeps changes an older NorthStar saved until the owner chooses a copy', async context => {
  const w = await windowsFixture(context);
  assert.equal((await w.pair()).phase, 'connected');
  const has = async (target: typeof w.local, id: string) => (await json<TaskView>(target('/api/tasks'))).due.some(item => item.id === id);
  w.goOffline();
  const task = await w.add(w.local, 'Only in the local copy');
  await w.restart(() => { writeOlderState(w.windows, task.id); });
  w.goOnline();
  const state = await w.sync();
  assert.equal(state.phase, 'choose');
  assert.equal(state.pending, true);
  assert.ok(await has(w.local, task.id));
  assert.ok(!await has(w.f.local, task.id));
  assert.equal((await json<WindowsReplicationStatus>(w.local('/api/windows-link/use-windows', { confirm: true }))).phase, 'connected');
  assert.ok(await has(w.f.local, task.id));

  // An older copy with nothing unsent goes on syncing without a choice.
  await w.restart(() => { writeOlderState(w.windows); });
  const clean = await w.sync();
  assert.equal(clean.phase, 'connected');
  assert.equal(clean.pending, false);
  await w.add(w.local, 'After the upgrade');
  assert.equal((await w.sync()).phase, 'connected');
  assert.ok((await json<TaskView>(w.f.local('/api/tasks'))).due.some(item => item.title === 'After the upgrade'));
});

test('independent offline observations and a shared recurring day converge', async context => {
  const w = await windowsFixture(context);
  async function habit(title: string) {
    const response = await w.f.local('/api/recurrences', { title, plannedDate: today, frequency: 'daily',
      category: 'habit', unit: 'minutes', mode: 'minutes', plan: { target: 5, rate: 100 } });
    assert.equal(response.status, 201);
    return (await json<{ view: TaskView }>(response)).view.due.find(item => item.title === title)!;
  }
  const reading = await habit('Reading'), walking = await habit('Walking');
  assert.equal((await w.pair()).phase, 'connected');
  w.goOffline();
  const first = randomUUID(), second = randomUUID();
  assert.equal((await w.local('/api/personal/log', { id: first, day: today, subject: reading.id, minutes: 10, unit: 'minutes' })).status, 200);
  assert.equal((await w.f.local('/api/personal/log', { id: second, day: today, subject: walking.id, minutes: 10, unit: 'minutes' })).status, 200);
  const { view: project } = await json<{ view: ProjectView }>(w.f.local('/api/projects', { title: 'Independent Mac project', description: '' }));
  assert.equal((await w.f.local('/api/milestones', { projectId: project.selectedProjectId, title: 'New Mac stage', description: '' })).status, 201);
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
  const entries = (await json<PersonalView>(w.f.local('/api/personal'))).entries;
  assert.equal(entries.filter(entry => entry.id === first || entry.id === second).length, 2);

  w.goOffline();
  const next = new Date(today + 'T12:00:00');
  next.setDate(next.getDate() + 1);
  w.f.setTime(next);
  w.setTime(new Date(+next + 120_000));
  const taskIds = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).due.map(item => item.id).sort();
  assert.deepEqual(await taskIds(w.local), await taskIds(w.f.local));
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
});

// The Mac sleeps while Windows logs a habit and finishes a daily task, and the Mac logs the same habit.
async function divergedDay(context: { after(fn: () => Promise<void>): void }) {
  const w = await windowsFixture(context);
  const habitResponse = await w.f.local('/api/recurrences', { title: 'Reading', plannedDate: today, frequency: 'daily',
    category: 'habit', unit: 'minutes', mode: 'minutes', plan: { target: 5, rate: 100 } });
  assert.equal(habitResponse.status, 201);
  const reading = (await json<{ view: TaskView }>(habitResponse)).view.due.find(item => item.title === 'Reading')!;
  const taskResponse = await w.f.local('/api/recurrences', { title: 'Stretch', plannedDate: today, frequency: 'daily' });
  assert.equal(taskResponse.status, 201);
  const stretch = (await json<{ view: TaskView }>(taskResponse)).view.due.find(item => item.title === 'Stretch')!;
  assert.equal((await w.pair()).phase, 'connected');
  w.goOffline();
  const mac = randomUUID(), windows = randomUUID();
  assert.equal((await w.f.local('/api/personal/log', { id: mac, day: today, subject: reading.id, minutes: 10, unit: 'minutes' })).status, 200);
  assert.equal((await w.local('/api/personal/log', { id: windows, day: today, subject: reading.id, minutes: 20, unit: 'minutes' })).status, 200);
  assert.equal((await w.local('/api/tasks/' + stretch.id + '/resolve', { status: 'completed' })).status, 200);
  // Each save on Windows queues a sync in the background. Let it find the Mac offline, so the
  // next sync is the one each test starts.
  await new Promise(resolve => setTimeout(resolve, 600));
  w.goOnline();
  const entries = async (target: typeof w.local) => (await json<PersonalView>(target('/api/personal'))).entries
    .filter(entry => entry.id === mac || entry.id === windows).map(entry => entry.id);
  const stretchDue = async (target: typeof w.local) => (await json<TaskView>(target('/api/tasks'))).due.some(task => task.id === stretch.id);
  const windowsId = async () => (await json<DeviceSettings>(w.f.local('/api/device-settings'))).devices.find(device => device.kind === 'windows')!;
  return { w, mac, windows, entries, stretchDue, windowsId };
}

test('a day saved on both computers while apart reaches both', async context => {
  const { w, mac, windows, entries, stretchDue } = await divergedDay(context);
  const synced = await w.sync();
  assert.equal(synced.phase, 'connected');
  assert.equal(synced.pending, false);
  assert.deepEqual((await entries(w.f.local)).sort(), [mac, windows].sort());
  assert.deepEqual((await entries(w.local)).sort(), [mac, windows].sort());
  assert.equal(await stretchDue(w.f.local), false);
  assert.equal(await stretchDue(w.local), false);
});

test('choosing Windows as the latest replaces the Mac data and backs it up first', async context => {
  const { w, windows, entries, stretchDue } = await divergedDay(context);
  const before = (await snapshotsNamed(join(w.f.dataDirectory, 'backups'), 'before-windows-sync-')).length;
  assert.equal((await w.local('/api/windows-link/use-windows', {})).status, 409);
  const synced = await json<WindowsReplicationStatus>(w.local('/api/windows-link/use-windows', { confirm: true }));
  assert.equal(synced.phase, 'connected');
  assert.equal(synced.pending, false);
  assert.deepEqual(await entries(w.f.local), [windows]);
  assert.deepEqual(await entries(w.local), [windows]);
  assert.equal(await stretchDue(w.f.local), false);
  assert.ok((await snapshotsNamed(join(w.f.dataDirectory, 'backups'), 'before-windows-sync-')).length > before);
  assert.equal((await w.sync()).phase, 'connected');
});

test('choosing the Mac as the latest on Windows loads the Mac data', async context => {
  const { w, mac, entries, stretchDue } = await divergedDay(context);
  const synced = await json<WindowsReplicationStatus>(w.local('/api/windows-link/use-mac', { confirm: true }));
  assert.equal(synced.phase, 'connected');
  assert.equal(synced.pending, false);
  assert.deepEqual(await entries(w.local), [mac]);
  assert.equal(await stretchDue(w.local), true);
  assert.ok((await snapshotsNamed(join(w.windows, 'mac-replica', 'backups'), 'before-using-mac-copy')).length);
});

test('on the Mac, the owner can take the data of a connected Windows PC or send the Mac data to it', async context => {
  const { w, mac, windows, entries, windowsId } = await divergedDay(context);
  const device = await windowsId();
  assert.equal(device.online, true);
  assert.equal((await w.f.local('/api/device-settings/latest', { source: randomUUID() })).status, 409);

  // Windows answers the request on its next check with the Mac.
  const taking = w.f.local('/api/device-settings/latest', { source: device.id });
  assert.equal((await w.sync()).phase, 'connected');
  assert.deepEqual(await json<{ synced: string[] }>(taking), { synced: [device.name] });
  assert.deepEqual(await entries(w.f.local), [windows]);

  // Windows saves while the Mac sleeps; the owner then says the Mac copy is the latest.
  const habit = (await json<PersonalView>(w.f.local('/api/personal'))).entries.find(entry => entry.id === windows)!.subject;
  w.goOffline();
  const late = randomUUID();
  assert.equal((await w.local('/api/personal/log', { id: late, day: today, subject: habit, minutes: 5, unit: 'minutes' })).status, 200);
  // Ask before Windows is back, so its first check with the Mac carries the request.
  const sending = w.f.local('/api/device-settings/latest', { source: 'mac' });
  w.goOnline();
  assert.equal((await w.sync()).phase, 'connected');
  assert.deepEqual(await json<{ synced: string[] }>(sending), { synced: [device.name] });
  const ids = async (target: typeof w.local) => (await json<PersonalView>(target('/api/personal'))).entries.map(entry => entry.id).sort();
  assert.ok(!(await ids(w.local)).includes(late));
  assert.ok(!(await ids(w.local)).includes(mac));
  assert.deepEqual(await ids(w.local), await ids(w.f.local));
  assert.equal((await w.sync()).pending, false);
});

test('browser renewal uses its enrolled key after cookie expiry and stops after revocation', async context => {
  const f = await fixture(context);
  await f.enable();
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { link } = await json<{ link: string }>(f.local('/api/device-settings/browser-link', {}));
  const secret = new URLSearchParams(new URL(link).hash.slice(1)).get('pair');
  const browserId = randomUUID();
  const pair = await f.send(browserOrigin + '/api/device-browser-pair', post({
    name: 'Test browser', secret, id: browserId, key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
  }, browserOrigin));
  assert.equal(pair.status, 200);
  const { deviceId: id } = await json<{ deviceId: string }>(pair);
  assert.equal(id, browserId);
  const old = pair.headers.get('set-cookie')!.split(';')[0]!;
  await f.restart(async () => {
    const path = join(f.root, 'devices.json');
    const value = JSON.parse(await readFile(path, 'utf8'));
    value.devices.find((item: { id: string }) => item.id === id).expiresAt = Date.now() - 1;
    await writeFile(path, JSON.stringify(value));
  });
  assert.equal((await f.remote('/api/tasks', old)).status, 401);
  const renew = (input: unknown) => f.send(browserOrigin + '/api/device-browser-renew', post(input, browserOrigin));
  const { nonce } = await json<{ nonce: string }>(renew({ id }));
  const payload = Buffer.from(JSON.stringify(['FocusFlow browser session 1', browserOrigin, id, nonce]));
  const signature = sign('sha256', payload, { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const response = await renew({ id, signature });
  assert.equal(response.status, 200);
  const session = response.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await f.remote('/api/tasks', session)).status, 200);
  assert.equal((await renew({ id, signature })).status, 401);
  await f.local('/api/device-settings/revoke', { id });
  assert.equal((await renew({ id })).status, 401);
  assert.equal((await f.remote('/api/tasks', session)).status, 401);
});

test('two browser invitations and a pause preserve independent device approvals', async context => {
  const f = await fixture(context);
  await f.enable();
  const make = async () => new URL((await json<{ link: string }>(f.local('/api/device-settings/browser-link', {}))).link);
  const first = await make(), second = await make();
  async function accept(link: URL) {
    const secret = new URLSearchParams(link.hash.slice(1)).get('pair');
    const response = await f.send(browserOrigin + '/api/device-browser-pair', post({ secret }, browserOrigin));
    assert.equal(response.status, 200);
    return response.headers.get('Set-Cookie')!.split(';')[0]!;
  }
  const iPad = await accept(second), iPhone = await accept(first);
  const paused = await json<DeviceSettings>(f.local('/api/device-settings', { enabled: false }));
  assert.equal(paused.enabled, false);
  assert.equal(paused.devices.length, 2);
  await f.enable();
  assert.equal((await f.remote('/api/tasks', iPad)).status, 200);
  assert.equal((await f.remote('/api/tasks', iPhone)).status, 200);
});

test('old proxy settings require opt-in and the same private network keeps approved browsers', async context => {
  const f = await fixture(context);
  await f.restart(async () => {
    await writeFile(join(f.root, 'devices.json'), JSON.stringify({ origin: 'https://old.example.ts.net',
      login: 'old@example.test', enabled: true, database: 'previous', devices: [] }));
  });
  const before = await json<DeviceSettings>(f.local('/api/device-settings'));
  assert.equal(before.enabled, false);
  assert.match(before.error, /pair your browsers again/);
  await assert.rejects(f.send(origin + '/api/tasks'));
  await f.enable();
  const oldCookie = await f.pair('Phone');
  const newAddress = '192.168.232.11';
  f.setNetworks([{ ...firstNetwork, address: newAddress }]);
  assert.equal((await f.remote('/api/tasks', oldCookie)).status, 403);
  assert.equal((await json<DeviceSettings>(f.local('/api/device-settings'))).enabled, false);
  await f.restart();
  const configured = await json<DeviceSettings>(f.local('/api/device-settings'));
  assert.equal(configured.address, newAddress);
  assert.equal(configured.browserOrigin, browserOrigin);
  assert.equal(configured.devices.length, 1);
  await assert.rejects(f.send(origin + '/api/tasks'));
  assert.equal((await f.send(browserOrigin + '/api/tasks', { headers: { Cookie: oldCookie } }, { localAddress: newAddress })).status, 200);
});
