import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { createNotes } from '../src/workspace/notes.ts';
import { appLink, LINK_LIMIT, readAnswer, withoutBadLinks } from '../src/shared/notes.ts';
import { parseTaskView } from '../src/shared/task-codec.ts';
import { parseProjectView } from '../src/shared/project-codec.ts';
import { notesDirectory } from '../src/runtime/profile.ts';

const titles = (text: string) => readAnswer(text).tickets.map(ticket => ticket.title);

test('an answer is read from JSON, from JSON inside prose, or from a plain list', () => {
  const json = JSON.stringify({ tickets: [{ title: ' Find  a flat ', note: 'Two rooms', done: 'A viewing is booked', coding: false, after: [] }, { title: 'Book the movers', after: [1] }] });
  const expected = [{ title: 'Find a flat', note: 'Two rooms', done: 'A viewing is booked', coding: false, after: [] }, { title: 'Book the movers', note: '', done: '', coding: false, after: [1] }];
  for (const text of [json, '\uFEFF' + json, 'Here you go:\r\n\r\n```json\r\n' + json + '\r\n```\r\nGood luck!', 'Sure. ' + json + ' Tell me if you need more.', '```\n{"draft":1}\n```\n```json\n' + json + '\n```']) {
    assert.deepEqual(readAnswer(text), { tickets: expected, rest: '' }, text.slice(0, 30));
  }
  assert.deepEqual(titles('[{"title":"One"},{"title":"Two"}]'), ['One', 'Two']);
  assert.deepEqual(titles('["One","Two"]'), ['One', 'Two']);
  assert.deepEqual(titles('Plan:\n1. **Find a flat**\n2) Book the movers\n- [ ] Pack\n\u2022 Say goodbye\n3\u3001\u641b\u5bb6'), ['Find a flat', 'Book the movers', 'Pack', 'Say goodbye', '\u641b\u5bb6']);
  assert.deepEqual(readAnswer('I need to know your budget first.'), { tickets: [], rest: 'I need to know your budget first.' });
  assert.deepEqual(readAnswer(''), { tickets: [], rest: '' });
});

test('what cannot be used is kept as text, and a long answer is cut to seven', () => {
  const mixed = readAnswer(JSON.stringify({ tickets: [{ title: 'Good', after: [3] }, { note: 'No title' }, { title: 'Also good', coding: 'yes', after: [1, 2, 9, 'x'] }, 7] }));
  // The links count the list as it was sent. The circle between the two is cut once, at the first.
  assert.deepEqual(mixed.tickets.map(ticket => [ticket.title, ticket.coding, ticket.after]), [['Good', false, []], ['Also good', false, [1]]]);
  assert.match(mixed.rest, /No title/);
  const many = readAnswer(JSON.stringify(Array.from({ length: 12 }, (_, index) => ({ title: 'Step ' + (index + 1), after: index ? [index] : [] }))));
  assert.equal(many.tickets.length, 7);
  assert.equal(many.rest, 'Step 8\nStep 9\nStep 10\nStep 11\nStep 12');
  assert.equal(readAnswer(JSON.stringify([{ title: 'x'.repeat(900) }])).tickets[0]!.title.length, 200);
  assert.deepEqual(withoutBadLinks([{ after: [2] }, { after: [3] }, { after: [1, 3, 2, 0, 4] }]).map(item => item.after), [[], [], [1, 2]]);
  for (const odd of ['{"tickets":"none"}', '{"tickets":[]}', '[[["x"]]]', '{'.repeat(5000), '{"__proto__":{"tickets":[{"title":"x"}]}}']) assert.ok(Array.isArray(readAnswer(odd).tickets));
});

test('links carry only a prompt and a folder', () => {
  assert.equal(appLink('claude', 'Read & do', 'C:\\My notes'), 'claude://code/new?q=Read%20%26%20do&folder=C%3A%5CMy%20notes');
  assert.equal(appLink('chatgpt', '\u8bfb', '/a b'), 'codex://threads/new?prompt=%E8%AF%BB&path=%2Fa%20b');
  // Notes stay outside every profile, so the data is not one folder up.
  const root = join('root', 'local'), notes = notesDirectory(root, join(root, 'FocusFlow', 'desktop'), false);
  assert.ok(notes.startsWith(join(root, 'FocusFlow-notes')) && notes !== notesDirectory(root, join(root, 'FocusFlow', 'other'), false));
});

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-notes-'));
  let now = new Date(2026, 10, 4, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true }); });
  const project = store.projects.addProject({ title: 'Move house' });
  const milestone = store.projects.addMilestone({ projectId: project.id, title: 'First' });
  const ticket = (title: string, executionMode: 'manual' | 'codex' = 'manual') => store.projects.addTicket({ milestoneId: milestone.id, title, executionMode });
  const find = (id: string) => store.projects.view(project.id).tickets.find(item => item.id === id)!;
  return { root, store, project, milestone, ticket, find, at: (next: Date) => { now = next; } };
}

test('a ticket put into Today follows the task made from it, both ways', async t => {
  const { store, project, ticket, find, at } = await fixture(t);
  const pack = ticket('Pack the books');
  assert.equal(store.putIntoToday(pack.id), project.id);
  const task = store.tasks.view().due.find(item => item.title === 'Pack the books')!;
  assert.deepEqual([find(pack.id).status, store.planned()[pack.id], task.recurrenceId], ['in_progress', '2026-11-04', null]);
  const view = store.tasks.view();
  assert.deepEqual(view.tickets[task.id], { id: pack.id, projectId: project.id, project: 'Move house' });
  assert.deepEqual(parseTaskView(JSON.parse(JSON.stringify(view))), JSON.parse(JSON.stringify(view)));
  assert.throws(() => store.putIntoToday(pack.id), /already planned/);
  // Done, undone, moved to another day, cancelled and undone again.
  store.tasks.resolve(task.id, 'completed'); assert.equal(find(pack.id).status, 'done');
  assert.throws(() => store.putIntoToday(pack.id), /already done/);
  store.tasks.reopen(task.id); assert.equal(find(pack.id).status, 'in_progress');
  store.tasks.reschedule(task.id, { plannedDate: '2026-11-06' }); assert.equal(store.planned()[pack.id], '2026-11-06');
  store.tasks.resolve(task.id, 'cancelled');
  assert.deepEqual([find(pack.id).status, store.planned()], ['backlog', {}], 'Only today is off; the ticket stays in its project.');
  store.tasks.reopen(task.id); assert.equal(find(pack.id).status, 'in_progress');
  // Finished in the project: the task follows.
  store.projects.setStatus(pack.id, 'done');
  assert.equal(store.tasks.view().history.find(item => item.id === task.id)?.status, 'completed');
  store.projects.setStatus(pack.id, 'backlog');
  assert.equal(store.tasks.view().history.find(item => item.id === task.id)?.status, 'completed', 'What was done stays done.');
  // Put in again another day, then deleted from Personal.
  at(new Date(2026, 10, 5, 9));
  store.putIntoToday(pack.id);
  const again = store.tasks.view().due.find(item => item.title === 'Pack the books')!;
  assert.equal(again.plannedDate, '2026-11-05');
  store.personal.mutate('remove', { subject: again.id, scope: 'occurrence' });
  assert.deepEqual([find(pack.id).status, store.planned()], ['backlog', {}]);
  // An in-progress ticket keeps its status when only the task goes.
  store.projects.setStatus(pack.id, 'in_progress'); store.putIntoToday(pack.id);
  store.tasks.resolve(store.tasks.view().due.find(item => item.title === 'Pack the books')!.id, 'cancelled');
  assert.equal(find(pack.id).status, 'in_progress');
  // Undoing a completion never undoes what the owner decided since.
  store.putIntoToday(pack.id);
  const last = store.tasks.view().due.find(item => item.title === 'Pack the books')!;
  store.tasks.resolve(last.id, 'completed'); store.projects.setStatus(pack.id, 'review'); store.tasks.reopen(last.id);
  assert.equal(find(pack.id).status, 'review');
});

test('only a ticket that can be worked on goes into Today, and deleting its project leaves the task', async t => {
  const { store, project, ticket, find } = await fixture(t);
  const first = ticket('First'), second = ticket('Second'), code = ticket('Code', 'codex');
  store.projects.setPrerequisites(second.id, { prerequisiteIds: [first.id] });
  assert.throws(() => store.putIntoToday(second.id), /waits for/);
  store.projects.setBlocker(first.id, { reason: 'Waiting for a key' });
  assert.throws(() => store.putIntoToday(first.id), /waits for/);
  assert.throws(() => store.putIntoToday(randomUUID()), /not found/);
  store.putIntoToday(code.id);
  store.tasks.resolve(store.tasks.view().due.find(item => item.title === 'Code')!.id, 'completed');
  assert.equal(find(code.id).status, 'done', 'A coding ticket that is not on GitHub is done by hand.');
  store.projects.setBlocker(first.id, { reason: '' }); store.putIntoToday(first.id);
  store.projects.deleteProject(project.id, { title: 'Move house', confirm: true });
  const view = store.tasks.view();
  assert.deepEqual([view.due.map(task => task.title), view.tickets], [['First'], {}]);
  // An idea for later becomes a project.
  const [idea] = store.someday.add({ title: 'Learn to bake' });
  const made = store.makeProject(idea!.id);
  assert.deepEqual([made.items, store.projects.view(made.projectId).projects.map(item => item.title)], [[], ['Learn to bake']]);
  assert.throws(() => store.makeProject(idea!.id), /no longer in Later/);
});

test('splitting a project only adds what was chosen, and a split ticket waits for its parts', async t => {
  const { store, project, milestone, ticket, find } = await fixture(t);
  const answer = readAnswer(JSON.stringify({ tickets: [{ title: 'Find a flat', done: 'Signed' }, { title: 'Book movers', note: 'Ask three', after: [1] }, { title: 'Build the checklist page', coding: true, after: [2] }] }));
  const existing = ticket('Existing');
  const before = find(existing.id);
  store.split.apply('project', project.id, { milestoneId: milestone.id, tickets: answer.tickets });
  let view = store.projects.view(project.id);
  assert.deepEqual(view.tickets.map(item => [item.title, item.executionMode, item.status]), [['Existing', 'manual', 'backlog'], ['Find a flat', 'manual', 'backlog'], ['Book movers', 'manual', 'backlog'], ['Build the checklist page', 'codex', 'backlog']]);
  assert.deepEqual(find(existing.id), before);
  const id = (title: string) => view.tickets.find(item => item.title === title)!.id;
  assert.deepEqual(view.dependencies.map(link => [link.ticketId, link.prerequisiteId]).sort(), [[id('Book movers'), id('Find a flat')], [id('Build the checklist page'), id('Book movers')]].sort());
  assert.equal(find(id('Find a flat')).acceptanceCriteria, 'Signed');
  // A ticket: its parts wait for what it waited for, and it waits for its parts.
  store.split.apply('ticket', id('Book movers'), { tickets: [{ title: 'Call three companies' }, { title: 'Choose one', after: [1] }] });
  view = store.projects.view(project.id);
  const waits = (title: string) => view.dependencies.filter(link => link.ticketId === id(title)).map(link => view.tickets.find(item => item.id === link.prerequisiteId)!.title).sort();
  assert.deepEqual([waits('Call three companies'), waits('Choose one'), waits('Book movers')], [['Find a flat'], ['Call three companies', 'Find a flat'], ['Call three companies', 'Choose one', 'Find a flat']]);
  assert.throws(() => store.putIntoToday(id('Book movers')), /smaller tickets/);
  // Split again later: the new part does not wait for the old ones.
  store.split.apply('ticket', id('Book movers'), { tickets: [{ title: 'Confirm the day' }] });
  view = store.projects.view(project.id);
  assert.deepEqual(waits('Confirm the day'), ['Find a flat']);
  for (const title of ['Find a flat', 'Call three companies', 'Choose one']) store.projects.setStatus(id(title), 'done');
  assert.equal(find(id('Book movers')).status, 'backlog');
  store.projects.setStatus(id('Confirm the day'), 'done');
  assert.equal(find(id('Book movers')).status, 'review', 'All parts done, so the whole is looked at once more.');
  assert.throws(() => store.split.apply('ticket', id('Book movers'), { tickets: [{ title: 'x' }] }), /already finished/);
  // Anything invalid adds nothing.
  const count = store.projects.view(project.id).tickets.length;
  for (const bad of [{}, { tickets: [] }, { milestoneId: milestone.id, tickets: Array(8).fill({ title: 'x' }) }, { milestoneId: milestone.id, tickets: [{ title: 'Good' }, { title: ' ' }] },
    { milestoneId: randomUUID(), tickets: [{ title: 'x' }] }, { milestone: '', tickets: [{ title: 'x' }] }, { milestoneId: milestone.id, tickets: [{ title: 'x', note: 'y'.repeat(2001) }] }]) {
    assert.throws(() => store.split.apply('project', project.id, bad));
  }
  assert.equal(store.projects.view(project.id).tickets.length, count);
  // A project without a milestone gets one with the first tickets.
  const empty = store.projects.addProject({ title: 'Empty' });
  store.split.apply('project', empty.id, { milestone: 'First steps', tickets: [{ title: 'Start' }] });
  assert.deepEqual(store.projects.view(empty.id).milestones.map(item => item.title), ['First steps']);
});

test('a note is one folder with one note; the answer is read, and only FocusFlow files are removed', async t => {
  const { root, store, project, milestone } = await fixture(t), directory = join(root, 'notes');
  const links: string[] = [], copied: string[] = [];
  let installed = true;
  const notes = createNotes(directory, store.split, { openLink: async url => { links.push(url); return installed; }, copy: text => { copied.push(text); } });
  assert.deepEqual(await notes.state('project', project.id), { note: null, answer: null });
  await assert.rejects(notes.open('project', project.id, { app: 'claude', prompt: 'Read' }), /Prepare/);
  const first = await notes.prepare('project', project.id, { text: '# Note' });
  assert.deepEqual(await readdir(first.note!.folder), ['NOTE.md']);
  assert.deepEqual(await notes.open('project', project.id, { app: 'claude', prompt: 'Read NOTE.md' }), { opened: true });
  assert.ok(links[0]!.startsWith('claude://code/new?q=Read%20NOTE.md&folder=') && links[0]!.endsWith(encodeURIComponent(first.note!.id)));
  for (const app of ['other', 'javascript:alert(1)', undefined]) await assert.rejects(notes.open('project', project.id, { app, prompt: 'x' }), /Choose an AI app/);
  installed = false;
  assert.deepEqual(await notes.open('project', project.id, { app: 'chatgpt', prompt: 'Read NOTE.md' }), { opened: false });
  // A new note replaces the old one; a file that is not ours keeps its folder.
  await writeFile(join(first.note!.folder, 'mine.txt'), 'mine');
  const second = await notes.prepare('project', project.id, { text: '# Note 2' });
  assert.deepEqual((await readdir(directory)).sort(), [first.note!.id, second.note!.id].sort());
  assert.deepEqual(await readdir(first.note!.folder), ['mine.txt']);
  await writeFile(join(second.note!.folder, 'answer.json'), '{"tickets":[{"title":"From the file"}]}');
  const answered = await notes.state('project', project.id);
  assert.deepEqual(answered.answer!.tickets.map(item => item.title), ['From the file']);
  assert.equal(await notes.apply('project', project.id, { milestoneId: milestone.id, tickets: answered.answer!.tickets }), project.id);
  assert.deepEqual([await notes.state('project', project.id), (await readdir(directory))], [{ note: null, answer: null }, [first.note!.id]]);
  // A folder in place of the answer, or a huge one, is not read.
  const third = await notes.prepare('project', project.id, { text: '# Note 3' });
  await mkdir(join(third.note!.folder, 'answer.json'));
  await writeFile(join(third.note!.folder, 'answer.md'), 'x'.repeat(200_001));
  assert.equal((await notes.state('project', project.id)).answer, null);
  assert.deepEqual(await notes.close('project', project.id), { note: null, answer: null });
  // Work in a folder of the owner's: short notes travel in the link, long ones as a file outside that folder.
  installed = true; links.length = 0;
  assert.deepEqual(await notes.hand('claude', root, 'Fix the title', 'Read {path} and do it'), { opened: true });
  assert.ok(links[0]!.includes('q=Fix%20the%20title&folder=' + encodeURIComponent(root)));
  const long = '\u505a'.repeat(400);
  await notes.hand('chatgpt', root, long, 'Read {path} and do it');
  assert.ok(links[1]!.length <= LINK_LIMIT);
  const path = /Read (.+) and do it/.exec(decodeURIComponent(links[1]!))![1]!;
  assert.ok(path.startsWith(directory));
  assert.equal(await readFile(path, 'utf8'), long);
  await assert.rejects(notes.hand('claude', '', 'x', 'y'), /project folder/);
  await assert.rejects(notes.hand('other', root, 'x', 'y'), /AI app/);
  assert.deepEqual([notes.copy({ text: 'Copy me' }), copied], [{ copied: true }, ['Copy me']]);
  // Old notes go; newer ones and other folders stay.
  const old = new Date(Date.now() - 40 * 86_400_000), stale = join(directory, randomUUID());
  await mkdir(stale); await writeFile(join(stale, 'NOTE.md'), 'old'); await utimes(stale, old, old);
  await mkdir(join(directory, 'keep')); await utimes(join(directory, 'keep'), old, old);
  await notes.tidy();
  const left = await readdir(directory);
  assert.ok(!left.some(name => stale.endsWith(name)) && left.includes('keep') && left.length >= 3);
});

test('the routes check their input, open nothing by themselves and refuse other origins', async t => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-notes-http-')), links: string[] = [];
  let picked: string | null = null;
  const server = await startWorkspaceServer({ dataDirectory: join(root, 'data'), clock: () => new Date(2026, 10, 4, 9), desktop: { openLink: async url => { links.push(url); return true; }, chooseProjectFolder: async () => picked } });
  t.after(async () => { await server.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const call = async (path: string, body?: unknown, origin = server.origin) => {
    const response = await fetch(server.origin + '/api/' + path, body === undefined ? {} : { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const project = parseProjectView((await call('projects', { title: 'Plan', description: '' })).body.view).selectedProjectId!;
  const milestone = parseProjectView((await call('milestones', { projectId: project, title: 'First' })).body.view).milestones[0]!.id;
  const ticket = parseProjectView((await call('project-tickets', { milestoneId: milestone, title: 'Write the code', executionMode: 'codex' })).body.view).tickets[0]!.id;
  assert.equal((await call('notes/project/' + project)).status, 200);
  assert.equal((await call('notes/project/' + randomUUID())).status, 404);
  assert.equal((await call('notes/project/' + project + '/prepare', { text: 'x' }, 'https://other.example')).status, 403);
  assert.equal((await call('notes/project/' + project + '/prepare', { text: '' })).status, 400);
  assert.equal((await call('notes/other/' + project)).status, 404);
  assert.equal((await call('notes/project/' + project + '/prepare', { text: '# Note' })).status, 200);
  const applied = await call('notes/project/' + project + '/apply', { milestoneId: milestone, tickets: [{ title: 'Small' }] });
  assert.deepEqual(parseProjectView(applied.body.view).tickets.map(item => item.title), ['Write the code', 'Small']);
  // Work needs a project folder, and never starts without the owner's click.
  assert.match(String((await call('project-tickets/' + ticket + '/work', { app: 'claude', text: 'Do', prompt: 'Read {path}' })).body.error), /project folder/);
  assert.equal((await call('projects/' + project + '/settings', { revision: 0, requirements: 'Fast', decisions: '', references: '', sourcePath: '' })).status, 200);
  // A closed folder window changes nothing; a choice is saved beside the rest of the settings.
  assert.equal((await call('projects/' + project + '/folder', {})).body.sourcePath, '');
  picked = root;
  const { sourcePath, requirements, revision } = (await call('projects/' + project + '/folder', {})).body;
  assert.deepEqual([sourcePath, requirements, revision], [root, 'Fast', 2]);
  assert.deepEqual(links, []);
  const work = await call('project-tickets/' + ticket + '/work', { app: 'claude', text: 'Do', prompt: 'Read {path}' });
  assert.deepEqual([work.body.opened, parseProjectView(work.body.view).tickets[0]!.status, links.length], [true, 'in_progress', 1]);
  const small = parseProjectView(applied.body.view).tickets[1]!.id;
  assert.equal((await call('project-tickets/' + small + '/work', { app: 'claude', text: 'Do', prompt: 'Read {path}' })).status, 400);
  const today = await call('project-tickets/' + small + '/today', {});
  assert.deepEqual(parseProjectView(today.body.view).planned, { [small]: '2026-11-04' });
  assert.deepEqual(Object.values(parseTaskView((await call('tasks')).body).tickets), [{ id: small, projectId: project, project: 'Plan' }]);
  for (const actions of [await call('project-actions'), await call('project-actions/check', {}), await call('project-tickets/' + ticket + '/start', {})]) {
    if (actions.status === 200) assert.deepEqual(parseProjectView((actions.body as unknown as unknown[])[0]).planned, { [small]: '2026-11-04' });
  }
  for (const gone of ['ai', 'ai/connections', 'projects/' + project + '/plan-draft', 'project-tickets/' + ticket + '/coding/run', 'project-tickets/' + ticket + '/preview']) assert.equal((await call(gone)).status, 404, gone);
  // Ideas and the AI folder.
  const ideas = (await call('someday', { title: 'Learn to bake' })).body as unknown as { id: string }[];
  assert.equal(typeof (await call('someday/' + ideas[0]!.id + '/project', {})).body.projectId, 'string');
  assert.match(String((await call('ai-folder/ask', { app: 'claude', prompt: 'Read ASK.md' })).body.error), /Choose a folder/);
});
