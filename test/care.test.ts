import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { createDataCare } from '../src/workspace/care.ts';
import { dataLocationReady, readDataLocation, saveDataLocation } from '../src/runtime/location.ts';
import { applyPendingImport } from '../src/database/data-file.ts';
import { MIGRATIONS } from '../src/database/schema.ts';

async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-care-test-'));
  const data = join(root, 'profile', 'data');
  const store = await openWorkspaceStore(join(data, 'tracker.db'), () => new Date(2026, 10, 27, 9));
  store.someday.add({ title: 'Kept across folders' });
  const saved: (string | null)[] = [];
  let restarts = 0;
  let picked: string | null = null, file: string | null = null;
  const revealed: string[] = [];
  const care = createDataCare(store, { data, exports: join(root, 'profile', 'exports') }, {
    openFile: async () => file, saveFile: async name => file && join(file, name), reveal: path => { revealed.push(path); },
    dataLocation: { defaultDirectory: data, choose: async () => picked, save: directory => { saved.push(directory); }, restart: () => { restarts++; } },
  });
  // Close before removing, so Windows releases the database files.
  t.after(async () => {
    await care.close();
    store.close();
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('focusflow-care-test-'));
    await rm(root, { recursive: true, force: true });
  });
  return { root, data, care, store, saved, revealed, pick: (folder: string | null) => { picked = folder; },
    pickFile: (path: string | null) => { file = path; }, restarts: () => restarts };
}
const titles = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('SELECT title FROM someday_items').all().map(row => row.title); } finally { db.close(); }
};
const settle = () => new Promise(resolve => setTimeout(resolve, 450));

test('the data folder moves to an empty folder with a verified copy and restarts', async t => {
  const f = await fixture(t);
  assert.equal((await f.care.status()).defaultData, true);
  f.pick(null);
  assert.equal(await f.care.chooseDataFolder(), null);
  const target = join(f.root, 'second drive');
  f.pick(target);
  const move = await f.care.chooseDataFolder();
  assert.deepEqual(move && { directory: move.directory, existing: move.existing }, { directory: resolve(target), existing: null });
  await assert.rejects(Promise.resolve().then(() => f.care.moveData({ confirmation: move!.confirmation, mode: 'switch' })), /how to use/);
  await assert.rejects(Promise.resolve().then(() => f.care.moveData({ directory: join(f.root, 'other'), mode: 'copy' })), /again/);
  assert.deepEqual(await f.care.moveData({ confirmation: move!.confirmation, mode: 'copy' }), { restarting: true });
  assert.deepEqual(titles(join(target, 'tracker.db')), ['Kept across folders']);
  assert.deepEqual(titles(join(f.data, 'tracker.db')), ['Kept across folders'], 'The previous folder keeps its copy.');
  assert.deepEqual(f.saved, [resolve(target)]);
  await settle();
  assert.equal(f.restarts(), 1);
});

test('a restored external folder gets the checked daily backup it missed', async t => {
  const f = await fixture(t);
  const external = join(f.root, 'backup-drive');
  await writeFile(external, 'Temporarily unavailable');
  const care = createDataCare(f.store, { data: f.data, exports: join(f.root, 'exports') }, {
    chooseFolder: async () => external,
  });
  assert.ok((await care.chooseFolder()).folderError);
  await rm(external);
  await mkdir(external);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  care.schedule();
  t.mock.timers.tick(5000);
  await care.close(false);
  t.mock.timers.reset();
  assert.equal((await care.status()).folderError, '');
  assert.equal((await readdir(external)).filter(name => name.endsWith('.db')).length, 1);
});

test('two exports keep both generations and refuse the live database', async t => {
  const f = await fixture(t);
  const first = await f.care.exportData('json');
  f.store.someday.add({ title: 'Second generation' });
  const second = await f.care.exportData('json');
  assert.notEqual(second.files[0], first.files[0]);
  assert.doesNotMatch(await readFile(first.files[0]!, 'utf8'), /Second generation/);
  assert.match(await readFile(second.files[0]!, 'utf8'), /Second generation/);
  const protectedCare = createDataCare(f.store, { data: f.data, exports: join(f.root, 'exports') }, {
    saveFile: async () => join(f.data, 'tracker.db'),
  });
  await assert.rejects(protectedCare.exportData('file'), /outside the live data/);
  await protectedCare.close();
});

test('import keeps local folder choices and privacy settings', async t => {
  const f = await fixture(t);
  f.store.saveCareSettings({ aiFolder: join(f.root, 'old-ai'), aiHideTitles: false });
  const old = await f.store.snapshot();
  f.store.saveCareSettings({ aiFolder: '', aiHideTitles: true });
  f.pickFile(old.path);
  const selected = await f.care.chooseImport();
  assert.ok(selected);
  await f.care.importData({ confirmation: selected.confirmation });
  const restored = await openWorkspaceStore(join(f.data, 'tracker.db.import'), undefined, true);
  try {
    assert.equal((restored.careSettings() as { aiFolder: string }).aiFolder, '');
    assert.equal((restored.careSettings() as { aiHideTitles: boolean }).aiHideTitles, true);
  } finally { restored.close(); }
});

test('a folder with other files gets a FocusFlow folder; NorthStar data is used or replaced', async t => {
  const f = await fixture(t);
  const busy = join(f.root, 'Documents');
  await mkdir(busy, { recursive: true });
  await writeFile(join(busy, 'notes.txt'), 'mine');
  f.pick(busy);
  assert.equal((await f.care.chooseDataFolder())?.directory, join(resolve(busy), 'FocusFlow'));
  f.pick(join(f.data, 'backups'));
  await assert.rejects(f.care.chooseDataFolder(), /outside/);
  f.pick(f.data);
  await assert.rejects(f.care.chooseDataFolder(), /already in this folder/);

  // Another NorthStar profile's data can be used as it is, or replaced with a backup kept.
  const other = join(f.root, 'older');
  const store = await openWorkspaceStore(join(other, 'tracker.db'));
  store.someday.add({ title: 'Older idea' });
  store.close();
  f.pick(other);
  const move = await f.care.chooseDataFolder();
  assert.equal(move?.directory, resolve(other));
  assert.ok(move?.existing);
  await assert.rejects(Promise.resolve().then(() => f.care.moveData({ confirmation: move!.confirmation, mode: 'copy' })), /how to use/);
  await f.care.moveData({ confirmation: move!.confirmation, mode: 'replace' });
  assert.deepEqual(titles(join(other, 'tracker.db')), ['Kept across folders']);
  const replaced = (await readdir(join(other, 'backups'))).filter(name => name.startsWith('replaced-') && name.endsWith('.db'));
  assert.equal(replaced.length, 1);
  assert.deepEqual(titles(join(other, 'backups', replaced[0]!)), ['Older idea']);
  await settle();

  // A database that is not NorthStar data is refused.
  const foreign = join(f.root, 'foreign');
  await mkdir(foreign);
  new DatabaseSync(join(foreign, 'tracker.db')).close();
  f.pick(foreign);
  await assert.rejects(f.care.chooseDataFolder(), /not NorthStar data/);
});

test('the saved data folder is read back and counts only while its database is there', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-care-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(readDataLocation(root), null);
  const chosen = join(root, 'chosen');
  saveDataLocation(root, chosen);
  assert.equal(readDataLocation(root), chosen);
  assert.equal(dataLocationReady(chosen), false);
  await mkdir(chosen);
  await writeFile(join(chosen, 'tracker.db'), '');
  assert.equal(dataLocationReady(chosen), true);
  saveDataLocation(root, null);
  assert.equal(readDataLocation(root), null);
  assert.equal(existsSync(join(root, 'data-location.json')), false);
  await writeFile(join(root, 'data-location.json'), '{"directory":"relative/path"}');
  assert.throws(() => readDataLocation(root), /could not read its saved data location/);
});

test('a data file exports as one verified copy, and an import waits for the next start', async t => {
  const f = await fixture(t);
  const exports = join(f.root, 'Documents');
  await mkdir(exports);
  f.pickFile(null);
  assert.deepEqual(await f.care.exportData('file'), { files: [] });
  f.pickFile(exports);
  const [exported] = (await f.care.exportData('file')).files;
  assert.ok(exported?.endsWith('.focusflow'));
  assert.deepEqual(titles(exported!), ['Kept across folders']);
  assert.deepEqual(f.revealed, [exported]);
  assert.equal((await readdir(join(f.data, 'backups'))).filter(name => name.startsWith('export-')).length, 0, 'The export leaves no extra backup.');

  // Another profile's data is checked, confirmed and staged beside the data until the next start.
  const other = join(f.root, 'other.db');
  const store = await openWorkspaceStore(other);
  store.someday.add({ title: 'From the other file' });
  store.close();
  f.pickFile(join(f.data, 'tracker.db'));
  await assert.rejects(f.care.chooseImport(), /in use/);
  const foreign = join(f.root, 'foreign.db');
  new DatabaseSync(foreign).close();
  f.pickFile(foreign);
  await assert.rejects(f.care.chooseImport(), /not NorthStar data/);
  f.pickFile(other);
  const chosen = await f.care.chooseImport();
  assert.equal(chosen?.file, resolve(other));
  await assert.rejects(Promise.resolve().then(() => f.care.importData({ file: foreign })), /again/);
  assert.deepEqual(await f.care.importData({ confirmation: chosen!.confirmation }), { restarting: true });
  assert.deepEqual(titles(join(f.data, 'tracker.db.import')), ['From the other file']);
  await settle();
  assert.equal(f.restarts(), 1);
});

test('a staged import takes the data file\'s place and keeps the old data in backups', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-care-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(applyPendingImport(root), false);
  const current = await openWorkspaceStore(join(root, 'tracker.db'));
  current.someday.add({ title: 'Current' });
  current.close();
  const before = await readFile(join(root, 'tracker.db'));
  await writeFile(join(root, 'tracker.db-journal'), 'journal');
  const imported = await openWorkspaceStore(join(root, 'tracker.db.import'));
  imported.someday.add({ title: 'Imported' });
  imported.close();
  assert.equal(applyPendingImport(root), true);
  assert.deepEqual(titles(join(root, 'tracker.db')), ['Imported']);
  assert.equal(existsSync(join(root, 'tracker.db.import')), false);
  const kept = (await readdir(join(root, 'backups'))).sort();
  assert.equal(kept.length, 2);
  assert.deepEqual(await readFile(join(root, 'backups', kept[0]!)), before);
  assert.ok(kept[1]!.endsWith('.db-journal'));
});

test('an import keeps changes the source still holds in its -wal file', async t => {
  const f = await fixture(t);
  const other = join(f.root, 'running.db');
  const store = await openWorkspaceStore(other);
  store.someday.add({ title: 'In the main file' });
  store.close();
  // Another copy of the app still has the file open with a committed change outside the main file.
  const running = new DatabaseSync(other);
  try {
    running.exec("PRAGMA journal_mode=WAL; INSERT INTO someday_items SELECT 'wal-row','Only in the log',created_at FROM someday_items LIMIT 1");
    f.pickFile(other);
    const chosen = await f.care.chooseImport();
    await f.care.importData({ confirmation: chosen!.confirmation });
    assert.deepEqual(titles(join(f.data, 'tracker.db.import')).sort(), ['In the main file', 'Only in the log']);
    assert.deepEqual((await readdir(f.data)).filter(name => name.startsWith('tracker.db.import')), ['tracker.db.import']);
    assert.equal(running.prepare('SELECT COUNT(*) AS n FROM someday_items').get()?.n, 2, 'The source is not changed.');
  } finally { running.close(); }
  await settle();
});

test('a backup that goes well leaves the data file as it was', async t => {
  const f = await fixture(t);
  const before = await readFile(join(f.data, 'tracker.db'));
  await f.care.backupNow();
  assert.deepEqual(await readFile(join(f.data, 'tracker.db')), before);
  assert.equal(f.store.careSettings(), null);
});

test('a restored workspace includes every write accepted before the move fence', async t => {
  const f = await fixture(t), target = join(f.root, 'move-fence');
  f.pick(target);
  const care = createDataCare({ ...f.store, async snapshot(label) {
    const snapshot = await f.store.snapshot(label);
    assert.throws(() => f.store.tasks.add({ title: 'Late write', plannedDate: '2026-11-27' }), /switching data/);
    return snapshot;
  } }, { data: f.data, exports: join(f.root, 'exports') }, {
    dataLocation: { defaultDirectory: f.data, choose: async () => target, save() {}, restart() {} },
  });
  f.store.tasks.add({ title: 'Accepted first', plannedDate: '2026-11-27' });
  const move = await care.chooseDataFolder();
  await care.moveData({ confirmation: move!.confirmation, mode: 'copy' });
  const restored = new DatabaseSync(join(target, 'tracker.db'), { readOnly: true });
  try { assert.deepEqual(restored.prepare('SELECT title FROM tasks').all().map(row => row.title), ['Accepted first']); }
  finally { restored.close(); await care.close(); }
});

test('import confirmation uses the checked copy after the original filename changes', async t => {
  const f = await fixture(t), selected = join(f.root, 'selected.db');
  const initial = await openWorkspaceStore(selected);
  initial.someday.add({ title: 'Checked copy' }); initial.close();
  f.pickFile(selected);
  const choice = await f.care.chooseImport();
  await rm(selected);
  const different = await openWorkspaceStore(selected);
  different.someday.add({ title: 'Later replacement' }); different.close();
  await f.care.importData({ confirmation: choice!.confirmation });
  assert.deepEqual(titles(join(f.data, 'tracker.db.import')), ['Checked copy']);
});

test('an unlisted daily database does not count as a backup', async t => {
  const f = await fixture(t), incomplete = await f.store.snapshot('daily-2026-11-27');
  await rm(incomplete.manifestPath);
  assert.equal((await f.care.status()).backups, 0);
  assert.equal((await f.care.backupNow()).backups, 1);
  assert.ok((await f.care.status()).lastBackup);
});

// Windows stops at 260 characters for a path without the long-path prefix, and a backup adds about 90.
test('data in a folder with a very long path opens, backs up, moves and upgrades', async t => {
  const f = await fixture(t);
  const deep = join(f.root, ...Array.from({ length: 4 }, () => 'a folder with a long name '.repeat(2).trim()));
  await mkdir(deep, { recursive: true });
  assert.ok(join(deep, 'tracker.db').length > 260, 'The data file itself is past the limit.');
  f.pick(deep);
  const move = await f.care.chooseDataFolder();
  await f.care.moveData({ confirmation: move!.confirmation, mode: 'copy' });
  const path = join(deep, 'tracker.db');
  const store = await openWorkspaceStore(path);
  const care = createDataCare(store, { data: deep, exports: join(f.root, 'exports') });
  try {
    assert.deepEqual(store.someday.list().map(item => item.title), ['Kept across folders']);
    const status = await care.backupNow();
    assert.equal(status.backups, 1);
    assert.equal(status.folderError, '');
    assert.equal((await care.exportData('file')).files.length, 1);
  } finally { await care.close(); store.close(); }
  // An older data file there gets its checked backup before the upgrade.
  const older = join(deep, 'older'); await mkdir(older);
  const old = new DatabaseSync(':memory:');
  for (const migration of MIGRATIONS.slice(0, -1)) old.exec(migration.sql);
  old.exec('PRAGMA user_version=' + (MIGRATIONS.length - 1));
  const short = join(f.root, 'older.db');
  old.prepare('VACUUM INTO ?').run(short); old.close();
  await copyFile(short, join(older, 'tracker.db'));
  (await openWorkspaceStore(join(older, 'tracker.db'))).close();
  assert.equal((await readdir(join(older, 'backups'))).filter(name => name.startsWith('before-migration-') && name.endsWith('.db')).length, 1);
});

test('backups can wait until the app quits', async t => {
  const f = await fixture(t);
  assert.equal((await f.care.status()).backupMode, 'daily');
  await assert.rejects(Promise.resolve().then(() => f.care.setPreferences({ backupMode: 'hourly' })), /when to back up/);
  assert.equal((await f.care.setPreferences({ backupMode: 'quit' })).backupMode, 'quit');
  assert.equal((await f.care.status()).lastBackup, null);
  await f.care.close();
  assert.equal((await readdir(join(f.data, 'backups'))).filter(name => name.startsWith('daily-') && name.endsWith('.db')).length, 1);
});
