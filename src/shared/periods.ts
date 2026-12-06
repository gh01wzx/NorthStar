import { addDays, addMonths, daysBetween } from './calendar.ts';
import { runsOf } from './habits.ts';
import { believable, fisherExact } from './stats.ts';
import { compareRows, firstDay, habits, LEAST, monthEnd, monthStart, only, patterns, sameHabits, sum, tally, unitOf } from './insights.ts';
import type { Book, Change, Finding, Span, Tally, Unit } from './insights.ts';

// All time, a week from Monday, a month or a year, in two views. Data is what was counted, today
// included, and looks the same for every habit and period. Analysis compares, over days that are
// over, and says only what the records can carry.
export type Scope = 'all' | 'week' | 'month' | 'year';
function spanOf(book: Book, scope: Scope, value: string): Span {
  if (scope === 'week') return [value, addDays(value, 6)];
  if (scope === 'month') return [monthStart(value), monthEnd(value)];
  if (scope === 'year') return [value + '-01-01', value + '-12-31'];
  return [firstDay(book), book.data.today];
}

// ---- Data ----

export interface StatRow {
  activity: string; title: string; habit: boolean; stopped: boolean; unit: Unit;
  // Times due, shown up for, maintained and done to the goal. Today counts once it is done.
  due: number; shown: number; maintain: number; goal: number; rest: number;
  amount: number; average: number | null; best: { day: string; amount: number } | null;
  // Times in a row, by the same rule as the chain on a habit's card.
  longest: number;
  // The amount of each day of a week or month, or each month of a year.
  bars: number[];
}
export interface Stats {
  first: string;
  due: number; shown: number; minutes: number; days: number; tasksDone: number; comebacks: number; rows: StatRow[];
}
function barsOf(days: Map<string, number> | undefined, scope: Scope, [from, end]: Span): number[] {
  if (scope === 'all') return [];
  if (scope !== 'year') return Array.from({ length: daysBetween(from, end) + 1 }, (_, index) => days?.get(addDays(from, index)) ?? 0);
  const months = Array<number>(12).fill(0);
  for (const [day, amount] of days ?? []) if (day >= from && day <= end) months[Number(day.slice(5, 7)) - 1]! += amount;
  return months;
}
export function stats(book: Book, scope: Scope, value: string): Stats {
  const { today } = book.data, span = spanOf(book, scope, value), from = span[0], to = span[1] < today ? span[1] : today;
  const within = ({ day }: { day: string }) => day >= from && day <= to;
  const active = new Set<string>();
  let comebacks = 0;
  const rows = book.data.activities.flatMap((activity): StatRow[] => {
    const { id, title, habit, stopped } = activity, unit = unitOf(activity), amounts = book.amounts.get(id);
    const every = [...book.timesOf.get(id) ?? [], ...book.openOf.get(id) ?? []], times = every.filter(within);
    if (habit) every.forEach((time, index) => { if (time.shown && within(time) && every[index - 1]?.shown === 0) comebacks++; });
    const marks = (book.marksOf.get(id) ?? []).filter(within);
    const days = [...amounts ?? []].map(([day, amount]) => ({ day, amount })).filter(item => item.amount > 0 && within(item));
    for (const { day } of days) active.add(day);
    const rest = marks.filter(mark => mark.outcome === 'rest').length, amount = sum(days.map(item => item.amount));
    if (!times.length && !rest && !days.length && (stopped || activity.startDate > to)) return [];
    return [{ activity: id, title, habit, stopped, unit, due: sum(times.map(time => time.due)), shown: sum(times.map(time => time.shown)),
      maintain: sum(times.map(time => time.maintain)), goal: sum(times.map(time => time.goal)), rest, amount,
      average: unit === 'check' || !days.length ? null : amount / days.length,
      best: unit === 'check' ? null : days.reduce<StatRow['best']>((best, item) => !best || item.amount > best.amount ? item : best, null),
      longest: runsOf(marks.map(mark => mark.outcome)).longest, bars: barsOf(amounts, scope, span) }];
  });
  const counted = rows.filter(row => row.habit);
  let tasksDone = 0;
  for (const [day, count] of Object.entries(book.data.tasksDone)) if (within({ day }) && count > 0) {
    tasksDone += count;
    active.add(day);
  }
  return { first: firstDay(book), due: sum(counted.map(row => row.due)), shown: sum(counted.map(row => row.shown)),
    minutes: sum(rows.map(row => row.unit === 'minutes' ? row.amount : 0)), days: active.size, tasksDone, comebacks, rows };
}

// ---- Analysis ----

// One thing a habit is compared with. An average has no counts of its own.
export interface Against {
  key: 'now' | 'previous' | 'average3' | 'average4' | 'average12' | 'lastYear' | 'recent' | 'before';
  rate: number; shown: number | null; due: number | null; amount: number;
}
// A habit, or all of them together, where the activity is null.
export interface AnalysisRow { activity: string | null; unit: Unit; against: Against[]; change: Change; rank: { place: number; of: number } | null; findings: Finding[] }
export interface Analysis { rows: AnalysisRow[]; needed: number; notes: { week: string; note: string }[] }

const counts = (key: Against['key'], value: Tally): Against[] => value.due ? [{ key, rate: value.shown / value.due, shown: value.shown, due: value.due, amount: value.amount }] : [];
// Compares a stretch with an earlier one and, for a week, with the four weeks before it. A week is
// too short to judge, so only longer stretches are tested against chance.
function compareSpans(book: Book, now: Span, earlier: Span | null, keys: [Against['key'], Against['key']], weeks: Span[]): AnalysisRow[] {
  const groups = [null, ...book.data.activities.filter(activity => activity.habit && !activity.stopped)];
  const rows = groups.map(activity => {
    const pick = activity ? only(activity.id) : earlier && now[0] <= now[1] ? sameHabits(book, now, earlier) : habits;
    const before = earlier && tally(book, ...earlier, pick);
    // Without a habit due in both, what was done now still shows; there is just nothing beside it.
    const value = tally(book, ...now, activity || before?.due ? pick : habits);
    const past = weeks.map(span => tally(book, ...span, pick)).filter(item => item.due);
    const average: Against[] = past.length < 2 ? [] : [{ key: 'average4', shown: null, due: null,
      rate: sum(past.map(item => item.shown / item.due)) / past.length, amount: sum(past.map(item => item.amount)) / past.length }];
    return { activity, value, before, against: [...counts(keys[0], value), ...before ? counts(keys[1], before) : [], ...average],
      p: !weeks.length && before && before.due >= LEAST && value.due >= LEAST ? fisherExact(value.shown, value.due, before.shown, before.due) : null };
  });
  const tested = rows.filter(row => row.p !== null), real = believable(tested.map(row => row.p!), 0.1);
  return rows.map(row => ({ activity: row.activity?.id ?? null, unit: row.activity ? unitOf(row.activity) : 'check', against: row.against, rank: null, findings: [],
    change: !row.before?.due ? 'none' : row.p === null ? 'few' : !real[tested.indexOf(row)] ? 'steady'
      : row.value.shown / row.value.due > row.before.shown / row.before.due ? 'up' : 'down' }));
}

export function analysis(book: Book, scope: Scope, value: string): Analysis {
  const { today, notes } = book.data, yesterday = addDays(today, -1), first = firstDay(book);
  const [from, end] = spanOf(book, scope, value), to = end < yesterday ? end : yesterday;
  const kept = scope === 'week' || scope === 'month' ? Object.entries(notes).filter(([week]) => week <= end && addDays(week, 6) >= from).sort() : [];
  const result = (rows: AnalysisRow[], needed = 0): Analysis => ({ rows, needed, notes: kept.map(([week, note]) => ({ week, note })) });
  if (scope === 'week') {
    const back = (weeks: number, day: string) => addDays(day, -7 * weeks);
    // On Monday nothing of the week is over yet, so its span is empty and only the weeks before show.
    return result(compareSpans(book, [from, to], [back(1, from), to < from ? back(1, end) : back(1, to)], ['now', 'previous'],
      [1, 2, 3, 4].map(weeks => [back(weeks, from), back(weeks, end)])));
  }
  if (scope === 'month') {
    const whole = end <= yesterday;
    return result(compareRows(book, value, to < from ? from : to, whole).filter(row => row.activity === null || row.habit).map(row => {
      const others = ([['previous', row.previous], ['average3', row.average3], ['average12', row.average12], ['lastYear', row.lastYear]] as const)
        .flatMap(([key, item]): Against[] => item && item.rate !== null ? [{ key, rate: item.rate, shown: null, due: null, amount: item.amount }] : []);
      return { activity: row.activity, unit: row.unit, against: [...counts('now', row.now), ...others], change: row.change, rank: row.rank, findings: [] };
    }));
  }
  if (scope === 'year') {
    const back = (day: string) => addMonths(day, -12)!;
    return result(compareSpans(book, [from, to], first <= back(to) ? [back(from), back(to)] : null, ['now', 'lastYear'], []));
  }
  // All time: the last four weeks against everything before them, and what half a year shows.
  const recent = addDays(today, -28), found = patterns(book, yesterday);
  const rows = compareSpans(book, [recent, yesterday], first < recent ? [first, addDays(recent, -1)] : null, ['recent', 'before'], []);
  return result(rows.map(row => ({ ...row, findings: found.findings.filter(item => item.state !== 'candidate'
    && (row.activity === null ? item.kind === 'together' : item.kind !== 'together' && item.activity === row.activity)) })), found.needed);
}
