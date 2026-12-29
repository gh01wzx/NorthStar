import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { UnreadableDataError, unreadableText } from '../src/database/unreadable-data.ts';
import { HELD_MESSAGE } from '../src/database/sqlite-codes.ts';
import { localDay } from '../src/shared/calendar.ts';
import { translate } from '../src/shared/translate.ts';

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

test('every message about the data file has a Chinese translation', () => {
  assert.notEqual(translate('zh-CN', HELD_MESSAGE), HELD_MESSAGE);
  for (const reason of ['damaged', 'busy'] as const) for (const backup of [null, 'backup.db']) {
    const [text, ...values] = unreadableText(new UnreadableDataError(reason, 'tracker.db', backup, new Error('cause')));
    assert.notEqual(translate('zh-CN', text, ...values), translate('en', text, ...values));
  }
});
