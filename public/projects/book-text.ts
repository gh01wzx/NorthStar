import { t } from '../workspace/locale.ts';
import { percent } from '../today/review-text.ts';
import { dateText } from '../today/view-options.ts';
import { effortAgainstPlan } from '../../src/shared/book.ts';
import type { Answers, Cause, Decision, Guard, LogEntry } from '../../src/shared/book.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { stepsOf } from '../../src/shared/path.ts';
import type { ProjectView } from '../../src/shared/projects.ts';

// The book of a project in words: its questions, and the whole of it as one text.

export const BOOK_QUESTIONS = ['want', 'other', 'bet', 'direction', 'effort'] as const;
export type BookQuestion = typeof BOOK_QUESTIONS[number];
export const questionText: Record<BookQuestion, { title: string; hint: string }> = {
  want: { title: 'What exactly will you make?', hint: 'The thing itself: how long, about what, for whom. What you expect to happen with it comes two questions later.' },
  other: { title: 'Is there another way to do it? Why not that one?', hint: 'You only know that you chose well when there was something to choose from.' },
  bet: { title: 'What do you bet on this?', hint: 'It is locked when you start. On that day you put it beside what really happened.' },
  direction: { title: 'It is finished, and still it failed. Why?', hint: 'Think backwards: what would make it fail for sure? Then do the opposite.' },
  effort: { title: 'It never got finished. Why?', hint: 'Think backwards: what would let it drag on until it dies? Then do the opposite.' },
};
export const keptText = { kept: 'Held', lost: 'Not held' } as const;
export const guardLine = ({ cause, rule }: Guard) => rule || cause;
export const decisionText: Record<Decision, string> = { go: 'Go on', turn: 'Change direction', shrink: 'Make it smaller', stop: 'Stop' };
export const causeText: Record<Cause, string> = { direction: 'The direction', effort: 'The effort', luck: 'Luck', unclear: 'Hard to say' };
const REVIEW_PARTS = ['happened', 'next', 'feeling'] as const;
const reviewText = { happened: 'What really happened', next: 'Next time', feeling: 'How it feels' } as const;

export const hoursText = (minutes: number) => minutes < 60 ? t('{0} min', minutes) : t('{0} h', (Math.round(minutes / 6) / 10).toLocaleString(document.documentElement.lang));
export const dayOf = (at: string) => dateText(localDay(new Date(at)));

const guardText = ({ cause, rule }: Guard) => [cause, rule && t('So I hold on to: {0}', rule)].filter(Boolean).join(' → ');
// An answer as lines. Empty when nothing was written.
export function answerLines(key: BookQuestion, value: Answers, habit = ''): string[] {
  const lines = ({
    want: [value.want],
    other: [value.other, value.why && t('Not that one, because: {0}', value.why)],
    bet: [value.until && t('By {0}', dateText(value.until)), value.expect && t('I expect: {0}', value.expect), value.confidence === null ? '' : t('How sure: {0}', value.confidence + '%'), value.lose && t('At worst I lose: {0}', value.lose)],
    direction: [...value.direction.map(guardText), value.test && t('Found out early by: {0}', value.test)],
    effort: [...value.effort.map(guardText), value.hours === null ? '' : t('{0} a week', hoursText(Math.round(value.hours * 60))), habit && t('Counted by: {0}', habit)],
  } satisfies Record<BookQuestion, (string | null)[]>)[key];
  return lines.map(line => line?.trim() ?? '').filter(Boolean);
}
export const habitTitle = (view: ProjectView) => view.habitChoices?.find(item => item.id === view.book?.answers.habitId)?.title ?? '';
// Entries that belong to the story of the project, not to one question of it.
export const isStory = (entry: LogEntry) => ['feeling', 'signal', 'gate'].includes(entry.kind);
const stepTitle = (view: ProjectView, entry: LogEntry) => view.tickets.find(ticket => ticket.id === entry.ticketId)?.title ?? '';
export const stageTitle = (view: ProjectView, entry: LogEntry) => view.milestones.find(stage => stage.id === entry.milestoneId)?.title ?? '';
export function entryLines(view: ProjectView, entry: LogEntry): string[] {
  switch (entry.kind) {
    case 'feeling': return [stepTitle(view, entry), entry.data.text, entry.data.minutes ? hoursText(entry.data.minutes) : ''].filter(Boolean);
    case 'signal': return [t('Drifted: {0}', entry.data.text), entry.data.response && t('Put right with: {0}', entry.data.response)].filter(Boolean);
    case 'addition': return [entry.data.rule === undefined ? entry.data.text : guardText({ cause: entry.data.text, rule: entry.data.rule })];
    case 'gate': {
      const { happened, guards, decision, why } = entry.data;
      return [stageTitle(view, entry) ? t('After the stage {0}: {1}', stageTitle(view, entry), t(decisionText[decision])) : t('On the day: {0}', t(decisionText[decision])), why && t('Why: {0}', why), happened && t('What really happened: {0}', happened),
        ...guards.map(guard => t(keptText[guard.kept]) + t(': ') + guard.text)].filter(line => !!line);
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
    ...view.log.filter(entry => entry.kind === 'fact' && entry.milestoneId === stage.id).map(entry => `   - ${t('Found')}${t(': ')}${entryLines(view, entry).join(' — ')}`)]));
  part(t('What happened'), view.log.filter(isStory).map(dated));
  part(t('Effort'), [effortLine(view, today), ...view.effort.weeks.map(week => `- ${t('Week of {0}', dateText(week.week))}${t(': ')}${hoursText(week.minutes)}`)]);
  for (const entry of view.log) if (entry.kind === 'review') part(t('Looking back') + ' · ' + dayOf(entry.at), entryLines(view, entry).map(line => '- ' + line));
  return lines.join('\n').trim() + '\n';
}
