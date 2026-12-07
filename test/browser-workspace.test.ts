import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserWorkspaceEngine } from '../src/browser/workspace-engine.ts';
import type { SQLiteModule } from '../src/browser/workspace-engine.ts';
import { BROWSER_CHUNK_BYTES } from '../src/shared/browser-workspace.ts';
import type { BrowserChange, BrowserSeed } from '../src/shared/browser-workspace.ts';
import type { Task, TaskView } from '../src/shared/tasks.ts';
import { occurrenceId } from '../src/shared/workspace-ids.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { createBrowserSync } from '../src/workspace/browser-sync.ts';
import { createReplicaHost } from '../src/workspace/windows-replication.ts';
import { windowsReplicaUploads } from '../src/workspace/replica-upload.ts';
import { workspaceDate } from '../src/shared/calendar.ts';
import { inspectDataFile } from '../src/database/data-file.ts';

const sqlite = createRequire(import.meta.url)('sql.js') as () => Promise<SQLiteModule>;
const day = '2026-11-02', at = Date.parse(day + 'T09:00:00Z');
const authority = 'a'.repeat(64);
function command(path: string, input: unknown, time = at): BrowserChange {
  return { id: randomUUID(), at: time, path, input, guards: [] };
}

test('split relationships survive Mac to browser to Windows and a completed part reaches the Mac', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-shared-parts-'));
  const clock = () => workspaceDate(new Date(at), 'UTC');
  const store = await openWorkspaceStore(join(root, 'mac', 'tracker.db'), clock);
  const windows = await openWorkspaceStore(join(root, 'windows', 'tracker.db'), clock, true);
  t.after(async () => { windows.close(); store.close(); await rm(root, { recursive: true, force: true }); });
  const project = store.projects.addProject({ title: 'A project' });
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'A stage' });
  const parent = store.projects.addTicket({ milestoneId: stage.id, title: 'A step' });
  store.split.apply('ticket', parent.id, { titles: ['First part', 'Second part'] });
  const parts = store.projects.view(project.id).parts[parent.id]!;
  const host = createReplicaHost(store, authority, 'UTC'), head = host.head();
  const browser = browserWorkspaceEngine(await sqlite(), { head: createBrowserSync(store, host, clock).head(), image: head.image, verifiedAt: at }, () => at);
  try {
    assert.deepEqual((browser.read('/api/projects?projectId=' + project.id).body as { parts: Record<string, string[]> }).parts[parent.id], parts);
    const copy = windows.replica();
    copy.update(copy.image(), copy.parse(head.image), () => {});
    for (const part of parts) windows.projects.setStatus(part, 'done');
    await host.push({ version: head.version, authority, id: randomUUID(), expected: head.digest, image: copy.image() }, () => {});
    assert.equal(store.projectRepository.findTicket(parent.id)?.status, 'done');
  } finally { browser.close(); }
});

test('historic rates and checked browser deltas survive a newer Mac habit plan', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-browser-rate-'));
  let now = at;
  const clock = () => workspaceDate(new Date(now), 'UTC');
  const store = await openWorkspaceStore(join(root, 'tracker.db'), clock);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const rule = store.tasks.addRecurrence({ title: 'Read', plannedDate: day, frequency: 'daily',
    category: 'habit', mode: 'minutes', unit: 'minutes', plan: { target: 60, rate: 100 } });
  const task = store.tasks.view().due.find(row => row.recurrenceId === rule.id)!;
  const host = createReplicaHost(store, authority, 'UTC'), shared = createBrowserSync(store, host, clock);
  const before = shared.head(), beforeImage = host.head().image;
  const browser = browserWorkspaceEngine(await sqlite(), { head: before, image: beforeImage, verifiedAt: at }, () => now);
  try {
    const id = randomUUID(), log = command('/api/personal/log', { id, subject: task.id, day, unit: 'minutes', minutes: 5 });
    const made = browser.apply(log, false);
    assert.equal(made.reply.status, 200);
    now += 86_400_000;
    store.personal.mutate('rule', { subject: rule.id, category: 'habit', mode: 'minutes', unit: 'minutes', target: 60, rate: 200 });
    const accepted = shared.apply({ authority, version: before.version, change: { ...log, input: made.input, guards: made.guards } }, 'test-browser');
    assert.equal(accepted.status, 200);
    assert.equal(store.personal.view().entries.find(row => row.id === id)?.amount, 500);
    const after = shared.head(), patch = shared.delta(before.digest, after.digest);
    assert.ok(patch && Object.keys(patch).length < Object.keys(beforeImage).length);
    assert.equal(createHash('sha256').update(JSON.stringify({ ...beforeImage, ...patch })).digest('hex'), after.digest);
  } finally { browser.close(); }
});

test('independent Windows and Mac projects merge with both audit trails', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-shared-projects-'));
  const store = await openWorkspaceStore(join(root, 'mac', 'tracker.db'));
  const windows = await openWorkspaceStore(join(root, 'windows', 'tracker.db'), undefined, true);
  t.after(async () => { windows.close(); store.close(); await rm(root, { recursive: true, force: true }); });
  const replica = store.replica(), base = replica.image();
  const mac = store.projects.addProject({ title: 'On the Mac' });
  const pc = windows.projects.addProject({ title: 'On Windows' });
  store.projects.addMilestone({ projectId: mac.id, title: 'Mac stage' });
  windows.projects.addMilestone({ projectId: pc.id, title: 'PC stage' });
  const host = replica.image(), merge = replica.merge(base, windows.replica().image(), host);
  replica.update(host, replica.parse(merge), () => {}, true);
  assert.deepEqual(store.projects.view().projects.map(row => row.title).sort(), ['On Windows', 'On the Mac']);
  assert.equal(new Set(merge.project_trail!.map(row => row[0])).size, merge.project_trail!.length);
  assert.equal(merge.project_trail!.length, 2);
});

test('portable recurrence IDs match IDs used by existing native workspaces', () => {
  for (const rule of [randomUUID(), 'legacy-rule', 'x'.repeat(90)]) {
    const hex = createHash('sha256').update('FocusFlow occurrence v1:' + rule + ':' + day).digest('hex');
    assert.equal(occurrenceId(rule, day), hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-8' + hex.slice(13, 16) + '-a' + hex.slice(17, 20) + '-' + hex.slice(20, 32));
  }
});

test('a browser rebuilds offline work, the Mac accepts it once and unrelated changes still land', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-browser-'));
  let now = at;
  const clock = () => workspaceDate(new Date(now), 'UTC');
  const store = await openWorkspaceStore(join(root, 'tracker.db'), clock);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const existing = store.tasks.add({ title: 'Original', plannedDate: day });
  const habit = store.tasks.addRecurrence({ title: 'Read', plannedDate: day, frequency: 'daily',
    category: 'habit', mode: 'minutes', unit: 'minutes', plan: { target: 10, rate: 100 } });
  const task = store.tasks.view().due.find(row => row.recurrenceId === habit.id)!;
  const shared = createBrowserSync(store, createReplicaHost(store, authority, 'UTC'), clock);
  const head = shared.head();
  const seed: BrowserSeed = { head, image: JSON.parse(Buffer.concat(Array.from({ length: head.chunks }, (_, index) =>
    shared.chunk(head.digest, index))).toString('utf8')), verifiedAt: at };
  const module = await sqlite();
  const running = browserWorkspaceEngine(module, seed, () => now);
  const first = command('/api/tasks', { title: 'Offline task', plannedDate: day });
  const created = running.apply(first, false);
  assert.equal(created.reply.status, 201);
  const offline = (created.reply.body as { task: Task }).task;
  const notePath = '/api/tasks/' + existing.id + '/note';
  const personal = command(notePath, { previous: '', text: 'Browser note' });
  const noted = running.apply(personal, false);
  assert.equal(noted.reply.status, 200);
  const log = command('/api/personal/log', { id: randomUUID(), subject: task.id, day, minutes: 12, unit: 'minutes' });
  const recorded = running.apply(log, false);
  assert.equal(recorded.reply.status, 200);
  const pending = [{ ...first, guards: created.guards }, { ...personal, guards: noted.guards }, { ...log, guards: recorded.guards }];
  running.close();

  const reopened = browserWorkspaceEngine(module, seed, () => now);
  try {
    for (const change of pending) assert.ok(reopened.apply(change, true).reply.status < 300);
    const local = reopened.read('/api/tasks').body as TaskView;
    assert.equal(local.due.find(row => row.id === offline.id)?.title, 'Offline task');
    assert.equal(local.notes[existing.id], 'Browser note');
    const recovery = join(root, 'browser-recovery.focusflow');
    await writeFile(recovery, reopened.exportData());
    assert.equal(inspectDataFile(recovery, true), head.version);
    const restored = await openWorkspaceStore(recovery, clock, true);
    try { assert.equal(restored.tasks.view().due.find(row => row.id === offline.id)?.title, 'Offline task'); }
    finally { restored.close(); }
  } finally { reopened.close(); }

  store.tasks.note(existing.id, { text: 'Mac note' });
  now = at + 86_400_000;
  store.tasks.view();
  const publish = (change: BrowserChange) => shared.apply({ version: head.version, authority, change }, 'fixture-browser');
  assert.equal(publish(pending[0]!).status, 200);
  assert.equal(publish(pending[1]!).status, 412);
  assert.equal(publish(pending[2]!).status, 200);
  assert.equal(publish(pending[2]!).status, 200);
  assert.equal(store.tasks.view().notes[existing.id], 'Mac note');
  assert.equal(store.personal.view().entries.filter(row => row.id === (log.input as { id: string }).id).length, 1);
  assert.ok(store.tasks.view().due.some(row => row.id === offline.id));
});

test('a timer that crosses midnight settles on its starting day exactly once', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-timer-'));
  let now = Date.parse(day + 'T23:55:00Z');
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => workspaceDate(new Date(now), 'UTC'), true);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const habit = store.tasks.addRecurrence({ title: 'Read', plannedDate: day, frequency: 'daily',
    category: 'habit', mode: 'minutes', unit: 'minutes', plan: { target: 10, rate: 100 } });
  const task = store.tasks.view().due.find(row => row.recurrenceId === habit.id)!;
  const timer = store.timer.change('start', { taskId: task.id }, true)!;
  now += 10 * 60 * 1000;
  assert.equal(store.timer.change('stop', { id: timer.id, minutes: 10 }, true), null);
  assert.throws(() => store.timer.change('stop', { id: timer.id, minutes: 10 }, true), /already ended/);
  assert.deepEqual(store.personal.view().entries.filter(entry => entry.id === timer.id).map(entry => [entry.day, entry.minutes]), [[day, 10]]);
});

test('large Windows transfers resume at a checked part and reject a mismatched part', async () => {
  const upload = windowsReplicaUploads(), id = randomUUID();
  const payload = { id, data: 'x'.repeat(BROWSER_CHUNK_BYTES + 1000) }, bytes = Buffer.from(JSON.stringify(payload));
  const hash = createHash('sha256').update(bytes).digest('hex');
  const expectResult = async (value: unknown) => { assert.deepEqual(value, payload); return { done: true }; };
  const send = (action: string, value: object) => upload(action, 'fixture-windows', { id, ...value }, expectResult);
  assert.deepEqual(await send('upload', { hash, size: bytes.length }), { next: 0 });
  assert.deepEqual(await send('chunk', { index: 0, data: bytes.subarray(0, BROWSER_CHUNK_BYTES).toString('base64') }), { next: 1 });
  assert.deepEqual(await send('upload', { hash, size: bytes.length }), { next: 1 });
  await assert.rejects(send('chunk', { index: 1, data: 'abc' }), /incomplete/);
  assert.deepEqual(await send('chunk', { index: 1, data: bytes.subarray(BROWSER_CHUNK_BYTES).toString('base64') }), { next: 2 });
  assert.deepEqual(await send('commit', {}), { done: true });
});
