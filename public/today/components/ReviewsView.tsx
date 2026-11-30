import { t } from '../../workspace/locale.ts';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { readAnalysis, readMonth, readYear } from '../../../src/client/insights.ts';
import { readHabitHistory } from '../../../src/client/personal.ts';
import { shiftMonth } from '../../../src/shared/insights.ts';
import type { Achievements, MonthReview, YearReview } from '../../../src/shared/insights.ts';
import type { HabitHistoryView } from '../../../src/shared/history.ts';
import { amountText, dayText, findingText, habitNotes, monthLead, monthText, percent, timesText } from '../review-text.ts';
import { Heatmap, HeatmapLegend, StoppedHabits } from './HabitHistory.tsx';
import { ChevronIcon, SparkIcon } from './Icons.tsx';

// A short prompt on Today in the first week of a month, about the month that ended.
export function MonthPrompt({ month, busy, onOpen, onDismiss }: { month: string; busy: boolean; onOpen(): void; onDismiss(): void }) {
  return <section className="evening-prompt week-prompt glass" aria-label={t("New month")}>
    <span className="evening-icon"><SparkIcon /></span>
    <p><strong>{t("New month")}</strong> {t("See what you achieved in {0}.", monthText(month))}</p>
    <div className="evening-actions">
      <button className="primary" disabled={busy} onClick={onOpen}>{t("Review month")}</button>
      <button className="text-button" disabled={busy} onClick={onDismiss}>{t("Not this month")}</button>
    </div>
  </section>;
}

// One sentence and at most three numbers. Everything else opens on request.
function Summary({ lead, value }: { lead: string; value: Achievements }) {
  const tiles: [string | number, string][] = [];
  if (value.minutes) tiles.push([amountText('minutes', value.minutes), t("of focused time")]);
  if (value.activeDays) tiles.push([value.activeDays, t("active days")]);
  if (value.comebacks) tiles.push([value.comebacks, t("comebacks after a miss")]);
  else if (value.longestRun) tiles.push([value.longestRun.days, t("in a row: {0}", value.longestRun.title)]);
  return <section className="review-card glass" aria-label={t("What you achieved")}>
    <p className="review-lead">{value.activeDays ? lead : t("Nothing recorded in this period yet.")}</p>
    {tiles.length > 0 && <div className="review-tiles">{tiles.map(([number, label]) => <p key={label}><strong>{number}</strong><span>{label}</span></p>)}</div>}
  </section>;
}

interface Folds { isOpen(key: string): boolean; toggle(key: string): void }
// A closed line that opens to its content, which is not rendered before that.
function More({ id, title, count, folds, children }: { id: string; title: string; count?: number; folds: Folds; children: ReactNode }) {
  const open = folds.isOpen(id);
  return <section className="more-row">
    <h2><button type="button" className="more-toggle" aria-expanded={open} onClick={() => folds.toggle(id)}>
      <span>{title}</span>{!!count && <span className="count">{count}</span>}<ChevronIcon /></button></h2>
    {open && <div className="more-body">{children}</div>}
  </section>;
}

// A row per habit: its name, how often, how much, and half a year of days. The rest opens on request.
function Habits({ review, habits }: { review: MonthReview; habits: HabitHistoryView }) {
  const [open, setOpen] = useState('');
  const shown = habits.habits.filter(habit => !habit.stoppedAt && (Object.keys(habit.days).length > 0 || review.rows.some(row => row.activity === habit.id)));
  const together = review.patterns.findings.filter(item => item.kind === 'together' && item.state === 'confirmed');
  if (!shown.length) return null;
  return <section className="review-card glass habit-reviews" aria-label={t("Habits")}>
    <ul>{shown.map(habit => {
      const row = review.rows.find(item => item.activity === habit.id), total = review.achievements.totals.find(item => item.activity === habit.id);
      const notes = row ? habitNotes(row, total, review.patterns.findings.filter(item => item.activity === habit.id)) : [];
      const figures = [row?.now.due ? timesText(row.now) : '', total && total.unit !== 'check' ? amountText(total.unit, total.amount) : ''].filter(Boolean).join(' · ');
      const expanded = open === habit.id && notes.length > 0;
      return <li key={habit.id}>
        {/* The whole line opens it; the button does the same for the keyboard and screen readers. */}
        <div className={'habit-line' + (notes.length ? ' openable' : '')} onClick={() => notes.length && setOpen(expanded ? '' : habit.id)}>
          <div className="habit-line-text">
            {notes.length ? <button type="button" aria-expanded={expanded}>{habit.title}</button> : <strong>{habit.title}</strong>}
            {figures && <span>{figures}</span>}
          </div>
          <Heatmap habit={habit} from={habits.from} to={habits.to} />
          {notes.length > 0 && <ChevronIcon />}
        </div>
        {expanded && <ul className="habit-notes">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
      </li>;
    })}</ul>
    <HeatmapLegend />
    {together.map((item, index) => <p key={index} className="review-note">{findingText(item)}</p>)}
  </section>;
}

function Months({ review }: { review: YearReview }) {
  const most = Math.max(1, ...review.months.map(item => item.minutes));
  return <section className="review-card glass" aria-label={t("Month by month")}>
    <ul className="year-months">{review.months.map(item => <li key={item.month}>
      <strong>{monthText(item.month)}</strong>
      <span className="year-bar" aria-hidden="true"><i style={{ width: `${item.minutes / most * 100}%` }} /></span>
      <span>{[item.due ? timesText(item) : '', item.minutes ? amountText('minutes', item.minutes) : ''].filter(Boolean).join(' · ') || '–'}</span>
    </li>)}</ul>
  </section>;
}

type Loaded = { month: MonthReview; habits: HabitHistoryView; analysis: string | null; year?: never } | { year: YearReview; month?: never };
interface ReviewsProps {
  today: string;
  // The month shown first, and a value that changes whenever saved records do.
  initial: string;
  revision: unknown;
  busy: boolean;
  folds: Folds;
  // Past tasks with their rows, and the points ledger with its corrections.
  past: ReactNode;
  pastCount: number;
  ledger: ReactNode;
  onResume(id: string, title: string): Promise<string>;
}

// History and review on one page, by month or year. Months before the first record are not offered.
export function ReviewsView({ today, initial, revision, busy, folds, past, pastCount, ledger, onResume }: ReviewsProps) {
  const [scope, setScope] = useState<'month' | 'year'>('month');
  const [month, setMonth] = useState(initial);
  const [year, setYear] = useState(Number(initial.slice(0, 4)));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  // The page stays as it is until the next one is ready, so changing months does not jump.
  useEffect(() => {
    let active = true;
    async function load(): Promise<Loaded> {
      if (scope === 'year') return { year: await readYear(year) };
      const review = await readMonth(month);
      const [habits, analysis] = await Promise.all([readHabitHistory(review.whole ? review.to : today), readAnalysis(month).catch(() => null)]);
      return { month: review, habits, analysis };
    }
    void load().then(value => { if (active) { setLoaded(value); setError(''); } })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not read this review.'); });
    return () => { active = false; };
  }, [scope, month, year, today, revision, again]);
  const yearly = scope === 'year', first = (loaded?.month ?? loaded?.year)?.first ?? '';
  const back = !!first && (yearly ? year > Number(first.slice(0, 4)) : month > first.slice(0, 7)), on = yearly ? year < Number(today.slice(0, 4)) : month < today.slice(0, 7);
  const move = (by: number) => yearly ? setYear(year + by) : setMonth(shiftMonth(month, by));
  const habits = loaded?.month ? loaded.habits.habits : [];
  const repeats = loaded?.month ? loaded.month.rows.filter(row => row.activity !== null && !habits.some(habit => habit.id === row.activity)) : [];
  const stopped = habits.filter(habit => habit.stoppedAt);
  return <div className="reviews">
    <div className="review-bar">
      <div className="review-scope" role="group" aria-label={t("Reviews")}>
        {(['month', 'year'] as const).map(key => <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>{t(key === 'month' ? 'Month' : 'Year')}</button>)}
      </div>
      <div className="review-step">
        <button type="button" className="icon-button earlier" aria-label={t(yearly ? "Earlier year" : "Earlier month")} disabled={!back} onClick={() => move(-1)}><ChevronIcon /></button>
        <strong aria-live="polite">{yearly ? year : monthText(month)}</strong>
        <button type="button" className="icon-button" aria-label={t(yearly ? "Later year" : "Later month")} disabled={!on} onClick={() => move(1)}><ChevronIcon /></button>
      </div>
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    {!loaded && !error && <p className="feedback" role="status">{t("Reading the review.")}</p>}
    {loaded?.month && <><Summary lead={monthLead(loaded.month)} value={loaded.month.achievements} /><Habits review={loaded.month} habits={loaded.habits} /></>}
    {loaded?.year && <>
      <Summary lead={t("You showed up {0} of {1} times.", loaded.year.now.shown, loaded.year.now.due)
        + (loaded.year.lastYear?.due ? ' ' + t("The same days a year before: {0}.", percent(loaded.year.lastYear.shown / loaded.year.lastYear.due)) : '')} value={loaded.year.achievements} />
      <Months review={loaded.year} />
    </>}
    {loaded && <div className="review-more glass">
      {repeats.length > 0 && <More id="repeats" title={t("Repeating tasks")} count={repeats.length} folds={folds}>
        <ul className="more-list">{repeats.map(row => <li key={row.activity}><strong>{row.title}</strong>
          <span>{[row.now.due ? timesText(row.now) : '', row.unit !== 'check' && row.now.amount ? amountText(row.unit, row.now.amount) : ''].filter(Boolean).join(' · ')}</span></li>)}</ul></More>}
      {pastCount > 0 && <More id="past" title={t("Past tasks")} count={pastCount} folds={folds}>{past}</More>}
      <More id="points" title={t("Points and corrections")} folds={folds}>{ledger}</More>
      {loaded.month && stopped.length > 0 && <More id="stopped" title={t("Graduated and stopped habits")} count={stopped.length} folds={folds}>
        <StoppedHabits habits={stopped} from={loaded.habits.from} to={loaded.habits.to} busy={busy} onResume={async (id, title) => {
          if (!await onResume(id, title)) setAgain(again + 1);
        }} /></More>}
      {!!loaded.month?.notes.length && <More id="notes" title={t("In your words")} folds={folds}>
        <ul className="more-list">{loaded.month.notes.map(item => <li key={item.week}><span>{dayText(item.week)}</span><p>{item.note}</p></li>)}</ul></More>}
      {loaded.month && loaded.analysis && <More id="analysis" title={t("Analysis by your AI tool")} folds={folds}>
        <p className="review-note">{t("Read from your AI folder and shown as it is. It can be wrong.")}</p><pre className="analysis">{loaded.analysis}</pre></More>}
    </div>}
  </div>;
}
