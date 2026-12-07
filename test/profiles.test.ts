import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { APP_ID, localDataDirectory, prepareRoot, productName, productRoot, selectProfile } from '../src/runtime/profile.ts';
import { writeFileSync } from 'node:fs';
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
  return selectProfile({ packaged, args, localDataDirectory: root, checkoutDirectory: join(root, 'checkout'), schemaVersion });
}
const database = (directory: string) => join(directory, 'data', 'tracker.db');
const now = () => new Date(2026, 10, 5, 12);

test('default source, named review and installed data stay separate and reopen deterministically', async t => {
  const root = await fixture(t);
  const everyday = profile(root, true);
  assert.equal(everyday.directory, join(root, 'FocusFlow', 'desktop'));
  assert.equal(everyday.workspaceLabel, null);
  const development = profile(root);
  const review = profile(root, true, ['--review', 'PR-72']);
  assert.equal(development.workspaceLabel, 'Development');
  assert.equal(review.workspaceLabel, 'Review pr-72');
  assert.equal(review.directory, join(root, 'FocusFlow', 'workspaces', 'reviews', 'pr-72', `schema-${SCHEMA_VERSION}`));
  assert.equal(new Set([everyday.directory, development.directory, review.directory]).size, 3);
  assert.deepEqual(profile(root), development);
  assert.deepEqual(profile(root, false, ['--review', 'pr-72']), review);
  assert.notEqual(profile(root, false, ['--review', 'pr-73']).directory, review.directory);
  assert.notEqual(selectProfile({ packaged: false, args: [], localDataDirectory: root,
    checkoutDirectory: join(root, 'another-checkout'), schemaVersion: SCHEMA_VERSION }).directory, development.directory);
  assert.notEqual(profile(root, false, [], SCHEMA_VERSION + 1).directory, development.directory);
  assert.notEqual(profile(root, true, ['--review', 'pr-72'], SCHEMA_VERSION + 1).directory, review.directory);
  assert.equal(profile(root, true, ['--review']).workspaceLabel, 'Review local');
});

test('on a Mac everything lives in Documents/tools data under the name of the app, also after a new name', async t => {
  const home = await fixture(t), tools = join(home, 'Documents', 'tools data');
  assert.equal(productName(), 'NorthStar', 'The name comes from package.json.');
  assert.equal(productRoot(join(home, 'local'), home, 'win32', 'Other'), join(localDataDirectory(join(home, 'local')), 'FocusFlow'), 'Windows keeps its folder, whatever the name.');
  const first = productRoot(undefined, home, 'darwin', 'FocusFlow');
  assert.equal(first, join(tools, 'FocusFlow'));
  // What an earlier version kept in Application Support is copied once; the old folder stays.
  const earlier = join(home, 'Library', 'Application Support', 'FocusFlow', 'desktop', 'data');
  await mkdir(earlier, { recursive: true }); writeFileSync(join(earlier, 'tracker.db'), 'kept');
  await mkdir(first, { recursive: true });
  prepareRoot(first, home, 'darwin');
  assert.equal(await readFile(join(first, 'desktop', 'data', 'tracker.db'), 'utf8'), 'kept');
  assert.equal((await readFile(join(first, '.app-id'), 'utf8')).trim(), APP_ID);
  writeFileSync(join(earlier, 'tracker.db'), 'changed later'); prepareRoot(first, home, 'darwin');
  assert.equal(await readFile(join(first, 'desktop', 'data', 'tracker.db'), 'utf8'), 'kept', 'It is copied only once.');
  assert.equal(await readFile(join(earlier, 'tracker.db'), 'utf8'), 'changed later');
  // A sibling with no marker must not stop the search, even if it has the new name.
  await mkdir(join(tools, '00-other tool'));
  assert.equal(productRoot(undefined, home, 'darwin', 'New name'), first);
  await mkdir(join(tools, 'New name'));
  assert.equal(productRoot(undefined, home, 'darwin', 'New name'), first);
  const profile = selectProfile({ packaged: true, args: [], localDataDirectory: join(home, 'unused'), root: first, checkoutDirectory: home, schemaVersion: SCHEMA_VERSION });
  assert.equal(profile.directory, join(first, 'desktop'));
});

test('review names cannot select arbitrary paths or silently use an inherited test override', async t => {
  const root = await fixture(t);
  for (const name of ['', '..', '../desktop', 'a/b', 'a\\b', 'x:y', 'two words', '--other', 'a'.repeat(49)]) {
    assert.throws(() => profile(root, true, ['--review', name]), /review name/);
  }
  assert.throws(() => selectProfile({ packaged: true, args: ['--review', 'pr-72'], localDataDirectory: root,
    checkoutDirectory: root, schemaVersion: SCHEMA_VERSION, testProfile: join(root, 'test') }), /Clear FOCUSFLOW_TEST_PROFILE/);
  const custom = selectProfile({ packaged: true, args: [], localDataDirectory: root,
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
