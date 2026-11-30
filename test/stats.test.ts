import test from 'node:test';
import assert from 'node:assert/strict';
import { believable, clockDifference, clockSummary, differenceRange, fisherExact, median, medianRange, quantile, trend, wilson } from '../src/shared/stats.ts';
import { addDays } from '../src/shared/calendar.ts';
import { openBook, patterns } from '../src/shared/insights.ts';
import type { Activity, InsightData, Log, Occurrence } from '../src/shared/insights.ts';

const near = (value: number, expected: number, within = 5e-4) => assert.ok(Math.abs(value - expected) <= within, `${value} is not near ${expected}`);

test('the statistics match published values', () => {
  near(fisherExact(3, 4, 1, 4), 0.4857);
  near(fisherExact(8, 10, 1, 10), 0.0055);
  near(fisherExact(10, 10, 0, 10), 1.0825e-5, 1e-8);
  assert.equal(fisherExact(0, 0, 3, 4), 1);
  near(fisherExact(1, 4, 3, 4), fisherExact(3, 4, 1, 4), 1e-12);
  near(wilson(8, 10).low, 0.4902); near(wilson(8, 10).high, 0.9433);
  assert.deepEqual(wilson(0, 0), { low: 0, high: 1 });
  assert.ok(wilson(0, 5).low === 0 && wilson(5, 5).high === 1);
  // Newcombe (1998), method 10, example (a).
  near(differenceRange(56, 70, 48, 80).low, 0.0524); near(differenceRange(56, 70, 48, 80).high, 0.3339);
  assert.deepEqual(believable([0.01, 0.04, 0.03, 0.005], 0.05), [true, true, true, true]);
  assert.deepEqual(believable([0.01, 0.2, 0.9], 0.05), [true, false, false]);
  assert.deepEqual(believable([], 0.1), []);
  assert.equal(median([3, 1, 2]), 2); assert.equal(quantile([0, 10], 0.25), 2.5);
  assert.deepEqual(medianRange([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]), { low: 2, high: 9 });
  assert.equal(medianRange([1, 2, 3, 4, 5]), null);
  const rising = trend([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  near(rising.p, 8.3e-5, 2e-6); assert.equal(rising.direction, 1);
  assert.deepEqual(trend([1, 1, 1, 1]), { p: 1, direction: 0 });
});

test('clock times wrap at midnight', () => {
  const night = clockSummary([1430, 1435, 0, 5, 10])!;
  assert.equal(night.median, 0);
  assert.equal(clockDifference(1430, 10), 20); assert.equal(clockDifference(10, 1430), -20);
  assert.equal(clockDifference(9 * 60, 12 * 60), 180);
  assert.equal(clockSummary([]), null);
  assert.equal(clockSummary([600])!.median, 600);
});

// A repeatable source of chance.
function chance(seed: number) {
  return () => {
    seed = seed + 0x6D2B79F5 | 0;
    let value = Math.imul(seed ^ seed >>> 15, 1 | seed);
    value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value;
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
function simulated(days: number, rate: (habit: number, day: string, done: boolean[]) => number, random: () => number): InsightData {
  const start = '2026-01-05';
  const activities = [0, 1, 2, 3, 4].map(index => ({ id: 'h' + index, title: 'Habit ' + index, habit: true, frequency: 'daily', anyDays: false, startDate: start, stopped: false,
    mode: 'minutes', unit: 'minutes', target: 10, start: 2, maintain: 5, timesPerWeek: null, time: '' }) as Activity);
  const occurrences: Occurrence[] = [], logs: Log[] = [];
  for (let offset = 0; offset < days; offset++) {
    const day = addDays(start, offset), done: boolean[] = [];
    for (const [index, activity] of activities.entries()) {
      const id = activity.id + day, did = random() < rate(index, day, done);
      done.push(did);
      occurrences.push({ id, activity: activity.id, day, status: did ? 'completed' : 'missed' });
      if (did) logs.push({ activity: activity.id, occurrence: id, day, amount: 10, loggedAt: day + 'T09:00:00.000Z', offset: 0, startedAt: null, endedAt: null, moved: false });
    }
  }
  return { today: addDays(start, days), activities, occurrences, logs, versions: [], notes: {}, experiments: [], tasksDone: {} };
}
const tested = (data: InsightData) => patterns(openBook(data), addDays(data.today, -1)).findings.filter(item => item.state !== 'described');

test('habits that are pure chance give almost no patterns, and never a steady stream of confirmed ones', () => {
  const random = chance(7);
  let withAny = 0, confirmed = 0;
  const runs = 150;
  for (let run = 0; run < runs; run++) {
    const found = tested(simulated(182, () => 0.7, random));
    withAny += found.length ? 1 : 0; confirmed += found.filter(item => item.state === 'confirmed').length;
  }
  // Benjamini-Hochberg at 10% lets about one in ten all-chance histories show something.
  assert.ok(withAny / runs < 0.16, `${withAny} of ${runs}`);
  assert.ok(confirmed <= 3, `${confirmed} confirmed`);
});

test('a strong weekday drop is found and confirmed, and a month of data claims nothing', () => {
  const random = chance(11);
  const sunday = (habit: number, day: string) => habit === 1 && new Date(day + 'T12:00:00Z').getUTCDay() === 0 ? 0.1 : 0.85;
  let found = 0, confirmed = 0;
  for (let run = 0; run < 30; run++) {
    const drop = tested(simulated(182, sunday, random)).find(item => item.kind === 'weekday' && item.activity === 'h1' && item.weekday === 0);
    found += drop ? 1 : 0; confirmed += drop?.state === 'confirmed' ? 1 : 0;
  }
  assert.ok(found >= 28, `${found} found`); assert.ok(confirmed >= 20, `${confirmed} confirmed`);
  const month = patterns(openBook(simulated(30, sunday, random)), '2026-02-03');
  assert.equal(month.findings.filter(item => item.state !== 'described').length, 0);
  assert.equal(month.needed, 4);
});

test('habits that really go together are found', () => {
  const random = chance(13);
  let found = 0;
  for (let run = 0; run < 20; run++) {
    found += tested(simulated(182, (habit, _day, done) => habit === 3 ? done[2] ? 0.9 : 0.4 : 0.65, random))
      .some(item => item.kind === 'together' && item.activity === 'h3' && item.with === 'Habit 2') ? 1 : 0;
  }
  assert.ok(found >= 19, `${found} found`);
});
