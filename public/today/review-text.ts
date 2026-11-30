import { t } from '../workspace/locale.ts';
import type { Change, Compared, Finding, Highlight, MonthReview, Outcome, Proposal, Row, Unit } from '../../src/shared/insights.ts';
import { usualTime } from '../../src/shared/insights.ts';
import { differenceRange, wilson } from '../../src/shared/stats.ts';
import type { Range } from '../../src/shared/stats.ts';

// Review findings in words, used on screen and in the monthly report for AI tools alike.
const language = () => document.documentElement.lang;
export const percent = (value: number) => Math.round(value * 100) + '%';
export const clockText = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(Math.round(minutes) % 60).padStart(2, '0');
export const dayText = (day: string) => new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
export const monthText = (month: string) => new Intl.DateTimeFormat(language(), { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(month + '-15T12:00:00Z'));
// 4 January 1970 was a Sunday.
const weekdayText = (weekday: number) => new Intl.DateTimeFormat(language(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(1970, 0, 4 + weekday, 12)));
export function amountText(unit: Unit, value: number): string {
  const whole = Math.round(value);
  if (unit !== 'minutes') return t(whole === 1 ? '{0} count' : '{0} counts', whole.toLocaleString(language()));
  if (whole < 60) return t('{0} min', whole);
  return whole % 60 ? t('{0} h {1} min', Math.floor(whole / 60).toLocaleString(language()), whole % 60) : t('{0} h', (whole / 60).toLocaleString(language()));
}
export const rangeText = (range: Range) => percent(range.low) + '–' + percent(range.high);
const signed = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '±') + Math.abs(Math.round(value * 100));
export const differenceText = (range: Range) => t('{0} to {1} points', signed(range.low), signed(range.high));

export function highlightText(highlight: Highlight): string {
  switch (highlight.kind) {
    case 'milestone': return t('{0}: {1} in all.', highlight.title, amountText(highlight.unit, highlight.value));
    case 'days': return t('{0}: day {1}.', highlight.title, highlight.value);
    case 'comeback': return t(highlight.value === 1 ? '{0}: you came back after a miss. That matters more than a long run.' : '{0}: you came back after {1} misses. That is the hardest part.', highlight.title, highlight.value);
    case 'best': return t('{0}: {1}, your best day so far.', highlight.title, amountText(highlight.unit, highlight.value));
    case 'full': return t('Every habit got some time today, all {0}.', highlight.value);
    case 'total': return highlight.unit === 'check' ? t('{0}: done {1} times so far.', highlight.title, highlight.value) : t('{0}: {1} so far.', highlight.title, amountText(highlight.unit, highlight.value));
    case 'kept': return highlight.value ? t('Your {0} active days are still yours. A quiet day takes nothing away.', highlight.value) : t('Every total starts with the first two minutes.');
  }
}

export function changeText(change: Change): string {
  return t({ up: 'Up', down: 'Down', steady: 'Within usual ups and downs', few: 'Too few to compare', none: 'Nothing to compare yet' }[change]);
}
export const comparedText = (value: Compared | null) => value ? value.rate === null ? '–' : percent(value.rate) : '–';
export const rateText = (row: Row) => row.now.due ? t('{0} of {1}', row.now.shown, row.now.due) : '–';
const share = (done: number, total: number) => percent(done / total) + t(' ({0} of {1})', done, total);

export function findingText(finding: Finding): string {
  switch (finding.kind) {
    case 'weekday': return t('{0} on {1}: {2}, against {3} on other days.', finding.title, weekdayText(finding.weekday), share(finding.done, finding.total), share(finding.otherDone, finding.otherTotal));
    case 'together': return t('{0}: {2} on days with {1}, against {3} without. They often go together; that does not show which causes which.', finding.title, finding.with, share(finding.done, finding.total), share(finding.otherDone, finding.otherTotal));
    case 'trend': return t(finding.direction > 0 ? '{0} has been rising over {1} weeks.' : '{0} has been falling over {1} weeks.', finding.title, finding.weeks);
    case 'time': {
      const usual = !usualTime(finding.clock) ? t('{0} has no fixed time: mostly between {1} and {2}, with {3} in the middle ({4} days).', finding.title, clockText(finding.clock.from), clockText(finding.clock.to), clockText(finding.clock.median), finding.clock.count)
        : t('{0} usually starts around {1}, mostly between {2} and {3} ({4} days).', finding.title, clockText(finding.clock.median), clockText(finding.clock.from), clockText(finding.clock.to), finding.clock.count);
      return usual + (usualTime(finding.clock) && finding.off !== null && finding.plan !== null ? ' ' + t(finding.off > 0 ? 'The plan says {0}, so it runs about {1} later.' : 'The plan says {0}, so it runs about {1} earlier.', clockText(finding.plan), amountText('minutes', Math.abs(finding.off))) : '');
    }
    case 'gap': return t('{0}: you showed up {1} of {2} times and reached the goal {3} times. Showing up is strong; the goal may be set too high for an ordinary day.', finding.title, finding.shown, finding.total, finding.goal);
    case 'recovery': return t('{0}: after {1} misses you were back the next time {2} times ({3}).', finding.title, finding.misses, finding.returns, rangeText(wilson(finding.returns, finding.misses)));
  }
}
export function findingRange(finding: Finding): string {
  return finding.kind === 'weekday' || finding.kind === 'together' ? t('Likely difference: {0}', differenceText(differenceRange(finding.done, finding.total, finding.otherDone, finding.otherTotal))) : '';
}
export const stateText = (finding: Finding) => t({ confirmed: 'Confirmed', candidate: 'Candidate', described: 'Described' }[finding.state]);

export function proposalText(proposal: Proposal): string {
  switch (proposal.kind) {
    case 'time': return t('Plan {0} for {1}, when you usually do it, for four weeks.', proposal.title, clockText(proposal.clock!));
    case 'weekday': return t('Give {0} a smaller version on {1} for four weeks.', proposal.title, weekdayText(proposal.weekday!));
    case 'smaller': return t('Make the start of {0} smaller for four weeks.', proposal.title);
  }
}
export function outcomeText(outcome: Outcome): string {
  const now = outcome.total ? share(outcome.done, outcome.total) : t('no days yet');
  const before = outcome.baselineTotal ? share(outcome.baselineDone, outcome.baselineTotal) : t('no days before');
  const verdict = t({ early: 'Too early to say', helped: 'It helped', worse: 'It went worse', unclear: 'No clear difference' }[outcome.verdict]);
  return t('{0}: {1} now, {2} in the eight weeks before.', verdict, now, before) + (outcome.difference ? ' ' + t('Likely difference: {0}', differenceText(outcome.difference)) : '');
}

// The month in one sentence. It never calls chance a change.
export function conclusion(review: MonthReview): string {
  const all = review.rows.find(row => row.activity === null);
  if (!all?.now.due) return t('No habit was due yet this month.');
  const shown = t('You showed up {0} of {1} times ({2}).', all.now.shown, all.now.due, percent(all.now.shown / all.now.due));
  const compare = all.change === 'up' ? t('That is a real rise on the month before.') : all.change === 'down' ? t('That is lower than the month before, more than usual ups and downs.')
    : all.change === 'steady' ? t('Any difference from the month before is within usual ups and downs.') : t('There is not enough to compare with the month before yet.');
  return shown + ' ' + compare;
}
