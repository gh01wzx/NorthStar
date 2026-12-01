import { addDays, localDay } from './calendar.ts';
import type { ProjectView } from './projects.ts';

// The book of a project: what the owner thought before it began, what happened, and what they made of
// it. The first part is locked when the project starts, so that memory cannot rewrite it.

// Two sides to fail on: it was finished and the direction was wrong, or it was never finished. Each has as
// many reasons as the owner can think of. Thinking one backwards gives a rule to keep while working.
export interface Guard {
  cause: string; rule: string;
  // How to find out early whether it is happening, for a direction that may be wrong.
  test: string;
}
// A way to do it. Those that are chosen are the project; the others say why not.
export interface Way { text: string; chosen: boolean; why: string }
export interface Answers {
  // What one can point at when it is done, and what it is for.
  want: string; reason: string;
  ways: Way[];
  // The bet: by which day, what is expected, how sure, and what is lost at worst.
  until: string | null; expect: string; confidence: number | null; lose: string;
  direction: Guard[];
  effort: Guard[];
  // The habits in Personal whose minutes are its effort.
  hours: number | null; habitIds: string[];
}
// At most this many on one side: more than that cannot be held on to.
export const GUARD_LIMIT = 5;
export const WAY_LIMIT = 6;
export const SIDES = ['direction', 'effort'] as const;
export type Side = typeof SIDES[number];
export interface Book { answers: Answers; startedAt: string; lockedAt: string | null }
export const emptyAnswers: Answers = {
  want: '', reason: '', ways: [], until: null, expect: '', confidence: 50, lose: '', direction: [], effort: [], hours: null, habitIds: [],
};

const isText = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.length <= max;
const inRange = (value: unknown, from: number, to: number) => value === null || typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && addDays(value, 0) === value;
const isGuard = (value: unknown): value is Guard => {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return isText(item.cause, 500) && isText(item.rule, 250) && isText(item.test, 500);
};
const isWay = (value: unknown): value is Way => {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return isText(item.text, 500) && isText(item.why, 500) && typeof item.chosen === 'boolean';
};
export function isAnswers(value: unknown): value is Answers {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return ['want', 'reason', 'expect', 'lose'].every(key => isText(item[key])) && Array.isArray(item.ways) && item.ways.length <= WAY_LIMIT && item.ways.every(isWay) && SIDES.every(side => { const list = item[side]; return Array.isArray(list) && list.length <= GUARD_LIMIT && list.every(isGuard); })
    && inRange(item.confidence, 0, 100) && inRange(item.hours, 0.1, 100) && Array.isArray(item.habitIds) && item.habitIds.length <= 10 && item.habitIds.every(id => isText(id, 100)) && (item.until === null || isDay(item.until));
}
export function cleanAnswers(value: Answers): Answers {
  const guard = (list: Guard[]): Guard[] => list.map(({ cause, rule, test }) => ({ cause: cause.trim(), rule: rule.trim(), test: test.trim() })).filter(item => item.cause || item.rule);
  return { ...value, want: value.want.trim(), reason: value.reason.trim(), ways: value.ways.map(way => ({ ...way, text: way.text.trim(), why: way.why.trim() })).filter(way => way.text), expect: value.expect.trim(), lose: value.lose.trim(),
    direction: guard(value.direction), effort: guard(value.effort) };
}
// Answers as they were saved. An earlier form had one other way, one early test and one habit. Their names
// do not come along: saved again, they would cover what was written since.
export function readAnswers(saved: unknown): Answers {
  const { other, why, test, habitId, ...item }: Record<string, unknown> = { ...emptyAnswers, ...(saved && typeof saved === 'object' ? saved : {}) };
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  const guards = (side: Side) => {
    const list = Array.isArray(item[side]) ? item[side] : item[side] ? [item[side]] : [];
    return list.map((guard: Partial<Guard> | null, index) => ({ cause: text(guard?.cause), rule: text(guard?.rule), test: text(guard?.test) || (side === 'direction' && !index ? text(test) : '') }));
  };
  const read = { ...item, direction: guards('direction'), effort: guards('effort'),
    ways: text(other) ? [{ text: text(other), chosen: false, why: text(why) }] : item.ways, habitIds: text(habitId) ? [habitId] : item.habitIds };
  return isAnswers(read) ? read : emptyAnswers;
}
// What has to be there before a project starts: what it will be, and one way it may fail.
export const missingAnswers = (value: Answers): ('want' | 'guards')[] =>
  [...(value.want.trim() ? [] : ['want' as const]), ...(SIDES.some(side => value[side].some(guard => guard.cause.trim())) ? [] : ['guards' as const])];
// The ways to fail that were thought of, each with the rule against it: the first of each side, then the
// second, and last what was added on the way. They stay in sight while the project runs.
export function guardsOf(answers: Answers, log: LogEntry[] = []): (Guard & { side: Side })[] {
  const before = Array.from({ length: GUARD_LIMIT }, (_, index) => SIDES.flatMap(side => answers[side][index] ? [{ ...answers[side][index], side }] : [])).flat();
  const since = log.flatMap(entry => entry.kind === 'addition' && entry.data.rule !== undefined ? [{ cause: entry.data.text, rule: entry.data.rule, test: '', side: entry.data.question === 'effort' ? 'effort' as const : 'direction' as const }] : []);
  return [...before, ...since].filter(guard => guard.cause || guard.rule);
}

// ---- What happened ----

// At the end of a stage, or on the day written down before: go on, turn, shrink, or stop.
export const DECISIONS = ['go', 'turn', 'shrink', 'stop'] as const;
export type Decision = typeof DECISIONS[number];
export const CAUSES = ['direction', 'effort', 'luck', 'unclear'] as const;
export type Cause = typeof CAUSES[number];
export type Kept = 'kept' | 'lost';
// What there is now, in things and numbers, and what came out differently than thought.
export interface Gate { happened: string; surprise: string; guards: { text: string; kept: Kept }[]; decision: Decision; why: string }
export const MET = ['over', 'even', 'under'] as const;
export interface Review { happened: string; met: typeof MET[number] | null; cause: Cause | null; next: string; feeling: string }
export type Entry =
  // A line about a step, with the minutes it took when no habit counted them.
  | { kind: 'feeling'; data: { text: string; minutes: number | null } }
  // Something added to a locked answer, which itself stays. With a rule it is one more way to fail.
  | { kind: 'addition'; data: { question: string; text: string; rule?: string } }
  // The work drifted towards a failure that was foreseen, and the step that puts it right.
  | { kind: 'signal'; data: { text: string; response: string } }
  // Something found for a question or a stage, with its source.
  | { kind: 'fact'; data: { text: string; note: string; question: string | null } }
  | { kind: 'gate'; data: Gate }
  | { kind: 'review'; data: Review }
  // What an AI app made of the whole book, shown as it came.
  | { kind: 'analysis'; data: { text: string } };
export type LogEntry = Entry & { id: string; ticketId: string | null; milestoneId: string | null; at: string };
export const ENTRY_KINDS = ['feeling', 'addition', 'signal', 'fact', 'gate', 'review', 'analysis'] as const;
// Lines that may be taken away again. Judgements stay: they are the record.
export const REMOVABLE: readonly string[] = ['feeling', 'fact', 'analysis'];

const oneOf = (value: unknown, choices: readonly string[]) => choices.includes(value as string);
export function isEntry(value: unknown): value is Entry {
  const { kind, data } = (value && typeof value === 'object' ? value : {}) as { kind?: unknown; data?: unknown };
  const item = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const full = (key: string, max = 2000) => isText(item[key], max) && !!item[key].trim();
  switch (kind) {
    case 'feeling': return isText(item.text) && (item.minutes === null || Number.isInteger(item.minutes) && inRange(item.minutes, 1, 1440)) && (!!item.text.trim() || item.minutes !== null);
    case 'addition': return full('question', 40) && full('text') && (item.rule === undefined || isText(item.rule, 250));
    case 'signal': return full('text') && isText(item.response);
    case 'fact': return full('text', 500) && isText(item.note) && (item.question === null || full('question', 40));
    case 'gate': return isText(item.happened) && isText(item.surprise) && Array.isArray(item.guards) && item.guards.length <= 40
      && item.guards.every((guard: { text?: unknown; kept?: unknown } | null) => isText(guard?.text, 500) && oneOf(guard?.kept, ['kept', 'lost'])) && oneOf(item.decision, DECISIONS) && isText(item.why);
    case 'review': return (item.met === null || oneOf(item.met, MET)) && (item.cause === null || oneOf(item.cause, CAUSES)) && ['happened', 'next', 'feeling'].every(key => isText(item[key], 4000));
    case 'analysis': return full('text', 60_000);
    default: return false;
  }
}

// How far a project is: under way, at its end but not looked back on, or over. A stage that is opened
// again, or added after the review, opens the project again. One that never had a book needs no review.
export function endOf({ milestones, log, book }: Pick<ProjectView, 'milestones' | 'log' | 'book'>): 'open' | 'review' | 'closed' {
  const last = (kind: LogEntry['kind']) => log.filter(entry => entry.kind === kind).at(-1);
  const stage = milestones.find(item => !item.finishedAt), review = last('review'), gate = last('gate');
  if (!stage) return !milestones.length ? 'open' : review && (!gate || gate.at <= review.at) || !book?.lockedAt ? 'closed' : 'review';
  if (gate?.kind !== 'gate' || gate.data.decision !== 'stop') return 'open';
  return !review || review.at < gate.at ? 'review' : milestones.some(item => !item.finishedAt && item.createdAt > review.at) ? 'open' : 'closed';
}
// The day written down before has come, and nothing was decided since.
export const dueOf = (book: Book | null, log: LogEntry[], today: string): boolean => {
  const until = book?.lockedAt ? book.answers.until : null;
  return !!until && until <= today && !log.some(entry => (entry.kind === 'gate' || entry.kind === 'review') && localDay(new Date(entry.at)) >= until);
};

// ---- Effort ----

// Minutes that went into a project: the habits that carry it, and what was noted at its steps.
export interface Effort { total: number; week: number; weeks: { week: string; minutes: number }[] }
// What was planned since the start, against what was given. Null without a plan.
export function effortAgainstPlan(book: Book | null, effort: Effort, today: string): { planned: number; share: number } | null {
  const hours = book?.answers.hours;
  if (!book?.lockedAt || !hours) return null;
  const days = Math.max(1, Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(localDay(new Date(book.lockedAt)) + 'T12:00:00Z')) / 86_400_000) + 1);
  const planned = Math.round(hours * 60 * Math.max(days, 7) / 7);
  return { planned, share: effort.total / planned };
}
// Below this share the plan was not tried enough to say anything about its direction.
export const TRIED = 0.6;
