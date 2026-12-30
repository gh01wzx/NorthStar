import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_ID, browserDirectory, documentsDirectory, moveFolder, notesDirectory, prepareRoot, productName, productRoot, profilePorts, selectProfile,
  separateBrowserData } from '../src/runtime/profile.ts';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { MIGRATIONS, SCHEMA_VERSION } from '../src/database/schema.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-profiles-'));
  t.after(async () => {
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('focusflow-profiles-'));
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function profile(root: string, packaged = false, args: string[] = [], schemaVersion = SCHEMA_VERSION) {
  return selectProfile({ packaged, args, root: join(root, 'NorthStar'), checkoutDirectory: join(root, 'checkout'), schemaVersion });
}
const database = (directory: string) => join(directory, 'data', 'tracker.db');
const now = () => new Date(2026, 10, 5, 12);

test('default source, named review and installed data stay separate and reopen deterministically', async t => {
  const root = await fixture(t);
  const everyday = profile(root, true);
  assert.equal(everyday.directory, join(root, 'NorthStar'), 'The everyday data sits in the folder of the app itself.');
  assert.equal(everyday.workspaceLabel, null);
  const development = profile(root);
  const review = profile(root, true, ['--review', 'PR-72']);
  assert.equal(development.workspaceLabel, 'Development');
  assert.equal(review.workspaceLabel, 'Review pr-72');
  assert.equal(review.directory, join(root, 'NorthStar', 'workspaces', 'reviews', 'pr-72', `schema-${SCHEMA_VERSION}`));
  assert.equal(new Set([everyday.directory, development.directory, review.directory]).size, 3);
  assert.deepEqual(profile(root), development);
  assert.deepEqual(profile(root, false, ['--review', 'pr-72']), review);
  assert.notEqual(profile(root, false, ['--review', 'pr-73']).directory, review.directory);
  assert.notEqual(selectProfile({ packaged: false, args: [], root: join(root, 'NorthStar'),
    checkoutDirectory: join(root, 'another-checkout'), schemaVersion: SCHEMA_VERSION }).directory, development.directory);
  assert.notEqual(profile(root, false, [], SCHEMA_VERSION + 1).directory, development.directory);
  assert.notEqual(profile(root, true, ['--review', 'pr-72'], SCHEMA_VERSION + 1).directory, review.directory);
  assert.equal(profile(root, true, ['--review']).workspaceLabel, 'Review local');
});

const put = (path: string, text = 'kept') => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const portsOf = (key: string) => {
  const first = 20_000 + parseInt(createHash('sha256').update(key).digest('hex').slice(0, 8), 16) % 20_000;
  return [0, 1, 2, 3, 4].map(step => first + step);
};
const notesOf = (key: string) => createHash('sha256').update(key).digest('hex').slice(0, 8);

test('the data lives in Documents/tools data under the name of the app on both computers', async t => {
  const home = await fixture(t);
  assert.equal(productName(), 'NorthStar', 'The name comes from package.json.');
  const documents = join(home, 'Documents');
  assert.equal(productRoot(documents), join(documents, 'tools data', 'NorthStar'));
  assert.equal(documentsDirectory(undefined, {}, home, 'darwin'), documents);
  assert.equal(documentsDirectory(join(home, 'Moved'), {}, home, 'win32'), join(home, 'Moved'), 'Windows uses the folder it reports.');
  assert.equal(documentsDirectory(join(home, 'Moved'), { FOCUSFLOW_DOCUMENTS: join(home, 'test') }, home, 'win32'), join(home, 'test'));
});

test('Windows moves its data from the local app data into Documents, without the desktop folder', async t => {
  const home = await fixture(t), local = join(home, 'local'), root = productRoot(join(home, 'Documents'));
  const legacy = join(local, 'FocusFlow'), everyday = join(legacy, 'desktop'), key = everyday.toLowerCase();
  put(join(everyday, 'data', 'tracker.db'));
  put(join(everyday, 'windows-link.bin'));
  put(join(everyday, 'Local State'), 'key');
  put(join(everyday, 'GraphiteDawnCache', 'data_0'), 'cache');
  put(join(everyday, 'Local Storage', 'leveldb', 'CURRENT'), 'draft');
  put(join(legacy, 'workspaces', 'reviews', 'slips', 'schema-45', 'data', 'tracker.db'), 'review');
  put(join(local, 'FocusFlow-notes', notesOf(key), 'n1', 'answer.md'), 'answer');
  put(join(local, 'FocusFlow-notes', 'other', 'n2', 'answer.md'), 'other answer');
  put(join(dirname(root), 'Leaf', 'learning.sqlite3'), 'leaf');
  prepareRoot(root, local, home, 'win32');
  assert.ok(!existsSync(legacy) && !existsSync(join(local, 'FocusFlow-notes')), 'Nothing is left behind.');
  assert.ok(!existsSync(join(root, 'desktop')));
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.equal(readFileSync(join(root, 'windows-link.bin'), 'utf8'), 'kept');
  assert.equal(readFileSync(join(root, 'workspaces', 'reviews', 'slips', 'schema-45', 'data', 'tracker.db'), 'utf8'), 'review');
  assert.equal(readFileSync(join(root, '.app-id'), 'utf8').trim(), APP_ID);
  assert.equal(readFileSync(join(dirname(root), 'Leaf', 'learning.sqlite3'), 'utf8'), 'leaf', 'Other tools keep their folders.');
  // The notes and the ports stay the same, so an answer and what the page kept are still found.
  assert.equal(notesDirectory(root, root, false, 'win32'), join(root, 'ai-notes', notesOf(key)));
  assert.equal(readFileSync(join(root, 'ai-notes', notesOf(key), 'n1', 'answer.md'), 'utf8'), 'answer');
  assert.equal(readFileSync(join(root, 'ai-notes', 'other', 'n2', 'answer.md'), 'utf8'), 'other answer');
  assert.deepEqual(profilePorts(root), portsOf(key));
  prepareRoot(root, local, home, 'win32');
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'kept', 'A second start changes nothing.');

  // What Electron keeps for its pages, with the key of the saved connections, moves to the local app data.
  const browser = browserDirectory(local, root, root, false);
  assert.equal(browser, join(local, 'NorthStar', 'browser', 'personal'));
  separateBrowserData(root, browser);
  assert.equal(readFileSync(join(browser, 'Local State'), 'utf8'), 'key');
  assert.equal(readFileSync(join(browser, 'Local Storage', 'leveldb', 'CURRENT'), 'utf8'), 'draft');
  assert.ok(!existsSync(join(root, 'Local State')) && !existsSync(join(root, 'Local Storage')));
  assert.ok(existsSync(join(root, 'data', 'tracker.db')) && existsSync(join(root, 'windows-link.bin')));
  separateBrowserData(root, browser);
  assert.equal(readFileSync(join(browser, 'Local State'), 'utf8'), 'key');
  assert.equal(readFileSync(join(browser, 'GraphiteDawnCache', 'data_0'), 'utf8'), 'cache');

  // An earlier version left this one cache behind. It goes, unless something else is in the folder.
  const left = join(root, 'GraphiteDawnCache');
  for (const name of ['index', 'data_0', 'data_3', 'f_00000a']) put(join(left, name), 'old cache');
  put(join(left, 'mine.txt'), 'mine');
  separateBrowserData(root, browser);
  assert.deepEqual(readdirSync(left).sort(), ['data_0', 'data_3', 'f_00000a', 'index', 'mine.txt']);
  rmSync(join(left, 'mine.txt'));
  separateBrowserData(root, browser);
  assert.ok(!existsSync(left), 'The old cache is gone.');
  assert.equal(readFileSync(join(browser, 'GraphiteDawnCache', 'data_0'), 'utf8'), 'cache', 'The cache in use stays.');
  assert.ok(existsSync(join(root, 'data', 'tracker.db')) && existsSync(join(root, 'windows-link.bin')));
  const review = join(root, 'workspaces', 'reviews', 'slips', 'schema-45');
  assert.match(browserDirectory(local, root, review, false), /[\\/]NorthStar[\\/]browser[\\/][0-9a-f]{16}$/);
  assert.equal(browserDirectory(local, root, join(home, 'test'), true), join(home, 'test', 'browser'));
});

test('a Mac renames the folder of the earlier name and moves the everyday data up', async t => {
  const home = await fixture(t), local = join(home, 'Library', 'Application Support'), documents = join(home, 'Documents');
  const tools = join(documents, 'tools data'), earlier = join(tools, 'FocusFlow'), everyday = join(earlier, 'desktop');
  put(join(earlier, '.app-id'), APP_ID + '\n');
  put(join(everyday, 'data', 'tracker.db'));
  put(join(everyday, 'devices.json'), '{}');
  put(join(earlier, 'workspaces', 'reviews', 'x', 'schema-45', 'data', 'tracker.db'), 'review');
  put(join(earlier, 'ai-notes', notesOf(everyday), 'n1', 'answer.md'), 'answer');
  put(join(tools, '00-other tool', 'file'), 'other');
  const root = productRoot(documents);
  prepareRoot(root, local, home, 'darwin');
  assert.ok(!existsSync(earlier) && !existsSync(join(root, 'desktop')));
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.equal(readFileSync(join(root, 'devices.json'), 'utf8'), '{}');
  assert.equal(readFileSync(join(root, 'workspaces', 'reviews', 'x', 'schema-45', 'data', 'tracker.db'), 'utf8'), 'review');
  assert.equal(notesDirectory(root, root, false, 'darwin'), join(root, 'ai-notes', notesOf(everyday)));
  assert.equal(readFileSync(join(root, '.moved-from'), 'utf8').trim(), everyday);
  assert.equal(readFileSync(join(tools, '00-other tool', 'file'), 'utf8'), 'other');

  // A later name takes the folder along.
  const renamed = productRoot(documents, 'New name');
  prepareRoot(renamed, local, home, 'darwin');
  assert.ok(!existsSync(root));
  assert.equal(readFileSync(join(renamed, 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.equal(notesDirectory(renamed, renamed, false, 'darwin'), join(renamed, 'ai-notes', notesOf(everyday)));
});

test('what a much older Mac version kept in Application Support is copied once and stays', async t => {
  const home = await fixture(t), local = join(home, 'Library', 'Application Support'), root = productRoot(join(home, 'Documents'));
  const earlier = join(local, 'FocusFlow', 'desktop', 'data');
  put(join(earlier, 'tracker.db'));
  prepareRoot(root, local, home, 'darwin');
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.equal(readFileSync(join(root, '.app-id'), 'utf8').trim(), APP_ID);
  writeFileSync(join(earlier, 'tracker.db'), 'changed later');
  prepareRoot(root, local, home, 'darwin');
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'kept', 'It is copied only once.');
  assert.equal(readFileSync(join(earlier, 'tracker.db'), 'utf8'), 'changed later');
});

test('data in two folders stops the move, and a stopped move goes on at the next start', async t => {
  const home = await fixture(t), local = join(home, 'local'), root = productRoot(join(home, 'Documents'));
  put(join(local, 'FocusFlow', 'desktop', 'data', 'tracker.db'), 'old');
  put(join(root, 'data', 'tracker.db'), 'new');
  assert.throws(() => prepareRoot(root, local, home, 'win32'), /more than one folder/);
  assert.equal(readFileSync(join(local, 'FocusFlow', 'desktop', 'data', 'tracker.db'), 'utf8'), 'old');
  assert.equal(readFileSync(join(root, 'data', 'tracker.db'), 'utf8'), 'new');

  // A move that stopped halfway through the desktop folder.
  const other = join(home, 'other'), next = productRoot(join(other, 'Documents'));
  put(join(next, '.app-id'), APP_ID + '\n');
  put(join(next, 'desktop', 'exports', 'a.csv'));
  put(join(next, 'data', 'tracker.db'));
  prepareRoot(next, join(other, 'local'), other, 'win32');
  assert.ok(!existsSync(join(next, 'desktop')));
  assert.ok(existsSync(join(next, 'exports', 'a.csv')) && existsSync(join(next, 'data', 'tracker.db')));

  // A copy to another drive that stopped before the old folder was removed.
  const third = join(home, 'third'), thirdRoot = productRoot(join(third, 'Documents'));
  put(join(third, 'local', 'FocusFlow.moving', 'desktop', 'data', 'tracker.db'));
  prepareRoot(thirdRoot, join(third, 'local'), third, 'win32');
  assert.ok(!existsSync(join(third, 'local', 'FocusFlow.moving')));
  assert.equal(readFileSync(join(thirdRoot, 'data', 'tracker.db'), 'utf8'), 'kept');
});

test('a move to another drive copies the folder whole before it removes the old one', async t => {
  const home = await fixture(t), from = join(home, 'from'), to = join(home, 'drive', 'to');
  put(join(from, 'data', 'tracker.db'));
  mkdirSync(dirname(to), { recursive: true });
  let first = true;
  moveFolder(from, to, (source, target) => {
    if (first) { first = false; throw Object.assign(new Error('other drive'), { code: 'EXDEV' }); }
    renameSync(source, target);
  });
  assert.equal(readFileSync(join(to, 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.ok(!existsSync(from) && !existsSync(from + '.moving') && !existsSync(to + '.partial'));
});

test('review names cannot select arbitrary paths or silently use an inherited test override', async t => {
  const root = await fixture(t);
  for (const name of ['', '..', '../desktop', 'a/b', 'a\\b', 'x:y', 'two words', '--other', 'a'.repeat(49)]) {
    assert.throws(() => profile(root, true, ['--review', name]), /review name/);
  }
  assert.throws(() => selectProfile({ packaged: true, args: ['--review', 'pr-72'], root,
    checkoutDirectory: root, schemaVersion: SCHEMA_VERSION, testProfile: join(root, 'test') }), /Clear FOCUSFLOW_TEST_PROFILE/);
  const custom = selectProfile({ packaged: true, args: [], root,
    checkoutDirectory: root, schemaVersion: SCHEMA_VERSION, testProfile: join(root, 'test') });
  assert.deepEqual(custom, { directory: join(root, 'test'), workspaceLabel: null });
});

test('new review data starts empty, reopens with its edits, and leaves everyday data alone', async t => {
  const root = await fixture(t);
  const everyday = database(profile(root, true).directory);
  let personal = await openWorkspaceStore(everyday, now);
  personal.tasks.add({ title: 'Everyday sentinel', plannedDate: '2026-11-05' });
  personal.close();
  const original = await readFile(everyday);

  const review = database(profile(root, true, ['--review', 'pr-72']).directory);
  let store = await openWorkspaceStore(review, now);
  const first = store.tasks.view();
  assert.deepEqual([first.due, first.upcoming, first.history, first.recurrences], [[], [], [], []]);
  assert.deepEqual(store.projects.view().projects, []);
  const task = store.tasks.add({ title: 'My review task', plannedDate: '2026-11-05' });
  const project = store.projects.addProject({ title: 'My review project' });
  const milestone = store.projects.addMilestone({ projectId: project.id, title: 'Review milestone' });
  store.projects.addTicket({ milestoneId: milestone.id, title: 'Review ticket' });
  const saved = store.tasks.view();
  const projects = store.projects.view();
  store.close();
  store = await openWorkspaceStore(review, now);
  try {
    assert.deepEqual(store.tasks.view(), saved);
    assert.deepEqual(store.projects.view(), projects);
    assert.ok(store.tasks.view().due.some(item => item.id === task.id));
  } finally { store.close(); }
  assert.deepEqual(await readFile(everyday), original);
  personal = await openWorkspaceStore(everyday, now);
  try {
    assert.deepEqual(personal.tasks.view().due.map(value => value.title), ['Everyday sentinel']);
    assert.equal(personal.projects.view().projects.length, 0);
  } finally { personal.close(); }
});

test('older and newer review formats remain untouched; migration needs an explicit separate copy', async t => {
  const root = await fixture(t);
  const args = ['--review', 'version-trial'];
  const old = database(profile(root, true, args, 4).directory);
  await mkdir(dirname(old), { recursive: true });
  const db = new DatabaseSync(old);
  for (const migration of MIGRATIONS.slice(0, 4)) db.exec(migration.sql);
  db.exec('PRAGMA user_version=4');
  db.prepare('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)')
    .run('old', 'Keep the old review', '2026-11-05', 'pending', now().toISOString(), null, null);
  db.close();
  const before = await readFile(old);
  const newer = database(profile(root, true, args, SCHEMA_VERSION + 1).directory);
  await mkdir(dirname(newer), { recursive: true });
  const future = new DatabaseSync(newer);
  future.exec(`PRAGMA user_version=${SCHEMA_VERSION + 1}`); future.close();
  const futureBytes = await readFile(newer);
  const current = database(profile(root, true, args).directory);
  const sample = await openWorkspaceStore(current, now); sample.close();
  assert.deepEqual(await readFile(old), before);
  assert.deepEqual(await readFile(newer), futureBytes);
  const oldReader = new DatabaseSync(old, { readOnly: true });
  try { assert.equal(oldReader.prepare('PRAGMA user_version').get()?.user_version, 4); }
  finally { oldReader.close(); }

  const trial = database(profile(root, true, ['--review', 'migration-copy']).directory);
  await mkdir(dirname(trial), { recursive: true });
  await copyFile(old, trial);
  const migrated = await openWorkspaceStore(trial, now);
  try {
    assert.deepEqual(migrated.tasks.view().due.map(value => value.title), ['Keep the old review']);
    assert.equal(migrated.projects.view().projects.length, 0, 'Existing copies must never receive examples.');
  } finally { migrated.close(); }
  assert.deepEqual(await readFile(old), before);
  assert.equal((await readdir(join(dirname(trial), 'backups'))).filter(name => name.endsWith('.db')).length, 1);
});

test('workspace notice and title are escaped and absent from the everyday page', async t => {
  const root = await fixture(t);
  const sample = await startWorkspaceServer({ dataDirectory: join(root, 'sample'), clock: now, workspaceLabel: '<script>Review</script>' });
  const personal = await startWorkspaceServer({ dataDirectory: join(root, 'everyday'), clock: now });
  try {
    const html = await (await fetch(sample.origin)).text();
    assert.match(html, /role="note"/);
    assert.match(html, /<strong>Separate workspace<\/strong>/);
    assert.match(html, /&lt;script&gt;Review&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>Review/);
    assert.match(html, /<title>NorthStar - &lt;script&gt;Review/);
    const ordinary = await (await fetch(personal.origin)).text();
    assert.doesNotMatch(ordinary, /workspace-notice|workspace-notice-placeholder|Your everyday data stays separate/);
    assert.match(ordinary, /<title>NorthStar<\/title>/);
  } finally { await sample.close(); await personal.close(); }
});
