import test from 'node:test';
import assert from 'node:assert/strict';
import { chainBonus, chainMultiplier, doneToday, extraRounds, fullDaysBefore, goalBonus, habitFace, habitInsight, nextAim, nextTier, nextUp, quickAmounts, outcomeOf, reviewHabits, roundsOf, runsOf, tierLevel, tiersOf } from '../src/shared/habits.ts';
import { addDays } from '../src/shared/calendar.ts';
import type { Outcome, ScoringRule, Track } from '../src/shared/personal.ts';
import type { RecurrenceRule, Task, TaskStatus } from '../src/shared/tasks.ts';

test('habit tiers climb from check-in to maintain to goal, with defaults for older plans', () => {
  assert.deepEqual(tiersOf({ target: 30, unit: 'minutes' }), { start: 2, maintain: 16, goal: 30 });
  assert.deepEqual(tiersOf({ target: 10, unit: 'count' }), { start: 1, maintain: 6, goal: 10 });
  assert.deepEqual(tiersOf({ target: 2, unit: 'minutes' }), { start: 2, maintain: 2, goal: 2 });
  assert.deepEqual(tiersOf({ target: 10, unit: 'minutes', start: 5, maintain: 15 }), { start: 5, maintain: 10, goal: 10 });
  const tiers = { start: 2, maintain: 10, goal: 30 };
  assert.deepEqual([0, 2, 9, 10, 30].map(value => tierLevel(value, tiers)), [0, 1, 1, 2, 3]);
  assert.deepEqual(nextTier(3, tiers), { level: 2, amount: 10, remaining: 7 });
  assert.equal(nextTier(30, tiers), null);
  assert.equal(goalBonus({ target: 30, rate: 100 }), 600);
});

test('rounds follow the goal amount without a limit, and the chain adds a tenth a day up to half', () => {
  assert.deepEqual(roundsOf(0, 10), { done: 0, next: 10, remaining: 10 });
  assert.deepEqual(roundsOf(25, 10), { done: 2, next: 30, remaining: 5 });
  assert.deepEqual([9, 10, 19, 20, 35, 100].map(amount => extraRounds(amount, 10)), [0, 0, 0, 1, 2, 9]);
  assert.deepEqual([nextAim(5, 10, true), nextAim(10, 10, true), nextAim(25, 10, true), nextAim(25, 10, false)], [10, 20, 30, 10]);
  assert.deepEqual([0, 1, 2, 5, 9].map(chainMultiplier), [1, 1.1, 1.2, 1.5, 1.5]);
  assert.deepEqual([chainBonus(1200, 0), chainBonus(1200, 1), chainBonus(1200, 3), chainBonus(1200, 8), chainBonus(15, 1)], [0, 120, 360, 600, 2]);
});

const occurrence = (day: string, status: TaskStatus, id = 'task-' + day): Task => ({
  id, title: 'Read', plannedDate: day, status, createdAt: day + 'T00:00:00Z',
  resolvedAt: status === 'pending' ? null : day + 'T23:00:00Z', recurrenceId: 'rule', frequency: 'daily',
});
const open = { done: false, started: false };

test('one miss is forgiven, two misses in a row end the chain, and rest days are neutral', () => {
  assert.deepEqual(runsOf(['done', 'done', 'missed', 'done', 'started']), { now: 4, longest: 4 });
  assert.deepEqual(runsOf(['done', 'done', 'done', 'missed', 'missed', 'done', 'done']), { now: 2, longest: 3 });
  assert.deepEqual(runsOf(['done', 'missed', 'rest', 'missed']), { now: 0, longest: 1 });
  assert.deepEqual(runsOf(['done', 'missed']), { now: 1, longest: 1 });
  assert.deepEqual(runsOf([]), { now: 0, longest: 0 });
});

test('today adds to what came before', () => {
  const track: Track = { marks: ['done', 'rest', 'started', 'missed'], chain: 2 };
  const insight = habitInsight(track, open);
  assert.deepEqual(insight.marks, ['done', 'rest', 'started', 'missed', 'open']);
  assert.deepEqual([insight.chain, insight.missedLast, insight.consistency], [2, true, { shown: 2, total: 3 }]);
  const started = habitInsight(track, { done: false, started: true });
  assert.deepEqual([started.chain, started.missedLast, started.consistency], [3, false, { shown: 3, total: 4 }]);
  assert.equal(habitInsight({ marks: Array.from({ length: 7 }, () => 'done'), chain: 40 }, open).marks.length, 7);
  assert.deepEqual(habitInsight(undefined, open), { marks: ['open'], chain: 0, consistency: { shown: 0, total: 0 }, missedLast: false });
});

test('Next puts arrived planned times first, then untimed habits and tasks, then later times', () => {
  const rule = (subject: string, time: string, mode: ScoringRule['mode'] = 'complete', target = 0): ScoringRule =>
    ({ subject, mode, rate: 100, target, time, cue: '', identity: '', place: '', starter: '', bundle: '' });
  const habit = (id: string, recurrenceId: string): Task => ({ ...occurrence('2026-11-10', 'pending', id), recurrenceId });
  const task = (id: string): Task => ({ ...occurrence('2026-11-10', 'pending', id), recurrenceId: null, frequency: null });
  const rules = new Map<string, ScoringRule>([['late', rule('late', '18:00')], ['early', rule('early', '07:30')],
    ['timed', rule('timed', '', 'minutes', 5)]]);
  const due = [task('plain-task'), habit('late-habit', 'late'), habit('untimed-habit', 'untimed'),
    habit('early-habit', 'early'), habit('timed-habit', 'timed')];
  assert.deepEqual(nextUp(due, rules, {}, '09:00').map(item => item.id),
    ['early-habit', 'untimed-habit', 'timed-habit', 'plain-task', 'late-habit']);
  assert.equal(nextUp(due, rules, { 'timed-habit': 2 }, '09:00').at(-1)?.id, 'timed-habit');
  // A habit past its goal stays for another round, after one only started, unless it stops at its goal.
  const counted = new Map(rules).set('counted-task', rule('counted-task', '', 'minutes', 3));
  const more = [...due, task('counted-task')];
  assert.deepEqual(nextUp(more, counted, { 'timed-habit': 5, 'early-habit': 1, 'counted-task': 3 }, '09:00').slice(-2).map(item => item.id),
    ['early-habit', 'timed-habit']);
  assert.equal(nextUp(more, counted, { 'counted-task': 3 }, '09:00').some(item => item.id === 'counted-task'), false);
  const stopping = new Map(rules).set('timed', { ...rule('timed', '', 'minutes', 5), stopAtGoal: true });
  assert.equal(nextUp(due, stopping, { 'timed-habit': 5 }, '09:00').some(item => item.id === 'timed-habit'), false);
});

test('an occurrence outcome counts logged minutes on a missed day as showing up', () => {
  assert.equal(outcomeOf('completed', 0), 'done');
  assert.equal(outcomeOf('missed', 3), 'started');
  assert.equal(outcomeOf('missed', 0), 'missed');
  assert.equal(outcomeOf('cancelled', 0), 'rest');
  assert.equal(outcomeOf('pending', 5), null);
});

test('the weekly review suggests one next step from the last two weeks', () => {
  const today = '2026-11-16';
  const schedule = (id: string, startDate: string): RecurrenceRule => ({ id, title: 'Habit ' + id, frequency: 'daily', weekdays: null,
    startDate, nextDate: '2026-11-17', createdAt: startDate + 'T00:00:00Z', stoppedAt: null });
  const plan = (subject: string, mode: ScoringRule['mode'], target = 0): ScoringRule =>
    ({ subject, mode, rate: 100, target, time: '', cue: '', identity: '', place: '', starter: '', bundle: '' });
  // Outcomes from November 2, oldest first: the week before, then the last seven days.
  const days = (...outcomes: Outcome[]) => Object.fromEntries(outcomes.map((outcome, index) => [addDays('2026-11-02', index), outcome]));
  const all = (outcome: Outcome) => days(...Array<Outcome>(14).fill(outcome));
  const rules = new Map<string, ScoringRule>([['reader', plan('reader', 'minutes', 20)], ['walker', plan('walker', 'complete')],
    ['old', plan('old', 'complete')], ['hard', plan('hard', 'minutes', 10)], ['fresh', plan('fresh', 'complete')],
    ['keeper', plan('keeper', 'complete')]]);
  const recent = {
    reader: all('done'),
    walker: days(...Array<Outcome>(13).fill('done'), 'rest'),
    old: all('done'),
    hard: days(...Array<Outcome>(7).fill('done'), 'missed', 'missed', 'started', 'missed', 'done', 'missed', 'missed'),
    fresh: { '2026-11-12': 'done', '2026-11-13': 'done' } as Record<string, Outcome>,
    keeper: days('done', 'done', 'done', 'missed', 'done', 'done', 'done', 'done', 'missed', 'done', 'missed', 'done', 'done', 'done'),
  };
  const schedules = [schedule('reader', '2026-10-01'), schedule('walker', '2026-10-01'), schedule('old', '2026-08-01'),
    schedule('hard', '2026-10-01'), schedule('fresh', '2026-11-12'), schedule('keeper', '2026-10-01')];
  const reviews = reviewHabits(today, schedules, rules, recent);
  assert.deepEqual(reviews.map(review => review.suggestion), [{ kind: 'grow', target: 30 }, { kind: 'steady' },
    { kind: 'graduate', days: 107 }, { kind: 'ease', target: 5 }, { kind: 'new' }, { kind: 'keep' }]);
  assert.deepEqual([reviews[3]!.week, reviews[3]!.before], [{ done: 2, total: 7 }, { done: 7, total: 7 }]);
  assert.deepEqual(reviews[1]!.week, { done: 6, total: 6 });
  // With fewer than three habits, a steady checked-off habit suggests stacking a new one after it.
  assert.deepEqual(reviewHabits(today, [schedule('walker', '2026-10-01')], rules, recent)[0]!.suggestion, { kind: 'stack' });
  // Showing up steadily without meeting the target keeps the target as it is.
  assert.deepEqual(reviewHabits(today, [schedule('reader', '2026-10-01')], rules, { reader: all('started') })[0]!.suggestion,
    { kind: 'steady' });
  assert.equal(reviewHabits(today, [schedule('later', '2026-11-20')], rules, {}).length, 0);
  // An extra round on three days of the last week suggests a modest step up, for counts too,
  // unless the habit stops at its goal.
  const extra = (amount: number) => ({ reader: Object.fromEntries(['2026-11-10', '2026-11-12', '2026-11-14'].map(day => [day, amount])) });
  const reader = [schedule('reader', '2026-10-01')];
  assert.deepEqual(reviewHabits(today, reader, rules, { reader: all('done') }, extra(40))[0]!.suggestion, { kind: 'grow', target: 30, rounds: 3 });
  assert.deepEqual(reviewHabits(today, reader, rules, { reader: all('started') }, extra(39))[0]!.suggestion, { kind: 'steady' });
  const counter = new Map(rules).set('reader', { ...plan('reader', 'minutes', 8), unit: 'count' });
  const counted = reviewHabits(today, reader, counter, { reader: all('done') }, extra(16))[0]!;
  assert.deepEqual([counted.unit, counted.suggestion], ['count', { kind: 'grow', target: 10, rounds: 3 }]);
  const stopping = new Map(rules).set('reader', { ...plan('reader', 'minutes', 20), stopAtGoal: true });
  assert.deepEqual(reviewHabits(today, reader, stopping, { reader: all('done') }, extra(40))[0]!.suggestion, { kind: 'grow', target: 30 });
});

test('full days count back from yesterday, skip rest days and stop at a day with a miss', () => {
  const habit = (outcomes: Record<string, Outcome>) => Object.entries(outcomes).map(([day, outcome]) => ({ day, outcome }));
  const read = habit({ '2026-11-15': 'done', '2026-11-14': 'started', '2026-11-13': 'rest', '2026-11-12': 'done', '2026-11-11': 'missed' });
  const walk = habit({ '2026-11-15': 'done', '2026-11-14': 'done', '2026-11-13': 'rest', '2026-11-12': 'done', '2026-11-11': 'done' });
  assert.equal(fullDaysBefore('2026-11-16', [read, walk]), 3);
  assert.equal(fullDaysBefore('2026-11-16', []), 0);
});

test('only items whose day or period is still current count as done today', () => {
  // Resolved this morning, local time.
  const morning = new Date(2026, 10, 19, 10, 32).toISOString();
  const schedule: RecurrenceRule = { id: 'rule', title: 'Read', frequency: 'daily', weekdays: null, startDate: '2026-11-01',
    nextDate: '2026-11-20', createdAt: '2026-11-01T00:00:00Z', stoppedAt: null };
  const done = (plannedDate: string, recurrenceId: string | null = 'rule'): Task =>
    ({ ...occurrence(plannedDate, 'completed'), resolvedAt: morning, recurrenceId, frequency: recurrenceId ? 'daily' : null });
  // Yesterday's habit, settled when today's first refresh found its goal met.
  assert.equal(doneToday(done('2026-11-18'), '2026-11-19', [schedule]), false);
  assert.equal(doneToday(done('2026-11-19'), '2026-11-19', [schedule]), true);
  // An overdue one-off task finished today still counts.
  assert.equal(doneToday(done('2026-11-15', null), '2026-11-19', [schedule]), true);
  // An older weekly schedule keeps its seven-day period.
  const weekly = { ...schedule, frequency: 'weekly' } as RecurrenceRule;
  assert.equal(doneToday({ ...done('2026-11-16'), frequency: 'weekly' }, '2026-11-19', [weekly]), true);
});

test('quick amounts fit what is left and never pass the target', () => {
  // A count begins with one, always.
  assert.deepEqual(quickAmounts(0, 6, 6, true), [1, 4, 6]);
  assert.deepEqual(quickAmounts(0, 10, 1, true), [1, 7, 10]);
  assert.deepEqual(quickAmounts(1, 10, 5, true), [1, 5, 9]);
  assert.deepEqual(quickAmounts(4, 6, 2, true), [1, 2]);
  assert.deepEqual(quickAmounts(5, 6, 1, true), [1]);
  // Minutes begin with a short session.
  assert.deepEqual(quickAmounts(0, 13, 2, false), [2, 10, 13]);
  assert.deepEqual(quickAmounts(2, 30, 14, false), [10, 14, 28]);
  assert.deepEqual(quickAmounts(0, 11, undefined, false), [5, 7, 11]);
  // Once the target is met, the amounts fit the target itself.
  assert.deepEqual(quickAmounts(7, 5, undefined, false), [2, 3, 5]);
  for (const counted of [true, false]) for (let target = 1; target <= 1440; target++) for (const total of [0, 1, target >> 1, target - 1, target, target + 5]) {
    const left = total < target ? target - total : target, step = Math.max(1, left >> 2), amounts = quickAmounts(total, target, step, counted);
    assert.ok(amounts.includes(step) && amounts.includes(left) && amounts.length === Math.min(3, left), target + '/' + total + ': ' + amounts.join());
    if (counted) assert.equal(amounts[0], 1);
    assert.ok(amounts.every((value, index) => value >= 1 && value <= left && (index === 0 || value > amounts[index - 1]!)), target + '/' + total);
  }
});

test('a habit card shows its way in alone, then its steps, and its way in again after each round', () => {
  // Nothing logged today: no amounts, steps or chain.
  assert.deepEqual(habitFace(0, 13, true), { face: 'way-in', rounds: 0, part: 0 });
  // Under the goal the steps show, with or without rounds.
  assert.deepEqual(habitFace(8, 13, true), { face: 'steps', rounds: 0, part: 0 });
  // A round done brings the way in back, with no target for how many rounds.
  assert.deepEqual(habitFace(13, 13, true), { face: 'again', rounds: 1, part: 0 });
  assert.deepEqual(habitFace(20, 13, true), { face: 'again', rounds: 1, part: 7 });
  assert.deepEqual(habitFace(39, 13, true), { face: 'again', rounds: 3, part: 0 });
  // A habit that stops at its goal has no rounds, so it stays on its steps.
  assert.deepEqual(habitFace(20, 13, false), { face: 'steps', rounds: 0, part: 0 });
  // An empty target counts as one.
  assert.deepEqual(habitFace(2, 0, true), { face: 'again', rounds: 2, part: 0 });
});
