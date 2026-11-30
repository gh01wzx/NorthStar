import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { createAiFolder } from '../src/workspace/ai-folder.ts';
import { recoverPlanVersions } from '../src/database/plan-recovery.ts';
import { addDays } from '../src/shared/calendar.ts';
import { dayReview, experimentOutcome, monthReview, openBook, planOn, sessions, weekReview } from '../src/shared/insights.ts';
import type { Activity, InsightData, Log, Occurrence, PlanVersion } from '../src/shared/insights.ts';

async function folder(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-insights-test-'));
  // Databases close before the folder is removed, because Windows keeps open files.
  const open: { close(): unknown }[] = [];
  t.after(async () => {
    for (const item of open) await item.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { root, own<T extends { close(): unknown }>(item: T): T { open.push(item); return item; } };
}
const habit = (id: string, change: Partial<Activity> = {}): Activity => ({ id, title: 'Habit ' + id, habit: true, frequency: 'daily', anyDays: false, startDate: '2026-01-01', stopped: false,
  mode: 'minutes', unit: 'minutes', target: 10, start: 2, maintain: 5, timesPerWeek: null, time: '', ...change });
const version = (subject: string, day: string, target: number): PlanVersion => ({ subject, day, mode: 'minutes', unit: 'minutes', target, start: 2, maintain: null, timesPerWeek: null, time: '' });
function data(change: Partial<InsightData>): InsightData {
  return { today: '2026-03-01', activities: [habit('a')], occurrences: [], logs: [], versions: [], notes: {}, experiments: [], tasksDone: {}, ...change };
}
const log = (activity: string, day: string, amount: number, change: Partial<Log> = {}): Log => ({ activity, occurrence: activity + day, day, amount, loggedAt: day + 'T10:00:00.000Z', offset: 0, startedAt: null, endedAt: null, moved: false, ...change });
const due = (activity: string, day: string, status: Occurrence['status']): Occurrence => ({ id: activity + day, activity, day, status });

test('a missed habit that was started counts as shown up, and the plan of that day decides the goal', () => {
  const versions = [version('a', '2026-01-01', 10), version('a', '2026-02-01', 30)];
  const book = openBook(data({ versions, occurrences: [due('a', '2026-01-10', 'missed'), due('a', '2026-02-10', 'missed'), due('a', '2026-02-11', 'missed'), due('a', '2026-02-12', 'cancelled'), due('a', '2026-02-13', 'pending')],
    logs: [log('a', '2026-01-10', 10), log('a', '2026-02-10', 10), log('a', '2026-02-11', 1)] }));
  assert.deepEqual(book.times.map(({ day, shown, goal }) => [day, shown, goal]), [['2026-01-10', 1, 1], ['2026-02-10', 1, 0], ['2026-02-11', 0, 0]]);
  assert.equal(planOn(versions, '2026-01-31')?.target, 10); assert.equal(planOn(versions, '2026-02-01')?.target, 30);
  assert.equal(planOn(versions, '2025-01-01')?.target, 10, 'Before the first known plan, that plan is the best guess.');
  assert.equal(planOn(undefined, '2026-01-01'), undefined);
});

test('a flexible week counts its days, not one chance', () => {
  const weekly = habit('w', { frequency: 'weekly', anyDays: true, timesPerWeek: 3 });
  const occurrence = due('w', '2026-02-02', 'missed');
  const book = openBook(data({ activities: [weekly], occurrences: [occurrence], logs: [log('w', '2026-02-02', 10, { occurrence: occurrence.id }), log('w', '2026-02-05', 3, { occurrence: occurrence.id })] }));
  assert.deepEqual(book.times, [{ activity: 'w', day: '2026-02-02', due: 3, shown: 2, goal: 1 }]);
});

test('start times are worked out, taps together are one session, and impossible ones are not trusted', () => {
  const at = (clock: string) => '2026-02-10T' + clock + ':00.000Z';
  const list = sessions(data({ activities: [habit('a'), habit('b'), habit('c')], logs: [
    log('a', '2026-02-10', 2, { loggedAt: at('12:00') }), log('a', '2026-02-10', 14, { loggedAt: at('12:01') }), log('a', '2026-02-10', 14, { loggedAt: at('12:02') }),
    // Written down together in the evening: both would fill the same half hour.
    log('b', '2026-02-10', 30, { loggedAt: at('22:00') }), log('c', '2026-02-10', 30, { loggedAt: at('22:01') }),
    // A timer knows its own start, even when it was left running.
    log('c', '2026-02-11', 20, { loggedAt: '2026-02-11T18:00:00.000Z', startedAt: '2026-02-11T09:00:00.000Z', endedAt: '2026-02-11T09:20:00.000Z' }),
    log('b', '2026-02-12', 10, { loggedAt: '2026-02-12T08:00:00.000Z', moved: true }) ] }));
  assert.deepEqual(list.map(item => [item.activity, item.clock, item.minutes, item.timed, item.trusted]), [
    ['a', 11 * 60 + 32, 30, false, true], ['b', 21 * 60 + 30, 30, false, false], ['c', 21 * 60 + 31, 30, false, false],
    ['c', 9 * 60, 20, true, true], ['b', 7 * 60 + 50, 10, false, false]]);
  // The saved offset gives the clock where the record was made.
  assert.equal(sessions(data({ logs: [log('a', '2026-02-10', 10, { loggedAt: '2026-02-09T21:10:00.000Z', offset: -780 })] }))[0]!.clock, 10 * 60);
});

test('every day has something true to say, and a quiet day is never blamed', () => {
  const days = Array.from({ length: 7 }, (_, index) => addDays('2026-02-01', index));
  const base = { occurrences: days.map(day => due('a', day, 'completed')), logs: days.map(day => log('a', day, 10)) };
  const seventh = dayReview(openBook(data(base)), '2026-02-07');
  assert.deepEqual(seventh.items.map(item => [item.amount, item.totalAmount, item.totalDays, item.level]), [[10, 70, 7, 3]]);
  assert.equal(seventh.highlights[0]?.kind, 'days');
  const hour = dayReview(openBook(data(base)), '2026-02-06');
  assert.deepEqual(hour.highlights[0], { kind: 'milestone', activity: 'a', title: 'Habit a', unit: 'minutes', value: 60 });
  const quiet = dayReview(openBook(data(base)), '2026-02-20');
  assert.deepEqual(quiet.highlights, [{ kind: 'kept', value: 7 }]);
  assert.deepEqual([quiet.totalMinutes, quiet.totalDays], [70, 7]);
  assert.deepEqual(dayReview(openBook(data({})), '2026-02-20').highlights, [{ kind: 'kept', value: 0 }]);
  // Coming back after two misses outranks a personal best.
  const back = dayReview(openBook(data({ occurrences: [...base.occurrences, due('a', '2026-02-08', 'missed'), due('a', '2026-02-09', 'missed'), due('a', '2026-02-10', 'pending')],
    logs: [...base.logs, log('a', '2026-02-10', 12)] })), '2026-02-10');
  assert.deepEqual(back.highlights.map(item => item.kind), ['comeback', 'best', 'total']);
  assert.equal(back.highlights[0]?.value, 2);
});

test('a running month is compared with the same number of days, and chance is not called a change', () => {
  const occurrences: Occurrence[] = [], logs: Log[] = [];
  const fill = (from: string, count: number, done: (index: number) => boolean) => {
    for (let index = 0; index < count; index++) {
      const day = addDays(from, index);
      occurrences.push(due('a', day, done(index) ? 'completed' : 'missed'));
      if (done(index)) logs.push(log('a', day, 10));
    }
  };
  fill('2026-01-01', 31, index => index < 10 ? index < 8 : false);
  fill('2026-02-01', 10, index => index < 9);
  const running = monthReview(openBook(data({ today: '2026-02-11', occurrences, logs })), '2026-02');
  assert.deepEqual([running.whole, running.to, running.days], [false, '2026-02-10', 10]);
  const row = running.rows.find(item => item.activity === 'a')!;
  assert.deepEqual([row.now.shown, row.now.due, row.previous?.rate, row.change], [9, 10, 0.8, 'steady']);
  assert.equal(row.lastYear, null); assert.equal(row.rank, null);
  fill('2026-02-11', 18, () => true);
  const whole = monthReview(openBook(data({ occurrences, logs })), '2026-02').rows.find(item => item.activity === 'a')!;
  assert.deepEqual([whole.now.due, whole.change], [28, 'up']);
  // The first day of a month has nothing due yet and must not fail.
  assert.equal(monthReview(openBook(data({ occurrences, logs })), '2026-03').rows.find(item => item.activity === null)?.now.due ?? 0, 0);
});

test('a change is judged against the eight weeks before it, and stays open until it is clear', () => {
  const experiment = { id: 'e', activity: 'a', kind: 'own' as const, note: 'Earlier', startDay: '2026-02-01', endDay: '2026-02-28', baselineDone: 28, baselineTotal: 56, stopped: false };
  const run = (count: number, done: (index: number) => boolean) => {
    const days = Array.from({ length: count }, (_, index) => addDays('2026-02-01', index));
    const today = addDays('2026-02-01', count);
    const book = openBook(data({ today, experiments: [experiment], occurrences: days.map((day, index) => due('a', day, done(index) ? 'completed' : 'missed')) }));
    return experimentOutcome(book, experiment, today);
  };
  assert.equal(run(5, () => true).verdict, 'early');
  assert.equal(run(28, () => true).verdict, 'helped');
  assert.equal(run(28, () => false).verdict, 'worse');
  assert.equal(run(28, index => index % 2 === 0).verdict, 'unclear');
  assert.deepEqual([run(10, index => index % 2 === 0).verdict, run(10, () => true).daysLeft], ['early', 18]);
});

test('the week leads with what went well', () => {
  const days = Array.from({ length: 14 }, (_, index) => addDays('2026-02-01', index));
  const book = openBook(data({ today: '2026-02-15', activities: [habit('a'), habit('b')], notes: { '2026-02-09': 'A quiet week' },
    occurrences: days.flatMap((day, index) => [due('a', day, 'completed'), due('b', day, index < 10 ? 'missed' : 'completed')]),
    logs: days.flatMap((day, index) => [log('a', day, 10), ...(index < 10 ? [] : [log('b', day, 10)])]) }));
  const week = weekReview(book, '2026-02-15');
  assert.deepEqual([week.from, week.to, week.activeDays, week.minutes, week.note], ['2026-02-08', '2026-02-14', 7, 110, 'A quiet week']);
  assert.deepEqual(week.best, { title: 'Habit a', shown: 7, due: 7 });
  assert.deepEqual(week.improved, { title: 'Habit b', unit: 'minutes', by: 4, more: 'times' });
  assert.equal(week.comebacks, 1);
});

test('a new target never rewrites how past days went, and a timed session keeps its start', async t => {
  const { root, own } = await folder(t);
  let now = new Date(2026, 10, 4, 9);
  const store = own(await openWorkspaceStore(join(root, 'tracker.db'), () => now));
  const rule = store.tasks.addRecurrence({ title: 'Read', plannedDate: '2026-11-04', frequency: 'daily', habit: true, mode: 'minutes', plan: { target: 10, rate: 100 } });
  const task = store.tasks.view().due[0]!;
  const started = new Date(2026, 10, 4, 8, 30);
  assert.throws(() => store.personal.mutate('log', { id: randomUUID(), day: '2026-11-04', subject: task.id, minutes: 10, startedAt: new Date(2026, 10, 4, 9, 1).toISOString() }), /timer/);
  assert.throws(() => store.personal.mutate('log', { id: randomUUID(), day: '2026-11-04', subject: task.id, minutes: 10, startedAt: 'soon' }), /timer/);
  store.personal.mutate('log', { id: randomUUID(), day: '2026-11-04', subject: task.id, minutes: 10, startedAt: started.toISOString() });
  const entry = store.personal.view().entries.find(item => item.minutes > 0)!;
  assert.deepEqual([entry.startedAt, entry.endedAt], [started.toISOString(), new Date(2026, 10, 4, 8, 40).toISOString()]);
  now = new Date(2026, 10, 5, 9);
  const plan = { mode: 'minutes', unit: 'minutes', rate: 100, cue: '', identity: '', time: '', place: '', starter: '', bundle: '' };
  store.personal.mutate('rule', { subject: rule.id, ...plan, target: 30 });
  store.personal.mutate('rule', { subject: rule.id, ...plan, target: 30, place: 'Desk' });
  assert.equal(store.personal.history().habits[0]!.days['2026-11-04'], 'goal');
  assert.deepEqual(store.insights.book().plans.map(row => [row.day, row.target, row.source]), [['2026-11-04', 10, 'saved'], ['2026-11-05', 30, 'saved']]);
  assert.equal(store.insights.day('2026-11-04').items[0]?.level, 3);
  assert.throws(() => store.insights.day('2026-11-06'), /earlier/);
  assert.throws(() => store.insights.month('2026-12'), /begun/);
  assert.throws(() => store.insights.year(2027), /begun/);
  assert.throws(() => store.insights.note({ week: '2026-11-03', note: 'x' }), /week/);
  store.insights.note({ week: '2026-11-02', note: '  Travelled  ' });
  assert.deepEqual(store.insights.month('2026-11').notes, [{ week: '2026-11-02', note: 'Travelled' }]);
  store.insights.note({ week: '2026-11-02', note: '' });
  assert.deepEqual(store.insights.month('2026-11').notes, []);
  const { id } = store.insights.experiment({ activity: rule.id, kind: 'own', note: 'Read in bed' });
  assert.throws(() => store.insights.experiment({ activity: rule.id, kind: 'own', note: 'Again' }), /already/);
  assert.throws(() => store.insights.experiment({ activity: randomUUID(), kind: 'own', note: 'x' }), /current habit/);
  assert.equal(store.insights.month('2026-11').outcomes[0]?.verdict, 'early');
  store.insights.stopExperiment(id);
  assert.deepEqual(store.insights.month('2026-11').outcomes, [], 'Dropped on its first day, it leaves no trace.');
});

test('old plans are found again in backups, without touching the backups', async t => {
  const { root, own } = await folder(t), backups = join(root, 'backups'), path = join(root, 'tracker.db');
  const store = await openWorkspaceStore(path, () => new Date(2026, 10, 24, 9));
  const rule = store.tasks.addRecurrence({ title: 'Words', plannedDate: '2026-11-24', frequency: 'daily', habit: true, mode: 'minutes', unit: 'count', plan: { target: 50, rate: 100 } });
  store.close();
  await mkdir(backups);
  const make = (name: string, target: number) => {
    const old = new DatabaseSync(join(backups, name));
    old.exec("PRAGMA journal_mode=WAL; CREATE TABLE personal_scoring(subject TEXT, mode TEXT, unit TEXT, target INTEGER)");
    old.prepare("INSERT INTO personal_scoring VALUES(?,'minutes','count',?)").run(rule.id, target);
    old.close();
  };
  const at = (day: number) => new Date(2026, 10, day, 12).getTime();
  make(`daily-2026-11-20-${at(20)}-${randomUUID()}.db`, 36);
  make(`daily-2026-11-21-${at(21)}-${randomUUID()}.db`, 36);
  make(`daily-2026-11-22-${at(22)}-${randomUUID()}.db`, 8);
  await writeFile(join(backups, `daily-2026-11-23-${at(23)}-${randomUUID()}.db`), 'damaged');
  await writeFile(join(backups, 'unrelated.db'), 'mine');
  const before = (await readdir(backups)).sort();
  const db = own(new DatabaseSync(path));
  db.exec("DELETE FROM personal_preferences WHERE key='planRecovery'; UPDATE personal_plan_versions SET source='start'");
  recoverPlanVersions(db, backups); recoverPlanVersions(db, backups);
  const rows = db.prepare('SELECT day,target,source FROM personal_plan_versions ORDER BY day,saved_at').all().map(row => [row.day, row.target, row.source]);
  assert.deepEqual(rows, [['2026-11-20', 36, 'backup'], ['2026-11-22', 8, 'backup'], ['2026-11-24', 50, 'start']]);
  assert.deepEqual((await readdir(backups)).sort(), before, 'Reading leaves no files beside the backups.');
});

const texts = { ask: '# Ask', schema: '# Schema', pointer: '# Pointer', reports: [{ month: '2026-11', text: '# Report' }] };
test('the AI folder is off until chosen, writes only its own files and hides words when asked', async t => {
  const { root, own } = await folder(t);
  let now = new Date(2026, 10, 4, 9);
  const store = own(await openWorkspaceStore(join(root, 'tracker.db'), () => now));
  store.tasks.addRecurrence({ title: 'Secret, "habit"', plannedDate: '2026-11-04', frequency: 'daily', habit: true, mode: 'minutes', plan: { target: 10, rate: 100 } });
  store.personal.mutate('log', { id: randomUUID(), day: '2026-11-04', subject: store.tasks.view().due[0]!.id, minutes: 10 });
  store.insights.note({ week: '2026-11-02', note: 'Secret note' });
  store.goals.add({ title: 'Secret goal' });
  let picked: string | null = null;
  const ai = createAiFolder(store.insights, { read: store.careSettings, save: change => store.saveCareSettings({ ...(store.careSettings() as object | null), ...change }) }, async () => picked);
  assert.equal(ai.status().folder, '');
  await assert.rejects(Promise.resolve().then(() => ai.write(texts)), /Choose a folder/);
  await ai.choose();
  assert.equal(ai.status().folder, '');
  // A folder with other files is refused, even under the same name.
  await mkdir(join(root, 'taken', 'FocusFlow-AI'), { recursive: true });
  await writeFile(join(root, 'taken', 'FocusFlow-AI', 'CLAUDE.md'), 'mine');
  picked = join(root, 'taken');
  await assert.rejects(ai.choose(), /other files/);
  assert.equal(await readFile(join(picked, 'FocusFlow-AI', 'CLAUDE.md'), 'utf8'), 'mine');
  picked = join(root, 'Documents');
  await mkdir(picked);
  await writeFile(join(picked, 'CLAUDE.md'), 'mine too');
  const home = join(picked, 'FocusFlow-AI');
  assert.equal((await ai.choose()).folder, home);
  await writeFile(join(home, 'ai', '2026-11.md'), 'Analysis <b>as written</b>');
  assert.ok((await ai.write(texts)).written);
  assert.equal(await readFile(join(picked, 'CLAUDE.md'), 'utf8'), 'mine too');
  assert.equal(await readFile(join(home, 'ai', '2026-11.md'), 'utf8'), 'Analysis <b>as written</b>');
  assert.deepEqual((await readdir(home)).sort(), ['.focusflow-ai', 'AGENTS.md', 'ASK.md', 'CLAUDE.md', 'ONE-FILE.md', 'SCHEMA.md', 'ai', 'data', 'reports']);
  assert.match(await readFile(join(home, 'data', 'activities.csv'), 'utf8'), /A01,"Secret, ""habit"""/);
  assert.match(await readFile(join(home, 'data', 'sessions.csv'), 'utf8'), /2026-11-04,A01,08:50,10,worked out,yes/);
  assert.equal((await ai.analysis('2026-11')).text, 'Analysis <b>as written</b>');
  assert.equal((await ai.analysis('2026-10')).text, null);
  await assert.rejects(ai.analysis('../../x'), /month/);
  for (const bad of [{}, { ...texts, reports: [{ month: '../evil', text: 'x' }] }, { ...texts, ask: '' }]) await assert.rejects(Promise.resolve().then(() => ai.write(bad)), /prepared/);
  now = new Date(2026, 10, 5, 9);
  // A report from before titles were hidden, older than the ones written again, goes; other files stay.
  await writeFile(join(home, 'reports', '2024-01.md'), 'Secret habit'); await writeFile(join(home, 'reports', 'notes.txt'), 'mine');
  ai.hideTitles(true);
  assert.equal(ai.report('2026-11').rows.find(row => row.activity !== null)?.title, 'A01');
  await ai.write(texts);
  for (const part of ['', 'data', 'reports']) for (const name of await readdir(join(home, part))) if (/\.(md|csv)$/.test(name)) {
    assert.doesNotMatch(await readFile(join(home, part, name), 'utf8'), /Secret/, part + '/' + name);
  }
  assert.ok(!(await readdir(join(home, 'reports'))).includes('2024-01.md'));
  assert.ok((await readdir(join(home, 'reports'))).includes('notes.txt'));
  ai.clear();
  assert.equal(ai.status().folder, '');
  assert.ok((await readdir(home)).includes('ASK.md'), 'Stopping leaves the files.');
  // A link in place of a folder could lead anywhere.
  const linked = join(root, 'linked'), outside = join(root, 'outside');
  await mkdir(outside); await mkdir(linked);
  if (await symlink(outside, join(linked, 'FocusFlow-AI'), 'junction').then(() => true, () => false)) {
    picked = linked;
    await assert.rejects(ai.choose(), /can write to/);
    assert.deepEqual(await readdir(outside), []);
  }
});

test('the review routes answer, check their input and refuse other origins', async t => {
  const { root, own } = await folder(t);
  const server = own(await startWorkspaceServer({ dataDirectory: join(root, 'data'), clock: () => new Date(2026, 10, 4, 9) }));
  // Read to the end, so no connection stays open behind an unread reply.
  const send = async (reply: Promise<Response>) => { const response = await reply; await response.text(); return response; };
  const get = (path: string) => send(fetch(server.origin + '/api/' + path));
  const post = (path: string, body: unknown, origin = server.origin) => send(fetch(server.origin + '/api/' + path, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  for (const path of ['insights/day', 'insights/day/2026-11-03', 'insights/week', 'insights/month/2026-11', 'insights/year/2026', 'ai-folder', 'ai-folder/report/2026-11', 'ai-folder/analysis/2026-11']) assert.equal((await get(path)).status, 200, path);
  for (const path of ['insights/month/2026-12', 'insights/month/2026-13', 'insights/year/2030', 'insights/day/2026-11-05']) assert.equal((await get(path)).status, 400, path);
  assert.equal((await post('insights/note', { week: '2026-11-02', note: 'Fine' })).status, 200);
  assert.equal((await post('insights/note', { week: '2026-11-02', note: 'x'.repeat(501) })).status, 400);
  assert.equal((await post('insights/note', { week: '2026-11-02', note: 'Other' }, 'https://other.example')).status, 403);
  assert.equal((await post('insights/experiment', { activity: randomUUID(), kind: 'own', note: 'x' })).status, 400);
  assert.equal((await post('insights/experiment/' + randomUUID() + '/stop', {})).status, 200);
  assert.equal((await post('ai-folder/write', texts)).status, 400);
  assert.equal((await post('ai-folder/write', texts, 'https://other.example')).status, 403);
  assert.equal((await post('insights/day', {})).status, 404);
});
