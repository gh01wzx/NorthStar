import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { desktopReminders } from '../src/workspace/reminders.ts';
import { UnreadableDataError, unreadableText } from '../src/database/unreadable-data.ts';
import { HELD_MESSAGE } from '../src/database/sqlite-codes.ts';
import { localDay } from '../src/shared/calendar.ts';
import { translate } from '../src/shared/translate.ts';
import type { TaskView } from '../src/shared/tasks.ts';

async function folder(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-data-failure-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return { root, path: join(root, 'tracker.db') };
}
async function failure(path: string): Promise<UnreadableDataError> {
  try { (await openWorkspaceStore(path)).close(); }
  catch (error) { assert.ok(error instanceof UnreadableDataError, String(error)); return error; }
  throw new Error('The data opened.');
}
const english = (error: UnreadableDataError) => { const [text, ...values] = unreadableText(error); return translate('en', text, ...values); };

test('a damaged data file stays as it was, and the message leads to a backup that works', async t => {
  const { root, path } = await folder(t);
  const store = await openWorkspaceStore(path);
  store.someday.add({ title: 'In the backup' });
  const first = await store.snapshot('daily-2026-12-27'), last = await store.snapshot('daily-2026-12-28');
  store.close();
  for (const damage of [() => truncate(path, 20_000), () => writeFile(path, 'Not a database')]) {
    await damage();
    const before = await readFile(path), error = await failure(path);
    assert.equal(error.reason, 'damaged');
    assert.deepEqual(await readFile(path), before, 'The damaged file is kept as it was.');
    const text = english(error);
    assert.ok(text.includes(path) && text.includes(last.path) && !text.includes(first.path), text);
    assert.doesNotMatch(text, /disk space/);
  }
  // The steps of the message.
  await mkdir(join(root, 'damaged'));
  for (const name of await readdir(root)) if (name.startsWith('tracker.db')) await rename(join(root, name), join(root, 'damaged', name));
  await copyFile(last.path, path);
  const again = await openWorkspaceStore(path);
  assert.deepEqual(again.someday.list().map(item => item.title), ['In the backup']);
  again.close();
});

test('another product\'s database and a damaged file without backups are named, not replaced', async t => {
  const { root, path } = await folder(t);
  const other = new DatabaseSync(path); other.exec('CREATE TABLE theirs(a)'); other.close();
  const error = await failure(path);
  assert.equal(error.backup, null);
  assert.ok(english(error).includes(join(root, 'backups')));
  assert.deepEqual(await readdir(root), ['tracker.db']);
});

test('a data file held by another program says so, at the start and while saving', async t => {
  const { root, path } = await folder(t);
  const server = await startWorkspaceServer({ dataDirectory: root });
  const other = new DatabaseSync(path);
  const read = () => fetch(server.origin + '/api/tasks');
  const add = () => fetch(server.origin + '/api/tasks', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: server.origin }, body: JSON.stringify({ title: 'Saved once', frequency: 'none', plannedDate: localDay(new Date()) }) });
  // Closed here, because the folder cannot be removed while they hold the file.
  try {
    other.exec('BEGIN EXCLUSIVE');
    const reply = await read();
    assert.equal(reply.status, 500);
    assert.deepEqual(await reply.json(), { error: HELD_MESSAGE });
    const error = await failure(path);
    assert.equal(error.reason, 'busy');
    assert.match(english(error), /Another program is using/);
    other.exec('ROLLBACK');
    // A database viewer with unsaved edits lets others read the file, but not save.
    other.exec('BEGIN IMMEDIATE');
    const saving = await add();
    assert.equal(saving.status, 503);
    assert.deepEqual(await saving.json(), { error: HELD_MESSAGE, retry: true });
    other.exec('ROLLBACK');
    assert.equal((await add()).status, 201, 'Everything works again once the file is free.');
  } finally { other.close(); await server.close(); }
});

test('the app keeps working while another program holds the data file, and saves once it is free', async t => {
  const { root, path } = await folder(t);
  const server = await startWorkspaceServer({ dataDirectory: root });
  const other = new DatabaseSync(path);
  const headers = { 'Content-Type': 'application/json', Origin: server.origin };
  const add = (title: string) => fetch(server.origin + '/api/tasks', { method: 'POST', headers, body: JSON.stringify({ title, frequency: 'none', plannedDate: localDay(new Date()) }) });
  const backup = () => fetch(server.origin + '/api/tasks/backup', { method: 'POST', headers, body: '{}' });
  // The longest time in which nothing else in this process could run.
  let stop = 0, last = performance.now();
  const beat = setInterval(() => { const now = performance.now(); stop = Math.max(stop, now - last); last = now; }, 10);
  try {
    // Unsaved edits, a reader, and full control: each holds the file in its own way.
    for (const hold of ['BEGIN IMMEDIATE', 'BEGIN; SELECT * FROM tasks', 'BEGIN EXCLUSIVE']) {
      other.exec(hold);
      if (hold.includes('SELECT')) other.prepare('SELECT * FROM tasks').all();
      const work = [add(hold), backup(), ...hold === 'BEGIN EXCLUSIVE' ? [fetch(server.origin + '/api/tasks')] : []];
      await new Promise(resolve => setTimeout(resolve, 600));
      other.exec('ROLLBACK');
      assert.deepEqual((await Promise.all(work)).map(reply => reply.status), [201, 201, 200].slice(0, work.length), hold);
    }
    const { due } = await (await fetch(server.origin + '/api/tasks')).json() as TaskView;
    assert.equal(due.length, 3, 'Each task was saved once.');
    assert.ok(stop < 400, `The process stood still for ${Math.round(stop)} ms.`);
  } finally { clearInterval(beat); other.close(); await server.close(); }
});

test('a reminder check that cannot read the data waits for the next one', async t => {
  const { root } = await folder(t);
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let held = true;
  const sent: string[] = [];
  const read = () => { if (held) throw new Error('database is locked'); return true; };
  const habit = { id: 'a', title: 'Read', time: '', starter: '', open: true };
  // The wait may end and the file be taken again at once, so both can fail.
  for (const free of [async () => { read(); }, async () => {}]) {
    held = true; sent.length = 0;
    const stop = desktopReminders(await mkdtemp(join(root, 'reminders-')), () => new Date(2026, 11, 29, 20, 30), free, read,
      () => ({ today: '2026-12-29', paused: false, habits: [habit] }), () => 'en', title => { sent.push(title); return true; });
    t.mock.timers.tick(3000);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(sent, []);
    held = false;
    t.mock.timers.tick(60_000);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(sent.length, 1);
    stop();
  }
});

test('every message about the data file has a Chinese translation', () => {
  assert.notEqual(translate('zh-CN', HELD_MESSAGE), HELD_MESSAGE);
  for (const reason of ['damaged', 'busy'] as const) for (const backup of [null, 'backup.db']) {
    const [text, ...values] = unreadableText(new UnreadableDataError(reason, 'tracker.db', backup, new Error('cause')));
    assert.notEqual(translate('zh-CN', text, ...values), translate('en', text, ...values));
  }
});
