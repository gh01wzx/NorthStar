import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { MIGRATIONS } from '../src/database/schema.ts';
import { cleanPath, emptyAnswers, isAnswers, needsNumber } from '../src/shared/book.ts';
import type { PlanStage } from '../src/shared/book.ts';
import { upgradeReplicaImage } from '../src/shared/browser-workspace.ts';
import { placeOf } from '../src/shared/path.ts';
import { parseProjectView, parseTrail } from '../src/shared/project-codec.ts';
import { inOrder, moved, ownersFor, parentOf, partsOf, without } from '../src/shared/stages.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

const stage = (id: string, parent: string | null = null) => ({ id, parent });
const ids = (list: { id: string }[]) => list.map(item => item.id).join(' ');
// A film is sound, pictures and handing it over. The sound is made of a script and music.
const film = [stage('sound'), stage('script', 'sound'), stage('music', 'sound'), stage('pictures'), stage('hand over')];

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-stages-'));
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => new Date(2026, 10, 2, 9));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const project = store.projects.addProject({ title: 'A film', description: '' });
  const view = () => parseProjectView(JSON.parse(JSON.stringify(store.projects.view(project.id))));
  const add = (title: string, parent?: string) => store.projects.addMilestone({ projectId: project.id, title, ...(parent ? { parent } : {}) }).id;
  const titles = () => view().milestones.map(item => item.title);
  const owner = (title: string) => { const list = view().milestones; return parentOf(list, list.find(item => item.title === title)!)?.title ?? null; };
  return { root, store, project, view, add, titles, owner };
}

test('what a stage is made of comes before it', () => {
  assert.equal(ids(inOrder(film)), 'script music sound pictures hand over');
  assert.equal(ids(partsOf(film, null)), 'sound pictures hand over');
  assert.equal(ids(partsOf(film, 'sound')), 'script music');
  assert.equal(ids(inOrder([{ id: 'one' }, { id: 'two' }])), 'one two', 'A plan from before has no belonging and keeps its order.');
});

test('a stage that belongs to nothing known, or to itself in a circle, stands on its own and is never lost', () => {
  const broken = [stage('a', 'gone'), stage('b', 'c'), stage('c', 'b'), stage('d', 'd')];
  assert.deepEqual(broken.map(item => parentOf(broken, item)), [null, null, null, null]);
  assert.equal(ids(inOrder(broken)), 'a b c d');
  assert.equal(ids(inOrder([stage('x', 'b'), ...broken])), 'a x b c d', 'What hangs on a circle still has a place.');
});

test('a stage may belong to any other but itself and its own parts, moves among its neighbors, and leaves its parts behind', () => {
  assert.equal(ids(ownersFor(film, 'sound')), 'pictures hand over');
  assert.equal(ids(ownersFor(film, 'script')), 'sound music pictures hand over');
  assert.equal(ids(moved(film, 'music', -1)), 'music script sound pictures hand over');
  assert.equal(ids(moved(film, 'pictures', -1)), 'pictures script music sound hand over', 'The parts go along.');
  assert.equal(ids(moved(film, 'script', -1)), ids(inOrder(film)), 'The first one has nowhere to go.');
  const left = without(film, 'sound');
  assert.equal(ids(left), 'script music pictures hand over');
  assert.ok(left.every(item => item.parent === null));
});

test('a written plan is put in order, and the parts of an unnamed stage move one up', () => {
  const plan = (id: string, title: string, parent?: string | null): PlanStage => ({ id, title, steps: [], ...(parent === undefined ? {} : { parent }) });
  const clean = cleanPath([plan('film', 'Film'), plan('blank', ' ', 'film'), plan('script', ' Script ', 'blank')]);
  assert.deepEqual(clean.map(item => [item.title, item.parent ?? null]), [['Script', 'film'], ['Film', null]]);
  assert.ok(isAnswers({ ...emptyAnswers, path: [plan('a', 'A', 'b')] }) && isAnswers({ ...emptyAnswers, path: [plan('a', 'A')] }));
  assert.ok(!isAnswers({ ...emptyAnswers, path: [{ ...plan('a', 'A'), parent: 5 }] }));
});

test('the lock keeps what belongs to what, and the first step is in the innermost stage', async t => {
  const { store, project, view, owner, titles } = await fixture(t);
  store.books.save(project.id, { answers: { ...emptyAnswers, want: 'The film is online', deaths: [{ id: 'd', text: 'Never cut' }], path: [
    { id: 'sound', title: 'Sound', steps: [{ id: 'r', title: 'Record' }] }, { id: 'script', title: 'Script', parent: 'sound', steps: [{ id: 'w', title: 'Write a page' }] },
    { id: 'online', title: 'Online', parent: null, steps: [] }] }, lock: true });
  assert.deepEqual([titles(), owner('Script'), owner('Sound')], [['Script', 'Sound', 'Online'], 'Sound', null]);
  const place = placeOf(view());
  assert.deepEqual([place.stage!.title, place.number, place.now!.title, place.owner?.title], ['Script', 1, 'Write a page', 'Sound']);
  const [rows] = store.projectTables(false)['project-stages.csv']!;
  assert.deepEqual(rows.map(row => [row.title, row.partOf]), [['Script', 2], ['Sound', ''], ['Online', '']]);
});

test('stages are added into others, moved, taken out and kept in a possible order', async t => {
  const { store, project, add, titles, owner, view } = await fixture(t);
  const sound = add('Sound'), pictures = add('Pictures'), script = add('Script', sound);
  assert.deepEqual(titles(), ['Script', 'Sound', 'Pictures']);
  const music = add('Music'); store.projects.editMilestone(music, { title: 'Music', description: '', parent: sound });
  assert.deepEqual([titles(), owner('Music')], [['Script', 'Music', 'Sound', 'Pictures'], 'Sound']);
  store.projects.moveMilestone(music, { by: -1 }); store.projects.moveMilestone(pictures, { by: -1 });
  assert.deepEqual(titles(), ['Pictures', 'Music', 'Script', 'Sound']);
  store.projects.editMilestone(music, { title: 'Songs', description: '' });
  assert.equal(owner('Songs'), 'Sound', 'A new name does not change where it belongs.');
  // Neither a circle nor a stage of another project.
  const other = store.projects.addMilestone({ projectId: store.projects.addProject({ title: 'Else', description: '' }).id, title: 'Far' }).id, before = view().milestones;
  for (const [id, parent] of [[sound, script], [sound, sound], [sound, other]] as const) assert.throws(() => store.projects.editMilestone(id, { title: 'Sound', description: '', parent }), /cannot belong to itself or to one of its own parts/);
  assert.throws(() => add('Lost', other), /Choose a stage of this project/);
  assert.throws(() => store.projects.editMilestone(sound, { title: 'Sound', description: '', parent: 5 }), /Choose a stage of this project/);
  assert.deepEqual(view().milestones, before);
  // Without the stage around them, its parts belong to the project.
  store.projects.removeMilestone(sound);
  assert.deepEqual([titles(), owner('Songs'), owner('Script')], [['Pictures', 'Songs', 'Script'], null, null]);
  // The trail keeps what a stage belonged to before.
  const names: Record<string, string> = { [sound]: 'Sound' }, owners = parseTrail(JSON.parse(JSON.stringify(store.projects.trail(project.id))))
    .filter(item => item.subject === 'stage' && item.change === 'edit' && item.before!.parent !== item.after!.parent)
    .map(item => [item.after!.title, names[String(item.before!.parent)] ?? null, names[String(item.after!.parent)] ?? null]);
  assert.deepEqual(owners, [['Music', null, 'Sound'], ['Songs', 'Sound', null], ['Script', 'Sound', null]]);
});

test('schema 46 leaves earlier stages on their own, in the database and in a saved copy', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-stages-'));
  const file = join(root, 'tracker.db'), db = new DatabaseSync(file);
  for (const migration of MIGRATIONS.filter(item => item.version <= 45)) db.exec(migration.sql);
  const columns = () => db.prepare('PRAGMA table_info(milestones)').all().map(row => String(row.name));
  assert.ok(!columns().includes('parent_id'));
  db.exec(`PRAGMA user_version=45;
    INSERT INTO projects(id,title,description,created_at) VALUES('p','A film','','2026-11-01T09:00:00.000Z');
    INSERT INTO milestones(id,project_id,title,description,created_at,position) VALUES('m1','p','Script','','2026-11-01T09:00:00.000Z',1),('m2','p','Sound','','2026-11-01T09:00:00.000Z',2);`);
  const row = Object.values(db.prepare("SELECT * FROM milestones WHERE id='m1'").get()!) as (string | number | null)[];
  db.close();
  const store = await openWorkspaceStore(file, () => new Date(2026, 10, 2, 9));
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  assert.deepEqual(store.projects.view('p').milestones.map(item => [item.title, item.parent]), [['Script', null], ['Sound', null]]);
  const added = new DatabaseSync(file, { readOnly: true });
  try { assert.equal(added.prepare('PRAGMA table_info(milestones)').all().at(-1)!.name, 'parent_id'); } finally { added.close(); }
  assert.deepEqual(upgradeReplicaImage({ milestones: [row] }, 45).milestones, [[...row, null]]);
});

test('a guess without a number in what will be seen gets a hint', () => {
  assert.deepEqual(['', '  ', 'more people watch', 'better than the others', '\u9ad8\u4e8e\u4ee5\u5f80'].map(needsNumber), [false, false, true, true, true]);
  assert.deepEqual(['30%', 'from 200 to 400', 'twice as many', 'nobody leaves', '\u4e00\u534a\u7684\u4eba'].map(needsNumber), [false, false, false, false, false]);
});
