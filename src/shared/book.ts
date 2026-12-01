import { addDays, localDay } from './calendar.ts';
import type { ProjectView } from './projects.ts';

// The book of a project: what the owner thought before it began, what happened, and what they made of
// it. The first part is locked when the project starts, so that memory cannot rewrite it.

// Four ways a project ends badly: it never begins, it stops half way, it is never closed, or it was the
// wrong thing. The first three are where intentions fail; the last is a wrong direction.
export const DEATHS = ['start', 'stall', 'close', 'wrong'] as const;
export type DeathKind = typeof DEATHS[number];
// One way it may die: why, what would show it first, and what to do then.
export interface Death { kind: DeathKind; cause: string; signal: string; response: string }
export interface Answers {
  // Four questions for something small, ten for something big.
  quick: boolean;
  want: string; minimum: string; expect: string; confidence: number | null;
  others: string[]; why: string;
  truths: string[]; weakest: number | null;
  // The most likely one comes first. It stays in sight while the project runs.
  deaths: Death[];
  lose: string; back: string; left: string;
  probe: string;
  hours: number | null; habitId: string | null;
  until: string | null; sign: string;
}
export interface Book { answers: Answers; startedAt: string; lockedAt: string | null }
export const emptyAnswers: Answers = {
  quick: false, want: '', minimum: '', expect: '', confidence: null, others: [], why: '', truths: [], weakest: null, deaths: [],
  lose: '', back: '', left: '', probe: '', hours: null, habitId: null, until: null, sign: '',
};

const isText = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.length <= max;
const isList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 12 && value.every(item => isText(item, 500));
const inRange = (value: unknown, from: number, to: number) => value === null || typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && addDays(value, 0) === value;
function isDeath(value: unknown): value is Death {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return DEATHS.includes(item.kind as DeathKind) && isText(item.cause, 500) && isText(item.signal, 500) && isText(item.response, 300);
}
export function isAnswers(value: unknown): value is Answers {
  const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return typeof item.quick === 'boolean' && ['want', 'minimum', 'expect', 'why', 'lose', 'back', 'left', 'probe', 'sign'].every(key => isText(item[key]))
    && inRange(item.confidence, 0, 100) && isList(item.others) && isList(item.truths) && inRange(item.weakest, 0, 11)
    && Array.isArray(item.deaths) && item.deaths.length <= 6 && item.deaths.every(isDeath)
    && inRange(item.hours, 0.1, 100) && (item.habitId === null || isText(item.habitId, 100)) && (item.until === null || isDay(item.until));
}
// Empty rows of a list are not answers.
export function cleanAnswers(value: Answers): Answers {
  const list = (items: string[]) => items.map(item => item.trim()).filter(Boolean);
  const weakest = value.weakest === null ? null : value.truths[value.weakest]?.trim();
  const truths = list(value.truths), at = weakest ? truths.indexOf(weakest) : -1;
  return { ...value, others: list(value.others), truths, weakest: at < 0 ? null : at, deaths: value.deaths.filter(death => death.cause.trim()),
    want: value.want.trim(), minimum: value.minimum.trim(), expect: value.expect.trim(), why: value.why.trim(), lose: value.lose.trim(), back: value.back.trim(),
    left: value.left.trim(), probe: value.probe.trim(), sign: value.sign.trim() };
}
// What has to be there before a project starts: what is wanted, and how it may die.
export const missingAnswers = (value: Answers): ('want' | 'deaths')[] =>
  [...(value.want.trim() ? [] : ['want' as const]), ...(value.deaths.some(death => death.cause.trim()) ? [] : ['deaths' as const])];

// ---- What happened ----

// At the end of a stage, or on the day written down before: go on, turn, shrink, or stop.
export const DECISIONS = ['go', 'turn', 'shrink', 'stop'] as const;
export type Decision = typeof DECISIONS[number];
export const CAUSES = ['direction', 'effort', 'luck', 'unclear'] as const;
export type Cause = typeof CAUSES[number];
export interface Gate { happened: string; effort: 'enough' | 'short' | null; signal: 'no' | 'some' | 'yes' | null; assumption: string; decision: Decision; why: string }
export interface Review { happened: string; cause: Cause | null; keep: string; change: string; feeling: string; left: string }
export type Entry =
  // A line about a step, with the minutes it took when no habit counted them.
  | { kind: 'feeling'; data: { text: string; minutes: number | null } }
  // Something added to a locked answer. The answer itself stays.
  | { kind: 'addition'; data: { question: string; text: string } }
  // The sign of the death that was foreseen has shown itself.
  | { kind: 'signal'; data: { text: string; response: string } }
  // What is missing before a stage can begin, and facts found for it.
  | { kind: 'need'; data: { text: string } }
  | { kind: 'fact'; data: { text: string; note: string; question: string | null } }
  | { kind: 'gate'; data: Gate }
  | { kind: 'review'; data: Review }
  // What an AI app made of the whole book, shown as it came.
  | { kind: 'analysis'; data: { text: string } };
export type LogEntry = Entry & { id: string; ticketId: string | null; milestoneId: string | null; at: string };
export const ENTRY_KINDS = ['feeling', 'addition', 'signal', 'need', 'fact', 'gate', 'review', 'analysis'] as const;
// Lines that may be taken away again. Judgements stay: they are the record.
export const REMOVABLE: readonly string[] = ['feeling', 'need', 'fact', 'analysis'];

const oneOf = (value: unknown, choices: readonly string[]) => choices.includes(value as string);
export function isEntry(value: unknown): value is Entry {
  const { kind, data } = (value && typeof value === 'object' ? value : {}) as { kind?: unknown; data?: unknown };
  const item = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const full = (key: string, max = 2000) => isText(item[key], max) && !!item[key].trim();
  switch (kind) {
    case 'feeling': return isText(item.text) && (item.minutes === null || Number.isInteger(item.minutes) && inRange(item.minutes, 1, 1440)) && (!!item.text.trim() || item.minutes !== null);
    case 'addition': return full('question', 40) && full('text');
    case 'signal': return full('text') && isText(item.response);
    case 'need': return full('text', 500);
    case 'fact': return full('text', 500) && isText(item.note) && (item.question === null || full('question', 40));
    case 'gate': return isText(item.happened) && (item.effort === null || oneOf(item.effort, ['enough', 'short'])) && (item.signal === null || oneOf(item.signal, ['no', 'some', 'yes']))
      && isText(item.assumption) && oneOf(item.decision, DECISIONS) && isText(item.why);
    case 'review': return (item.cause === null || oneOf(item.cause, CAUSES)) && ['happened', 'keep', 'change', 'feeling', 'left'].every(key => isText(item[key], 4000));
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
