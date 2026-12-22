import { t } from '../workspace/locale.ts';
import { percent } from '../today/review-text.ts';
import { dateText } from '../today/view-options.ts';
import { effortAgainstPlan, guardsOf, verdictsOf } from '../../src/shared/book.ts';
import type { Answers, Cause, Decision, Guard, Guess, Helped, LogEntry, Met, Other } from '../../src/shared/book.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { stepsOf } from '../../src/shared/path.ts';
import { parentOf } from '../../src/shared/stages.ts';
import type { ProjectView, TrailEntry } from '../../src/shared/projects.ts';

// The book of a project in words: its questions, and the whole of it as one text.

export const BOOK_QUESTIONS = ['want', 'path', 'guesses', 'deaths', 'holds', 'life', 'losses', 'means', 'others'] as const;
export type BookQuestion = typeof BOOK_QUESTIONS[number];
export const questionText: Record<BookQuestion, { title: string; hint: string }> = {
  want: { title: 'What are you going to do?', hint: 'A clear goal: one thing you can point at on the day it is done, with a number if you can.' },
  path: { title: 'How will you get there? Take it apart.', hint: 'A stage is one thing you can point at, like a script or the sound. Its small steps, done in order, make it. Only the first stage needs them now.' },
  guesses: { title: 'What do you expect to happen?', hint: 'Because I do this, that happens, and so I see a number. At the end you put it beside what came.' },
  deaths: { title: 'If it fails, where may it die?', hint: 'Think backwards: how would it fail for sure? As many as you see.' },
  holds: { title: 'Who would do this with ease?', hint: 'Hold yourself to their standard: not their name, but what they do.' },
  life: { title: 'Does it help towards the life you want?', hint: 'A no is an answer too: then mind how much you give it.' },
  losses: { title: 'If it fails, what do you lose?', hint: 'If you cannot afford this, make it smaller first.' },
  means: { title: 'What do you have, and what is missing?', hint: 'Money, people, tools, material, skills. What is missing gets a step that solves it.' },
  others: { title: 'If this is to succeed, who needs to do something? Why would they want to?', hint: 'Somebody you could name, not everybody. Put yourself in their place and guess. If it rests on you alone, skip this.' },
};
// Questions of earlier forms, and where what was added to them shows now.
const formerQuestion: Record<string, BookQuestion> = { ways: 'path', bet: 'means', direction: 'deaths', effort: 'deaths' };
export const questionOf = (key: string | null): string | null => key && (formerQuestion[key] ?? key);
export const keptText = { kept: 'Did it', lost: 'Did not' } as const;
export const guardLine = ({ cause, rule }: Pick<Guard, 'cause' | 'rule'>) => rule || cause;
export const decisionText: Record<Decision, string> = { go: 'Go on', turn: 'Change direction', shrink: 'Make it smaller', stop: 'Stop' };
const causeText: Record<Cause, string> = { direction: 'The direction', effort: 'The effort', luck: 'Luck', unclear: 'Hard to say' };
export const metText: Record<Met, string> = { done: 'It is done', part: 'Part of it', not: 'It is not', over: 'More than I bet', even: 'About what I bet', under: 'Less than I bet' };
export const helpedText: Record<Helped, string> = { yes: 'It did', part: 'A little', no: 'It did not' };
const REVIEW_PARTS = ['happened', 'next', 'feeling'] as const;
const reviewText = { happened: 'What there is now', next: 'Next time', feeling: 'How it feels' } as const;

export const hoursText = (minutes: number) => minutes < 60 ? t('{0} min', minutes) : t('{0} h', (Math.round(minutes / 6) / 10).toLocaleString(document.documentElement.lang));
export const dayOf = (at: string) => dateText(localDay(new Date(at)));

export const guessText = ({ act, effect, sign }: Guess) => act && effect && sign ? t('Because I did this: {0}, this happens: {1}, and so I see: {2}', act, effect, sign) : [act && t('Because I did this: {0}', act), effect && t('so: {0}', effect), sign && t('and I see: {0}', sign)].filter(Boolean).join(' \u00b7 ');
export const otherText = ({ who, act, why }: Other) => who && act && why ? t('{0} needs to: {1}, because: {2}', who, act, why) : [who, act && t('needs to: {0}', act), why && t('because: {0}', why)].filter(Boolean).join(' \u00b7 ');
export const doesText = (persona: string, text: string) => persona ? t('{0} does this: {1}', persona, text) : text;
const ruleText = ({ persona, text, cause }: { persona: string; text: string; cause: string }) => doesText(persona, text) + (cause ? t(' (or else: {0})', cause) : '');
// 1.2 is the second step of the first stage.
export const stepNumbers = (path: Answers['path']): { id: string; label: string }[] => path.flatMap((stage, index) => stage.steps.map((step, place) => ({ id: step.id, label: `${index + 1}.${place + 1} ${step.title}` })));
export const lifeLine = ({ life, gain, helps }: Answers) => life === 'no' ? t('No, so I mind how much time and strength I give it.') : life === 'yes' ? gain && helps ? t('Yes. It brings me this: {0}, and that helps me: {1}', gain, helps) : [t('Yes.'), gain && t('It brings me: {0}', gain), helps && t('That helps me: {0}', helps)].filter(Boolean).join(' ') : '';
const partNote = <Stage extends { id: string; title: string; parent?: string | null }>(stages: Stage[], stage: Stage) => {
  const owner = parentOf(stages, stage);
  return owner ? t(' (belongs to {0})', owner.title) : '';
};
// An answer as lines. Empty when nothing was written.
export function answerLines(key: BookQuestion, value: Answers, view?: ProjectView): string[] {
  const steps = stepNumbers(value.path), verdicts = view ? verdictsOf(view.log) : {};
  const lines = ({
    want: [value.want],
    path: value.path.flatMap((stage, index) => [`${index + 1}. ${stage.title}` + partNote(value.path, stage), ...stage.steps.map((step, place) => step.title && ` ${index + 1}.${place + 1} ${step.title}`)]),
    guesses: value.guesses.map(guess => guessText(guess) + (verdicts[guess.id] ? t(' → {0}', verdictText(verdicts[guess.id]!)) : '')),
    others: (value.others ?? []).map(other => otherText(other) + (verdicts[other.id] ? t(' → {0}', verdictText(verdicts[other.id]!)) : '')),
    deaths: value.deaths.map(death => death.text),
    holds: [...(value.personas.length ? [t('Like: {0}', value.personas.join(t(', ')))] : []), ...value.holds.map(hold => ruleText({ ...hold, cause: value.deaths.find(death => death.id === hold.death)?.text ?? '' }))],
    life: [lifeLine(value)],
    losses: value.losses,
    means: [value.until && t('By {0}', dateText(value.until)), value.hours === null ? '' : t('{0} a week', hoursText(Math.round(value.hours * 60))), view && habitTitles(view) ? t('Counted by: {0}', habitTitles(view)) : '',
      ...value.have.map(item => t('I have: {0}', item)), ...value.lacks.map(lack => {
        const step = steps.find(item => item.id === lack.stepId)?.label ?? view?.tickets.find(item => item.id === lack.stepId)?.title;
        return lack.text && t('Missing: {0}', lack.text) + (step ? t(' → {0}', step) : '');
      })],
  } satisfies Record<BookQuestion, (string | null)[]>)[key];
  return lines.map(line => line?.trimEnd() ?? '').filter(Boolean);
}
export const verdictText = ({ seen, holds }: { seen: string; holds: boolean }) => t(holds ? 'It came true' : 'It did not come true') + (seen ? t(': ') + seen : '');
// What an earlier form of the questions asked and this one does not.
export const earlierLines = ({ earlier }: Answers): string[] => !earlier ? [] : [earlier.reason && t('For: {0}', earlier.reason), ...earlier.ways.map(way => (way.chosen ? '✓ ' : '✕ ') + way.text + (way.why && t(', because {0}', way.why))),
  earlier.expect && t('I expect: {0}', earlier.expect), earlier.confidence === null ? '' : t('How sure: {0}', earlier.confidence + '%'), ...earlier.tests.map(({ cause, test }) => [cause, t('Tested early by: {0}', test)].filter(Boolean).join(' → '))].filter((line): line is string => !!line);
export const habitTitles = (view: ProjectView) => (view.habitChoices ?? []).filter(item => view.book?.answers.habitIds.includes(item.id)).map(item => item.title).join(', ');
export const rulesOf = (view: ProjectView): Guard[] => view.book?.lockedAt ? guardsOf(view.book.answers, view.log).filter(guard => guard.rule) : [];
// What came out of the steps of a stage so far.
export const resultLines = (view: ProjectView, stageId: string) => stepsOf(view, stageId).filter(step => step.result).map(step => step.title + t(': ') + step.result.replace(/\s*\n\s*/g, ' / '));
// Entries that belong to the story of the project, not to one question of it.
export const isStory = (entry: LogEntry) => ['feeling', 'signal', 'gate'].includes(entry.kind);
const stepTitle = (view: ProjectView, entry: LogEntry) => view.tickets.find(ticket => ticket.id === entry.ticketId)?.title ?? '';
export const stageTitle = (view: ProjectView, entry: LogEntry) => view.milestones.find(stage => stage.id === entry.milestoneId)?.title ?? '';
export function entryLines(view: ProjectView, entry: LogEntry): string[] {
  switch (entry.kind) {
    case 'feeling': return [stepTitle(view, entry), entry.data.text, entry.data.minutes ? hoursText(entry.data.minutes) : ''].filter(Boolean);
    case 'signal': return [t('Drifted: {0}', entry.data.text), entry.data.response && t('Put right with: {0}', entry.data.response)].filter(Boolean);
    case 'addition': return [entry.data.rule ? ruleText({ persona: entry.data.persona ?? '', text: entry.data.rule, cause: entry.data.text }) : entry.data.text];
    case 'gate': {
      const { happened, surprise, guards, decision, why } = entry.data;
      if (entry.data.idle) return [t(decision === 'stop' ? 'Asked after a quiet while: stopped' : 'Asked after a quiet while: still going'), why && t('Why: {0}', why)].filter(Boolean);
      return [stageTitle(view, entry) ? t('After the stage {0}: {1}', stageTitle(view, entry), t(decisionText[decision])) : t('On the day: {0}', t(decisionText[decision])), why && t('Why: {0}', why), happened && t('What there was: {0}', happened), surprise ? t('Different than thought: {0}', surprise) : '',
        ...guards.map(guard => t(keptText[guard.kept]) + t(': ') + guard.text)].filter(line => !!line);
    }
    case 'review': {
      const { data } = entry, guesses = view.book?.answers.guesses ?? [], others = view.book?.answers.others ?? [];
      return [data.met ? t(metText[data.met]) : '', ...REVIEW_PARTS.filter(part => data[part]).map(part => t(reviewText[part]) + t(': ') + data[part]),
        ...(data.verdicts ?? []).flatMap(verdict => [...guesses.filter(guess => guess.id === verdict.guess).map(guessText), ...others.filter(other => other.id === verdict.guess).map(otherText)]
          .map(text => text + t(' → {0}', verdictText(verdict)))),
        ...(data.deaths ?? []).map(death => t('Where it died, or nearly: {0}', death)), ...(data.learned ?? []).map(item => t('New line for {0}: {1}', item.persona, item.text) + (item.proof ? ` (${item.proof})` : '')),
        data.helped ? t('Did it help towards the life you want? {0}', t(helpedText[data.helped])) : '', data.cause ? t('What decided it: {0}', t(causeText[data.cause])) : ''].filter(Boolean);
    }
    case 'fact': return [entry.data.text, entry.data.note].filter(Boolean);
    default: return [entry.data.text];
  }
}
// What changed in the path after the start, in words. Moving a step within its stage, its result and its
// details are left out: they are work, not a change of the plan.
export function trailLines(view: ProjectView, trail: TrailEntry[]): { at: string; text: string }[] {
  // What the lock itself made, the path and the goal, is the plan and no change of it.
  const since = view.book?.lockedAt ? new Date(Date.parse(view.book.lockedAt) + 5000).toISOString() : '', stage = (id: unknown) => view.milestones.find(item => item.id === id)?.title;
  // A stage that comes in, goes, or changes what it belongs to shifts the others. They did not move themselves.
  const shifts = trail.filter(({ subject, change, before, after }) => subject === 'stage' && (change !== 'edit' || (before?.parent ?? null) !== (after?.parent ?? null))).map(entry => Date.parse(entry.at));
  return trail.filter(entry => entry.at >= since).flatMap(({ subject, change, before, after, at }) => {
    const was = (key: string) => before?.[key], now = (key: string) => after?.[key], title = String(now('title') ?? was('title') ?? '');
    const lines: string[] = [];
    if (subject === 'project' && change === 'edit') {
      if (was('archived') !== now('archived')) lines.push(now('archived') ? t('The project was archived') : t('The project came back from the archive'));
      if (was('title') !== now('title')) lines.push(t('The project was renamed: {0} → {1}', String(was('title')), String(now('title'))));
      if (was('goal') !== now('goal')) lines.push(t('The goal became: {0}', String(now('goal'))));
    }
    if (subject === 'stage') {
      if (change === 'add') lines.push(t('A stage was added: {0}', title));
      if (change === 'remove') lines.push(t('A stage was deleted: {0}', title));
      if (change === 'edit') {
        if (was('title') !== now('title')) lines.push(t('A stage was renamed: {0} → {1}', String(was('title')), String(now('title'))));
        const owner = (now('parent') ?? null) as string | null;
        if ((was('parent') ?? null) !== owner) lines.push(owner ? t('A stage belongs to another one now: {0} → {1}', title, stage(owner) ?? '') : t('A stage stands on its own now: {0}', title));
        else if (was('position') !== now('position') && !shifts.some(shift => Math.abs(shift - Date.parse(at)) < 500)) lines.push(t('A stage moved: {0}', title));
        if (!was('finished') && now('finished')) lines.push(t('A stage was passed: {0}', title));
        if (was('finished') && !now('finished')) lines.push(t('A stage was opened again: {0}', title));
      }
    }
    if (subject === 'step') {
      if (change === 'add') lines.push(t('A step was added: {0}', title));
      if (change === 'remove') lines.push(t('A step was deleted: {0}', title));
      if (change === 'edit') {
        if (was('title') !== now('title')) lines.push(t('A step was renamed: {0} → {1}', String(was('title')), String(now('title'))));
        if (was('stage') !== now('stage')) lines.push(t('A step moved to another stage: {0} → {1}', title, stage(now('stage')) ?? ''));
        if (was('status') === 'done' && now('status') !== 'done') lines.push(t('A step was opened again: {0}', title));
      }
    }
    if (subject === 'line') lines.push(t('A line was taken out of the book: {0}', String((before?.data as { text?: unknown } | undefined)?.text ?? before?.kind ?? '')));
    return lines.map(text => ({ at, text }));
  });
}
export function effortLine(view: ProjectView, today: string): string {
  const plan = effortAgainstPlan(view.book, view.effort, today);
  return plan ? t('{0} given of {1} planned so far ({2}).', hoursText(view.effort.total), hoursText(plan.planned), percent(plan.share)) : t('{0} given so far.', hoursText(view.effort.total));
}

// The whole book as Markdown: to keep, to copy, or for an AI app to read. Of Personal it holds only the
// minutes that went into this project.
export function bookText(view: ProjectView, today: string, trail: TrailEntry[] = []): string {
  const project = view.projects.find(item => item.id === view.selectedProjectId), answers = view.book?.answers;
  const lines = ['# ' + (project?.title ?? ''), ''];
  const part = (title: string, items: string[]) => { if (items.length) lines.push('## ' + title, '', ...items, ''); };
  const dated = (entry: LogEntry) => `- ${dayOf(entry.at)}${t(': ')}${entryLines(view, entry).join(' · ').replace(/\s*\n\s*/g, ' / ')}`;
  if (answers) {
    lines.push('## ' + t('Before the start'), '', view.book?.lockedAt ? t('Locked on {0}.', dayOf(view.book.lockedAt)) : t('Not locked yet.'), '');
    for (const key of BOOK_QUESTIONS) {
      const written = answerLines(key, answers, view);
      const more = view.log.filter(entry => entry.kind === 'addition' && questionOf(entry.data.question) === key);
      const facts = view.log.filter(entry => entry.kind === 'fact' && questionOf(entry.data.question) === key);
      if (written.length || more.length || facts.length) lines.push('### ' + t(questionText[key].title), '', ...written.map(line => '- ' + line),
        ...more.map(entry => `- ${t('Added on {0}', dayOf(entry.at))}${t(': ')}${entryLines(view, entry).join(' ')}`), ...facts.map(entry => `- ${t('Found')}${t(': ')}${entryLines(view, entry).join(' — ')}`), '');
    }
    const earlier = earlierLines(answers);
    if (earlier.length) lines.push('### ' + t('Asked by an earlier form'), '', ...earlier.map(line => '- ' + line), '');
  }
  part(t('The path'), view.milestones.flatMap((stage, index) => [`${index + 1}. ${stage.title}` + partNote(view.milestones, stage) + (stage.description ? ` (${stage.description})` : '') + (stage.finishedAt ? ' ✓ ' + dayOf(stage.finishedAt) : ''),
    ...stepsOf(view, stage.id).map(step => `   - ${step.title}` + (step.doneAt ? ' ✓ ' + dayOf(step.doneAt) : '') + (step.result ? t(': ') + step.result.replace(/\s*\n\s*/g, ' / ') : '')),
    ...view.log.filter(entry => entry.kind === 'fact' && entry.milestoneId === stage.id).map(entry => `   - ${t('Found')}${t(': ')}${entryLines(view, entry).join(' — ')}`)]));
  part(t('What happened'), view.log.filter(isStory).map(dated));
  part(t('How the path changed'), trailLines(view, trail).map(line => `- ${dayOf(line.at)}${t(': ')}${line.text}`));
  part(t('Effort'), [effortLine(view, today), ...view.effort.weeks.map(week => `- ${t('Week of {0}', dateText(week.week))}${t(': ')}${hoursText(week.minutes)}`)]);
  for (const entry of view.log) if (entry.kind === 'review') part(t('Looking back') + ' · ' + dayOf(entry.at), entryLines(view, entry).map(line => '- ' + line));
  return lines.join('\n').trim() + '\n';
}
