import { remoteWorkspace } from '../../workspace/device-connection.ts';
import { t } from '../../workspace/locale.ts';
import { Loading } from '../../workspace/Loading.tsx';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { readAnalysis, readPeriodAnalysis, readStats } from '../../../src/client/insights.ts';
import { readHabitHistory } from '../../../src/client/personal.ts';
import { addDays } from '../../../src/shared/calendar.ts';
import { mondayOf, shiftMonth } from '../../../src/shared/insights.ts';
import type { Analysis, AnalysisRow, Scope, StatRow, Stats } from '../../../src/shared/periods.ts';
import type { HabitHistoryView } from '../../../src/shared/history.ts';
import { againstText, amountText, analysisLine, barLabels, dayText, findingText, habitNotes, monthText, percent, periodText, timesText } from '../review-text.ts';
import { readReviews, writeReviews } from '../local-state.ts';
import type { ReviewMode } from '../local-state.ts';
import { AskAi } from './AskAi.tsx';
import { Bars, Heatmap, HeatmapLegend, StoppedHabits } from './HabitHistory.tsx';
import { ChartIcon, ChevronIcon } from './Icons.tsx';

// A short prompt on Today in the first week of a month, about the month that ended.
export function MonthPrompt({ month, busy, onOpen, onDismiss }: { month: string; busy: boolean; onOpen(): void; onDismiss(): void }) {
  return <section className="evening-prompt week-prompt glass" aria-label={t("New month")}>
    <span className="evening-icon"><ChartIcon /></span>
    <p><strong>{t("New month")}</strong> {t("See what you achieved in {0}.", monthText(month))}</p>
    <div className="actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onDismiss}>{t("Not this month")}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={onOpen}>{t("Review month")}</button>
    </div>
  </section>;
}

// One sentence and at most three numbers. Everything else opens on request.
function Summary({ stats }: { stats: Stats }) {
  const tiles: [string | number, string][] = [];
  if (stats.minutes) tiles.push([amountText('minutes', stats.minutes), t("of focused time")]);
  if (stats.tasksDone) tiles.push([stats.tasksDone, t(stats.tasksDone === 1 ? 'one-off task finished' : 'one-off tasks finished')]);
  if (stats.days) tiles.push([stats.days, t(stats.days === 1 ? 'active day' : 'active days')]);
  if (stats.comebacks) tiles.push([stats.comebacks, t(stats.comebacks === 1 ? 'comeback after a miss' : 'comebacks after a miss')]);
  return <section className="review-card review-summary glass" aria-label={t("What you achieved")}>
    <p className="review-lead">{!stats.days ? t("Nothing recorded in this period yet.") : stats.due ? t("You showed up {0} of {1} times.", stats.shown, stats.due) : t("No habit was due in this period.")}</p>
    {tiles.length > 0 && <div className="review-tiles">{tiles.map(([number, label]) => <p key={label}><strong>{number}</strong><span>{label}</span></p>)}</div>}
  </section>;
}

// The eight numbers of a habit, in the same places for every habit and period.
function StatGrid({ row }: { row: StatRow }) {
  const check = row.unit === 'check';
  const cells: [string, string][] = [
    [row.shown + '/' + row.due, t("Showed up")], [check ? '–' : String(row.maintain), t("Kept up")], [String(row.goal), t("Goal reached")], [String(row.rest), t("Rested")],
    [check ? t("{0} times", row.amount) : amountText(row.unit, row.amount), t("In all")], [row.average === null ? '–' : amountText(row.unit, row.average), t("Each time")],
    [row.best ? amountText(row.unit, row.best.amount) : '–', row.best ? t("Best day · {0}", dayText(row.best.day)) : t("Best day")], [t("{0} times", row.longest), t("Longest run")],
  ];
  return <dl className="stat-grid">{cells.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

// What a habit compares with, a bar per stretch.
function Compare({ row, scope, label, running }: { row: AnalysisRow; scope: Scope; label: string; running: boolean }) {
  if (!row.against.length) return null;
  return <ul className="against">{row.against.map(item => <li key={item.key} data-key={item.key}>
    <span>{againstText(item.key, scope, label, running && row.against[0]!.key === 'now')}</span><i aria-hidden="true"><b style={{ width: percent(item.rate) }} /></i>
    <span>{[item.due === null ? percent(item.rate) : timesText({ shown: item.shown ?? 0, due: item.due }), row.unit === 'check' ? '' : amountText(row.unit, item.amount)].filter(Boolean).join(' · ')}</span></li>)}</ul>;
}

interface Folds { isOpen(key: string): boolean; toggle(key: string): void }
// A closed line that opens to its content, which is not rendered before that.
function More({ id, title, count, folds, children }: { id: string; title: string; count?: number; folds: Folds; children: ReactNode }) {
  const open = folds.isOpen(id);
  return <section className="more-row">
    <h2><button type="button" className="more-toggle" aria-expanded={open} onClick={() => folds.toggle(id)}>
      <span>{title}</span>{!!count && <span className="count">{count}</span>}<ChevronIcon /></button></h2>
    {open && <div className="more-body reveal">{children}</div>}
  </section>;
}

const figures = (row: StatRow) => [row.due ? timesText(row) : '', row.unit !== 'check' && row.amount ? amountText(row.unit, row.amount) : ''].filter(Boolean).join(' · ');

// What was read for one period and view. The page keeps it until the next one is ready.
interface Loaded { scope: Scope; value: string; stats: Stats; analysis: Analysis | null; habits: HabitHistoryView | null; written: string | null }
async function load(scope: Scope, value: string, mode: ReviewMode, month: string): Promise<Loaded> {
  const [stats, analysis, habits, written] = await Promise.all([readStats(scope, value), mode === 'analysis' ? readPeriodAnalysis(scope, value) : null,
    scope === 'all' ? readHabitHistory() : null, mode === 'analysis' && !remoteWorkspace() ? readAnalysis(month).catch(() => null) : null]);
  return { scope, value, stats, analysis, habits, written };
}

const scopes: readonly Scope[] = ['all', 'week', 'month', 'year'];
const scopeText: Record<Scope, string> = { all: 'All', week: 'Week', month: 'Month', year: 'Year' };
const modeText: Record<ReviewMode, string> = { data: 'Data', analysis: 'Analysis' };
const earlierText: Record<Exclude<Scope, 'all'>, [string, string]> = { week: ['Earlier week', 'Later week'], month: ['Earlier month', 'Later month'], year: ['Earlier year', 'Later year'] };

interface ReviewsProps {
  today: string;
  // A month to open with, or empty for the view chosen last.
  initial: string;
  // Changes whenever saved records do.
  revision: unknown;
  busy: boolean;
  folds: Folds;
  // Past tasks with their rows, and the points ledger with its corrections.
  past: ReactNode;
  ledger: ReactNode;
  onResume(id: string, title: string): Promise<string>;
}

// Looks back over all time, a week, a month or a year. Data is counted and always in the same
// places; analysis compares.
export function ReviewsView({ today, initial, revision, busy, folds, past, ledger, onResume }: ReviewsProps) {
  const now: Record<Scope, string> = { all: '', week: mondayOf(today), month: today.slice(0, 7), year: today.slice(0, 4) };
  const [view, setView] = useState(() => initial ? { scope: 'month' as Scope, mode: 'data' as ReviewMode } : readReviews());
  const [values, setValues] = useState(() => initial ? { ...now, month: initial } : now);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');
  const [again, setAgain] = useState(0);
  const { scope, mode } = view, value = values[scope], key = [scope, value, mode].join();
  // The month an AI tool writes about: the one shown, or the current one.
  const month = scope === 'month' ? value : now.month;
  // What was read stays until something is saved, so moving back and forth is instant.
  const kept = useRef<{ revision: unknown; pages: Map<string, Loaded> }>({ revision: null, pages: new Map() });
  useEffect(() => {
    let active = true;
    const current = [revision, today, again];
    if (!Array.isArray(kept.current.revision) || current.some((item, index) => item !== (kept.current.revision as unknown[])[index])) kept.current = { revision: current, pages: new Map() };
    const { pages } = kept.current, page = pages.get(key);
    if (page) { setLoaded(page); setError(''); return; }
    void load(scope, value, mode, month).then(result => { pages.set(key, result); if (active) { setLoaded(result); setError(''); } })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not read this review.'); });
    return () => { active = false; };
  }, [key, today, revision, again]);
  // Coming back from the AI app shows what it wrote.
  const written = mode === 'analysis' && loaded ? loaded.written : undefined;
  useEffect(() => {
    if (written === undefined || remoteWorkspace()) return;
    const focus = () => void readAnalysis(month).then(text => { if (text !== written) setAgain(count => count + 1); }, () => {});
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, [month, written]);
  // Two quick choices both count, so each builds on the one before and not on the last render.
  const latest = useRef(view);
  function choose(change: Partial<typeof view>) {
    latest.current = { ...latest.current, ...change };
    setView(latest.current); writeReviews(latest.current);
  }
  const step = (by: number) => setValues(current => ({ ...current, [scope]: scope === 'week' ? addDays(current.week, 7 * by) : scope === 'month' ? shiftMonth(current.month, by) : String(Number(current.year) + by) }));
  const first = loaded?.stats.first ?? today;
  const earliest = scope === 'week' ? mondayOf(first) : first.slice(0, scope === 'month' ? 7 : 4);
  const stats = loaded?.stats, analysis = mode === 'analysis' ? loaded?.analysis ?? null : null;
  const label = loaded ? periodText(loaded.scope, loaded.value) : '', running = !!loaded && loaded.value === now[loaded.scope];
  const rows = stats?.rows.filter(row => row.habit && !row.stopped) ?? [], repeats = stats?.rows.filter(row => !row.habit && (row.due > 0 || row.amount > 0)) ?? [];
  const stopped = loaded?.habits?.habits.filter(habit => habit.stoppedAt) ?? [];
  const together = analysis?.rows.find(row => row.activity === null);
  const extras = !loaded ? [] : analysis ? [
    analysis.notes.length > 0 && <More key="notes" id="notes" title={t("In your words")} folds={folds}>
      <ul className="more-list">{analysis.notes.map(item => <li key={item.week}><span>{dayText(item.week)}</span><p>{item.note}</p></li>)}</ul></More>,
    loaded.written && <More key="analysis" id="analysis" title={t("What AI wrote about {0}", monthText(month))} folds={folds}>
      <p className="review-note">{t("Read from your AI folder and shown as it is. It can be wrong.")}</p><pre className="analysis">{loaded.written}</pre></More>,
  ].filter(Boolean) : [
    repeats.length > 0 && <More key="repeats" id="repeats" title={t("Repeating tasks")} count={repeats.length} folds={folds}>
      <ul className="more-list">{repeats.map(row => <li key={row.activity}><strong>{row.title}</strong><span>{figures(row)}</span></li>)}</ul></More>,
    loaded.scope === 'all' && <More key="past" id="past" title={t("Past tasks")} folds={folds}>{past}</More>,
    loaded.scope === 'all' && <More key="points" id="points" title={t("Points and corrections")} folds={folds}>{ledger}</More>,
    stopped.length > 0 && <More key="stopped" id="stopped" title={t("Graduated and stopped habits")} count={stopped.length} folds={folds}>
      <StoppedHabits habits={stopped} from={loaded.habits!.from} to={loaded.habits!.to} busy={busy} onResume={async (id, title) => {
        if (!await onResume(id, title)) setAgain(again + 1);
      }} /></More>,
  ].filter(Boolean);
  return <div className="reviews">
    <div className="review-bar">
      <div className="segments" role="group" aria-label={t("Period")}>
        {scopes.map(item => <button key={item} type="button" aria-pressed={scope === item} onClick={() => choose({ scope: item })}>{t(scopeText[item])}</button>)}
      </div>
      {scope !== 'all' && <div className="review-step">
        <button type="button" className="icon-button earlier" aria-label={t(earlierText[scope][0])} disabled={value <= earliest} onClick={() => step(-1)}><ChevronIcon /></button>
        {/* The name of the period goes back to the current one. */}
        <button type="button" className="review-period" aria-live="polite" disabled={value === now[scope]} title={value === now[scope] ? undefined : t("Back to the current one")}
          onClick={() => setValues({ ...values, [scope]: now[scope] })}>{periodText(scope, value)}</button>
        <button type="button" className="icon-button" aria-label={t(earlierText[scope][1])} disabled={value >= now[scope]} onClick={() => step(1)}><ChevronIcon /></button>
      </div>}
      <div className="segments modes" role="group" aria-label={t("View")}>
        {(['data', 'analysis'] as const).map(item => <button key={item} type="button" aria-pressed={mode === item} onClick={() => choose({ mode: item })}>{t(modeText[item])}</button>)}
      </div>
    </div>
    {error && <p role="alert" className="error">{t(error)}</p>}
    {!loaded && !error && <Loading label={t("Reading the review.")} />}
    {loaded && stats && <>
      {analysis ? <section className="review-card glass" aria-label={t("All habits")}>
        {together && <><p className="review-lead">{analysisLine(together, loaded.scope, running)}</p><Compare row={together} scope={loaded.scope} label={label} running={running} /></>}
        {together?.findings.map((item, index) => <p key={index} className="review-note">{findingText(item)}</p>)}
        {running && <p className="review-note">{t("Analysis counts through yesterday; today is not over.")}</p>}
        {loaded.scope === 'week' && <p className="review-note">{t("A week has only seven days, so this lists differences without judging them.")}</p>}
        {analysis.needed > 0 && <p className="review-note">{t("Patterns need about {0} more weeks of records.", analysis.needed)}</p>}
        {!remoteWorkspace() && <AskAi key={month} month={month} about={scope === 'week' || scope === 'year' ? periodText(scope, value) : ''} />}
      </section> : <Summary stats={stats} />}
      {rows.length > 0 && <section className="review-card glass habit-reviews" aria-label={t("Habits")}>
        <ul>{rows.map(row => {
          const expanded = open === row.activity, marks = loaded.habits?.habits.find(habit => habit.id === row.activity);
          const compared = analysis?.rows.find(item => item.activity === row.activity), notes = compared ? habitNotes(compared) : [];
          return <li key={row.activity}>
            {/* The whole line opens it; the button does the same for the keyboard and screen readers. */}
            <div className="habit-line" onClick={() => setOpen(expanded ? '' : row.activity)}>
              <div className="habit-line-text"><button type="button" aria-expanded={expanded}>{row.title}</button><span>{compared ? analysisLine(compared, loaded.scope, running) : figures(row)}</span></div>
              {loaded.scope !== 'all' ? <Bars title={row.title} unit={row.unit} values={row.bars} labels={barLabels(loaded.scope, loaded.value, row.bars.length)} />
                : marks && <Heatmap habit={marks} from={loaded.habits!.from} to={loaded.habits!.to} />}
              <ChevronIcon />
            </div>
            {expanded && <div className="habit-detail reveal">{!compared ? <StatGrid row={row} />
              : <><Compare row={compared} scope={loaded.scope} label={label} running={running} />{notes.map(note => <p key={note} className="review-note">{note}</p>)}</>}</div>}
          </li>;
        })}</ul>
        {loaded.scope === 'all' && <HeatmapLegend />}
      </section>}
      {extras.length > 0 && <div className="review-more glass">{extras}</div>}
    </>}
  </div>;
}
