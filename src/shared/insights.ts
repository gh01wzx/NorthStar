import { addDays, addMonths, daysBetween } from './calendar.ts';
import { tierLevel, tiersOf } from './habits.ts';
import { believable, clockDifference, clockSummary, differenceRange, fisherExact, trend, wilson } from './stats.ts';
import type { ClockSummary, Range } from './stats.ts';

// What the day, week, month and year reviews say. Everything is derived from saved records, so a
// review can be read again at any time. Words are written by the interface in the chosen language.

export interface PlanVersion {
  subject: string; day: string; mode: 'minutes' | 'complete'; unit: 'minutes' | 'count'; target: number;
  start: number | null; maintain: number | null; timesPerWeek: number | null; time: string;
}
export type Unit = 'minutes' | 'count' | 'check';
export interface Activity extends Omit<PlanVersion, 'subject' | 'day'> {
  id: string; title: string; habit: boolean; frequency: string; anyDays: boolean; startDate: string; stopped: boolean;
}
export interface Occurrence { id: string; activity: string; day: string; status: 'pending' | 'completed' | 'cancelled' | 'missed' }
// One log, corrections included. `moved` logs were given another date, so their time says nothing.
export interface Log {
  activity: string; occurrence: string; day: string; amount: number; loggedAt: string; offset: number;
  startedAt: string | null; endedAt: string | null; moved: boolean;
}
export type ExperimentKind = 'time' | 'smaller' | 'weekday' | 'own';
export interface Experiment {
  id: string; activity: string; kind: ExperimentKind; note: string; startDay: string; endDay: string;
  baselineDone: number; baselineTotal: number; stopped: boolean;
}
export interface InsightData {
  today: string; activities: Activity[]; occurrences: Occurrence[]; logs: Log[]; versions: PlanVersion[];
  notes: Record<string, string>; experiments: Experiment[]; tasksDone: Record<string, number>;
}

export function versionsBySubject(versions: readonly PlanVersion[]): Map<string, PlanVersion[]> {
  const result = new Map<string, PlanVersion[]>();
  for (const version of versions) {
    const list = result.get(version.subject);
    if (list) list.push(version); else result.set(version.subject, [version]);
  }
  return result;
}
// The plan in force on a day. Before the first known version, that version is the best guess.
export function planOn(versions: readonly PlanVersion[] | undefined, day: string): PlanVersion | undefined {
  return versions?.findLast(version => version.day <= day) ?? versions?.[0];
}

// A code for each activity, in the order they are listed, for readers who should not see titles.
export const codesOf = (data: InsightData) => new Map(data.activities.map((activity, index) => [activity.id, 'A' + String(index + 1).padStart(2, '0')]));
export const withoutWords = (data: InsightData): InsightData => {
  const codes = codesOf(data);
  return { ...data, notes: {}, activities: data.activities.map(activity => ({ ...activity, title: codes.get(activity.id)! })), experiments: data.experiments.map(item => ({ ...item, note: '' })) };
};
export const unitOf = (activity: Pick<Activity, 'mode' | 'unit'>): Unit => activity.mode === 'complete' ? 'check' : activity.unit;
const weekdayOf = (day: string) => new Date(day + 'T12:00:00Z').getUTCDay();
export const mondayOf = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

// A closed chance to do something: how often it was due, shown up for, and done to the goal. A
// missed habit that was started still counts as shown up; only rest days are left out.
export interface Time { activity: string; day: string; due: number; shown: number; goal: number }
export interface Book {
  data: InsightData; byId: Map<string, Activity>; times: Time[];
  // Activity -> day -> amount done that day (1 for a check-off).
  amounts: Map<string, Map<string, number>>;
  versions: Map<string, PlanVersion[]>;
  // The closed times of each activity, oldest first.
  timesOf: Map<string, Time[]>;
}

export function openBook(data: InsightData): Book {
  const byId = new Map(data.activities.map(activity => [activity.id, activity]));
  const versions = versionsBySubject(data.versions);
  const amounts = new Map<string, Map<string, number>>();
  const perOccurrence = new Map<string, Map<string, number>>();
  const add = (map: Map<string, Map<string, number>>, key: string, day: string, amount: number) => {
    const days = map.get(key) ?? map.set(key, new Map()).get(key)!;
    days.set(day, (days.get(day) ?? 0) + amount);
  };
  for (const log of data.logs) if (byId.has(log.activity)) {
    add(amounts, log.activity, log.day, log.amount);
    add(perOccurrence, log.occurrence, log.day, log.amount);
  }
  const times: Time[] = [];
  for (const occurrence of data.occurrences) {
    const activity = byId.get(occurrence.activity);
    if (!activity) continue;
    const plan = planOn(versions.get(activity.id), occurrence.day) ?? activity;
    if (plan.mode === 'complete') {
      if (occurrence.status === 'completed') add(amounts, activity.id, occurrence.day, 1);
      if (occurrence.status === 'completed' || occurrence.status === 'missed') {
        const done = occurrence.status === 'completed' ? 1 : 0;
        times.push({ activity: activity.id, day: occurrence.day, due: 1, shown: done, goal: done });
      }
      continue;
    }
    if (occurrence.status !== 'completed' && occurrence.status !== 'missed') continue;
    const days = [...(perOccurrence.get(occurrence.id)?.values() ?? [])];
    const least = activity.habit ? tiersOf(plan).start : 1;
    if (activity.anyDays && plan.timesPerWeek) {
      times.push({ activity: activity.id, day: occurrence.day, due: plan.timesPerWeek,
        shown: Math.min(plan.timesPerWeek, days.filter(amount => amount >= least).length),
        goal: Math.min(plan.timesPerWeek, days.filter(amount => amount >= plan.target).length) });
      continue;
    }
    const total = sum(days), finished = occurrence.status === 'completed';
    times.push({ activity: activity.id, day: occurrence.day, due: 1, shown: finished || total >= least ? 1 : 0, goal: finished || total >= plan.target ? 1 : 0 });
  }
  times.sort((a, b) => a.day.localeCompare(b.day));
  const timesOf = new Map<string, Time[]>();
  for (const time of times) {
    const list = timesOf.get(time.activity);
    if (list) list.push(time); else timesOf.set(time.activity, [time]);
  }
  return { data, byId, times, amounts, versions, timesOf };
}

// ---- When things were done ----

export interface Session { activity: string; day: string; clock: number; minutes: number; timed: boolean; trusted: boolean }
const GAP = 10 * 60_000;
// A record is saved right after the activity, so its start is the save time less the amount. Taps a
// few minutes apart are one session. Two activities cannot fill the same minutes, so overlapping
// records were written down later and say nothing about the time of day.
export function sessions(data: InsightData): Session[] {
  const units = new Map(data.activities.map(activity => [activity.id, unitOf(activity)]));
  const open: (Session & { from: number; to: number })[] = [];
  const last = new Map<string, (typeof open)[number]>();
  for (const log of [...data.logs].sort((a, b) => a.loggedAt.localeCompare(b.loggedAt))) {
    const unit = units.get(log.activity);
    if (!unit || log.amount <= 0) continue;
    const timed = !!log.startedAt && !!log.endedAt;
    const to = Date.parse(log.endedAt ?? log.loggedAt), minutes = unit === 'minutes' ? log.amount : 0;
    const from = timed ? Date.parse(log.startedAt!) : to - minutes * 60_000;
    const before = last.get(log.activity);
    if (before && !timed && !before.timed && before.day === log.day && to - before.to <= GAP && before.trusted !== log.moved) {
      before.minutes += minutes; before.to = to; before.from = to - before.minutes * 60_000;
      before.clock = clockOf(before.from, log.offset);
      continue;
    }
    const session = { activity: log.activity, day: log.day, clock: clockOf(from, log.offset), minutes, timed, trusted: !log.moved, from, to };
    open.push(session); last.set(log.activity, session);
  }
  open.sort((a, b) => a.from - b.from);
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length && open[j]!.from < open[i]!.to; j++) {
    const a = open[i]!, b = open[j]!;
    if (a.activity === b.activity || !a.minutes || !b.minutes) continue;
    const shared = Math.min(a.to, b.to) - b.from;
    if (shared * 2 <= Math.min(a.to - a.from, b.to - b.from)) continue;
    if (!a.timed) a.trusted = false;
    if (!b.timed) b.trusted = false;
  }
  return open.map(({ from: _from, to: _to, ...session }) => session);
}
const clockOf = (at: number, offset: number) => ((Math.floor(at / 60_000) - offset) % 1440 + 1440) % 1440;

// ---- Counting ----

export interface Tally { due: number; shown: number; goal: number; amount: number; days: number }
function tally(book: Book, from: string, to: string, pick: (activity: Activity) => boolean): Tally {
  const result: Tally = { due: 0, shown: 0, goal: 0, amount: 0, days: 0 };
  for (const time of book.times) if (time.day >= from && time.day <= to && pick(book.byId.get(time.activity)!)) {
    result.due += time.due; result.shown += time.shown; result.goal += time.goal;
  }
  const days = new Set<string>();
  for (const [id, amounts] of book.amounts) if (pick(book.byId.get(id)!)) {
    for (const [day, amount] of amounts) if (day >= from && day <= to && amount > 0) { result.amount += amount; days.add(day); }
  }
  result.days = days.size;
  return result;
}
const only = (id: string) => (activity: Activity) => activity.id === id;
const habits = (activity: Activity) => activity.habit;

// ---- Achievements ----

export type Highlight =
  | { kind: 'days' | 'comeback'; activity: string; title: string; value: number }
  | { kind: 'milestone' | 'best' | 'total'; activity: string; title: string; unit: Unit; value: number }
  | { kind: 'full' | 'kept'; value: number };
const dayMarks = [3, 7, 14, 21, 30, 50, 66, 100, 150, 200, 250, 300, 365];
const amountMarks: Record<Unit, number[]> = { minutes: [60, 180, 300, 600, 1200, 1800, 3000], count: [50, 100, 250, 500, 1000, 2500, 5000], check: [] };
// The highest mark passed between two totals. Past the list, its last step repeats.
function passed(before: number, after: number, marks: readonly number[]): number | null {
  const found = marks.findLast(mark => before < mark && after >= mark);
  const step = marks.at(-1);
  if (found || !step) return found ?? null;
  const next = Math.floor(after / step) * step;
  return next > step && before < next ? next : null;
}
function upTo(days: Map<string, number>, day: string, included: boolean) {
  let amount = 0, count = 0, best = 0;
  for (const [key, value] of days) if (value > 0 && (included ? key <= day : key < day)) { amount += value; count++; best = Math.max(best, value); }
  return { amount, count, best };
}
// Times missed in a row just before a day: coming back from them is worth more than a long run.
function missedBefore(book: Book, id: string, day: string): number {
  let missed = 0;
  const times = book.timesOf.get(id) ?? [];
  for (let index = times.length - 1; index >= 0; index--) {
    if (times[index]!.day >= day) continue;
    if (times[index]!.shown) break;
    missed++;
  }
  return missed;
}

export interface DayItem { activity: string; title: string; habit: boolean; unit: Unit; amount: number; level: 0 | 1 | 2 | 3; totalAmount: number; totalDays: number }
export interface DayReview { day: string; items: DayItem[]; tasks: number; highlights: Highlight[]; totalMinutes: number; totalDays: number;
  // What current habits have added up to so far, the most time first. Shown every day.
  totals: { activity: string; title: string; unit: Unit; value: number }[] }
// What a day achieved. There is always something true to say: totals only ever grow, so a thin day
// still stands on everything before it.
export function dayReview(book: Book, day: string): DayReview {
  const items: DayItem[] = [], highlights: (Highlight & { rank: number })[] = [];
  for (const [id, days] of book.amounts) {
    const amount = days.get(day) ?? 0;
    if (amount <= 0) continue;
    const activity = book.byId.get(id)!, unit = unitOf(activity), title = activity.title;
    const plan = planOn(book.versions.get(id), day) ?? activity;
    const before = upTo(days, day, false), after = upTo(days, day, true);
    items.push({ activity: id, title, habit: activity.habit, unit, amount, totalAmount: after.amount, totalDays: after.count,
      level: plan.mode === 'complete' ? 3 : activity.habit ? tierLevel(amount, tiersOf(plan)) : amount >= plan.target ? 3 : 1 });
    const mark = passed(before.count, after.count, dayMarks), total = passed(before.amount, after.amount, amountMarks[unit]);
    if (total) highlights.push({ kind: 'milestone', activity: id, title, unit, value: total, rank: 1 });
    if (mark) highlights.push({ kind: 'days', activity: id, title, value: mark, rank: mark >= 14 ? 2 : 4 });
    const missed = activity.habit ? missedBefore(book, id, day) : 0;
    if (missed) highlights.push({ kind: 'comeback', activity: id, title, value: missed, rank: missed > 1 ? 3 : 6 });
    if (unit !== 'check' && before.count >= 5 && amount > before.best) highlights.push({ kind: 'best', activity: id, title, unit, value: amount, rank: 5 });
  }
  const due = book.data.occurrences.filter(item => item.day === day && book.byId.get(item.activity)?.habit && item.status !== 'cancelled');
  const done = new Set(items.map(item => item.activity));
  if (due.length > 1 && due.every(item => done.has(item.activity))) highlights.push({ kind: 'full', value: due.length, rank: 4.5 });
  items.sort((a, b) => Number(b.habit) - Number(a.habit) || b.level - a.level || b.amount - a.amount);
  const lead = items.filter(item => item.unit !== 'check').sort((a, b) => Number(b.unit === 'minutes') - Number(a.unit === 'minutes') || b.amount - a.amount)[0] ?? items[0];
  if (lead) highlights.push({ kind: 'total', activity: lead.activity, title: lead.title, unit: lead.unit, value: lead.unit === 'check' ? lead.totalDays : lead.totalAmount, rank: 9 });
  let totalMinutes = 0;
  const active = new Set<string>();
  for (const [id, days] of book.amounts) for (const [key, value] of days) if (key <= day && value > 0) {
    active.add(key);
    if (unitOf(book.byId.get(id)!) === 'minutes') totalMinutes += value;
  }
  if (!items.length) highlights.push({ kind: 'kept', value: active.size, rank: 9 });
  highlights.sort((a, b) => a.rank - b.rank);
  const totals = book.data.activities.filter(activity => activity.habit && !activity.stopped).map(activity => {
    const all = upTo(book.amounts.get(activity.id) ?? new Map(), day, true), unit = unitOf(activity);
    return { activity: activity.id, title: activity.title, unit, value: unit === 'check' ? all.count : all.amount };
  }).filter(item => item.value > 0).sort((a, b) => Number(b.unit === 'minutes') - Number(a.unit === 'minutes') || b.value - a.value);
  return { day, items, tasks: book.data.tasksDone[day] ?? 0, highlights: highlights.map(({ rank: _rank, ...highlight }) => highlight as Highlight),
    totalMinutes, totalDays: active.size, totals };
}

function milestones(book: Book, from: string, to: string): { day: string; highlight: Highlight }[] {
  const found: { day: string; highlight: Highlight }[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    for (const highlight of dayReview(book, day).highlights) {
      if (highlight.kind === 'milestone' || highlight.kind === 'days' && highlight.value >= 7 || highlight.kind === 'comeback') found.push({ day, highlight });
    }
  }
  return found;
}

export interface WeekReview {
  from: string; to: string; minutes: number; activeDays: number; tasks: number; note: string; noteWeek: string;
  best: { title: string; shown: number; due: number } | null;
  improved: { title: string; unit: Unit; by: number; more: 'times' | 'amount' } | null;
  hardest: { day: string; titles: string[] } | null;
  milestones: { day: string; highlight: Highlight }[]; comebacks: number;
}
export function weekReview(book: Book, today: string): WeekReview {
  const from = addDays(today, -7), to = addDays(today, -1), noteWeek = mondayOf(to);
  const rows = book.data.activities.filter(habits).map(activity => ({ activity, now: tally(book, from, to, only(activity.id)),
    before: tally(book, addDays(from, -7), addDays(to, -7), only(activity.id)) }));
  const best = rows.filter(row => row.now.shown > 0).sort((a, b) => b.now.shown / b.now.due - a.now.shown / a.now.due || b.now.shown - a.now.shown)[0];
  const improved = rows.filter(row => row.before.due && row.now.due >= row.before.due)
    .map(row => ({ row, times: row.now.shown - row.before.shown, share: row.before.amount ? row.now.amount / row.before.amount - 1 : 0 }))
    .filter(item => item.times > 0 || item.share >= 0.2 && item.row.before.days >= 2)
    .sort((a, b) => b.times - a.times || b.share - a.share)[0];
  const perDay = Array.from({ length: 7 }, (_, index) => addDays(from, index)).map(day => ({ day,
    titles: [...book.amounts].filter(([, days]) => (days.get(day) ?? 0) > 0).map(([id]) => book.byId.get(id)!.title) })).filter(item => item.titles.length);
  const hardest = perDay.length > 2 ? [...perDay].sort((a, b) => a.titles.length - b.titles.length)[0]! : null;
  const marks = milestones(book, from, to);
  return { from, to, activeDays: perDay.length, note: book.data.notes[noteWeek] ?? '', noteWeek,
    minutes: tally(book, from, to, activity => unitOf(activity) === 'minutes').amount,
    tasks: sum(Array.from({ length: 7 }, (_, index) => book.data.tasksDone[addDays(from, index)] ?? 0)),
    best: best ? { title: best.activity.title, shown: best.now.shown, due: best.now.due } : null,
    improved: improved ? { title: improved.row.activity.title, unit: unitOf(improved.row.activity),
      ...(improved.times > 0 ? { by: improved.times, more: 'times' as const } : { by: improved.row.now.amount - improved.row.before.amount, more: 'amount' as const }) } : null,
    hardest: hardest && perDay.some(item => item.titles.length > hardest.titles.length) ? hardest : null,
    milestones: marks.filter(item => item.highlight.kind !== 'comeback'), comebacks: marks.filter(item => item.highlight.kind === 'comeback').length };
}

// ---- Comparing months ----

export type Change = 'up' | 'down' | 'steady' | 'few' | 'none';
export interface Compared { rate: number | null; amount: number }
export interface Row {
  activity: string | null; title: string; habit: boolean; unit: Unit; now: Tally; range: Range; change: Change; difference: Range | null;
  previous: Compared | null; average3: Compared | null; average12: Compared | null; lastYear: Compared | null;
  rank: { place: number; of: number } | null;
}
const LEAST = 10;
const compared = (value: Tally): Compared | null => value.due || value.amount ? { rate: value.due ? value.shown / value.due : null, amount: value.amount } : null;
export const monthStart = (month: string) => month + '-01';
const monthEnd = (month: string) => addDays(addMonths(monthStart(month), 1)!, -1);
export const shiftMonth = (month: string, by: number) => addMonths(monthStart(month), by)!.slice(0, 7);

// Last month's rate as it would be with this month's mix of weekdays, where there is enough to say.
function matchedRate(book: Book, pick: (activity: Activity) => boolean, now: [string, string], before: [string, string]): number | null {
  const group = ([from, to]: [string, string]) => {
    const days = Array.from({ length: 7 }, () => ({ due: 0, shown: 0 }));
    for (const time of book.times) if (time.day >= from && time.day <= to && pick(book.byId.get(time.activity)!)) {
      const cell = days[weekdayOf(time.day)]!; cell.due += time.due; cell.shown += time.shown;
    }
    return days;
  };
  const a = group(now), b = group(before), due = sum(a.map(cell => cell.due));
  if (!due || a.some((cell, index) => cell.due && b[index]!.due < 3)) return null;
  return sum(a.map((cell, index) => cell.due ? cell.due / due * b[index]!.shown / b[index]!.due : 0));
}

function compareRows(book: Book, month: string, to: string, whole: boolean): Row[] {
  const from = monthStart(month), length = daysBetween(from, to) + 1;
  // A month still running is compared with the same number of days, never with a whole month.
  const span = (other: string): [string, string] => {
    const start = monthStart(other), end = monthEnd(other), same = addDays(start, length - 1);
    return [start, whole || same > end ? end : same];
  };
  const first = book.data.logs.reduce((day, log) => log.day < day ? log.day : day, book.times[0]?.day ?? book.data.today);
  const groups: { activity: string | null; title: string; habit: boolean; unit: Unit; pick(activity: Activity): boolean }[] = [
    { activity: null, title: '', habit: true, unit: 'check', pick: habits },
    ...book.data.activities.map(activity => ({ activity: activity.id, title: activity.title, habit: activity.habit && !activity.stopped, unit: unitOf(activity), pick: only(activity.id) })),
  ];
  const rows = groups.map(({ pick, ...group }) => {
    const now = tally(book, from, to, pick);
    const at = (by: number) => { const other = shiftMonth(month, by); return monthEnd(other) >= first ? tally(book, ...span(other), pick) : null; };
    const before = at(-1), past = Array.from({ length: 12 }, (_, index) => at(-index - 1));
    const average = (list: (Tally | null)[], least: number): Compared | null => {
      const found = list.filter((item): item is Tally => !!item && item.due >= 5);
      return found.length >= least ? { rate: sum(found.map(item => item.shown / item.due)) / found.length, amount: sum(found.map(item => item.amount)) / found.length } : null;
    };
    const year = at(-12);
    const places: number[] = [];
    if (whole) for (let other = month; monthEnd(other) >= first; other = shiftMonth(other, -1)) {
      const value = tally(book, monthStart(other), monthEnd(other), pick);
      if (value.due >= LEAST) places.push(value.shown / value.due);
    }
    const share = now.due ? now.shown / now.due : 0;
    const previous = before && compared(before);
    const matched = before && matchedRate(book, pick, [from, to], span(shiftMonth(month, -1)));
    return { ...group, now, range: wilson(now.shown, now.due), before,
      previous: previous && matched !== null && matched !== undefined ? { ...previous, rate: matched } : previous,
      average3: average(past.slice(0, 3), 2), average12: average(past, 4), lastYear: year && compared(year),
      rank: now.due >= LEAST && places.length >= 3 ? { place: 1 + places.filter(value => value > share + 1e-9).length, of: places.length } : null,
      p: before && before.due >= LEAST && now.due >= LEAST ? fisherExact(now.shown, now.due, before.shown, before.due) : null };
  }).filter(row => row.now.due || row.now.amount || row.before?.due);
  const tested = rows.filter(row => row.p !== null), real = believable(tested.map(row => row.p!), 0.1);
  return rows.map(({ before, p, ...row }) => {
    const change: Change = !before?.due ? 'none' : p === null ? 'few' : !real[tested.findIndex(item => item.activity === row.activity)] ? 'steady'
      : row.now.shown / row.now.due > before.shown / before.due ? 'up' : 'down';
    return { ...row, change, difference: before?.due && row.now.due ? differenceRange(row.now.shown, row.now.due, before.shown, before.due) : null };
  });
}

// ---- Patterns ----

export type Finding = { activity: string; title: string; state: 'confirmed' | 'candidate' | 'described' } & (
  | { kind: 'weekday'; weekday: number; done: number; total: number; otherDone: number; otherTotal: number }
  | { kind: 'together'; with: string; done: number; total: number; otherDone: number; otherTotal: number }
  | { kind: 'trend'; direction: number; weeks: number }
  | { kind: 'time'; clock: ClockSummary; plan: number | null; off: number | null; share: number }
  | { kind: 'gap'; shown: number; goal: number; total: number }
  | { kind: 'recovery'; returns: number; misses: number; days: number });
export interface Patterns { findings: Finding[]; tested: number; weeks: number; needed: number }
const WINDOW = 182, CHECK = 56;
interface Candidate { finding: Finding; p: number; early: number; late: number; same: boolean }

// Looks over half a year, not a month, because a month is too short to tell a habit from luck. A
// pattern is a candidate once it beats chance among everything looked at. It is confirmed only
// when the weeks before the last eight show it and those eight weeks, kept aside, show it again.
export function patterns(book: Book, to: string): Patterns {
  const from = addDays(to, 1 - WINDOW), split = addDays(to, 1 - CHECK);
  const times = book.times.filter(time => time.day >= from && time.day <= to && time.due === 1);
  const active = book.data.activities.filter(activity => !activity.stopped);
  const candidates: Candidate[] = [];
  const compare = (finding: (a: number[], b: number[]) => Finding, mine: Time[], rest: Time[], least: number) => {
    const count = (list: Time[]) => [sum(list.map(time => time.shown)), list.length] as [number, number];
    const a = count(mine), b = count(rest);
    if (a[1] < least || b[1] < least) return;
    const part = (late: boolean) => {
      const x = count(mine.filter(time => time.day >= split === late)), y = count(rest.filter(time => time.day >= split === late));
      return { p: fisherExact(x[0], x[1], y[0], y[1]), sign: x[1] && y[1] ? Math.sign(x[0] / x[1] - y[0] / y[1]) : 0 };
    };
    const early = part(false), late = part(true);
    candidates.push({ finding: finding(a, b), p: fisherExact(a[0], a[1], b[0], b[1]), early: early.p, late: late.p, same: !!early.sign && early.sign === late.sign });
  };
  for (const activity of active) {
    const mine = times.filter(time => time.activity === activity.id);
    for (let weekday = 0; weekday < 7; weekday++) {
      compare((a, b) => ({ kind: 'weekday', activity: activity.id, title: activity.title, state: 'candidate', weekday, done: a[0]!, total: a[1]!, otherDone: b[0]!, otherTotal: b[1]! }),
        mine.filter(time => weekdayOf(time.day) === weekday), mine.filter(time => weekdayOf(time.day) !== weekday), 8);
    }
    const weekly = new Map<string, [number, number]>();
    for (const time of mine) {
      const week = weekly.get(mondayOf(time.day)) ?? [0, 0];
      weekly.set(mondayOf(time.day), [week[0] + time.shown, week[1] + 1]);
    }
    const series = [...weekly].sort((a, b) => a[0].localeCompare(b[0])).map(([, [done, total]]) => done / total);
    if (series.length >= 8) {
      const whole = trend(series), early = trend(series.slice(0, -8)), late = trend(series.slice(-8));
      candidates.push({ finding: { kind: 'trend', activity: activity.id, title: activity.title, state: 'candidate', direction: whole.direction, weeks: series.length },
        p: whole.p, early: early.p, late: late.p, same: !!early.direction && early.direction === late.direction });
    }
  }
  const list = active.filter(habits);
  const dayOf = new Map(list.map(activity => [activity.id, new Map(times.filter(time => time.activity === activity.id).map(time => [time.day, time]))]));
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = dayOf.get(list[i]!.id)!, b = dayOf.get(list[j]!.id)!;
    const shared = [...a.values()].filter(time => b.has(time.day));
    compare((x, y) => ({ kind: 'together', activity: list[j]!.id, title: list[j]!.title, with: list[i]!.title, state: 'candidate', done: x[0]!, total: x[1]!, otherDone: y[0]!, otherTotal: y[1]! }),
      shared.filter(time => time.shown).map(time => b.get(time.day)!), shared.filter(time => !time.shown).map(time => b.get(time.day)!), 15);
  }
  const real = believable(candidates.map(item => item.p), 0.1), before = believable(candidates.map(item => item.early), 0.1);
  const found = candidates.flatMap((item, index): Finding[] => before[index] && item.late < 0.05 && item.same ? [{ ...item.finding, state: 'confirmed' }]
    : real[index] ? [item.finding] : []);
  const described: Finding[] = [];
  const known = sessions(book.data).filter(session => session.trusted && session.day >= from && session.day <= to);
  for (const activity of active) {
    const base = { activity: activity.id, title: activity.title, state: 'described' as const };
    const mine = times.filter(time => time.activity === activity.id), shown = sum(mine.map(time => time.shown)), goal = sum(mine.map(time => time.goal));
    // One start a day, the first, so a day of many taps does not outweigh the others.
    const starts = [...new Map(known.filter(session => session.activity === activity.id).reverse().map(session => [session.day, session.clock])).values()];
    const clock = activity.habit && starts.length >= 8 ? clockSummary(starts) : null;
    if (clock) {
      const plan = activity.time ? Number(activity.time.slice(0, 2)) * 60 + Number(activity.time.slice(3)) : null;
      const off = plan !== null && clock.range && (clockDifference(clock.range.low, plan) < 0 || clockDifference(clock.range.high, plan) > 0) ? clockDifference(plan, clock.median) : null;
      described.push({ ...base, kind: 'time', clock, plan, off: off !== null && Math.abs(off) >= 30 ? off : null, share: starts.length });
    }
    if (activity.mode === 'minutes' && activity.habit && mine.length >= LEAST && wilson(shown, mine.length).low > 0.5 && wilson(goal, mine.length).high < 0.5) {
      described.push({ ...base, kind: 'gap', shown, goal, total: mine.length });
    }
    const runs = mine.filter(time => !time.shown && mine.find(next => next.day > time.day));
    const returns = runs.filter(time => mine.find(next => next.day > time.day)!.shown).length;
    if (activity.habit && runs.length >= 3) described.push({ ...base, kind: 'recovery', returns, misses: runs.length, days: mine.length });
  }
  const first = times[0]?.day;
  const weeks = first ? Math.floor((daysBetween(first, to) + 1) / 7) : 0;
  return { findings: [...found.sort((a, b) => Number(b.state === 'confirmed') - Number(a.state === 'confirmed')), ...described], tested: candidates.length, weeks, needed: Math.max(0, 8 - weeks) };
}

// ---- Trying one change ----

export const TRY_DAYS = 28, BASELINE_DAYS = 56;
export type Verdict = 'early' | 'helped' | 'worse' | 'unclear';
export interface Outcome extends Experiment { title: string; done: number; total: number; difference: Range | null; verdict: Verdict; ended: boolean; daysLeft: number }
// Judged against the eight weeks before it, not against one bad month: after a bad month the next
// one is usually better anyway.
export function experimentOutcome(book: Book, experiment: Experiment, today: string): Outcome {
  const ended = experiment.stopped || experiment.endDay < today;
  const to = experiment.endDay < today ? experiment.endDay : addDays(today, -1);
  const value = tally(book, experiment.startDay, to, only(experiment.activity));
  const enough = value.due >= 7 && experiment.baselineTotal >= 7;
  const difference = enough ? differenceRange(value.shown, value.due, experiment.baselineDone, experiment.baselineTotal) : null;
  const verdict: Verdict = !difference ? (ended ? 'unclear' : 'early') : difference.low > 0 ? 'helped' : difference.high < 0 ? 'worse' : ended ? 'unclear' : 'early';
  return { ...experiment, title: book.byId.get(experiment.activity)?.title ?? '', done: value.shown, total: value.due, difference, verdict, ended,
    daysLeft: ended ? 0 : daysBetween(today, experiment.endDay) + 1 };
}
export function baseline(book: Book, activity: string, today: string): { done: number; total: number } {
  const value = tally(book, addDays(today, -BASELINE_DAYS), addDays(today, -1), only(activity));
  return { done: value.shown, total: value.due };
}

export interface Proposal { kind: Exclude<ExperimentKind, 'own'>; activity: string; title: string; clock: number | null; weekday: number | null; done: number; total: number }
// Starts within six hours are a usual time. Wider than that, there is no one time to plan for.
export const usualTime = (clock: ClockSummary) => (clock.to - clock.from + 1440) % 1440 <= 360;
// One change to try, where the data points at one. The plan is yours to edit; nothing changes by itself.
export function proposal(book: Book, found: Patterns, today: string): Proposal | null {
  const trying = new Set(book.data.experiments.filter(item => !item.stopped && item.endDay >= today).map(item => item.activity));
  const free = (finding: { activity: string }) => !trying.has(finding.activity);
  const make = (kind: Proposal['kind'], activity: string, rest: Partial<Proposal>): Proposal => ({ kind, activity, title: book.byId.get(activity)!.title, clock: null, weekday: null, ...baseline(book, activity, today), ...rest });
  const drop = found.findings.find(item => item.kind === 'weekday' && free(item) && item.done / item.total < item.otherDone / item.otherTotal);
  if (drop?.kind === 'weekday') return make('weekday', drop.activity, { weekday: drop.weekday });
  const late = found.findings.filter(item => item.kind === 'time' && item.off !== null && usualTime(item.clock) && free(item)).sort((a, b) => Math.abs((b as { off: number }).off) - Math.abs((a as { off: number }).off))[0];
  if (late?.kind === 'time') return make('time', late.activity, { clock: Math.round(late.clock.median / 5) * 5 % 1440 });
  const hard = book.data.activities.filter(activity => activity.habit && !activity.stopped && activity.mode === 'minutes' && !trying.has(activity.id))
    .map(activity => ({ activity, ...baseline(book, activity.id, today) })).filter(item => item.total >= 14 && wilson(item.done, item.total).high < 0.7)
    .sort((a, b) => a.done / a.total - b.done / b.total)[0];
  return hard ? make('smaller', hard.activity.id, {}) : null;
}

// ---- Month and year ----

export interface Achievements {
  minutes: number; activeDays: number; tasks: number; comebacks: number; milestones: { day: string; highlight: Highlight }[];
  totals: { title: string; unit: Unit; amount: number; days: number; lifetime: number }[];
  bestDay: { day: string; count: number } | null; longestRun: { title: string; days: number } | null;
}
function achievements(book: Book, from: string, to: string): Achievements {
  const marks = milestones(book, from, to);
  const totals = book.data.activities.map(activity => {
    const value = tally(book, from, to, only(activity.id)), unit = unitOf(activity), all = upTo(book.amounts.get(activity.id) ?? new Map(), to, true);
    return { title: activity.title, unit, amount: value.amount, days: value.days, lifetime: unit === 'check' ? all.count : all.amount };
  }).filter(item => item.amount > 0).sort((a, b) => Number(b.unit === 'minutes') - Number(a.unit === 'minutes') || b.amount - a.amount);
  const perDay = new Map<string, number>();
  for (const days of book.amounts.values()) for (const [day, value] of days) if (value > 0 && day >= from && day <= to) perDay.set(day, (perDay.get(day) ?? 0) + 1);
  const bestDay = [...perDay].sort((a, b) => b[1] - a[1])[0];
  let longestRun: Achievements['longestRun'] = null;
  for (const activity of book.data.activities.filter(habits)) {
    let run = 0;
    for (const time of book.times) if (time.activity === activity.id && time.day >= from && time.day <= to) {
      run = time.shown ? run + 1 : 0;
      if (run > (longestRun?.days ?? 1)) longestRun = { title: activity.title, days: run };
    }
  }
  let tasks = 0;
  for (const [day, count] of Object.entries(book.data.tasksDone)) if (day >= from && day <= to) tasks += count;
  return { minutes: tally(book, from, to, activity => unitOf(activity) === 'minutes').amount, activeDays: perDay.size, tasks, totals, longestRun,
    comebacks: marks.filter(item => item.highlight.kind === 'comeback').length, milestones: marks.filter(item => item.highlight.kind !== 'comeback'),
    bestDay: bestDay ? { day: bestDay[0], count: bestDay[1] } : null };
}

export interface MonthReview {
  month: string; from: string; to: string; whole: boolean; days: number; first: string; achievements: Achievements; rows: Row[];
  patterns: Patterns; outcomes: Outcome[]; proposal: Proposal | null; notes: { week: string; note: string }[];
}
export function monthReview(book: Book, month: string): MonthReview {
  const { today } = book.data, from = monthStart(month), yesterday = addDays(today, -1), end = monthEnd(month);
  const whole = end <= yesterday, to = whole ? end : yesterday < from ? from : yesterday;
  const found = patterns(book, to);
  return { month, from, to, whole, days: daysBetween(from, to) + 1, first: firstDay(book), achievements: achievements(book, from, whole ? end : today < end ? today : end),
    rows: compareRows(book, month, to, whole), patterns: found, proposal: whole && shiftMonth(month, 1) < today.slice(0, 7) ? null : proposal(book, found, today),
    outcomes: book.data.experiments.filter(item => item.startDay <= end && item.endDay >= from).map(item => experimentOutcome(book, item, today)),
    notes: Object.entries(book.data.notes).filter(([week]) => week <= end && addDays(week, 6) >= from).sort().map(([week, note]) => ({ week, note })) };
}
const firstDay = (book: Book) => book.data.logs.reduce((day, log) => log.day < day ? log.day : day, book.times[0]?.day ?? book.data.today);

export interface YearReview {
  year: number; from: string; to: string; whole: boolean; first: string; achievements: Achievements;
  months: { month: string; due: number; shown: number; minutes: number; activeDays: number }[];
  now: Tally; lastYear: Tally | null; difference: Range | null; rows: { title: string; unit: Unit; now: Tally; lastYear: Tally | null }[];
}
export function yearReview(book: Book, year: number): YearReview {
  const { today } = book.data, from = year + '-01-01', end = year + '-12-31', yesterday = addDays(today, -1);
  const whole = end <= yesterday, to = whole ? end : yesterday < from ? from : yesterday, first = firstDay(book);
  const back = (day: string) => addMonths(day, -12)!;
  const lastYear = (pick: (activity: Activity) => boolean) => first <= back(to) ? tally(book, back(from), back(to), pick) : null;
  const now = tally(book, from, to, habits), before = lastYear(habits);
  return { year, from, to, whole, first, achievements: achievements(book, from, whole ? end : today), now, lastYear: before,
    difference: before && before.due >= LEAST && now.due >= LEAST ? differenceRange(now.shown, now.due, before.shown, before.due) : null,
    months: Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`).filter(month => monthStart(month) <= today && monthEnd(month) >= first).map(month => {
      const value = tally(book, monthStart(month), monthEnd(month) < to ? monthEnd(month) : to, habits);
      return { month, due: value.due, shown: value.shown, activeDays: tally(book, monthStart(month), monthEnd(month), () => true).days,
        minutes: tally(book, monthStart(month), monthEnd(month), activity => unitOf(activity) === 'minutes').amount };
    }),
    rows: book.data.activities.map(activity => ({ title: activity.title, unit: unitOf(activity), now: tally(book, from, to, only(activity.id)), lastYear: lastYear(only(activity.id)) })).filter(row => row.now.amount > 0) };
}
