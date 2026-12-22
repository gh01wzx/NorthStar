import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../src/database/schema.ts';
import { createActionClient } from '../src/client/actions.ts';
import { createProjectClient } from '../src/client/projects.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { placeOf } from '../src/shared/path.ts';
import { parseProjectView } from '../src/shared/project-codec.ts';
import { parseTaskView } from '../src/shared/task-codec.ts';

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-path-'));
  let now = new Date(2026, 10, 4, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const project = store.projects.addProject({ title: 'A video', description: 'It is online' });
  const stage = (title: string) => store.projects.addMilestone({ projectId: project.id, title });
  const step = (stageId: string, title: string, more: object = {}) => store.projects.addTicket({ milestoneId: stageId, title, ...more });
  const view = () => parseProjectView(JSON.parse(JSON.stringify(store.projects.view(project.id))));
  const place = () => placeOf(view());
  return { root, store, project, stage, step, view, place, at: (next: Date) => { now = next; } };
}

test('a project shows one stage and one step, and moves on only when the owner does', async t => {
  const { store, stage, step, place, view } = await fixture(t);
  assert.deepEqual([place().stage, place().stages, place().now], [null, 0, null]);
  const read = stage('Read'), write = stage('Write');
  assert.deepEqual([place().stage!.title, place().number, place().steps.length], ['Read', 1, 0]);
  const list = step(read.id, 'List five books', { firstStep: ' Open a note ', minutes: 15, acceptanceCriteria: 'Five titles' });
  const choose = step(read.id, 'Choose one'), outline = step(write.id, 'Outline');
  assert.deepEqual([list.firstStep, list.minutes, choose.firstStep, choose.minutes], ['Open a note', 15, '', null]);
  assert.deepEqual([place().now!.title, place().next!.title, place().done], ['List five books', 'Choose one', 0]);
  // Another one first, and back.
  store.projects.doFirst(choose.id);
  assert.deepEqual([place().now!.title, place().next!.title], ['Choose one', 'List five books']);
  store.projects.doFirst(list.id);
  // What is done keeps its place: the front is the front of what is open.
  store.projects.setStatus(list.id, 'done'); const third = step(read.id, 'Read it');
  store.projects.doFirst(third.id);
  assert.deepEqual(place().steps.map(item => item.title), ['List five books', 'Read it', 'Choose one']);
  store.projects.removeTicket(third.id); store.projects.setStatus(list.id, 'backlog');
  // A step that waits lets the next one come forward; one in progress keeps its place.
  store.projects.setBlocker(list.id, { reason: 'The library is closed' });
  assert.deepEqual([place().now!.title, place().waiting.map(item => item.title)], ['Choose one', ['List five books']]);
  store.projects.setBlocker(list.id, { reason: '' }); store.projects.setStatus(choose.id, 'in_progress');
  assert.equal(place().now!.title, 'List five books');
  store.projects.setStatus(list.id, 'done'); store.projects.setStatus(choose.id, 'done');
  // All steps done: the stage waits for the owner, who can still add to it.
  assert.deepEqual([place().stage!.title, place().now, place().done], ['Read', null, 2]);
  store.projects.finishMilestone(read.id, { finished: true });
  assert.deepEqual([place().stage!.title, place().number, place().now!.id], ['Write', 2, outline.id]);
  store.projects.finishMilestone(read.id, { finished: false });
  assert.equal(place().stage!.title, 'Read');
  store.projects.finishMilestone(read.id, { finished: true }); store.projects.setStatus(outline.id, 'done'); store.projects.finishMilestone(write.id, { finished: true });
  assert.deepEqual([place().stage, place().stages], [null, 2]);
  assert.equal(view().milestones.every(item => item.finishedAt === new Date(2026, 10, 4, 9).toISOString()), true);
});

test('stages and steps can be ordered, edited and removed, and what hangs on them follows', async t => {
  const { store, project, stage, step, view } = await fixture(t);
  const a = stage('A'), b = stage('B'), c = stage('C'), titles = () => view().milestones.map(item => item.title);
  store.projects.moveMilestone(c.id, { by: -1 }); assert.deepEqual(titles(), ['A', 'C', 'B']);
  store.projects.moveMilestone(a.id, { by: -1 }); store.projects.moveMilestone(b.id, { by: 1 }); store.projects.moveMilestone(a.id, { by: 5 });
  assert.deepEqual(titles(), ['A', 'C', 'B'], 'At the ends, and by more than one, nothing moves.');
  const one = step(a.id, 'One', { minutes: 20 }), two = step(a.id, 'Two'), other = step(b.id, 'Other');
  // What an edit leaves out stays.
  store.projects.editTicket(one.id, { title: 'One more' });
  assert.deepEqual([view().tickets[0]!.title, view().tickets[0]!.minutes], ['One more', 20]);
  store.projects.editTicket(one.id, { title: 'One', firstStep: 'Begin', minutes: null });
  assert.deepEqual([view().tickets[0]!.firstStep, view().tickets[0]!.minutes], ['Begin', null]);
  for (const bad of [{ minutes: 0 }, { minutes: 601 }, { minutes: 1.5 }, { minutes: '5' }, { firstStep: 4 }, { firstStep: 'x'.repeat(501) }]) assert.throws(() => store.projects.editTicket(one.id, { title: 'One', ...bad }));
  store.projects.setPrerequisites(other.id, { prerequisiteIds: [two.id] });
  store.putIntoToday(two.id);
  store.projects.removeTicket(two.id);
  assert.deepEqual([view().tickets.map(item => item.title), view().dependencies, store.tasks.view().due.map(task => task.title)], [['One', 'Other'], [], ['Two']], 'A task already in Today stays there.');
  store.projects.addIdea(project.id, { text: ' Use the story of the tower ', milestoneId: b.id });
  store.projects.addIdea(project.id, { text: 'Buy a better microphone' });
  store.projects.removeMilestone(b.id);
  assert.deepEqual([titles(), view().tickets.map(item => item.title)], [['A', 'C'], ['One']]);
  assert.deepEqual(view().ideas.map(item => [item.text, item.milestoneId]), [['Use the story of the tower', null], ['Buy a better microphone', null]]);
  // An idea becomes a step of the stage in front, or goes.
  store.projects.useIdea(view().ideas[0]!.id);
  assert.deepEqual(view().tickets.map(item => [item.title, item.milestoneId]), [['One', a.id], ['Use the story of the tower', a.id]]);
  store.projects.removeIdea(view().ideas[0]!.id); assert.deepEqual(view().ideas, []);
  for (const bad of [{}, { text: ' ' }, { text: 'x'.repeat(1001) }, { text: 'x', milestoneId: randomUUID() }]) assert.throws(() => store.projects.addIdea(project.id, bad));
  for (const work of [() => store.projects.removeTicket(randomUUID()), () => store.projects.removeMilestone(randomUUID()), () => store.projects.doFirst(randomUUID()), () => store.projects.useIdea(randomUUID())]) assert.throws(work, /not found|gone/);
  // Only the owner says that a project is about code; editing the name keeps it.
  store.projects.editProject(project.id, { title: 'A video', description: '', coding: true });
  store.projects.editProject(project.id, { title: 'Two videos' });
  assert.deepEqual(view().projects.map(item => [item.title, item.coding]), [['Two videos', true]]);
  assert.throws(() => store.projects.editProject(project.id, { title: 'x', coding: 'yes' }), /code/);
  store.projects.archiveProject(project.id, { archived: true }); store.projects.deleteProject(project.id, { confirm: true });
  assert.deepEqual(store.projects.view().projects, []);
});

test('a step that was cut is done with its last part, open again with one of them, and counts through its parts', async t => {
  const { store, stage, step, view, place } = await fixture(t);
  const read = stage('Read'), big = step(read.id, 'Read the book'), last = step(read.id, 'Write a page about it');
  store.split.apply('ticket', big.id, { titles: ['Chapter 1', 'Chapter 2'] });
  const find = (title: string) => view().tickets.find(item => item.title === title)!;
  assert.deepEqual(place().steps.map(item => item.title), ['Chapter 1', 'Chapter 2', 'Write a page about it'], 'The parts take the place of the whole.');
  assert.deepEqual(view().parts, { [big.id]: [find('Chapter 1').id, find('Chapter 2').id] });
  assert.throws(() => store.projects.setStatus(big.id, 'done'), /last part/);
  store.projects.setStatus(find('Chapter 1').id, 'done'); assert.equal(find('Read the book').status, 'backlog');
  store.projects.setStatus(find('Chapter 2').id, 'done'); assert.equal(find('Read the book').status, 'done');
  store.projects.setStatus(find('Chapter 2').id, 'backlog'); assert.equal(find('Read the book').status, 'backlog');
  // A part can be cut once more; the change moves up both levels.
  store.split.apply('ticket', find('Chapter 2').id, { titles: ['First half', 'Second half'] });
  store.projects.setStatus(find('First half').id, 'done'); store.projects.setStatus(find('Second half').id, 'done');
  assert.deepEqual([find('Chapter 2').status, find('Read the book').status, place().now!.id], ['done', 'done', last.id]);
  // Removing the only open part finishes the whole; removing the last one leaves an ordinary step.
  store.projects.setStatus(find('Second half').id, 'backlog'); store.projects.removeTicket(find('Second half').id);
  assert.deepEqual([find('Chapter 2').status, find('Read the book').status], ['done', 'done']);
  store.projects.setStatus(find('First half').id, 'backlog'); store.projects.removeTicket(find('First half').id);
  assert.deepEqual([find('Chapter 2').status, place().now!.title], ['backlog', 'Chapter 2']);
  store.projects.setStatus(find('Chapter 2').id, 'done');
  assert.equal(find('Read the book').status, 'done');
});

test('a habit carries a step: what is logged from then on counts, and only the owner finishes the step', async t => {
  const { store, stage, step, at } = await fixture(t);
  const habit = (title: string, unit: string) => store.tasks.addRecurrence({ title, plannedDate: '2026-11-04', frequency: 'daily', habit: true, mode: 'minutes', unit, plan: { rate: 10, target: 30 } });
  const reading = habit('Read', 'minutes'), pages = habit('Pages', 'count');
  const log = (title: string, minutes: number, day = '2026-11-04') => {
    const task = store.tasks.view().due.find(item => item.title === title)!;
    const unit = title === 'Read' ? 'minutes' : 'count';
    store.personal.mutate('log', { id: randomUUID(), day, subject: task.id, minutes, unit });
  };
  const books = stage('Books'), script = stage('Script'), book = step(books.id, 'Read the first book'), later = step(script.id, 'Read my own draft');
  assert.deepEqual(store.ticketHabits.choices(), [{ id: reading.id, title: 'Read', unit: 'minutes' }, { id: pages.id, title: 'Pages', unit: 'count' }]);
  log('Read', 20);
  at(new Date(2026, 10, 4, 10));
  store.ticketHabits.set(book.id, { habitId: reading.id, target: 300 });
  assert.deepEqual(store.ticketHabits.links()[book.id], { id: reading.id, title: 'Read', unit: 'minutes', amount: 0, target: 300 }, 'Only what is logged from now on counts.');
  log('Read', 25);
  at(new Date(2026, 10, 5, 9)); log('Read', 30, '2026-11-05');
  assert.equal(store.ticketHabits.links()[book.id]!.amount, 55);
  // Today says which step the habit carries: only one of the stage in front.
  store.ticketHabits.set(later.id, { habitId: reading.id, target: null });
  const view = parseTaskView(JSON.parse(JSON.stringify(store.tasks.view())));
  assert.deepEqual(view.steps, { [reading.id]: { id: book.id, step: 'Read the first book', projectId: book.projectId, project: 'A video', unit: 'minutes', amount: 55, target: 300 } });
  // A changed goal keeps the amount; another habit starts from zero.
  store.ticketHabits.set(book.id, { habitId: reading.id, target: 400 });
  assert.deepEqual([store.ticketHabits.links()[book.id]!.amount, store.ticketHabits.links()[book.id]!.target], [55, 400]);
  store.ticketHabits.set(book.id, { habitId: pages.id, target: null });
  assert.deepEqual(store.ticketHabits.links()[book.id], { id: pages.id, title: 'Pages', unit: 'count', amount: 0, target: null });
  for (const bad of [{ habitId: randomUUID(), target: null }, { habitId: pages.id, target: 0 }, { habitId: pages.id, target: '5' }, {}]) assert.throws(() => store.ticketHabits.set(book.id, bad));
  // The step is done when the owner says so; a done step and a deleted habit carry nothing.
  at(new Date(2026, 10, 5, 10)); log('Pages', 12, '2026-11-05');
  assert.equal(store.projects.view(book.projectId).tickets[0]!.status, 'backlog');
  store.projects.setStatus(book.id, 'done');
  assert.deepEqual([Object.keys(store.ticketHabits.links()), store.tasks.view().steps], [[later.id], {}]);
  store.personal.mutate('remove', { subject: reading.id, scope: 'plan' });
  assert.deepEqual(store.ticketHabits.links(), {});
  store.ticketHabits.set(later.id, { habitId: null, target: null });
});

test('data of schema 35 keeps its projects, its order and what was finished', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-path-migration-'));
  const P = randomUUID(), LATE = randomUUID(), path = join(root, 'tracker.db'), old = new DatabaseSync(path), at = (minute: number) => `2026-11-07T00:0${minute}:00Z`;
  for (const migration of MIGRATIONS.slice(0, 35)) old.exec(migration.sql);
  const ticket = old.prepare("INSERT INTO project_tickets(id,milestone_id,title,description,acceptance_criteria,status,execution_mode,created_at,updated_at,block_reason) VALUES(?,?,?,'','',?,'manual',?,?,'')");
  old.exec(`PRAGMA user_version=35;
    INSERT INTO projects VALUES('${P}','Plan','','${at(0)}'),('q','Code','','${at(1)}'),('r','Folder','','${at(2)}');
    INSERT INTO milestones VALUES('${LATE}','${P}','Second','','${at(3)}'),('early','${P}','First','','${at(2)}'),('empty','${P}','Third','','${at(4)}'),('m','q','Goal','','${at(0)}');
    INSERT INTO project_settings VALUES('r','{"revision":1,"sourcePath":"C:/code"}');`);
  ticket.run('b', 'early', 'B', 'done', at(2), at(6)); ticket.run('a', 'early', 'A', 'done', at(1), at(5));
  ticket.run('open', LATE, 'Open', 'backlog', at(1), at(1)); ticket.run('whole', LATE, 'Whole', 'review', at(2), at(2)); ticket.run('part', LATE, 'Part', 'done', at(3), at(3));
  ticket.run('c', 'm', 'Code step', 'backlog', at(1), at(1));
  old.exec(`INSERT INTO coding_tickets(ticket_id) VALUES('c'); INSERT INTO ticket_ai VALUES('whole','{"children":["part"]}');`);
  old.close();
  const store = await openWorkspaceStore(path);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const view = store.projects.view(P);
  assert.deepEqual(view.milestones.map(item => [item.title, item.finishedAt]), [['First', at(6)], ['Second', null], ['Third', null]], 'A stage whose steps are all done is finished, an empty one is not.');
  assert.deepEqual(view.tickets.map(item => [item.title, item.status, item.firstStep, item.minutes]), [['A', 'done', '', null], ['B', 'done', '', null], ['Open', 'backlog', '', null], ['Whole', 'done', '', null], ['Part', 'done', '', null]]);
  assert.deepEqual([placeOf(view).stage!.title, placeOf(view).now!.title, placeOf(view).steps.length], ['Second', 'Open', 2]);
  assert.deepEqual(view.projects.map(item => [item.title, item.coding]), [['Plan', false], ['Code', true], ['Folder', true]]);
  store.projects.addMilestone({ projectId: P, title: 'Fourth' });
  store.projects.addTicket({ milestoneId: LATE, title: 'New' });
  assert.deepEqual([store.projects.view(P).milestones.at(-1)!.title, placeOf(store.projects.view(P)).steps.at(-1)!.title], ['Fourth', 'New']);
});

test('the clients use the real routes and refuse malformed projects', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-path-http-'));
  const app = await startWorkspaceServer({ dataDirectory: root });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const transport = ((path: string, options?: RequestInit) => fetch(app.origin + path, { ...options, headers: { ...options?.headers, Origin: app.origin } })) as typeof fetch;
  const client = createProjectClient(transport), actions = createActionClient(transport);
  const made = await client.addProject({ title: 'Plan', description: '' }), id = made.selectedProjectId!;
  let view = await client.addMilestone(id, { title: 'One', description: '' });
  view = await client.addMilestone(id, { title: 'Two', description: '' });
  const [one, two] = view.milestones as [typeof view.milestones[0], typeof view.milestones[0]];
  view = await client.editMilestone(one!.id, { title: 'One', description: '', parent: two!.id }); assert.deepEqual(view.milestones.map(item => item.parent), [two!.id, null]);
  view = await client.editMilestone(one!.id, { title: 'One', description: '', parent: null }); assert.deepEqual(view.milestones.map(item => item.parent), [null, null]);
  view = await client.moveMilestone(two!.id, -1); assert.equal(view.milestones[0]!.id, two!.id);
  view = await client.addTicket({ title: 'Step', description: '', acceptanceCriteria: '', milestoneId: two!.id });
  const step = view.tickets[0]!.id;
  view = await client.addTicket({ title: 'Another', description: '', acceptanceCriteria: '', milestoneId: two!.id });
  view = await client.doFirst(view.tickets[1]!.id); assert.equal(placeOf(view).now!.title, 'Another');
  assert.deepEqual((await client.setHabit(step, null, null)).habits, {});
  // When a reply is lost, the same result can be sent again. Another one over it is refused.
  for (const text of ['Five titles', 'Five titles ']) assert.equal((await client.setResult(step, text, '')).tickets.find(item => item.id === step)!.result, 'Five titles');
  await assert.rejects(client.setResult(step, 'Six titles', ''), /changed on another device/);
  await assert.rejects(client.setHabit(step, randomUUID(), null), /habits/);
  view = await client.addIdea(id, 'Later', one!.id); assert.equal(view.ideas[0]!.milestoneId, one!.id);
  view = await client.useIdea(view.ideas[0]!.id); assert.deepEqual([view.ideas, view.tickets.length], [[], 3]);
  assert.deepEqual((await actions.read()).map(item => placeOf(item).now!.title), ['Another']);
  assert.equal((await actions.check()).length, 1);
  view = await client.removeTicket(step); assert.equal(view.tickets.length, 2);
  view = await client.finishMilestone(two!.id, true); assert.equal(placeOf(view).stage!.id, one!.id);
  view = await client.editProject(id, { title: 'Plan', description: 'Done', coding: true }); assert.equal(view.projects[0]!.coding, true);
  view = await client.removeMilestone(one!.id); assert.equal(view.milestones.length, 1);
  for (const path of ['milestones/' + two!.id + '/constructor', 'project-tickets/' + step + '/start', 'project-ideas/' + step + '/details', 'projects/' + id + '/finish']) {
    assert.equal((await transport('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 404, path);
  }
  for (const data of [{}, [null], [{ projects: [] }]]) await assert.rejects(createActionClient(async () => new Response(JSON.stringify(data))).read());
});
