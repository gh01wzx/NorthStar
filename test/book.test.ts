import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { createProjectClient } from '../src/client/projects.ts';
import { createSelfClient } from '../src/client/self.ts';
import { localDay } from '../src/shared/calendar.ts';
import { cleanAnswers, dueOf, effortAgainstPlan, emptyAnswers, endOf, guardsOf, isAnswers, isEntry, missingAnswers, readAnswers, verdictsOf } from '../src/shared/book.ts';
import type { Answers, Decision, Entry, PlanStage } from '../src/shared/book.ts';
import { placeOf } from '../src/shared/path.ts';
import { parseProjectView } from '../src/shared/project-codec.ts';
import { parseSomedayItems } from '../src/shared/someday.ts';
import { parseTaskView } from '../src/shared/task-codec.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

const answers = (more: Partial<Answers> = {}): Answers => ({ ...emptyAnswers, want: 'A talk people remember',
  deaths: [{ id: 'quiet', text: 'The draft never gets read aloud' }], holds: [{ persona: '', traitId: null, text: 'Read every page to a friend', death: 'quiet' }], ...more });
const path: PlanStage[] = [{ id: 's1', title: ' A draft ', steps: [{ id: 'a', title: 'List three stories ' }, { id: 'b', title: ' ' }] }, { id: 's2', title: ' ', steps: [] }, { id: 's3', title: 'The talk', steps: [] }];
const gate = (decision: Decision): Entry => ({ kind: 'gate', data: { happened: 'Half of it', guards: [{ text: 'Read every page to a friend', kept: 'lost' }], decision, why: 'It still holds' } });
const review: Entry = { kind: 'review', data: { happened: 'It worked', met: 'done', feeling: '' } };

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-book-'));
  let now = new Date(2026, 10, 2, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  t.after(async () => { store.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const project = store.projects.addProject({ title: 'A talk', description: '' });
  const view = () => parseProjectView(JSON.parse(JSON.stringify({ ...store.projects.view(project.id), ...store.personas.view() })));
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

test('changing a habit unit preserves historical effort and never mixes counts into a step amount', async t => {
  const { store, project, habit, view, at } = await fixture(t);
  const timed = habit('Timed'), counted = habit('Counted', 'count');
  store.books.save(project.id, { answers: answers({ path, habitIds: [timed.id] }), lock: true });
  const first = view().tickets[0]!;
  const second = store.projects.addTicket({ milestoneId: first.milestoneId, title: 'Second', description: '', acceptanceCriteria: '', executionMode: 'manual' });
  store.ticketHabits.set(first.id, { habitId: timed.id, target: 30 });
  store.ticketHabits.set(second.id, { habitId: counted.id, target: 7 });
  timed.log(30); counted.log(7);
  const entry = store.personal.view().entries.find(item => item.title === 'Timed' && item.minutes > 0)!;
  assert.equal(view().effort.total, 30);
  at(new Date(2026, 10, 3, 9)); store.tasks.view();
  for (const [id, unit] of [[timed.id, 'count'], [counted.id, 'minutes']] as const) {
    const rule = store.personal.view().rules.find(item => item.subject === id)!;
    store.personal.mutate('rule', { ...rule, unit, category: 'habit' });
  }
  assert.equal(view().effort.total, 30, 'The original 30 minutes stay minutes; yesterday\'s 7 counts do not become minutes.');
  for (const [id, unit, minutes] of [[timed.id, 'count', 11], [counted.id, 'minutes', 19]] as const) {
    const task = store.tasks.view().due.find(item => item.recurrenceId === id)!;
    store.personal.mutate('log', { id: randomUUID(), subject: task.id, day: '2026-11-03', unit, minutes });
  }
  assert.equal(view().effort.total, 49);
  const links = store.ticketHabits.links();
  assert.deepEqual([links[first.id]!.amount, links[second.id]!.amount], [11, 19]);
  store.personal.mutate('edit', { id: randomUUID(), subject: entry.id, minutes: 15 });
  assert.equal(view().effort.total, 34);
  store.personal.mutate('reverse', { id: randomUUID(), subject: entry.id });
  assert.equal(view().effort.total, 19);
});

test('the answers are a draft until they are locked, and never change afterwards', async t => {
  const { store, project, view, add, at } = await fixture(t);
  assert.deepEqual([view().book, view().log, view().effort], [null, [], { total: 0, week: 0, weeks: [] }]);
  store.books.save(project.id, { answers: { ...emptyAnswers, want: 'Something', path } });
  assert.deepEqual([view().book!.answers.want, view().book!.lockedAt, view().milestones], ['Something', null, []]);
  // What it will be, the way there and one way it may fail come first; the rest may stay open.
  assert.deepEqual(missingAnswers(emptyAnswers), ['want', 'path', 'deaths']);
  assert.deepEqual(missingAnswers(emptyAnswers, true), ['want', 'deaths']);
  for (const lacking of [answers(), answers({ path, deaths: [] }), answers({ path, want: ' ' })]) assert.throws(() => store.books.save(project.id, { answers: lacking, previous: view().book!.answers, lock: true }), /one way it may fail/);
  assert.throws(() => add({ kind: 'addition', data: { question: 'want', text: 'More' } }), /Nothing is locked/);
  at(new Date(2026, 10, 3, 10));
  store.books.save(project.id, { answers: answers({ path, guesses: [{ id: 'g', act: ' A first line that asks ', effect: 'people stay', sign: '30% to the end' }, { id: 'h', act: ' ', effect: '', sign: '' }],
    deaths: [{ id: 'flat', text: ' It is flat ' }, { id: 'none', text: ' ' }, { id: 'late', text: 'I begin late' }], personas: ['Writer'],
    holds: [{ persona: 'Writer ', traitId: null, text: ' One story each ', death: 'flat' }, { persona: '', traitId: null, text: 'At nine', death: 'gone' }, { persona: 'Writer', traitId: null, text: ' ', death: 'late' }],
    life: 'yes', gain: ' an audience ', helps: 'a room of my own', losses: ['Two months', ' '], have: ['A desk'], lacks: [{ id: 'l', text: 'Stories', stepId: 'a' }, { id: 'm', text: 'A hall', stepId: 'x' }] }), previous: view().book!.answers, lock: true });
  const book = view().book!, writer = view().personas![0]!;
  assert.equal(book.startedAt, new Date(2026, 10, 2, 9).toISOString());
  assert.equal(book.lockedAt, new Date(2026, 10, 3, 10).toISOString());
  assert.deepEqual([book.answers.guesses.map(item => item.act), book.answers.losses, book.answers.gain, book.answers.personas], [['A first line that asks'], ['Two months'], 'an audience', ['Writer']]);
  // The path is there now, and the answers name its stages and steps.
  assert.deepEqual([view().milestones.map(stage => stage.title), view().tickets.map(step => step.title)], [['A draft', 'The talk'], ['List three stories']]);
  assert.deepEqual(book.answers.path.map(stage => [stage.id, stage.steps.map(step => step.id)]), [[view().milestones[0]!.id, [view().tickets[0]!.id]], [view().milestones[1]!.id, []]]);
  assert.deepEqual(book.answers.lacks.map(lack => lack.stepId), [view().tickets[0]!.id, null], 'What is missing names the step that gets it.');
  // What the project holds on to is a line of its persona now.
  assert.deepEqual([writer.name, writer.traits.map(trait => [trait.text, trait.source, trait.proof])], ['Writer', [['One story each', 'A talk', '']]]);
  const locked = [{ rule: 'One story each', cause: 'It is flat', persona: 'Writer', traitId: writer.traits[0]!.id }, { rule: 'At nine', cause: '', persona: '', traitId: null }, { rule: '', cause: 'I begin late', persona: '', traitId: null }];
  assert.deepEqual(guardsOf(book.answers), locked, 'What is held first, then what nothing was found against.');
  assert.equal(view().projects[0]!.description, 'A talk people remember');
  assert.throws(() => store.books.save(project.id, { answers: answers({ want: 'Something easier' }), lock: true }), /locked/);
  assert.throws(() => store.books.save(project.id, { answers: answers() }), /locked/);
  // Memory may add, but the first answer stays.
  add({ kind: 'addition', data: { question: 'want', text: 'And they can repeat it' } });
  assert.deepEqual([view().book!.answers.want, view().log.map(entry => entry.kind)], ['A talk people remember', ['addition']]);
  // One more way to fail can be added on the way, and what is done against it is one more line.
  add({ kind: 'addition', data: { question: 'deaths', text: 'I get ill', rule: 'Two spare days a week', persona: 'writer' } });
  const traits = view().personas![0]!.traits;
  assert.deepEqual(traits.map(trait => trait.text), ['One story each', 'Two spare days a week']);
  assert.deepEqual(guardsOf(view().book!.answers, view().log), [...locked, { rule: 'Two spare days a week', cause: 'I get ill', persona: 'writer', traitId: traits[1]!.id }]);
  assert.throws(() => store.books.remove(view().log[0]!.id), /record/);
});

test('who else it needs is a guess: kept at the lock and judged at the end like the others', async t => {
  const { store, project, view, add } = await fixture(t);
  // Answers saved before this question have none, and still read and save.
  const before: Partial<Answers> = answers({ path });
  delete before.others;
  assert.equal(isAnswers(before), true);
  store.books.save(project.id, { answers: before });
  assert.deepEqual(view().book!.answers.others, []);
  for (const bad of [{ ...answers(), others: [{ id: 'x', who: 'A' }] }, { ...answers(), others: 'A' }, answers({ others: [{ id: 'x', who: 'x'.repeat(501), act: '', why: '' }] })]) {
    assert.equal(isAnswers(bad), false);
    assert.throws(() => store.books.save(project.id, { answers: bad, previous: view().book!.answers }));
  }
  store.books.save(project.id, { answers: answers({ path, others: [{ id: 'p', who: ' My partner ', act: 'Take two evenings', why: ' Wants me less tired ' }, { id: 'q', who: ' ', act: '', why: '' }] }),
    previous: view().book!.answers, lock: true });
  assert.deepEqual(view().book!.answers.others, [{ id: 'p', who: 'My partner', act: 'Take two evenings', why: 'Wants me less tired' }]);
  // At the end it is put beside what came, as a guess.
  add({ kind: 'review', data: { ...review.data, verdicts: [{ guess: 'p', seen: 'Only one evening', holds: false }] } });
  assert.deepEqual(verdictsOf(view().log)['p'], { guess: 'p', seen: 'Only one evening', holds: false });
});

test('draft editors can save different answers but a changed answer needs review', async t => {
  const { store, project, view } = await fixture(t);
  store.books.save(project.id, { answers: answers() });
  const original = view().book!.answers;
  store.books.save(project.id, { answers: { ...original, want: 'New goal' }, previous: original });
  store.books.save(project.id, { answers: { ...original, losses: ['Time'] }, previous: original });
  assert.equal(view().book!.answers.want, 'New goal');
  assert.deepEqual(view().book!.answers.losses, ['Time']);
  assert.throws(() => store.books.save(project.id, { answers: { ...original, want: 'Stale goal' }, previous: original }), /Another editor/);
  assert.equal(view().book!.answers.want, 'New goal');
});

test('only answers and lines of the right shape are kept', async t => {
  const { store, project, add } = await fixture(t);
  const many = <Item>(item: Item) => Array.from({ length: 13 }, () => item);
  for (const bad of [null, {}, { ...answers(), want: 1 }, answers({ hours: 0 }), answers({ until: '2026-02-30' }), answers({ deaths: [{ id: 'x', text: 'x'.repeat(501) }] }), answers({ deaths: many({ id: 'x', text: 'x' }) }), { ...answers(), deaths: null },
    { ...answers(), guesses: [{ id: 'x', act: 'x' }] }, answers({ guesses: many({ id: 'x', act: '', effect: '', sign: '' }) }), { ...answers(), habitIds: [5] }, { ...answers(), life: 'maybe' }, answers({ losses: ['x'.repeat(501)] }), { ...answers(), lacks: [{ id: 'x', text: 'x' }] },
    answers({ holds: [{ persona: '', traitId: null, text: 'x'.repeat(251), death: null }] }), answers({ personas: ['a', 'b', 'c', 'd', 'e', 'f'] }), answers({ path: many({ id: 'x', title: 'x', steps: [] }) }), { ...answers(), path: [{ id: 'x', title: 'x' }] }, { ...answers(), earlier: {} }]) {
    assert.equal(isAnswers(bad), false);
    assert.throws(() => store.books.save(project.id, { answers: bad }));
  }
  assert.equal(isAnswers(cleanAnswers(answers({ hours: 2.5, until: '2026-12-24', path }))), true);
  // Five lines are as much as can be held on to.
  assert.equal(cleanAnswers(answers({ holds: many({ persona: 'A', traitId: null, text: 'x', death: null }) })).holds.length, 5);
  for (const bad of [{}, { kind: 'feeling', data: { text: ' ', minutes: null } }, { kind: 'feeling', data: { text: 'x', minutes: 0.5 } }, { kind: 'gate', data: { ...gate('go').data, guards: [{ text: 'x', kept: 'maybe' }] } }, { kind: 'review', data: { ...review.data, met: 'nearly' } }, { kind: 'addition', data: { question: 'deaths', text: 'x', rule: 5 } }, { kind: 'gate', data: {} }, { kind: 'gate', data: { ...gate('go').data, decision: 'maybe' } },
    { kind: 'review', data: { ...review.data, verdicts: [{ guess: 'x', seen: '' }] } }, { kind: 'review', data: { ...review.data, learned: [{ persona: ' ', text: 'x', proof: '' }] } }, { kind: 'review', data: { ...review.data, helped: 'maybe' } }, { kind: 'review', data: { ...review.data, deaths: [5] } },
    { kind: 'fact', data: { text: 'x', note: '' } }, { kind: 'signal', data: { text: '', response: '' } }, { kind: 'other', data: { text: 'x' } }]) {
    assert.equal(isEntry(bad), false);
    assert.throws(() => add(bad));
  }
  const other = store.projects.addProject({ title: 'Other', description: '' }), stage = store.projects.addMilestone({ projectId: other.id, title: 'Elsewhere' });
  assert.throws(() => add({ kind: 'feeling', data: { text: 'x', minutes: null } }, { milestoneId: stage.id }), /this project/);
  assert.throws(() => store.books.add(randomUUID(), review), /not found/);
  assert.throws(() => store.books.remove(randomUUID()), /gone/);
});

test('a path is made once, and an existing one is kept', async t => {
  const { store, project, view } = await fixture(t);
  for (const bad of [{}, { path: [] }, { path: [{ id: 'x', title: ' ', steps: [] }] }, { path: 5 }]) assert.throws(() => store.books.route(project.id, bad), /stage/);
  store.books.route(project.id, { path: [{ id: 'x', title: '', steps: [{ id: 'y', title: 'Find a hall' }] }] });
  assert.deepEqual(view().milestones.map(stage => stage.title), ['Find a hall'], 'A stage without a name is named after its first step.');
  assert.throws(() => store.books.route(project.id, { path }), /already/);
  // A project that has a path needs none in its answers, and what is missing may name a step it has.
  store.books.save(project.id, { answers: answers({ lacks: [{ id: 'l', text: 'A hall', stepId: view().tickets[0]!.id }], path }), lock: true });
  assert.deepEqual([view().milestones.length, view().book!.answers.path, view().book!.answers.lacks[0]!.stepId], [1, [], view().tickets[0]!.id]);
});

test('lines of a persona grow from project to project', async t => {
  const { store, project, view, add } = await fixture(t);
  store.books.save(project.id, { answers: answers({ path, personas: ['Writer'], guesses: [{ id: 'g', act: 'A first line that asks', effect: 'people stay', sign: '30% to the end' }], holds: [{ persona: 'Writer', traitId: null, text: 'One story each', death: 'quiet' }] }), lock: true });
  const writer = () => view().personas![0]!, held = writer().traits[0]!;
  const crossing = (kept: 'kept' | 'lost') => add({ kind: 'gate', data: { happened: '', guards: [{ text: 'One story each', kept, traitId: held.id }], decision: 'go', why: '' } });
  crossing('kept'); crossing('lost'); crossing('kept');
  assert.deepEqual([writer().traits[0]!.kept, writer().traits[0]!.lost], [2, 1]);
  // In the review a guess is judged, and what held becomes a line that was seen to work.
  assert.deepEqual(verdictsOf(view().log), {});
  add({ kind: 'review', data: { happened: '', met: 'done', verdicts: [{ guess: 'g', seen: '34%', holds: true }], deaths: ['Too long'], helped: 'part', feeling: '',
    learned: [{ persona: 'Writer', text: 'A first line that asks', proof: '34%' }, { persona: 'Editor', text: 'Cuts a third', proof: '' }, { persona: 'WRITER', text: 'one story each', proof: 'They retold it' }] } });
  assert.deepEqual(verdictsOf(view().log), { g: { guess: 'g', seen: '34%', holds: true } });
  assert.deepEqual(view().personas!.map(persona => [persona.name, persona.traits.map(trait => [trait.text, trait.proof])]), [
    ['Writer', [['One story each', 'They retold it'], ['A first line that asks', '34%']]], ['Editor', [['Cuts a third', '']]]], 'A line that is known gets what was seen of it.');
  // They are the owner's: they stay when the project goes.
  store.projects.archiveProject(project.id, { archived: true }); store.projects.deleteProject(project.id, { confirm: true });
  const left = store.personas.view().personas;
  assert.deepEqual(left.map(persona => persona.traits.map(trait => [trait.source, trait.kept])), [[['A talk', 2], ['A talk', 0]], [['A talk', 0]]]);
  // Named, reworded and set aside by hand; a persona goes only while it is empty.
  const [first, second] = left as [typeof left[0], typeof left[0]];
  assert.throws(() => store.personas.addPersona({ name: ' writer ' }), /already/);
  assert.throws(() => store.personas.renamePersona(second.id, { name: 'WRITER' }), /already/);
  assert.equal(store.personas.renamePersona(first.id, { name: 'Professional writer' }).personas[0]!.name, 'Professional writer');
  store.personas.editTrait(first.traits[0]!.id, { text: 'One story in every part' });
  assert.throws(() => store.personas.editTrait(first.traits[1]!.id, { text: 'one story in every part ' }), /already/);
  assert.notEqual(store.personas.retireTrait(first.traits[1]!.id, { away: true }).personas[0]!.traits[1]!.retiredAt, null);
  assert.equal(store.personas.addTrait(first.id, { text: 'A first line that asks' }).personas[0]!.traits[1]!.retiredAt, null, 'Written again, it is back.');
  assert.throws(() => store.personas.removePersona(first.id), /stays/);
  const empty = store.personas.addPersona({ name: 'Runner' }).personas.at(-1)!;
  assert.equal(store.personas.removePersona(empty.id).personas.length, 2);
  for (const work of [() => store.personas.addPersona({ name: ' ' }), () => store.personas.addPersona({ name: 'x'.repeat(61) }), () => store.personas.addTrait(first.id, { text: '' }), () => store.personas.addTrait(randomUUID(), { text: 'x' }),
    () => store.personas.editTrait(randomUUID(), { text: 'x' }), () => store.personas.saveLife({ text: 5 }), () => store.personas.saveLife({ text: 'x'.repeat(20_001) })]) assert.throws(work);
  assert.equal(store.personas.saveLife({ text: 'A morning without a clock' }).life, 'A morning without a clock');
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
  store.projects.archiveProject(project.id, { archived: true }); store.projects.deleteProject(project.id, { confirm: true });
  assert.equal(store.projects.view().projects.some(item => item.id === project.id), false);
});

test('a decision at the end of a stage moves on, and a review closes the project', async t => {
  const { store, project, view, add, at } = await fixture(t);
  const end = () => endOf(view());
  const draft = store.projects.addMilestone({ projectId: project.id, title: 'Draft' }), talk = store.projects.addMilestone({ projectId: project.id, title: 'Give it' });
  store.books.save(project.id, { answers: answers(), lock: true });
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
  const stage = store.projects.addMilestone({ projectId: project.id, title: 'Draft' });
  store.books.save(project.id, { answers: answers({ hours: 4, habitIds: [speaking.id] }), lock: true });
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
  const draft = await client.saveBook(id, answers());
  assert.equal(draft.book!.lockedAt, null);
  const started = await client.saveBook(id, answers({ path, personas: ['Writer'] }), true, draft.book!.answers), stage = started.milestones[0]!;
  assert.notEqual(started.book!.lockedAt, null);
  await assert.rejects(client.savePath(id, path), /already/);
  // The persona and the life belong to no single project.
  const self = createSelfClient((input, init) => fetch(new URL(String(input), origin), { ...init, headers: { ...init?.headers, Origin: origin } }));
  const [writer] = (await self.read()).personas;
  assert.equal(writer!.name, 'Writer');
  const [line] = (await self.addTrait(writer!.id, 'Reads widely')).personas[0]!.traits;
  assert.equal((await self.editTrait(line!.id, 'Reads every day')).personas[0]!.traits[0]!.text, 'Reads every day');
  assert.notEqual((await self.retireTrait(line!.id, true)).personas[0]!.traits[0]!.retiredAt, null);
  assert.equal((await self.renamePersona(writer!.id, 'Good writer')).personas[0]!.name, 'Good writer');
  const second = (await self.addPersona('Editor')).personas[1]!;
  assert.equal((await self.removePersona(second.id)).personas.length, 1);
  assert.equal((await self.saveLife('Quiet mornings')).life, 'Quiet mornings');
  assert.equal((await client.read(id)).life, 'Quiet mornings');
  await assert.rejects(self.removePersona(randomUUID()), /gone/);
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
  const first = { want: 'A talk', other: 'A podcast', why: 'Fewer listen', until: '2026-12-31', expect: 'Twenty people', confidence: 60, lose: 'A month',
    direction: { cause: 'It is flat', rule: 'One story each' }, test: 'Tell a friend', effort: { cause: 'No draft', rule: 'A page a day' }, hours: 3, habitId: 'h' };
  const read = { ...emptyAnswers, want: 'A talk', until: '2026-12-31', hours: 3, habitIds: ['h'], losses: ['A month'], deaths: [{ id: 'd0', text: 'It is flat' }, { id: 'd1', text: 'No draft' }],
    holds: [{ persona: '', traitId: null, text: 'One story each', death: 'd0' }, { persona: '', traitId: null, text: 'A page a day', death: 'd1' }],
    earlier: { reason: '', ways: [{ text: 'A podcast', chosen: false, why: 'Fewer listen' }], expect: 'Twenty people', confidence: 60, tests: [{ cause: 'It is flat', test: 'Tell a friend' }] } };
  assert.deepEqual(readAnswers(first), read);
  const second = { want: 'A talk', reason: 'To be heard', ways: [{ text: 'A walk', chosen: true, why: '' }], until: null, expect: '', confidence: 50, lose: '', hours: null, habitIds: [speaking.id],
    direction: [{ cause: 'It is flat', rule: '', test: 'Ask a friend' }, { cause: '', rule: 'Begin with a question', test: '' }], effort: [{ cause: 'No draft', rule: 'A page a day', test: '' }] };
  assert.deepEqual(readAnswers(second), { ...emptyAnswers, want: 'A talk', habitIds: [speaking.id], deaths: [{ id: 'd0', text: 'It is flat' }, { id: 'd1', text: 'No draft' }],
    holds: [{ persona: '', traitId: null, text: 'A page a day', death: 'd1' }, { persona: '', traitId: null, text: 'Begin with a question', death: null }],
    earlier: { reason: 'To be heard', ways: second.ways, expect: '', confidence: null, tests: [{ cause: 'It is flat', test: 'Ask a friend' }] } });
  for (const bad of [null, {}, { want: 5 }, { direction: 'x' }, { ...first, hours: 'x' }, { ways: 5 }, { ways: [5] }]) assert.equal(isAnswers(readAnswers(bad)), true);
  store.books.save(project.id, { answers: answers() });
  const db = new DatabaseSync(join(root, 'tracker.db'));
  try {
    // A draft from before goes on in the new form: what is written now is not covered by the old fields.
    db.prepare('UPDATE project_books SET answers_json=?').run(JSON.stringify(first));
    assert.deepEqual(view().book!.answers, read);
    store.books.save(project.id, { answers: { ...view().book!.answers, deaths: [{ id: 'x', text: 'Nobody comes' }], holds: [], habitIds: [], path }, previous: view().book!.answers });
    assert.deepEqual([view().book!.answers.deaths, view().book!.answers.holds, view().book!.answers.habitIds, view().book!.answers.earlier], [[{ id: 'x', text: 'Nobody comes' }], [], [], read.earlier]);
    store.books.save(project.id, { answers: view().book!.answers, previous: view().book!.answers, lock: true });
    db.prepare('UPDATE project_books SET answers_json=?').run(JSON.stringify(first));
    db.prepare("INSERT INTO project_log(id,project_id,kind,data_json,created_at) VALUES('n',?,'need','{\"text\":\"x\"}','2026-11-02T09:00:00.000Z')").run(project.id);
    // A crossing and a review of the form before stay readable.
    const old = { gate: { happened: 'x', surprise: 'y', guards: [], decision: 'go', why: '' }, review: { happened: 'x', met: 'even', cause: 'effort', next: 'y', feeling: '' } };
    for (const [kind, data] of Object.entries(old)) db.prepare('INSERT INTO project_log(id,project_id,kind,data_json,created_at) VALUES(?,?,?,?,?)').run(kind, project.id, kind, JSON.stringify(data), '2026-11-02T10:00:00.000Z');
    assert.deepEqual([view().book!.answers.earlier!.expect, view().log.map(entry => entry.kind)], ['Twenty people', ['gate', 'review']], 'What is no longer used is left out, not refused.');
    store.books.link(project.id, { habitIds: [speaking.id] });
    const { habitId: _gone, ...rest } = first;
    assert.deepEqual(JSON.parse(String(db.prepare('SELECT answers_json AS a FROM project_books').get()!.a)), { ...rest, habitIds: [speaking.id] });
  } finally { db.close(); }
});

test('the steps of a stage wait in Later, and get a day there', async t => {
  const { store, project, view, at } = await fixture(t);
  store.books.save(project.id, { answers: answers({ path: [{ id: 's', title: 'A draft', steps: ['One', 'Two', 'Three', 'Four'].map(title => ({ id: title, title })) }] }), lock: true });
  const stage = view().milestones[0]!, step = (title: string) => store.projects.view(project.id).tickets.find(item => item.title === title)!;
  store.projects.setStatus(step('Four').id, 'done');
  const list = () => parseSomedayItems(JSON.parse(JSON.stringify(store.someday.list())));
  store.someday.add({ title: 'An idea of its own' });
  at(new Date(2026, 10, 2, 10));
  store.putIntoLater(stage.id);
  assert.deepEqual(list().map(item => [item.title, item.ticket?.project]), [['One', 'A talk'], ['Two', 'A talk'], ['Three', 'A talk'], ['An idea of its own', undefined]], 'In their order, without what is done.');
  assert.deepEqual(new Set(store.later()), new Set(['One', 'Two', 'Three'].map(title => step(title).id)));
  assert.throws(() => store.putIntoLater(stage.id), /already/);
  assert.throws(() => store.makeProject(list()[0]!.id), /step of a project/);
  // With a day it is a task, and finishing the task finishes the step.
  store.someday.schedule(list()[0]!.id, { plannedDate: '2026-11-04' });
  assert.deepEqual([Object.values(store.planned()), step('One').status], [['2026-11-04'], 'in_progress']);
  // Done in the project, put into Today there, or deleted: it leaves Later by itself.
  store.projects.setStatus(step('Two').id, 'done');
  assert.deepEqual(list().map(item => item.title), ['Three', 'An idea of its own']);
  store.putIntoToday(step('Three').id);
  assert.deepEqual(list().map(item => item.title), ['An idea of its own']);
  const five = store.projects.addTicket({ milestoneId: stage.id, title: 'Five' });
  store.putIntoLater(stage.id);
  assert.deepEqual(list().map(item => item.title), ['Five', 'An idea of its own']);
  store.projects.removeTicket(five.id);
  assert.deepEqual(list().map(item => item.title), ['An idea of its own']);
  // Taken out of Later, the step is free again.
  store.projects.addTicket({ milestoneId: stage.id, title: 'Six' });
  store.putIntoLater(stage.id);
  store.someday.remove(list()[0]!.id);
  assert.deepEqual([store.later(), step('Six').status], [[], 'backlog']);
  assert.throws(() => store.putIntoLater(randomUUID()), /not found/);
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
