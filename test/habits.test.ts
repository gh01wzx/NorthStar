import test from 'node:test';
import assert from 'node:assert/strict';
import { doneToday, fullDaysBefore, goalBonus, habitInsight, nextTier, nextUp, quickAmounts, outcomeOf, reviewHabits, runsOf, tierLevel, tiersOf } from '../src/shared/habits.ts';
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
  assert.equal(nextUp(due, rules, { 'timed-habit': 5 }, '09:00').some(item => item.id === 'timed-habit'), false);
  assert.equal(nextUp(due, rules, { 'timed-habit': 2 }, '09:00').at(-1)?.id, 'timed-habit');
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
  assert.deepEqual(quickAmounts(0, 5, 1), [1, 2, 3, 5]);
  assert.deepEqual(quickAmounts(1, 3, 2), [1, 2]);
  assert.deepEqual(quickAmounts(0, 1, 1), [1]);
  assert.deepEqual(quickAmounts(0, 13, 2), [2, 5, 10, 13]);
  assert.deepEqual(quickAmounts(2, 30, 14), [10, 14, 20, 28]);
  // Once the target is met, the amounts fit the target itself.
  assert.deepEqual(quickAmounts(7, 5), [2, 3, 5]);
  for (let target = 1; target <= 1440; target++) for (const total of [0, 1, target >> 1, target - 1, target, target + 5]) {
    const left = total < target ? target - total : target, step = Math.max(1, left >> 2), amounts = quickAmounts(total, target, step);
    assert.ok(amounts.includes(step) && amounts.includes(left) && amounts.length <= 4, target + '/' + total);
    assert.ok(amounts.every((value, index) => value >= 1 && value <= left && (index === 0 || value > amounts[index - 1]!)), target + '/' + total);
  }
});
