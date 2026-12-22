import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../src/database/schema.ts';
import { localDay } from '../src/shared/calendar.ts';
import { upgradeReplicaImage } from '../src/shared/browser-workspace.ts';
import type { ActivityEntry } from '../src/shared/personal.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

// A throwaway folder. Stores opened in it close before it is removed.
async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'focusflow-rewards-test-'));
  const open: { close(): void }[] = [];
  t.after(async () => {
    for (const item of open) item.close();
    await rm(directory, { recursive: true, force: true });
  });
  return { path: join(directory, 'tracker.db'), own: <T extends { close(): void }>(item: T) => { open.push(item); return item; } };
}
const emptyPlan = { cue: '', identity: '', time: '', place: '', starter: '', bundle: '' };
// Bonus credits still standing, by kind, in hundredths of a point.
function standing(entries: ActivityEntry[], bonus: ActivityEntry['bonus']) {
  return entries.filter(item => item.kind === 'earn' && item.bonus === bonus
    && !entries.some(undo => undo.kind === 'reverse' && undo.reference === item.id)).map(item => item.amount);
}

async function habitStore(t: TestContext, plan: Record<string, unknown> = {}) {
  let now = new Date(2026, 10, 2, 9);
  const { path, own } = await fixture(t);
  const store = own(await openWorkspaceStore(path, () => now));
  const habit = store.tasks.addRecurrence({ title: 'Read', plannedDate: localDay(now), frequency: 'daily', habit: true, mode: 'minutes',
    plan: { target: 10, rate: 100, ...plan } });
  const log = (minutes: number) => {
    const id = randomUUID(), task = store.tasks.view().due.find(item => item.recurrenceId === habit.id)!;
    return { id, ...store.personal.mutate('log', { id, subject: task.id, day: localDay(now), minutes }) };
  };
  return { store, habit, log, setDay(day: number) { now = new Date(2026, 10, day, 9); } };
}

test('each goal amount past the goal is a round with the goal bonus, and corrections recount the rounds', async t => {
  const { store, log } = await habitStore(t);
  // 10 minutes reach the goal: 10 points, the goal bonus of 2, and the first chain day adds a tenth.
  assert.equal(log(10).award, 1320);
  assert.deepEqual(standing(store.personal.view().entries, 'round'), []);
  // 20 minutes finish round two: 10 points, a round bonus of 2, and the chain bonus on both.
  const second = log(10);
  assert.equal(second.award, 1320);
  assert.deepEqual(standing(store.personal.view().entries, 'round'), [200]);
  assert.equal(store.personal.view().balance, 2640);
  // 25 minutes: no new round yet.
  assert.equal(log(5).award, 550);
  // Correcting the second log to one minute leaves 16 minutes: the round goes, and the chain bonus
  // follows the 18 points left.
  store.personal.mutate('edit', { id: randomUUID(), subject: second.id, minutes: 1 });
  let entries = store.personal.view().entries;
  assert.deepEqual(standing(entries, 'round'), []);
  assert.equal(standing(entries, 'chain').reduce((sum, value) => sum + value, 0), 180);
  assert.equal(store.personal.view().balance, 1980);
  // Rounds and the chain bonus follow their activity, so they cannot be undone alone.
  log(15);
  entries = store.personal.view().entries;
  for (const bonus of ['round', 'chain'] as const) {
    const credit = entries.find(item => item.kind === 'earn' && item.bonus === bonus)!;
    assert.throws(() => store.personal.mutate('reverse', { id: randomUUID(), subject: credit.id }), /follows its activity/);
  }
  // The goal bonus can still be undone, as before. The rounds stay, and the chain bonus follows.
  assert.deepEqual(standing(entries, 'round'), [200, 200]);
  const goal = entries.find(item => item.kind === 'earn' && item.bonus === 'goal')!;
  const before = store.personal.view().balance;
  store.personal.mutate('reverse', { id: randomUUID(), subject: goal.id });
  entries = store.personal.view().entries;
  assert.deepEqual(standing(entries, 'round'), [200, 200]);
  assert.equal(store.personal.view().balance, before - 200 - 20);
});

test('a habit that stops at its goal has no rounds, and turning the switch off counts them', async t => {
  const { store, habit, log } = await habitStore(t, { stopAtGoal: true });
  assert.equal(store.personal.view().rules.find(rule => rule.subject === habit.id)?.stopAtGoal, true);
  // 30 minutes: 30 points and the goal bonus, plus a tenth, and no rounds.
  assert.equal(log(30).award, 3520);
  assert.deepEqual(standing(store.personal.view().entries, 'round'), []);
  store.personal.mutate('rule', { subject: habit.id, mode: 'minutes', unit: 'minutes', rate: 100, target: 10, ...emptyPlan, stopAtGoal: false });
  assert.equal(store.personal.view().rules.find(rule => rule.subject === habit.id)?.stopAtGoal, false);
  log(1);
  assert.deepEqual(standing(store.personal.view().entries, 'round'), [200, 200]);
  // Left out, the switch keeps its saved value.
  store.personal.mutate('rule', { subject: habit.id, mode: 'minutes', unit: 'minutes', rate: 100, target: 10, ...emptyPlan, place: 'Desk' });
  assert.equal(store.personal.view().rules.find(rule => rule.subject === habit.id)?.stopAtGoal, false);
  assert.throws(() => store.personal.mutate('rule', { subject: habit.id, mode: 'minutes', rate: 100, target: 10, ...emptyPlan, stopAtGoal: 'yes' }),
    /stops at its goal/);
});

test('the chain bonus grows a tenth a day up to half, forgives one miss and restarts after two', async t => {
  const { store, habit, log, setDay } = await habitStore(t);
  // Two minutes a day earn 2 points; the chain bonus is a tenth of that for each day in the chain.
  const bonus = (day: number) => { setDay(day); return log(2).award - 200; };
  assert.deepEqual([2, 3, 4, 5, 6, 7].map(bonus), [20, 40, 60, 80, 100, 100]);
  // November 8 is missed and forgiven; November 10 and 11 are two misses in a row.
  assert.equal(bonus(9), 100);
  assert.equal(bonus(12), 20);
  // A rest day neither counts nor breaks the chain.
  setDay(13);
  store.tasks.resolve(store.tasks.view().due.find(item => item.recurrenceId === habit.id)!.id, 'cancelled');
  assert.equal(bonus(14), 40);
});

test('a checked-off habit earns the chain bonus and reopening returns it', async t => {
  const { path, own } = await fixture(t);
  const store = own(await openWorkspaceStore(path, () => new Date(2026, 10, 2, 9)));
  store.tasks.addRecurrence({ title: 'Stretch', plannedDate: '2026-11-02', frequency: 'daily', category: 'habit' });
  const task = store.tasks.view().due.find(item => item.title === 'Stretch')!;
  store.tasks.resolve(task.id, 'completed');
  assert.deepEqual(standing(store.personal.view().entries, 'chain'), [50]);
  assert.equal(store.personal.view().balance, 550);
  store.tasks.reopen(task.id);
  assert.deepEqual(standing(store.personal.view().entries, 'chain'), []);
  assert.equal(store.personal.view().balance, 0);
});

test('schema 44 names the goal bonuses already saved, and their undos', async t => {
  const { path, own } = await fixture(t);
  const old = new DatabaseSync(path);
  try {
    for (const migration of MIGRATIONS.filter(item => item.version <= 43)) old.exec(migration.sql);
    old.exec('PRAGMA user_version=43');
    const insert = old.prepare(`INSERT INTO personal_entries(id,kind,subject,title,day,logged_at,time_zone,offset_minutes,minutes,rate,amount,reference)
      VALUES (?,?,'habit','Read','2026-11-03','2026-11-03T09:00:00Z','UTC',0,?,?,?,?)`);
    insert.run('log', 'earn', 10, 100, 1000, null);
    insert.run('goal', 'earn', 0, 0, 200, null);
    insert.run('undo', 'reverse', 0, 0, -200, 'goal');
    insert.run('done', 'earn', 0, 500, 500, null);
  } finally { old.close(); }
  const store = own(await openWorkspaceStore(path, () => new Date(2026, 10, 4, 9)));
  const bonuses = Object.fromEntries(store.personal.view().entries.map(item => [item.id, item.bonus]));
  assert.deepEqual(bonuses, { log: null, goal: 'goal', undo: 'goal', done: null });
});

test('older device images gain the bonus names and the stop-at-goal switch', () => {
  // Rows in PRAGMA column order: entries end with ended_at, scoring with times_per_week, and plan
  // versions with rate.
  const entry = (id: string, kind: string, minutes: number, rate: number, amount: number, reference: string | null) =>
    [id, kind, 'habit', 'Read', '2026-11-03', '2026-11-03T09:00:00Z', 'UTC', 0, minutes, rate, amount, reference, 'minutes', null, null];
  const image = {
    personal_entries: [entry('log', 'earn', 10, 100, 1000, null), entry('goal', 'earn', 0, 0, 200, null), entry('undo', 'reverse', 0, 0, -200, 'goal')],
    personal_scoring: [['habit', 'minutes', 100, 10, '', '', '', '', '', '', 'minutes', null, null, null, null]],
    personal_plan_versions: [[1, 'habit', '2026-11-03T09:00:00Z', '2026-11-03', 'minutes', 'minutes', 10, null, null, null, '', 'saved', 100]], milestones: [],
  };
  const upgraded = upgradeReplicaImage(image, 43);
  assert.deepEqual(upgraded.personal_entries!.map(row => [row[0], row[15]]), [['log', null], ['goal', 'goal'], ['undo', 'goal']]);
  assert.equal(upgraded.personal_scoring![0]!.at(-1), 0);
  assert.equal(upgraded.personal_plan_versions![0]!.length, 14);
  assert.equal(upgraded.personal_plan_versions![0]!.at(-1), 0);
});
