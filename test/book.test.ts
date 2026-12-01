import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createProjectClient } from '../src/client/projects.ts';
import { localDay } from '../src/shared/calendar.ts';
import { cleanAnswers, dueOf, effortAgainstPlan, emptyAnswers, endOf, guardsOf, isAnswers, isEntry, missingAnswers, readAnswers } from '../src/shared/book.ts';
import type { Answers, Decision, Entry, Guard, Way } from '../src/shared/book.ts';
import { placeOf } from '../src/shared/path.ts';
import { parseProjectView } from '../src/shared/project-codec.ts';
import { parseTaskView } from '../src/shared/task-codec.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

const answers = (more: Partial<Answers> = {}): Answers => ({ ...emptyAnswers, want: 'A talk people remember',
  effort: [{ cause: 'The draft never gets read aloud', rule: 'Read every page to a friend', test: '' }], ...more });
const gate = (decision: Decision): Entry => ({ kind: 'gate', data: { happened: 'Half of it', surprise: '', guards: [{ text: 'Read every page to a friend', kept: 'lost' }], decision, why: 'It still holds' } });
const review: Entry = { kind: 'review', data: { happened: 'It worked', met: 'even', cause: 'direction', next: '', feeling: '' } };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-book-'));
  let now = new Date(2026, 10, 2, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const project = store.projects.addProject({ title: 'A talk', description: '' });
  const view = () => parseProjectView(JSON.parse(JSON.stringify(store.projects.view(project.id))));
  const habit = (title: string, unit: 'minutes' | 'count' = 'minutes') => {
    const { id } = store.tasks.addRecurrence({ title, plannedDate: '2026-11-02', frequency: 'daily', habit: true, mode: 'minutes', unit, plan: { rate: 10, target: 30 } });
    const log = (minutes: number) => {
      const task = store.tasks.view().due.find(item => item.title === title)!;
      store.personal.mutate('log', { id: randomUUID(), day: localDay(now), subject: task.id, minutes, unit });
    };
    return { id, log };
  };
  return { root, store, project, view, habit, add: (entry: unknown, at: object = {}) => store.books.add(project.id, { ...entry as object, ...at }), at: (next: Date) => { now = next; } };
}

test('the answers are a draft until they are locked, and never change afterwards', async t => {
  const { store, project, view, add, at } = await fixture(t);
  assert.deepEqual([view().book, view().log, view().effort], [null, [], { total: 0, week: 0, weeks: [] }]);
  store.books.save(project.id, { answers: { ...emptyAnswers, want: 'Something' } });
  assert.deepEqual([view().book!.answers.want, view().book!.lockedAt], ['Something', null]);
  // What it will be and one way it may fail come first; the rest may stay open.
  assert.deepEqual(missingAnswers(emptyAnswers), ['want', 'guards']);
  assert.throws(() => store.books.save(project.id, { answers: { ...emptyAnswers, want: 'x' }, lock: true }), /one way it may fail/);
  assert.throws(() => add({ kind: 'addition', data: { question: 'want', text: 'More' } }), /Nothing is locked/);
  at(new Date(2026, 10, 3, 10));
  store.books.save(project.id, { answers: answers({ ways: [{ text: ' A video ', chosen: true, why: ' It reaches more ' }, { text: ' ', chosen: false, why: '' }, { text: 'A text', chosen: false, why: '' }],
    direction: [{ cause: ' Nobody cares ', rule: '', test: ' Tell a friend ' }, { cause: ' ', rule: ' ', test: '' }, { cause: 'It is flat', rule: 'One story each', test: '' }] }), lock: true });
  const book = view().book!;
  assert.equal(book.startedAt, new Date(2026, 10, 2, 9).toISOString());
  assert.equal(book.lockedAt, new Date(2026, 10, 3, 10).toISOString());
  assert.deepEqual(book.answers.ways, [{ text: 'A video', chosen: true, why: 'It reaches more' }, { text: 'A text', chosen: false, why: '' }]);
  assert.deepEqual(book.answers.direction, [{ cause: 'Nobody cares', rule: '', test: 'Tell a friend' }, { cause: 'It is flat', rule: 'One story each', test: '' }]);
  const locked = [{ side: 'direction', cause: 'Nobody cares', rule: '', test: 'Tell a friend' }, { side: 'effort', cause: 'The draft never gets read aloud', rule: 'Read every page to a friend', test: '' },
    { side: 'direction', cause: 'It is flat', rule: 'One story each', test: '' }];
  assert.deepEqual(guardsOf(book.answers), locked, 'The first of each side, then the next.');
  assert.equal(view().projects[0]!.description, 'A talk people remember');
  assert.throws(() => store.books.save(project.id, { answers: answers({ want: 'Something easier' }), lock: true }), /locked/);
  assert.throws(() => store.books.save(project.id, { answers: answers() }), /locked/);
  // Memory may add, but the first answer stays.
  add({ kind: 'addition', data: { question: 'want', text: 'And they can repeat it' } });
  assert.deepEqual([view().book!.answers.want, view().log.map(entry => entry.kind)], ['A talk people remember', ['addition']]);
  // One more way to fail can be added on the way, and stays.
  add({ kind: 'addition', data: { question: 'effort', text: 'I get ill', rule: 'Two spare days a week' } });
  assert.deepEqual(guardsOf(view().book!.answers, view().log), [...locked, { side: 'effort', cause: 'I get ill', rule: 'Two spare days a week', test: '' }]);
  assert.throws(() => store.books.remove(view().log[0]!.id), /record/);
});

test('only answers and lines of the right shape are kept', async t => {
  const { store, project, add } = await fixture(t);
  for (const bad of [null, {}, { ...answers(), want: 1 }, answers({ confidence: 101 }), answers({ hours: 0 }), answers({ until: '2026-02-30' }), answers({ direction: [{ cause: 'x', rule: 'x'.repeat(251), test: '' }] }), answers({ direction: Array(6).fill({ cause: 'x', rule: '', test: '' }) as Guard[] }), { ...answers(), effort: null },
    answers({ ways: Array(7).fill({ text: 'x', chosen: true, why: '' }) as Way[] }), { ...answers(), ways: [{ text: 'x' }] }, { ...answers(), habitIds: [5] }]) {
    assert.equal(isAnswers(bad), false);
    assert.throws(() => store.books.save(project.id, { answers: bad }));
  }
  assert.equal(isAnswers(cleanAnswers(answers({ confidence: 60, hours: 2.5, until: '2026-12-24' }))), true);
  for (const bad of [{}, { kind: 'feeling', data: { text: ' ', minutes: null } }, { kind: 'feeling', data: { text: 'x', minutes: 0.5 } }, { kind: 'gate', data: { ...gate('go').data, guards: [{ text: 'x', kept: 'maybe' }] } }, { kind: 'review', data: { ...review.data, met: 'nearly' } }, { kind: 'addition', data: { question: 'effort', text: 'x', rule: 5 } }, { kind: 'gate', data: {} }, { kind: 'gate', data: { ...gate('go').data, decision: 'maybe' } },
    { kind: 'fact', data: { text: 'x', note: '' } }, { kind: 'signal', data: { text: '', response: '' } }, { kind: 'other', data: { text: 'x' } }]) {
    assert.equal(isEntry(bad), false);
    assert.throws(() => add(bad));
  }
  const other = store.projects.addProject({ title: 'Other', description: '' }), stage = store.projects.addMilestone({ projectId: other.id, title: 'Elsewhere' });
  assert.throws(() => add({ kind: 'feeling', data: { text: 'x', minutes: null } }, { milestoneId: stage.id }), /this project/);
  assert.throws(() => store.books.add(randomUUID(), review), /not found/);
  assert.throws(() => store.books.remove(randomUUID()), /gone/);
});

test('a drift towards a foreseen failure is kept, and putting it right becomes the step in front', async t => {
  const { store, project, view, add } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  store.projects.addTicket({ milestoneId: stage.id, title: 'Write a page' });
  add({ kind: 'signal', data: { text: 'Three days without a page', response: '' } });
  assert.equal(placeOf(view()).now!.title, 'Write a page');
  add({ kind: 'signal', data: { text: 'Three days without a page', response: ' Read one page to a friend ' } });
  assert.deepEqual([placeOf(view()).now!.title, placeOf(view()).next!.title], ['Read one page to a friend', 'Write a page']);
  assert.equal(view().log.filter(entry => entry.kind === 'signal').length, 2);
  // Lines may go again; a step that goes leaves its line in the record.
  const first = placeOf(view()).now!;
  add({ kind: 'feeling', data: { text: 'That was pleasant', minutes: 20 } }, { ticketId: first.id });
  store.projects.removeTicket(first.id);
  const line = view().log.at(-1)!;
  assert.deepEqual([line.kind, line.ticketId], ['feeling', null]);
  store.books.remove(line.id);
  assert.equal(view().log.some(entry => entry.kind === 'feeling'), false);
  // Everything goes with the project.
  store.projects.deleteProject(project.id, { confirm: true });
  assert.equal(store.projects.view().projects.some(item => item.id === project.id), false);
});

test('a decision at the end of a stage moves on, and a review closes the project', async t => {
  const { store, project, view, add, at } = await fixture(t);
  const end = () => endOf(view());
  store.books.save(project.id, { answers: answers(), lock: true });
  const draft = store.projects.addMilestone({ projectId: project.id, title: 'Draft' }), talk = store.projects.addMilestone({ projectId: project.id, title: 'Give it' });
  assert.equal(end(), 'open');
  add(gate('go'), { milestoneId: draft.id });
  assert.equal(placeOf(view()).stage!.id, talk.id);
  at(new Date(2026, 10, 5, 9)); add(gate('stop'), { milestoneId: talk.id });
  assert.deepEqual([placeOf(view()).stage!.id, end()], [talk.id, 'review']);
  at(new Date(2026, 10, 6, 9)); add(gate('turn'));
  assert.equal(end(), 'open');
  add(gate('shrink'), { milestoneId: talk.id });
  assert.deepEqual([placeOf(view()).stage, end()], [null, 'review']);
  at(new Date(2026, 10, 7, 9)); add(review);
  assert.equal(end(), 'closed');
  assert.throws(() => store.books.remove(view().log.at(-1)!.id), /record/);
  // Opened again, or with a new stage, it goes on.
  store.projects.finishMilestone(talk.id, { finished: false });
  assert.equal(end(), 'open');
  store.projects.finishMilestone(talk.id, { finished: true });
  assert.equal(end(), 'closed');
  at(new Date(2026, 10, 8, 9)); const again = store.projects.addMilestone({ projectId: project.id, title: 'Give it again' });
  assert.equal(end(), 'open');
  // A project that was stopped is over with its review, until a stage is added.
  at(new Date(2026, 10, 9, 9)); add(gate('stop'), { milestoneId: again.id });
  assert.equal(end(), 'review');
  at(new Date(2026, 10, 10, 9)); add(review);
  assert.equal(end(), 'closed');
  at(new Date(2026, 10, 11, 9)); store.projects.addMilestone({ projectId: project.id, title: 'Another try' });
  assert.equal(end(), 'open');
  // Without a book nothing has to be looked back on.
  const old = store.projects.addProject({ title: 'Old', description: '' }), only = store.projects.addMilestone({ projectId: old.id, title: 'Only' });
  assert.equal(endOf(store.projects.view(old.id)), 'open');
  store.projects.finishMilestone(only.id, { finished: true });
  assert.equal(endOf(store.projects.view(old.id)), 'closed');
});

test('the day written down before asks for a decision once', () => {
  const book = { answers: answers({ until: '2026-11-10' }), startedAt: '2026-11-02T09:00:00.000Z', lockedAt: '2026-11-02T09:00:00.000Z' };
  const entry = (at: Date) => ({ ...gate('go'), id: randomUUID(), ticketId: null, milestoneId: null, at: at.toISOString() });
  assert.equal(dueOf(book, [], '2026-11-09'), false);
  assert.equal(dueOf(book, [entry(new Date(2026, 10, 9, 9))], '2026-11-10'), true);
  assert.equal(dueOf(book, [entry(new Date(2026, 10, 10, 9))], '2026-11-12'), false);
  assert.equal(dueOf({ ...book, lockedAt: null }, [], '2026-11-12'), false);
});

test('the effort of a project is what its own habits and steps gave, and nothing else', async t => {
  const { store, project, view, add, habit, at } = await fixture(t);
  const speaking = habit('Speaking'), reading = habit('Reading'), running = habit('Running'), pages = habit('Pages', 'count');
  speaking.log(50); reading.log(50);
  at(new Date(2026, 10, 3, 9));
  assert.throws(() => store.books.link(project.id, { habitIds: [speaking.id] }), /questions/);
  store.books.save(project.id, { answers: answers({ hours: 4, habitIds: [speaking.id] }), lock: true });
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  const step = store.projects.addTicket({ milestoneId: stage.id, title: 'Read a book' }), count = store.projects.addTicket({ milestoneId: stage.id, title: 'Ten pages' });
  at(new Date(2026, 10, 3, 10)); speaking.log(30); running.log(45); reading.log(5);
  at(new Date(2026, 10, 3, 11));
  store.ticketHabits.set(step.id, { habitId: reading.id, target: null }); store.ticketHabits.set(count.id, { habitId: pages.id, target: null });
  at(new Date(2026, 10, 3, 12)); reading.log(20); pages.log(7);
  add({ kind: 'feeling', data: { text: '', minutes: 15 } }, { ticketId: step.id });
  // Minutes from the links on; neither other habits nor counts of something.
  assert.deepEqual(view().effort, { total: 65, week: 65, weeks: [{ week: '2026-11-02', minutes: 65 }] });
  // The same habit on a step and on the project counts once.
  at(new Date(2026, 10, 3, 13));
  store.ticketHabits.set(count.id, { habitId: speaking.id, target: null });
  assert.equal(view().effort.total, 65);
  at(new Date(2026, 10, 3, 14)); speaking.log(40);
  assert.equal(view().effort.total, 105);
  // A done step stops counting.
  store.projects.setStatus(step.id, 'done');
  assert.equal(view().tickets.find(item => item.id === step.id)!.doneAt, new Date(2026, 10, 3, 14).toISOString());
  at(new Date(2026, 10, 9, 9)); reading.log(60); speaking.log(10);
  assert.deepEqual(view().effort, { total: 115, week: 10, weeks: [{ week: '2026-11-02', minutes: 105 }, { week: '2026-11-09', minutes: 10 }] });
  store.projects.setStatus(step.id, 'backlog');
  assert.equal(view().tickets.find(item => item.id === step.id)!.doneAt, null);
  store.projects.setStatus(step.id, 'done');
  // The plan is counted from the start: a week at least, so the first day does not look like failure.
  assert.deepEqual(effortAgainstPlan(view().book, view().effort, '2026-11-03'), { planned: 240, share: 175 / 240 });
  assert.equal(effortAgainstPlan(view().book, view().effort, '2026-11-16')!.planned, 480);
  assert.equal(effortAgainstPlan(null, view().effort, '2026-11-16'), null);
  // A project that is over gets nothing more, until it is opened again.
  store.projects.finishMilestone(stage.id, { finished: true });
  at(new Date(2026, 10, 9, 10)); add(review);
  at(new Date(2026, 10, 9, 11)); speaking.log(30);
  assert.equal(view().effort.total, 175);
  store.projects.finishMilestone(stage.id, { finished: false });
  assert.equal(view().effort.total, 205);
  // The link may change, the expectation may not.
  const before = view().effort.total;
  store.books.link(project.id, { habitIds: [speaking.id, running.id, running.id] });
  assert.deepEqual([view().book!.answers.habitIds, view().book!.answers.hours], [[speaking.id, running.id], 4]);
  assert.equal(view().effort.total, before + 45, 'A second habit gives its minutes too.');
  for (const bad of [[pages.id], [randomUUID()], 5, running.id]) assert.throws(() => store.books.link(project.id, { habitIds: bad }), /timed habits/);
  store.books.link(project.id, { habitIds: [] });
  assert.deepEqual(view().book!.answers.habitIds, []);
});

test('the book is saved over the local service', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-book-http-'));
  const server = await startWorkspaceServer({ dataDirectory: root, clock: () => new Date(2026, 10, 2, 9) });
  t.after(async () => { await server.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const { origin } = server, client = createProjectClient((input, init) => fetch(new URL(String(input), origin), { ...init, headers: { ...init?.headers, Origin: origin } }));
  const id = (await client.addProject({ title: 'A talk', description: '' })).selectedProjectId!;
  assert.equal((await client.saveBook(id, answers())).book!.lockedAt, null);
  assert.notEqual((await client.saveBook(id, answers(), true)).book!.lockedAt, null);
  const stage = (await client.addMilestone(id, { title: 'Draft', description: '' })).milestones[0]!;
  const view = await client.addEntry(id, { kind: 'fact', data: { text: 'A room costs 40', note: 'https://example.org', question: null } }, { milestoneId: stage.id });
  assert.deepEqual(view.log.map(entry => [entry.kind, entry.milestoneId]), [['fact', stage.id]]);
  assert.deepEqual((await client.removeEntry(view.log[0]!.id)).log, []);
  assert.equal((await client.linkHabits(id, [])).book!.answers.habitIds.length, 0);
  await assert.rejects(client.saveBook(id, answers()), /locked/);
  await assert.rejects(client.addEntry(id, { kind: 'signal', data: { text: '', response: '' } }), /Write a line/);
  await assert.rejects(client.removeEntry(randomUUID()), /gone/);
});

test('answers of earlier forms are read, and stay as they were saved', async t => {
  const { root, store, project, view, habit } = await fixture(t), speaking = habit('Speaking');
  const earlier = { want: 'A talk', other: 'A podcast', why: 'Fewer listen', until: '2026-12-31', expect: 'Twenty people', confidence: 60, lose: 'A month',
    direction: [{ cause: 'It is flat', rule: 'One story each' }, { cause: 'It is long', rule: '' }], test: 'Tell a friend', effort: { cause: 'No draft', rule: 'A page a day' }, hours: 3, habitId: 'h' };
  const { other, why, test: early, habitId, ...same } = earlier;
  assert.deepEqual([other, why, early, habitId], ['A podcast', 'Fewer listen', 'Tell a friend', 'h']);
  assert.deepEqual(readAnswers(earlier), { ...emptyAnswers, ...same, ways: [{ text: 'A podcast', chosen: false, why: 'Fewer listen' }], habitIds: ['h'],
    direction: [{ cause: 'It is flat', rule: 'One story each', test: 'Tell a friend' }, { cause: 'It is long', rule: '', test: '' }], effort: [{ cause: 'No draft', rule: 'A page a day', test: '' }] });
  for (const bad of [null, {}, { want: 5 }, { direction: 'x' }, { ...earlier, hours: 'x' }]) assert.equal(isAnswers(readAnswers(bad)), true);
  store.books.save(project.id, { answers: answers() });
  const db = new DatabaseSync(join(root, 'tracker.db'));
  try {
    // A draft from before goes on in the new form: what is written now is not covered by the old fields.
    db.prepare('UPDATE project_books SET answers_json=?').run(JSON.stringify(earlier));
    const ways = [{ text: 'A podcast', chosen: false, why: '' }, { text: 'A walk', chosen: true, why: 'Nobody is afraid there' }];
    store.books.save(project.id, { answers: { ...view().book!.answers, ways, direction: [], habitIds: [] } });
    assert.deepEqual([view().book!.answers.ways, view().book!.answers.direction, view().book!.answers.habitIds], [ways, [], []]);
    store.books.save(project.id, { answers: answers(), lock: true });
    db.prepare('UPDATE project_books SET answers_json=?').run(JSON.stringify(earlier));
    db.prepare("INSERT INTO project_log(id,project_id,kind,data_json,created_at) VALUES('n',?,'need','{\"text\":\"x\"}','2026-11-02T09:00:00.000Z')").run(project.id);
    assert.deepEqual([view().book!.answers.expect, view().log], ['Twenty people', []], 'What is no longer used is left out, not refused.');
    store.books.link(project.id, { habitIds: [speaking.id] });
    const { habitId: _gone, ...rest } = earlier;
    assert.deepEqual(JSON.parse(String(db.prepare('SELECT answers_json AS a FROM project_books').get()!.a)), { ...rest, habitIds: [speaking.id] });
  } finally { db.close(); }
});

test('a result belongs to a step, and to the task made from it', async t => {
  const { store, project, view } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' }), step = store.projects.addTicket({ milestoneId: stage.id, title: 'Find three books' });
  const tasks = () => parseTaskView(JSON.parse(JSON.stringify(store.tasks.view())));
  store.projects.setResult(step.id, { text: ' One, two, three ' });
  assert.equal(view().tickets[0]!.result, 'One, two, three');
  // Put into Today, both sides show and change the same text.
  store.putIntoToday(step.id);
  const task = tasks().due[0]!;
  assert.deepEqual(tasks().notes, { [task.id]: 'One, two, three' });
  store.tasks.note(task.id, { text: 'One, two, four' });
  store.tasks.resolve(task.id, 'completed');
  assert.deepEqual([view().tickets[0]!.result, view().tickets[0]!.status, tasks().notes[task.id]], ['One, two, four', 'done', 'One, two, four']);
  store.projects.setResult(step.id, { text: '' });
  assert.deepEqual(tasks().notes, {});
  // Any other task has a note of its own, open or done.
  const call = store.tasks.add({ title: 'Call the bank', plannedDate: '2026-11-02', frequency: 'none', note: ' Ask about the fee ' });
  assert.deepEqual(tasks().notes, { [call.id]: 'Ask about the fee' });
  store.tasks.resolve(call.id, 'completed');
  store.tasks.note(call.id, { text: 'It is 12 a month\nwritten down' });
  assert.equal(tasks().notes[call.id], 'It is 12 a month\nwritten down');
  store.tasks.note(call.id, { text: ' ' });
  assert.deepEqual(tasks().notes, {});
  for (const bad of [{}, { text: 5 }, { text: 'x'.repeat(4001) }]) {
    assert.throws(() => store.tasks.note(call.id, bad), /4000/); assert.throws(() => store.projects.setResult(step.id, bad), /4000/);
  }
  assert.throws(() => store.tasks.add({ title: 'x', plannedDate: '2026-11-02', frequency: 'none', note: 5 }), /4000/);
  assert.equal(store.tasks.note(randomUUID(), { text: 'x' }), undefined);
  assert.throws(() => store.projects.setResult(randomUUID(), { text: 'x' }), /not found/);
});

test('the migration adds the book without touching what is there', async t => {
  const { root, store, project } = await fixture(t);
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' }), step = store.projects.addTicket({ milestoneId: stage.id, title: 'Write a page' });
  store.projects.setStatus(step.id, 'done');
  const db = new DatabaseSync(join(root, 'tracker.db'), { readOnly: true });
  const doneAt = (id: string) => (db.prepare('SELECT done_at AS at FROM project_tickets WHERE id=?').get(id) as { at: string | null }).at;
  assert.equal(doneAt(step.id), new Date(2026, 10, 2, 9).toISOString());
  assert.deepEqual(['project_books', 'project_log'].map(name => (db.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get() as { n: number }).n), [0, 0]);
  db.close();
});
