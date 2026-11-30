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
import { appLink, chatLink, LINK_LIMIT, readAnswer } from '../src/shared/notes.ts';
import { parseTaskView } from '../src/shared/task-codec.ts';
import { parseProjectView } from '../src/shared/project-codec.ts';
import { notesDirectory } from '../src/runtime/profile.ts';

const titles = (text: string) => readAnswer(text).items.map(item => item.title);

test('an answer is read from JSON, from JSON inside prose, or from a plain list', () => {
  const json = JSON.stringify({ steps: [{ title: ' Find  a flat ', note: 'Two rooms', done: 'A viewing is booked', first: ' Open the site ', minutes: 20, coding: false }, { title: 'Book the movers', minutes: 'soon' }] });
  const expected = [{ title: 'Find a flat', note: 'Two rooms', done: 'A viewing is booked', first: 'Open the site', minutes: 20, coding: false }, { title: 'Book the movers', note: '', done: '', first: '', minutes: null, coding: false }];
  for (const text of [json, '\uFEFF' + json, 'Here you go:\r\n\r\n```json\r\n' + json + '\r\n```\r\nGood luck!', 'Sure. ' + json + ' Tell me if you need more.', '```\n{"draft":1}\n```\n```json\n' + json + '\n```', json.replace('"steps"', '"tickets"'), json.replace('"steps"', '"stages"')]) {
    assert.deepEqual(readAnswer(text), { items: expected, rest: '' }, text.slice(0, 30));
  }
  assert.deepEqual(titles('[{"title":"One"},{"title":"Two"}]'), ['One', 'Two']);
  assert.deepEqual(titles('["One","Two"]'), ['One', 'Two']);
  assert.deepEqual(titles('My plan:\n1. **Find** a flat\n2) Book the movers\n- [ ] Tell the landlord\n\u2022 Pack'), ['Find a flat', 'Book the movers', 'Tell the landlord', 'Pack']);
  assert.deepEqual(titles('1\u3001\u627e\u623f\n2\u3001\u642c\u5bb6'), ['\u627e\u623f', '\u642c\u5bb6']);
});

test('what cannot be used is kept as text, and a long answer is cut to seven', () => {
  const mixed = readAnswer('{"steps":[{"title":"Good","minutes":601},{"note":"no title"},42,{"title":"Also good","minutes":0.6}]}');
  assert.deepEqual(mixed.items.map(item => [item.title, item.minutes]), [['Good', null], ['Also good', 1]]);
  assert.equal(mixed.rest, '{"note":"no title"}\n42');
  const many = readAnswer(JSON.stringify(Array.from({ length: 9 }, (_, index) => ({ title: 'Step ' + (index + 1) }))));
  assert.deepEqual([many.items.length, many.rest], [7, 'Step 8\nStep 9']);
  assert.deepEqual(readAnswer('I could not do this.'), { items: [], rest: 'I could not do this.' });
  assert.deepEqual(readAnswer(' '), { items: [], rest: '' });
  assert.equal(titles(JSON.stringify([{ title: 'x'.repeat(500) }]))[0]!.length, 200);
});

test('a conversation has a link only where the app documents one', () => {
  assert.deepEqual([chatLink('claude'), chatLink('claude', 'a&b'), chatLink('chatgpt'), chatLink('chatgpt', 'x')], ['claude://claude.ai/new', 'claude://claude.ai/new?q=a%26b', null, null]);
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

test('cutting only adds what was chosen: stages to a project, steps to a stage, parts to a step', async t => {
  const { store, project, milestone, ticket, find } = await fixture(t);
  const existing = ticket('Existing'), before = find(existing.id);
  store.split.apply('project', project.id, { items: [{ title: 'Move', done: 'Every box is there' }, { title: 'Settle in', note: 'Slowly' }] });
  let view = store.projects.view(project.id);
  assert.deepEqual(view.milestones.slice(-2).map(item => [item.title, item.description, item.finishedAt]), [['Move', 'Every box is there', null], ['Settle in', 'Slowly', null]]);
  store.split.apply('stage', milestone.id, { items: readAnswer(JSON.stringify({ steps: [{ title: 'Find a flat', done: 'Signed', first: 'Open the site', minutes: 20 }, { title: 'Build the checklist page', coding: true }] })).items });
  view = store.projects.view(project.id);
  assert.deepEqual(view.tickets.map(item => [item.title, item.executionMode, item.status]), [['Existing', 'manual', 'backlog'], ['Find a flat', 'manual', 'backlog'], ['Build the checklist page', 'codex', 'backlog']]);
  assert.deepEqual(find(existing.id), before);
  const id = (title: string) => view.tickets.find(item => item.title === title)!.id;
  assert.deepEqual([find(id('Find a flat')).acceptanceCriteria, find(id('Find a flat')).firstStep, find(id('Find a flat')).minutes], ['Signed', 'Open the site', 20]);
  // A step: its parts wait for what it waited for, and it waits for its parts.
  store.projects.setPrerequisites(id('Build the checklist page'), { prerequisiteIds: [id('Find a flat')] });
  store.split.apply('ticket', id('Build the checklist page'), { items: [{ title: 'Draw it' }, { title: 'Write it' }] });
  view = store.projects.view(project.id);
  const waits = (title: string) => view.dependencies.filter(link => link.ticketId === id(title)).map(link => view.tickets.find(item => item.id === link.prerequisiteId)!.title).sort();
  assert.deepEqual([waits('Draw it'), waits('Write it'), waits('Build the checklist page')], [['Find a flat'], ['Find a flat'], ['Draw it', 'Find a flat', 'Write it']]);
  assert.throws(() => store.putIntoToday(id('Build the checklist page')), /smaller steps/);
  // Cut again later: the new part does not wait for the old ones.
  store.split.apply('ticket', id('Build the checklist page'), { items: [{ title: 'Print it' }] });
  view = store.projects.view(project.id);
  assert.deepEqual(waits('Print it'), ['Find a flat']);
  for (const title of ['Find a flat', 'Draw it', 'Write it', 'Print it']) store.projects.setStatus(id(title), 'done');
  assert.equal(find(id('Build the checklist page')).status, 'done');
  assert.throws(() => store.split.apply('ticket', id('Find a flat'), { items: [{ title: 'x' }] }), /already done/);
  // Anything invalid adds nothing.
  const count = () => [store.projects.view(project.id).tickets.length, store.projects.view(project.id).milestones.length];
  const saved = count();
  for (const bad of [{}, { items: [] }, { items: Array(8).fill({ title: 'x' }) }, { items: [{ title: 'Good' }, { title: ' ' }] }, { items: [null] },
    { items: [{ title: 'x', note: 'y'.repeat(2001) }] }, { items: [{ title: 'x', minutes: 601 }] }, { items: [{ title: 'x', first: 5 }] }]) {
    assert.throws(() => store.split.apply('stage', milestone.id, bad));
  }
  assert.throws(() => store.split.apply('project', project.id, { items: [{ title: 'Good' }, { title: '' }] }));
  assert.throws(() => store.split.apply('stage', randomUUID(), { items: [{ title: 'x' }] }), /not found/);
  assert.deepEqual(count(), saved);
});

test('a note is one folder with one note; the answer is read, and only FocusFlow files are removed', async t => {
  const { root, store, project } = await fixture(t), directory = join(root, 'notes');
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
  await writeFile(join(second.note!.folder, 'answer.json'), '{"steps":[{"title":"From the file"}]}');
  const answered = await notes.state('project', project.id);
  assert.deepEqual(answered.answer!.items.map(item => item.title), ['From the file']);
  assert.equal(await notes.apply('project', project.id, { items: answered.answer!.items }), project.id);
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
  // A conversation: a short note is filled in, a longer one is copied. Only Claude has such a link.
  links.length = 0; copied.length = 0;
  assert.deepEqual(await notes.chat({ app: 'claude', text: 'Short' }), { opened: true, filled: true, copied: false });
  assert.deepEqual(await notes.chat({ app: 'claude', text: long }), { opened: true, filled: false, copied: true });
  assert.deepEqual(await notes.chat({ app: 'chatgpt', text: 'Short' }), { opened: false, filled: false, copied: true });
  assert.deepEqual([links, copied], [['claude://claude.ai/new?q=Short', 'claude://claude.ai/new'], [long, 'Short']]);
  installed = false;
  assert.deepEqual(await notes.chat({ app: 'claude', text: 'Short' }), { opened: false, filled: false, copied: true });
  await assert.rejects(notes.chat({ app: 'other', text: 'x' }), /AI app/);
  await assert.rejects(notes.chat({ app: 'claude', text: '' }), /prepared/);
  // The clipboard is read when asked, and only so much of it.
  assert.deepEqual(await createNotes(directory, store.split, { paste: async () => 'x'.repeat(300_000) }).paste(), { text: 'x'.repeat(200_000) });
  assert.deepEqual(await notes.paste(), { text: '' });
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
  const applied = await call('notes/stage/' + milestone + '/apply', { items: [{ title: 'Small' }] });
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
  for (const actions of [await call('project-actions'), await call('project-actions/check', {})]) {
    assert.deepEqual(parseProjectView((actions.body as unknown as unknown[])[0]).planned, { [small]: '2026-11-04' });
  }
  for (const gone of ['ai', 'ai/connections', 'projects/' + project + '/plan-draft', 'project-tickets/' + ticket + '/coding/run', 'project-tickets/' + ticket + '/preview']) assert.equal((await call(gone)).status, 404, gone);
  // Ideas and the AI folder.
  const ideas = (await call('someday', { title: 'Learn to bake' })).body as unknown as { id: string }[];
  assert.equal(typeof (await call('someday/' + ideas[0]!.id + '/project', {})).body.projectId, 'string');
  assert.match(String((await call('ai-folder/ask', { app: 'claude', prompt: 'Read ASK.md' })).body.error), /Choose a folder/);
});
