import { addDays, localDay } from './calendar.ts';
import type { ProjectView } from './projects.ts';
import { inOrder, without } from './stages.ts';

// The book of a project: what the owner thought before it began, what happened, and what they made of
// it. The first part is locked when the project starts, so that memory cannot rewrite it.

// The way there, in the order it is done in. Until the start these are only words; then they become the
// stages and steps of the project. A stage may belong to another one: it is a part of what that one makes,
// and comes before it. Paths saved before that have no `parent`.
export interface PlanStep { id: string; title: string }
export interface PlanStage { id: string; title: string; steps: PlanStep[]; parent?: string | null }
// Because I did this, that happens, and so I see a number.
export interface Guess { id: string; act: string; effect: string; sign: string }
export interface Death { id: string; text: string }
// Something a persona does, kept as it was worded then. `death` is the way of failing it keeps away.
export interface Hold { persona: string; traitId: string | null; text: string; death: string | null }
// What is still missing, and the step that gets it.
export interface Lack { id: string; text: string; stepId: string | null }
// Someone the project needs: what they have to do, and why the owner guesses they would want to.
// Like the guesses, it is judged at the end.
export interface Other { id: string; who: string; act: string; why: string }
export const LIVES = ['yes', 'no'] as const;
export type Life = typeof LIVES[number];
// What earlier forms of the questions asked and this one does not, to be read only.
export interface Way { text: string; chosen: boolean; why: string }
export interface Earlier { reason: string; ways: Way[]; expect: string; confidence: number | null; tests: { cause: string; test: string }[] }
export interface Answers {
  // What one can point at when it is done.
  want: string;
  path: PlanStage[];
  guesses: Guess[];
  deaths: Death[];
  // Who does this with ease, by name, and what they do that the owner holds on to.
  personas: string[]; holds: Hold[];
  // Whether it helps towards the life the owner wants: what it brings, and what that is good for.
  life: Life | null; gain: string; helps: string;
  losses: string[];
  // By which day, how many hours a week, and the habits in Personal whose minutes are its effort.
  until: string | null; hours: number | null; habitIds: string[];
  have: string[]; lacks: Lack[];
  // Who else has to do something for it to succeed. Books saved before this question have none.
  others?: Other[];
  earlier: Earlier | null;
}
// More than this cannot be held on to.
export const HOLD_LIMIT = 5;
export const LIST_LIMIT = 12;
export interface Book { answers: Answers; startedAt: string; lockedAt: string | null }
export const emptyAnswers: Answers = {
  want: '', path: [], guesses: [], deaths: [], personas: [], holds: [], life: null, gain: '', helps: '', losses: [],
  until: null, hours: null, habitIds: [], have: [], lacks: [], others: [], earlier: null,
};

export function mergeAnswers(base: Answers, edited: Answers, saved: Answers) {
  const merged = { ...saved }, conflicts: (keyof Answers)[] = [];
  const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  function apply<Key extends keyof Answers>(key: Key) {
    if (equal(edited[key], base[key])) return;
    if (!equal(saved[key], base[key]) && !equal(saved[key], edited[key])) conflicts.push(key);
    else merged[key] = edited[key];
  }
  for (const key of Object.keys(emptyAnswers) as (keyof Answers)[]) apply(key);
  return { answers: merged, conflicts };
}

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => value && typeof value === 'object' ? value as Fields : {};
const isText = (value: unknown, max = 2000): value is string => typeof value === 'string' && value.length <= max;
const isList = (value: unknown, item: (value: Fields) => boolean, max = LIST_LIMIT) => Array.isArray(value) && value.length <= max && value.every(entry => item(fields(entry)));
const isTexts = (value: unknown) => Array.isArray(value) && value.length <= LIST_LIMIT && value.every(text => isText(text, 500));
const isId = (value: unknown) => isText(value, 100);
const inRange = (value: unknown, from: number, to: number) => value === null || typeof value === 'number' && Number.isFinite(value) && value >= from && value <= to;
const oneOf = (value: unknown, choices: readonly string[]) => choices.includes(value as string);
export const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + 'T12:00:00Z')) && addDays(value, 0) === value;
const isGuess = (item: Fields) => isId(item.id) && ['act', 'effect', 'sign'].every(key => isText(item[key], 500));
const isOther = (item: Fields) => isId(item.id) && ['who', 'act', 'why'].every(key => isText(item[key], 500));
const isWay = (item: Fields) => isText(item.text, 500) && isText(item.why, 500) && typeof item.chosen === 'boolean';
const isEarlier = (item: Fields) => isText(item.reason) && isText(item.expect) && inRange(item.confidence, 0, 100) && isList(item.ways, isWay)
  && isList(item.tests, test => isText(test.cause, 500) && isText(test.test, 500));
const isStages = (value: unknown) => isList(value, stage => isId(stage.id) && isText(stage.title, 300) && isList(stage.steps, step => isId(step.id) && isText(step.title, 300))
  && (stage.parent === undefined || stage.parent === null || isId(stage.parent)));
export const isPath = (value: unknown): value is PlanStage[] => isStages(value);
export function isAnswers(value: unknown): value is Answers {
  const item = fields(value);
  return ['want', 'gain', 'helps'].every(key => isText(item[key])) && isStages(item.path) && isList(item.guesses, isGuess) && isList(item.deaths, death => isId(death.id) && isText(death.text, 500))
    && Array.isArray(item.personas) && item.personas.length <= HOLD_LIMIT && item.personas.every(name => isText(name, 60))
    && isList(item.holds, hold => isText(hold.persona, 60) && (hold.traitId === null || isId(hold.traitId)) && isText(hold.text, 250) && (hold.death === null || isId(hold.death)))
    && (item.life === null || oneOf(item.life, LIVES)) && isTexts(item.losses) && isTexts(item.have) && isList(item.lacks, lack => isId(lack.id) && isText(lack.text, 500) && (lack.stepId === null || isId(lack.stepId)))
    && inRange(item.hours, 0.1, 100) && Array.isArray(item.habitIds) && item.habitIds.length <= 10 && item.habitIds.every(isId) && (item.until === null || isDay(item.until))
    && (item.others === undefined || isList(item.others, isOther)) && (item.earlier === null || isEarlier(fields(item.earlier)));
}
// The path without what was left empty, in the order it is done in. A stage that has steps but no name is
// named after the first one. What belonged to an empty stage belongs to the next one up.
export function cleanPath(path: PlanStage[]): PlanStage[] {
  const named = path.map(stage => {
    const steps = stage.steps.map(step => ({ ...step, title: step.title.trim() })).filter(step => step.title);
    return { ...stage, title: stage.title.trim() || steps[0]?.title || '', steps };
  });
  return inOrder(named.filter(stage => !stage.title).reduce((kept, stage) => without(kept, stage.id), named));
}
export function cleanAnswers(value: Answers): Answers {
  const texts = (list: string[]) => list.map(text => text.trim()).filter(Boolean);
  const path = cleanPath(value.path), deaths = value.deaths.map(death => ({ ...death, text: death.text.trim() })).filter(death => death.text);
  const guesses = value.guesses.map(guess => ({ ...guess, act: guess.act.trim(), effect: guess.effect.trim(), sign: guess.sign.trim() })).filter(guess => guess.act || guess.effect || guess.sign);
  const others = (value.others ?? []).map(other => ({ ...other, who: other.who.trim(), act: other.act.trim(), why: other.why.trim() })).filter(other => other.who || other.act || other.why);
  const holds = value.holds.map(hold => ({ ...hold, persona: hold.persona.trim(), text: hold.text.trim(), death: deaths.some(death => death.id === hold.death) ? hold.death : null })).filter(hold => hold.text);
  const personas = [...new Set(texts([...value.personas, ...holds.map(hold => hold.persona)]))].slice(0, HOLD_LIMIT);
  return { ...value, want: value.want.trim(), path, deaths, guesses, personas, holds: holds.slice(0, HOLD_LIMIT), gain: value.gain.trim(), helps: value.helps.trim(),
    losses: texts(value.losses), have: texts(value.have), lacks: value.lacks.map(lack => ({ ...lack, text: lack.text.trim() })).filter(lack => lack.text), others };
}

// Answers as they were saved. Earlier forms asked other questions: what still has a place moves there, and
// the rest can be read. Their names do not come along: saved again, they would cover what was written since.
export function readAnswers(saved: unknown): Answers {
  const item = fields(saved), known = Object.fromEntries(Object.keys(emptyAnswers).filter(key => key in item).map(key => [key, item[key]]));
  const read = { ...emptyAnswers, ...known, ...('deaths' in item ? {} : fromEarlier(item)) };
  return isAnswers(read) ? read : emptyAnswers;
}
function fromEarlier(item: Fields): Partial<Answers> {
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  const guards = (side: string) => {
    const list: unknown[] = Array.isArray(item[side]) ? item[side] : item[side] ? [item[side]] : [];
    return list.map(fields).map((guard, index) => ({ cause: text(guard.cause), rule: text(guard.rule), test: text(guard.test) || (side === 'direction' && !index ? text(item.test) : '') }));
  };
  const direction = guards('direction'), effort = guards('effort');
  const all = Array.from({ length: Math.max(direction.length, effort.length) }, (_, index) => [direction[index], effort[index]]).flat().filter(guard => !!guard);
  const ways = text(item.other) ? [{ text: text(item.other), chosen: false, why: text(item.why) }] : Array.isArray(item.ways) ? item.ways as Way[] : [];
  const until = isDay(item.until) ? item.until : null, expect = text(item.expect);
  const earlier: Earlier = { reason: text(item.reason), ways, expect, confidence: (until || expect) && typeof item.confidence === 'number' ? item.confidence : null,
    tests: all.filter(guard => guard.test).map(({ cause, test }) => ({ cause, test })) };
  return {
    deaths: all.flatMap((guard, index) => guard.cause ? [{ id: 'd' + index, text: guard.cause }] : []),
    holds: all.flatMap((guard, index) => guard.rule ? [{ persona: '', traitId: null, text: guard.rule, death: guard.cause ? 'd' + index : null }] : []),
    losses: text(item.lose) ? [text(item.lose).slice(0, 500)] : [],
    habitIds: text(item.habitId) ? [text(item.habitId)] : Array.isArray(item.habitIds) ? item.habitIds as string[] : [],
    earlier: earlier.reason || earlier.ways.length || earlier.expect || earlier.tests.length || earlier.confidence !== null ? earlier : null,
  };
}
// What has to be there before a project starts: what it will be, the way there, and one way it may fail.
export const missingAnswers = (value: Answers, hasPath = false): ('want' | 'path' | 'deaths')[] =>
  [...(value.want.trim() ? [] : ['want' as const]), ...(hasPath || cleanPath(value.path).length ? [] : ['path' as const]), ...(value.deaths.some(death => death.text.trim()) ? [] : ['deaths' as const])];
// What is expected to be seen, but without a number in it: then nobody can tell later whether it came.
export const needsNumber = (text: string) => !!text.trim() && !/[\d\uff10-\uff19\u4e24\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e\u5343\u4e07\u534a]|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|half|twice|double|nobody|none)\b/i.test(text);
// What the owner holds on to, each with what happens otherwise: what was chosen at the start, the ways of
// failing nothing was found against, and what was added on the way. It stays in sight while the project runs.
export interface Guard { rule: string; cause: string; persona: string; traitId: string | null }
export function guardsOf(answers: Answers, log: LogEntry[] = []): Guard[] {
  const causeOf = (id: string | null) => answers.deaths.find(death => death.id === id)?.text ?? '';
  return [
    ...answers.holds.map(hold => ({ rule: hold.text, cause: causeOf(hold.death), persona: hold.persona, traitId: hold.traitId })),
    ...answers.deaths.filter(death => !answers.holds.some(hold => hold.death === death.id)).map(death => ({ rule: '', cause: death.text, persona: '', traitId: null })),
    ...log.flatMap(entry => entry.kind === 'addition' && entry.data.rule !== undefined ? [{ rule: entry.data.rule, cause: entry.data.text, persona: entry.data.persona ?? '', traitId: entry.data.traitId ?? null }] : []),
  ].filter(guard => guard.rule || guard.cause);
}
// How a guess came out, as it was judged last. Guesses are judged in the review: before, there is nothing to see.
// A guess about someone the project needed is judged the same way, under its own id.
export interface Verdict { guess: string; seen: string; holds: boolean }
export const verdictsOf = (log: LogEntry[]): Record<string, Verdict> =>
  Object.fromEntries(log.flatMap(entry => entry.kind === 'review' ? (entry.data.verdicts ?? []).map(verdict => [verdict.guess, verdict]) : []));

// ---- What happened ----

// At the end of a stage, or on the day written down before: go on, turn, shrink, or stop.
export const DECISIONS = ['go', 'turn', 'shrink', 'stop'] as const;
export type Decision = typeof DECISIONS[number];
export type Kept = 'kept' | 'lost';
// A line for a persona: something seen to work, or learned on the way.
export interface Learned { persona: string; text: string; proof: string }
export interface Gate { happened: string; guards: { text: string; kept: Kept; traitId?: string | null }[]; decision: Decision; why: string;
  // Asked because nothing had happened for a while, not at the end of a stage.
  idle?: boolean;
  // Asked by an earlier form.
  surprise?: string }
// The last three of each were asked by an earlier form.
export const MET = ['done', 'part', 'not', 'over', 'even', 'under'] as const;
export type Met = typeof MET[number];
export const CAUSES = ['direction', 'effort', 'luck', 'unclear'] as const;
export type Cause = typeof CAUSES[number];
export const HELPED = ['yes', 'part', 'no'] as const;
export type Helped = typeof HELPED[number];
export interface Review { happened: string; met: Met | null; verdicts?: Verdict[]; deaths?: string[]; learned?: Learned[]; helped?: Helped | null; feeling: string;
  cause?: Cause | null; next?: string }
export type Entry =
  // A line about a step, with the minutes it took when no habit counted them.
  | { kind: 'feeling'; data: { text: string; minutes: number | null } }
  // Something added to a locked answer, which itself stays. With a rule it is one more way to fail.
  | { kind: 'addition'; data: { question: string; text: string; rule?: string; persona?: string; traitId?: string | null } }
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

const isVerdict = (item: Fields) => isId(item.guess) && isText(item.seen, 500) && typeof item.holds === 'boolean';
const isLearned = (item: Fields) => isText(item.persona, 60) && !!item.persona.trim() && isText(item.text, 250) && !!item.text.trim() && isText(item.proof, 500);
export function isEntry(value: unknown): value is Entry {
  const { kind, data } = fields(value), item = fields(data);
  const full = (key: string, max = 2000) => isText(item[key], max) && !!item[key].trim();
  const may = (key: string, check: (value: unknown) => boolean) => item[key] === undefined || check(item[key]);
  switch (kind) {
    case 'feeling': return isText(item.text) && (item.minutes === null || Number.isInteger(item.minutes) && inRange(item.minutes, 1, 1440)) && (!!item.text.trim() || item.minutes !== null);
    case 'addition': return full('question', 40) && full('text') && may('rule', rule => isText(rule, 250)) && may('persona', name => isText(name, 60)) && may('traitId', id => id === null || isId(id));
    case 'signal': return full('text') && isText(item.response);
    case 'fact': return full('text', 500) && isText(item.note) && (item.question === null || full('question', 40));
    case 'gate': return isText(item.happened) && may('surprise', isText) && isList(item.guards, guard => isText(guard.text, 500) && oneOf(guard.kept, ['kept', 'lost']) && (guard.traitId === undefined || guard.traitId === null || isId(guard.traitId)), 40)
      && oneOf(item.decision, DECISIONS) && isText(item.why) && may('idle', idle => typeof idle === 'boolean');
    case 'review': return (item.met === null || oneOf(item.met, MET)) && may('cause', cause => cause === null || oneOf(cause, CAUSES)) && may('helped', helped => helped === null || oneOf(helped, HELPED))
      && may('deaths', isTexts) && may('verdicts', list => isList(list, isVerdict, LIST_LIMIT * 2)) && may('learned', list => isList(list, isLearned, 20)) && isText(item.happened, 4000) && may('next', next => isText(next, 4000)) && isText(item.feeling, 4000);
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
// After this many days without anything happening, the project asks whether it still goes on.
export const QUIET_DAYS = 14;
// Below this share the plan was not tried enough to say anything about its direction.
export const TRIED = 0.6;
