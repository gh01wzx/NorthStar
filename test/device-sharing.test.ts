import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { listenLocal, LocalHandler } from '../src/http/local-server.ts';
import type { DeviceSettings, DeviceStatus, WorkspaceTimer } from '../src/shared/devices.ts';
import type { Task, TaskView } from '../src/shared/tasks.ts';
import type { PersonalView } from '../src/shared/personal.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import type { ProjectSettings } from '../src/shared/project-settings.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';

const address = '192.168.232.10', port = 42871;
const origin = 'https://' + address + ':' + port, today = '2026-12-05';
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
  async function send(url: string, init: RequestInit = {}, socket?: { remoteAddress?: string; encrypted?: boolean; localAddress?: string }) {
    const path = new URL(url), handler = handlers.get(path.origin);
    if (!handler) throw new Error('Listener is closed');
    const headers = new Headers(init.headers);
    if (!headers.has('host')) headers.set('Host', path.host);
    const raw = Object.assign(Readable.from(init.body ? [Buffer.from(String(init.body))] : []), {
      url: path.pathname + path.search, method: init.method ?? 'GET', headers: Object.fromEntries(headers),
      socket: path.protocol === 'https:' ? { remoteAddress: '192.168.232.45', encrypted: true, localAddress: path.hostname, ...socket }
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
    await handler(raw as unknown as IncomingMessage, reply as unknown as ServerResponse, path.origin);
    return new Response(body, { status, headers: responseHeaders });
  }
  return { listen, send };
}

async function fixture(context: { after(fn: () => Promise<void>): void }) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-device-test-'));
  const { listen, send } = simulatedTransport();
  const dataDirectory = join(root, 'data');
  let now = new Date(today + 'T12:00:00');
  let networks = [firstNetwork];
  const exported: { target: string; data: Buffer }[] = [];
  const options = { dataDirectory, profileDirectory: root, clock: () => now, deviceSharing: {
    port, networks: () => networks,
    certificate: async () => ({ key: Buffer.from('Test key'), cert: Buffer.from('Test leaf'),
      publicCertificate, fingerprint: 'Test fingerprint' }),
    saveCertificate: async (target: string, data: Buffer) => { exported.push({ target, data }); return true; },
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
    const { code } = await json<{ code: string }>(local('/api/device-settings/code', {}));
    const response = await remote('/api/device-pair', '', { code, name });
    assert.equal(response.status, 200);
    const header = response.headers.get('Set-Cookie');
    assert.match(header ?? '', /__Host-focusflow-device=.*; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    assert.equal((await remote('/api/device-pair', '', { code, name })).status, 429);
    return header!.split(';')[0]!;
  }
  const epoch = async (cookie: string) => (await json<DeviceStatus>(remote('/api/device-status', cookie))).epoch;
  const submit = (cookie: string, version: string, path: string, input: unknown, id = operation()) =>
    remote(path, cookie, input, { 'X-FocusFlow-Epoch': version, 'X-FocusFlow-Operation': id });
  return { root, dataDirectory, local, remote, send, enable, pair, epoch, submit,
    exported, setNetworks: (next: typeof networks) => { networks = next; },
    setTime: (next: Date) => { now = next; },
    restart: async (before?: () => Promise<void>) => { await app.close(); await before?.(); app = await startWorkspaceServer(options); } };
}

test('sharing starts closed, checks TLS, local subnet and origin, and revokes one device', async context => {
  const f = await fixture(context);
  await assert.rejects(f.send(origin + '/api/tasks'));
  assert.equal((await f.local('/api/device-settings', { address: '0.0.0.0', enabled: true })).status, 400);
  assert.equal((await f.local('/api/device-settings', { address: '192.168.232.99', enabled: true })).status, 400);
  await f.enable();
  assert.equal((await f.send(origin + '/api/device-session')).status, 200);
  assert.equal((await f.send(origin + '/api/device-session', {}, { encrypted: false })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { remoteAddress: '192.168.233.45' })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { remoteAddress: '203.0.113.4' })).status, 403);
  assert.equal((await f.send(origin + '/api/device-session', {}, { localAddress: '127.0.0.1' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { 'X-Forwarded-For': '192.168.232.45' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { Host: 'outside.example' })).status, 403);
  assert.equal((await f.remote('/api/device-session', '', undefined, { Origin: 'https://outside.example' })).status, 403);
  assert.equal((await f.remote('/api/tasks')).status, 401);
  const { code } = await json<{ code: string }>(f.local('/api/device-settings/code', {}));
  for (let i = 0; i < 5; i++) assert.equal((await f.remote('/api/device-pair', '', { code: 'wrong', name: 'Tests' })).status, 403);
  assert.equal((await f.remote('/api/device-pair', '', { code, name: 'Tests' })).status, 429);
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
  assert.equal((await f.local('/api/device-settings/certificate', { target: 'other' })).status, 400);
  assert.deepEqual(await json(f.local('/api/device-settings/certificate', { target: 'windows' })), { saved: true });
  assert.deepEqual(await json(f.local('/api/device-settings/certificate', { target: 'apple' })), { saved: true });
  assert.deepEqual(f.exported[0], { target: 'windows', data: publicCertificate });
  assert.equal(f.exported[1]?.target, 'apple');
  assert.ok(f.exported[1]?.data.toString().includes('<string>com.apple.security.root</string>'));
  assert.ok(f.exported[1]?.data.toString().includes('<data>' + publicCertificate.toString('base64') + '</data>'));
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


test('old proxy settings require opt-in and a changed LAN address requires a new browser pairing', async context => {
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
  const configured = await json<DeviceSettings>(f.local('/api/device-settings', { enabled: true, address: newAddress }));
  assert.equal(configured.origin, 'https://' + newAddress + ':' + port);
  assert.deepEqual(configured.devices, []);
  await assert.rejects(f.send(origin + '/api/tasks'));
  assert.equal((await f.send(configured.origin + '/api/tasks', { headers: { Cookie: oldCookie } })).status, 401);
});
