import { t } from '../workspace/locale.ts';
import { percent } from '../today/review-text.ts';
import { dateText } from '../today/view-options.ts';
import { effortAgainstPlan } from '../../src/shared/book.ts';
import type { Answers, Cause, Death, DeathKind, Decision, LogEntry } from '../../src/shared/book.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { stepsOf } from '../../src/shared/path.ts';
import type { ProjectView } from '../../src/shared/projects.ts';

// The book of a project in words: its questions, and the whole of it as one text.

export const BOOK_QUESTIONS = ['want', 'minimum', 'expect', 'others', 'truths', 'deaths', 'lose', 'probe', 'hours', 'until'] as const;
export type BookQuestion = typeof BOOK_QUESTIONS[number];
// What is asked about something small.
export const QUICK: readonly BookQuestion[] = ['want', 'minimum', 'deaths', 'probe'];
export const questionText: Record<BookQuestion, { title: string; hint: string }> = {
  want: { title: 'What do you really want to have in the end?', hint: 'Not what you will do, but what you will have. A video is a way; being understood is what you want.' },
  minimum: { title: 'What is the smallest version you would still call done?', hint: 'Small, but you can show it to someone. Everything beyond it is for later.' },
  expect: { title: 'What do you expect to happen, and how sure are you?', hint: 'It is locked when you start. At the end you put it beside what really happened.' },
  others: { title: 'Which two other ways lead to the same thing?', hint: 'You can only choose well when there is something to choose from.' },
  truths: { title: 'For this way to work, what has to be true?', hint: 'Then mark the one you are least sure of.' },
  deaths: { title: 'A month from now this is dead. What killed it?', hint: 'Write the most likely one first. It stays in sight while you work, so that you do not drift off.' },
  lose: { title: 'If it fails, what do you lose, and what is left?', hint: 'Not every failure is bad. Only avoid a loss you cannot afford.' },
  probe: { title: 'What is the cheapest way to test what you are least sure of?', hint: 'Before you build anything, find out. This becomes your first step.' },
  hours: { title: 'How much time will it get each week?', hint: 'The right direction needs enough effort. A habit in Personal can count it for you.' },
  until: { title: 'On which day, and by which sign, will you go on, turn or stop?', hint: 'Decide it now, while you are calm.' },
};
export const deathText: Record<DeathKind, string> = { start: 'Never started', stall: 'Stopped half way', close: 'Never finished it off', wrong: 'It was the wrong thing' };
export const decisionText: Record<Decision, string> = { go: 'Go on', turn: 'Change direction', shrink: 'Make it smaller', stop: 'Stop' };
export const causeText: Record<Cause, string> = { direction: 'The direction', effort: 'The effort', luck: 'Luck', unclear: 'Hard to say' };
export const effortText = { enough: 'Enough', short: 'Not enough' } as const;
export const signalText = { no: 'It did not show', some: 'A little', yes: 'It showed' } as const;
const REVIEW_PARTS = ['happened', 'keep', 'change', 'feeling', 'left'] as const;
const reviewText = { happened: 'What really happened', keep: 'What I would do again', change: 'What I would do differently', feeling: 'How it feels', left: 'What it leaves behind' } as const;

export const hoursText = (minutes: number) => minutes < 60 ? t('{0} min', minutes) : t('{0} h', (Math.round(minutes / 6) / 10).toLocaleString(document.documentElement.lang));
export const dayOf = (at: string) => dateText(localDay(new Date(at)));
export const deathLine = (death: Death) => [death.cause, death.signal && t('First sign: {0}', death.signal), death.response && t('Then: {0}', death.response)].filter(Boolean).join(' · ');

// An answer as lines. Empty when nothing was written.
export function answerLines(key: BookQuestion, value: Answers, habit = ''): string[] {
  const lines = ({
    want: [value.want], minimum: [value.minimum],
    expect: [value.expect, value.confidence === null ? '' : t('How sure: {0}', value.confidence + '%')],
    others: [...value.others, value.why && t('Why this one: {0}', value.why)],
    truths: value.truths.map((truth, index) => truth && index === value.weakest ? truth + ' ← ' + t('least sure') : truth),
    deaths: value.deaths.map(death => death.cause && t(deathText[death.kind]) + t(': ') + deathLine(death)),
    lose: [value.lose && t('At worst I lose: {0}', value.lose), value.back && t('Can I turn back: {0}', value.back), value.left && t('What is left even then: {0}', value.left)],
    probe: [value.probe],
    hours: [value.hours === null ? '' : t('{0} a week', hoursText(Math.round(value.hours * 60))), habit && t('Counted by: {0}', habit)],
    until: [value.until ? dateText(value.until) : '', value.sign],
  } satisfies Record<BookQuestion, string[]>)[key];
  return lines.map(line => line.trim()).filter(Boolean);
}
export const habitTitle = (view: ProjectView) => view.habitChoices?.find(item => item.id === view.book?.answers.habitId)?.title ?? '';
// Entries that belong to the story of the project, not to one question of it.
export const isStory = (entry: LogEntry) => ['feeling', 'signal', 'gate'].includes(entry.kind);
const stepTitle = (view: ProjectView, entry: LogEntry) => view.tickets.find(ticket => ticket.id === entry.ticketId)?.title ?? '';
export const stageTitle = (view: ProjectView, entry: LogEntry) => view.milestones.find(stage => stage.id === entry.milestoneId)?.title ?? '';
export function entryLines(view: ProjectView, entry: LogEntry): string[] {
  switch (entry.kind) {
    case 'feeling': return [stepTitle(view, entry), entry.data.text, entry.data.minutes ? hoursText(entry.data.minutes) : ''].filter(Boolean);
    case 'signal': return [t('The sign showed: {0}', entry.data.text), entry.data.response && t('Then: {0}', entry.data.response)].filter(Boolean);
    case 'gate': {
      const { happened, effort, signal, assumption, decision, why } = entry.data;
      return [stageTitle(view, entry) ? t('After the stage {0}: {1}', stageTitle(view, entry), t(decisionText[decision])) : t('On the day: {0}', t(decisionText[decision])), why && t('Why: {0}', why), happened && t('What really happened: {0}', happened),
        effort && t('The effort: {0}', t(effortText[effort])), signal && t('The sign: {0}', t(signalText[signal])), assumption && t('What changed: {0}', assumption)].filter(line => !!line) as string[];
    }
    case 'review': return [...REVIEW_PARTS.filter(part => entry.data[part]).map(part => t(reviewText[part]) + t(': ') + entry.data[part]), entry.data.cause ? t('What decided it: {0}', t(causeText[entry.data.cause])) : ''].filter(Boolean);
    case 'fact': return [entry.data.text, entry.data.note].filter(Boolean);
    default: return [entry.data.text];
  }
}
export function effortLine(view: ProjectView, today: string): string {
  const plan = effortAgainstPlan(view.book, view.effort, today);
  return plan ? t('{0} given of {1} planned so far ({2}).', hoursText(view.effort.total), hoursText(plan.planned), percent(plan.share)) : t('{0} given so far.', hoursText(view.effort.total));
}

// The whole book as Markdown: to keep, to copy, or for an AI app to read. Of Personal it holds only the
// minutes that went into this project.
export function bookText(view: ProjectView, today: string): string {
  const project = view.projects.find(item => item.id === view.selectedProjectId), answers = view.book?.answers;
  const lines = ['# ' + (project?.title ?? ''), ''];
  const part = (title: string, items: string[]) => { if (items.length) lines.push('## ' + title, '', ...items, ''); };
  const dated = (entry: LogEntry) => `- ${dayOf(entry.at)}${t(': ')}${entryLines(view, entry).join(' · ').replace(/\s*\n\s*/g, ' / ')}`;
  if (answers) {
    lines.push('## ' + t('Before the start'), '', view.book?.lockedAt ? t('Locked on {0}.', dayOf(view.book.lockedAt)) : t('Not locked yet.'), '');
    for (const key of BOOK_QUESTIONS) {
      const written = answerLines(key, answers, habitTitle(view));
      const more = view.log.filter(entry => entry.kind === 'addition' && entry.data.question === key);
      const facts = view.log.filter(entry => entry.kind === 'fact' && entry.data.question === key);
      if (written.length || more.length || facts.length) lines.push('### ' + t(questionText[key].title), '', ...written.map(line => '- ' + line),
        ...more.map(entry => `- ${t('Added on {0}', dayOf(entry.at))}${t(': ')}${entryLines(view, entry).join(' ')}`), ...facts.map(entry => `- ${t('Found')}${t(': ')}${entryLines(view, entry).join(' — ')}`), '');
    }
  }
  part(t('The path'), view.milestones.flatMap((stage, index) => [`${index + 1}. ${stage.title}` + (stage.description ? ` (${stage.description})` : '') + (stage.finishedAt ? ' ✓ ' + dayOf(stage.finishedAt) : ''),
    ...stepsOf(view, stage.id).map(step => `   - ${step.title}` + (step.doneAt ? ' ✓ ' + dayOf(step.doneAt) : '')),
    ...view.log.filter(entry => (entry.kind === 'need' || entry.kind === 'fact') && entry.milestoneId === stage.id).map(entry => `   - ${t(entry.kind === 'need' ? 'Missing at the start' : 'Found')}${t(': ')}${entryLines(view, entry).join(' — ')}`)]));
  part(t('What happened'), view.log.filter(isStory).map(dated));
  part(t('Effort'), [effortLine(view, today), ...view.effort.weeks.map(week => `- ${t('Week of {0}', dateText(week.week))}${t(': ')}${hoursText(week.minutes)}`)]);
  for (const entry of view.log) if (entry.kind === 'review') part(t('Looking back') + ' · ' + dayOf(entry.at), entryLines(view, entry).map(line => '- ' + line));
  return lines.join('\n').trim() + '\n';
}
