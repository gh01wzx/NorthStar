import { addDays, localDay } from './calendar.ts';
import type { ProjectView } from './projects.ts';

// The book of a project: what the owner thought before it began, what happened, and what they made of
// it. The first part is locked when the project starts, so that memory cannot rewrite it.

// Two ways to fail: it was finished and the direction was wrong, or it was never finished. Thinking each
// one backwards gives a rule to keep while working.
export interface Guard { cause: string; rule: string }
export interface Answers {
  want: string;
  // The other way to do it, and why not that one.
  other: string; why: string;
  // The bet: by which day, what is expected, how sure, and what is lost at worst.
  until: string | null; expect: string; confidence: number | null; lose: string;
  direction: Guard;
  // How to find out before it is finished.
  test: string;
  effort: Guard;
  hours: number | null; habitId: string | null;
}
export const SIDES = ['direction', 'effort'] as const;
export type Side = typeof SIDES[number];
export interface Book { answers: Answers; startedAt: string; lockedAt: string | null }
export const emptyAnswers: Answers = {
  want: '', other: '', why: '', until: null, expect: '', confidence: null, lose: '', direction: { cause: '', rule: '' }, test: '', effort: { cause: '', rule: '' }, hours: null, habitId: null,
};

const isText = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.length <= max;
const inRange = (value: unknown, from: number, to: number) => value === null || typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && addDays(value, 0) === value;
const isGuard = (value: unknown): value is Guard => {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return isText(item.cause, 500) && isText(item.rule, 250);
};
export function isAnswers(value: unknown): value is Answers {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return ['want', 'other', 'why', 'expect', 'lose', 'test'].every(key => isText(item[key])) && isGuard(item.direction) && isGuard(item.effort)
    && inRange(item.confidence, 0, 100) && inRange(item.hours, 0.1, 100) && (item.habitId === null || isText(item.habitId, 100)) && (item.until === null || isDay(item.until));
}
export function cleanAnswers(value: Answers): Answers {
  const guard = ({ cause, rule }: Guard): Guard => ({ cause: cause.trim(), rule: rule.trim() });
  return { ...value, want: value.want.trim(), other: value.other.trim(), why: value.why.trim(), expect: value.expect.trim(), lose: value.lose.trim(),
    direction: guard(value.direction), test: value.test.trim(), effort: guard(value.effort) };
}
// Answers as they were saved. The first form of the questions asked more and is read as far as it fits.
export function readAnswers(saved: unknown): Answers {
  const item = saved && typeof saved === 'object' ? saved as Record<string, unknown> : {};
  if (isAnswers(item)) return item;
  const text = (key: string) => isText(item[key]) ? item[key] : '';
  const deaths = (Array.isArray(item.deaths) ? item.deaths : []) as { kind?: unknown; cause?: unknown }[];
  const cause = (wrong: boolean): Guard => ({ cause: String(deaths.find(death => (death.kind === 'wrong') === wrong)?.cause ?? ''), rule: '' });
  const read = { ...emptyAnswers, want: [text('want'), text('minimum')].filter(Boolean).join('\n'), other: (Array.isArray(item.others) ? item.others : []).filter(value => isText(value)).join('\n'), why: text('why'),
    until: isDay(item.until) ? item.until : null, expect: text('expect'), confidence: item.confidence ?? null, lose: text('lose'), direction: cause(true), test: text('probe'), effort: cause(false),
    hours: item.hours ?? null, habitId: item.habitId ?? null };
  return isAnswers(read) ? read : emptyAnswers;
}
// What has to be there before a project starts: what it will be, and one way it may fail.
export const missingAnswers = (value: Answers): ('want' | 'guards')[] =>
  [...(value.want.trim() ? [] : ['want' as const]), ...(SIDES.some(side => value[side].cause.trim()) ? [] : ['guards' as const])];
// The ways to fail that were thought of, each with the rule against it. They stay in sight while the
// project runs.
export const guardsOf = (answers: Answers): (Guard & { side: Side })[] => SIDES.map(side => ({ ...answers[side], side })).filter(guard => guard.cause || guard.rule);

// ---- What happened ----

// At the end of a stage, or on the day written down before: go on, turn, shrink, or stop.
export const DECISIONS = ['go', 'turn', 'shrink', 'stop'] as const;
export type Decision = typeof DECISIONS[number];
export const CAUSES = ['direction', 'effort', 'luck', 'unclear'] as const;
export type Cause = typeof CAUSES[number];
export type Kept = 'kept' | 'lost' | null;
export interface Gate { happened: string; direction: Kept; effort: Kept; decision: Decision; why: string }
export interface Review { happened: string; cause: Cause | null; next: string; feeling: string }
export type Entry =
  // A line about a step, with the minutes it took when no habit counted them.
  | { kind: 'feeling'; data: { text: string; minutes: number | null } }
  // Something added to a locked answer. The answer itself stays.
  | { kind: 'addition'; data: { question: string; text: string } }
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
    case 'addition': return full('question', 40) && full('text');
    case 'signal': return full('text') && isText(item.response);
    case 'fact': return full('text', 500) && isText(item.note) && (item.question === null || full('question', 40));
    case 'gate': return isText(item.happened) && SIDES.every(side => item[side] === null || oneOf(item[side], ['kept', 'lost'])) && oneOf(item.decision, DECISIONS) && isText(item.why);
    case 'review': return (item.cause === null || oneOf(item.cause, CAUSES)) && ['happened', 'next', 'feeling'].every(key => isText(item[key], 4000));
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
