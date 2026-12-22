import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { emptyAnswers } from '../src/shared/book.ts';
import { parseProjectView, parseTrail } from '../src/shared/project-codec.ts';
import { projectTables } from '../src/projects/tables.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-trail-'));
  let now = new Date(2026, 10, 2, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const project = store.projects.addProject({ title: 'A talk', description: '' });
  const view = () => parseProjectView(JSON.parse(JSON.stringify({ ...store.projects.view(project.id), ...store.personas.view() })));
  return { root, store, project, view, at: (next: Date) => { now = next; } };
}

test('every change of the path is kept, with what it was before', async t => {
  const { store, project, view } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  const step = store.projects.addTicket({ milestoneId: stage.id, title: 'Write a page' }), other = store.projects.addTicket({ milestoneId: stage.id, title: 'Read it aloud' });
  store.projects.editTicket(step.id, { title: 'Write two pages', description: '', acceptanceCriteria: '' });
  store.projects.setStatus(step.id, 'done'); store.projects.setStatus(step.id, 'backlog');
  store.projects.editMilestone(stage.id, { title: 'First draft', description: '' });
  store.projects.removeTicket(other.id);
  const trail = parseTrail(JSON.parse(JSON.stringify(store.projects.trail(project.id))));
  const of = (subject: string, change: string) => trail.filter(item => item.subject === subject && item.change === change);
  assert.deepEqual([of('stage', 'add').length, of('step', 'add').length], [1, 2]);
  assert.deepEqual(of('step', 'edit').map(item => [item.before!.title, item.after!.title, item.before!.status, item.after!.status]),
    [['Write a page', 'Write two pages', 'backlog', 'backlog'], ['Write two pages', 'Write two pages', 'backlog', 'done'], ['Write two pages', 'Write two pages', 'done', 'backlog']]);
  // Opened again, the step is open, but when it was done before stays in the trail.
  assert.equal(view().tickets[0]!.doneAt, null);
  assert.ok(typeof of('step', 'edit')[1]!.after!.done === 'string');
  assert.deepEqual([of('stage', 'edit')[0]!.before!.title, of('stage', 'edit')[0]!.after!.title], ['Draft', 'First draft']);
  assert.deepEqual(of('step', 'remove').map(item => item.before!.title), ['Read it aloud'], 'A deleted step is still known.');
  // A line taken out of the book is kept there too.
  store.books.add(project.id, { kind: 'feeling', data: { text: 'Hard going', minutes: 20 } });
  store.books.remove(view().log[0]!.id);
  assert.deepEqual(store.projects.trail(project.id).filter(item => item.subject === 'line').map(item => (item.before as { kind: string }).kind), ['feeling']);
  assert.throws(() => store.projects.trail('00000000-0000-0000-0000-000000000000'), /not found/);
});

test('a step keeps when it was begun, and a step done at once has no beginning', async t => {
  const { store, project, view, at } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  const begun = store.projects.addTicket({ milestoneId: stage.id, title: 'Begun' }), quick = store.projects.addTicket({ milestoneId: stage.id, title: 'Quick' });
  at(new Date(2026, 10, 3, 9)); store.putIntoToday(begun.id);
  at(new Date(2026, 10, 5, 9)); store.projects.setStatus(begun.id, 'done'); store.projects.setStatus(quick.id, 'done');
  store.projects.setStatus(begun.id, 'backlog'); store.projects.setStatus(begun.id, 'in_progress');
  const [first, second] = view().tickets;
  assert.deepEqual([first!.startedAt, second!.startedAt], [new Date(2026, 10, 3, 9).toISOString(), null], 'The first beginning stays.');
});

test('an archived project can come back, and a deleted one is gone with its whole record', async t => {
  const { store, project, view } = await fixture(t);
  const second = store.projects.addProject({ title: 'Second', description: '' });
  store.projects.archiveProject(project.id, { archived: true });
  assert.notEqual(view().projects.find(item => item.id === project.id)!.archivedAt, null);
  assert.equal(store.projects.view().selectedProjectId, second.id, 'An archived project is not opened first.');
  store.projects.archiveProject(project.id, { archived: false });
  assert.equal(view().projects.find(item => item.id === project.id)!.archivedAt, null);
  assert.deepEqual(store.projects.trail(project.id).map(item => [item.subject, item.change, (item.after as { archived: string | null }).archived === null]), [['project', 'edit', false], ['project', 'edit', true]]);
  // An experiment goes without being archived, but never without a confirmation.
  assert.throws(() => store.projects.deleteProject(project.id, {}), /Confirm before deleting/);
  store.projects.deleteProject(project.id, { confirm: true });
  assert.throws(() => store.projects.trail(project.id), /Project not found/);
  assert.deepEqual(store.projects.actions().map(item => item.projects[0]!.title), ['Second']);
});

test('the last day anything happened counts changes, lines and minutes of its habits', async t => {
  const { store, project, view, at } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  assert.equal(view().activeOn, '2026-11-02');
  const { id } = store.tasks.addRecurrence({ title: 'Writing', plannedDate: '2026-11-02', frequency: 'daily', habit: true, mode: 'minutes', unit: 'minutes', plan: { rate: 10, target: 30 } });
  store.books.save(project.id, { answers: { ...emptyAnswers, want: 'A talk', deaths: [{ id: 'd', text: 'Never begin' }], habitIds: [id] }, lock: true });
  at(new Date(2026, 10, 20, 9));
  const task = store.tasks.view().due.find(item => item.title === 'Writing')!;
  store.personal.mutate('log', { id: crypto.randomUUID(), day: '2026-11-20', subject: task.id, minutes: 30, unit: 'minutes' });
  assert.equal(view().activeOn, '2026-11-20', 'Minutes of its habit are a sign of life.');
  at(new Date(2026, 11, 8, 9)); store.projects.addTicket({ milestoneId: stage.id, title: 'Back to it' });
  assert.equal(view().activeOn, '2026-12-08');
  // Asked after a quiet while: going on is one line, stopping leads to the review.
  store.books.add(project.id, { kind: 'gate', data: { happened: '', guards: [], decision: 'stop', why: 'Other work came first', idle: true } });
  assert.equal(view().log.at(-1)!.kind, 'gate');
});

test('the AI folder gets every project as tables, without words when titles are hidden', async t => {
  const { store, project } = await fixture(t);
  store.books.save(project.id, { answers: { ...emptyAnswers, want: 'Twenty people listen', path: [{ id: 's', title: 'Draft', steps: [{ id: 'a', title: 'Write a page' }] }],
    guesses: [{ id: 'g', act: 'A story first', effect: 'they stay', sign: '20 of 20' }], deaths: [{ id: 'd', text: 'Too long' }], personas: ['Speaker'],
    holds: [{ persona: 'Speaker', traitId: null, text: 'Ten minutes at most', death: 'd' }], lacks: [{ id: 'l', text: 'A room', stepId: 'a' }],
    others: [{ id: 'o', who: 'The host', act: 'gives me a slot', why: 'needs a speaker' }] }, lock: true });
  const step = store.projects.view(project.id).tickets[0]!;
  store.books.add(project.id, { kind: 'feeling', data: { text: 'Fine', minutes: 25 }, ticketId: step.id });
  store.projects.setStatus(step.id, 'done');
  store.projects.archiveProject(store.projects.addProject({ title: 'Old', description: '' }).id, { archived: true });
  const tables = store.projectTables(false), rows = (file: string) => tables[file]![0];
  assert.deepEqual(rows('projects.csv').map(row => [row.id, row.title, row.goal, row.state]), [['P01', 'A talk', 'Twenty people listen', 'open'], ['P02', 'Old', '', 'archived']]);
  assert.deepEqual(rows('project-steps.csv').map(row => [row.step, row.title, row.status, row.minutesNoted, typeof row.done]), [['1.1', 'Write a page', 'done', 25, 'string']]);
  assert.deepEqual(rows('project-answers.csv').map(row => [row.question, row.text, row.came]).slice(0, 5),
    [['guess', 'A story first | they stay | 20 of 20', ''], ['death', 'Too long', ''], ['hold', 'Ten minutes at most', 'against: Too long'], ['missing', 'A room', 'solved in 1.1'], ['needed', 'The host | gives me a slot | needs a speaker', '']]);
  assert.ok(rows('project-changes.csv').some(row => row.subject === 'step' && row.change === 'edit' && String(row.after).includes('"done"')));
  assert.deepEqual(rows('personas.csv').map(row => [row.persona, row.line, row.from]), [['Speaker', 'Ten minutes at most', 'A talk']]);
  const hidden = projectTables(store.projects.actions(), {}, store.personas.view().personas, true);
  assert.deepEqual(hidden['projects.csv']![0].map(row => [row.title, row.goal]), [['P01', ''], ['P02', '']]);
  assert.ok(Object.values(hidden).every(([items]) => !JSON.stringify(items).match(/talk|Twenty|Write a page|Speaker|story|room|host|slot/i)), 'No words leave with hidden titles.');
});

test('the migration adds the trail without touching what is there', async t => {
  const { root, store, project } = await fixture(t);
  store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  const db = new DatabaseSync(join(root, 'tracker.db'), { readOnly: true });
  try {
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM project_trail').get() as { n: number }).n, 1);
    assert.equal((db.prepare('SELECT archived_at AS at FROM projects').get() as { at: string | null }).at, null);
  } finally { db.close(); }
});
