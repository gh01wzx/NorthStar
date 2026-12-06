import { translate } from './translate.ts';
import { addDays } from './calendar.ts';
import type { Against, AnalysisRow, Scope } from './periods.ts';
import type { Change, Compared, Finding, Highlight, MonthReview, Row, Unit } from './insights.ts';
import { usualTime } from './insights.ts';
import { differenceRange, wilson } from './stats.ts';
import type { Range } from './stats.ts';


export function reviewText(language: () => string) {
  // Reviews in words. The screen shows plain sentences; the counts, ranges and tests behind them go
  // into the monthly report for AI tools.
  const t = (source: string, ...values: (string | number)[]) => translate(language(), source, ...values);
  const percent = (value: number) => Math.round(value * 100) + '%';
  const clockText = (minutes: number) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(Math.round(minutes) % 60).padStart(2, '0');
  const dayText = (day: string) => new Intl.DateTimeFormat(language(), { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'));
  const monthText = (month: string) => new Intl.DateTimeFormat(language(), { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(month + '-15T12:00:00Z'));
  // 4 January 1970 was a Sunday.
  const weekdayText = (weekday: number) => new Intl.DateTimeFormat(language(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(1970, 0, 4 + weekday, 12)));
  function amountText(unit: Unit, value: number): string {
    const whole = Math.round(value);
    if (unit !== 'minutes') return t(whole === 1 ? '{0} count' : '{0} counts', whole.toLocaleString(language()));
    if (whole < 60) return t('{0} min', whole);
    return whole % 60 ? t('{0} h {1} min', Math.floor(whole / 60).toLocaleString(language()), whole % 60) : t('{0} h', (whole / 60).toLocaleString(language()));
  }
  const rangeText = (range: Range) => percent(range.low) + '–' + percent(range.high);
  const signed = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '±') + Math.abs(Math.round(value * 100));
  const differenceText = (range: Range) => t('{0} to {1} points', signed(range.low), signed(range.high));

  function highlightText(highlight: Highlight): string {
    switch (highlight.kind) {
      case 'milestone': return t('{0}: {1} in all.', highlight.title, amountText(highlight.unit, highlight.value));
      case 'days': return t('{0}: day {1}.', highlight.title, highlight.value);
      case 'comeback': return t(highlight.value === 1 ? '{0}: you came back after a miss. That matters more than a long run.' : '{0}: you came back after {1} misses. That is the hardest part.', highlight.title, highlight.value);
      case 'best': return t('{0}: {1}, your best day so far.', highlight.title, amountText(highlight.unit, highlight.value));
      case 'full': return t('Every habit got some time today, all {0}.', highlight.value);
      case 'total': return highlight.unit === 'check' ? t('{0}: done {1} times so far.', highlight.title, highlight.value) : t('{0}: {1} so far.', highlight.title, amountText(highlight.unit, highlight.value));
      case 'tasks': return t(highlight.value === 1 ? 'You finished one task today.' : 'You finished {0} tasks today.', highlight.value);
      case 'kept': return highlight.value ? t('Your {0} active days are still yours. A quiet day takes nothing away.', highlight.value) : t('Every total starts with the first two minutes.');
    }
  }

  function changeText(change: Change): string {
    return t({ up: 'Up', down: 'Down', steady: 'Within usual ups and downs', few: 'Too few to compare', none: 'Nothing to compare yet' }[change]);
  }
  const comparedText = (value: Compared | null) => value ? value.rate === null ? '–' : percent(value.rate) : '–';
  const rateText = (row: Row) => row.now.due ? t('{0} of {1}', row.now.shown, row.now.due) : '–';
  const share = (done: number, total: number) => percent(done / total) + t(' ({0} of {1})', done, total);

  function findingText(finding: Finding): string {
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
  function findingRange(finding: Finding): string {
    return finding.kind === 'weekday' || finding.kind === 'together' ? t('Likely difference: {0}', differenceText(differenceRange(finding.done, finding.total, finding.otherDone, finding.otherTotal))) : '';
  }
  const stateText = (finding: Finding) => t({ confirmed: 'Confirmed', candidate: 'Candidate', described: 'Described' }[finding.state]);

  const timesText = (value: { shown: number; due: number }) => t('{0}/{1} times', value.shown, value.due);
  // A period's name, on its buttons and beside its numbers.
  function periodText(scope: Scope, value: string): string {
    return scope === 'all' ? '' : scope === 'week' ? t('{0} to {1}', dayText(value), dayText(addDays(value, 6))) : scope === 'month' ? monthText(value) : value;
  }
  // What each bar of a period stands for, and the few that are named below it.
  function barLabels(scope: Exclude<Scope, 'all'>, value: string, count: number): { name: string; tick: string }[] {
    return Array.from({ length: count }, (_, index) => {
      if (scope === 'year') return { name: monthText(value + '-' + String(index + 1).padStart(2, '0')), tick: String(index + 1) };
      const day = addDays(scope === 'week' ? value : value + '-01', index);
      return { name: dayText(day), tick: scope === 'week' ? new Intl.DateTimeFormat(language(), { weekday: 'narrow', timeZone: 'UTC' }).format(new Date(day + 'T12:00:00Z'))
        : index % 7 === 0 ? String(index + 1) : '' };
    });
  }
  // A period still running is compared with the same days of the one before.
  function againstText(key: Against['key'], scope: Scope, label: string, running: boolean): string {
    switch (key) {
      case 'now': return label;
      case 'previous': return t(scope === 'week' ? running ? 'Same days last week' : 'The week before' : running ? 'Same days last month' : 'The month before');
      case 'average4': return t('4-week average');
      case 'average3': return t('3-month average');
      case 'average12': return t('12-month average');
      case 'lastYear': return t(running ? 'Same days last year' : 'A year before');
      case 'recent': return t('The last 4 weeks');
      case 'before': return t('Before that');
    }
  }
  const changes: Record<Change, string> = { up: 'A real rise, more than usual ups and downs.', down: 'Lower, more than usual ups and downs.', steady: 'Within usual ups and downs.',
    few: 'Too few records to judge a change yet.', none: 'Nothing to compare yet.' };
  // What an analysis says in one line: how a week differs, and for longer periods whether something
  // really changed. A rise or fall is named only when it is more than chance. With nothing to compare,
  // a habit's line is its first note or empty, and the line for all habits says so once.
  function analysisLine(row: AnalysisRow, scope: Scope, running: boolean): string {
    const { activity, against, change } = row, of = (key: Against['key']) => against.find(item => item.key === key);
    const now = of('now') ?? of('recent'), before = of('previous');
    if (!now || against.length < 2 || scope === 'week' && !before) {
      if (activity !== null) return habitNotes(row)[0] ?? '';
      return t(scope === 'week' && running && !now ? 'The week has just begun.' : changes.none);
    }
    if (scope !== 'week') return t(changes[change]);
    const more = (now.shown ?? 0) - (before!.shown ?? 0);
    if (!running) return more > 0 ? t("{0} more than the week before.", more) : more < 0 ? t("{0} fewer than the week before.", -more) : t('As often as the week before.');
    return more > 0 ? t(more === 1 ? '{0} time more than on the same days last week.' : '{0} times more than on the same days last week.', more)
      : more < 0 ? t(more === -1 ? '{0} time fewer than on the same days last week.' : '{0} times fewer than on the same days last week.', -more)
        : t('As often as on the same days last week.');
  }
  // Plain sentences below a habit, and only what the records are sure of.
  function habitNotes({ rank, findings }: AnalysisRow): string[] {
    const notes: string[] = rank && rank.place <= 3 ? [t('Place {0} of {1} months.', rank.place, rank.of)] : [];
    for (const item of findings) switch (item.kind) {
      case 'time': notes.push(!usualTime(item.clock) ? t('No fixed time of day.')
        : item.off !== null && item.plan !== null ? t('Usually starts around {0}; the plan says {1}.', clockText(item.clock.median), clockText(item.plan))
          : t('Usually starts around {0}.', clockText(item.clock.median))); break;
      case 'gap': notes.push(t('Reached the goal {0} of {1} times. It may be high for an ordinary day.', item.goal, item.total)); break;
      case 'recovery': if (item.returns) notes.push(t('After {0} misses you came straight back {1} times.', item.misses, item.returns)); break;
      default: notes.push(findingText(item));
    }
    return notes;
  }
  // The month in one sentence, for the report. It never calls chance a change.
  function conclusion(review: MonthReview): string {
    const all = review.rows.find(row => row.activity === null);
    if (!all?.now.due) return t('No habit was due yet this month.');
    const shown = t('You showed up {0} of {1} times ({2}).', all.now.shown, all.now.due, percent(all.now.shown / all.now.due));
    const compare = all.change === 'up' ? t('That is a real rise on the month before.') : all.change === 'down' ? t('That is lower than the month before, more than usual ups and downs.')
      : all.change === 'steady' ? t('Any difference from the month before is within usual ups and downs.') : t('There is not enough to compare with the month before yet.');
    return shown + ' ' + compare;
  }
  return { percent, clockText, dayText, monthText, amountText, rangeText, highlightText, changeText, comparedText, rateText,
    findingText, findingRange, stateText, timesText, periodText, barLabels, againstText, analysisLine, habitNotes, conclusion };
}
