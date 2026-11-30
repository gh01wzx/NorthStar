import { t } from '../../workspace/locale.ts';
import { useEffect, useState } from 'react';
import { readAnalysis, readMonth, readYear, startExperiment, stopExperiment } from '../../../src/client/insights.ts';
import { shiftMonth } from '../../../src/shared/insights.ts';
import type { Achievements, ExperimentKind, MonthReview, YearReview } from '../../../src/shared/insights.ts';
import { wilson } from '../../../src/shared/stats.ts';
import { amountText, changeText, comparedText, conclusion, dayText, differenceText, findingRange, findingText, highlightText, monthText, outcomeText, percent, proposalText, rangeText, rateText, stateText } from '../review-text.ts';
import { SparkIcon } from './Icons.tsx';

// A short prompt on Today in the first week of a month, about the month that ended.
export function MonthPrompt({ month, busy, onOpen, onDismiss }: { month: string; busy: boolean; onOpen(): void; onDismiss(): void }) {
  return <section className="evening-prompt week-prompt glass" aria-label={t("New month")}>
    <span className="evening-icon"><SparkIcon /></span>
    <p><strong>{t("New month")}</strong> {t("See what you achieved in {0}, and what really changed.", monthText(month))}</p>
    <div className="evening-actions">
      <button className="primary" disabled={busy} onClick={onOpen}>{t("Review month")}</button>
      <button className="text-button" disabled={busy} onClick={onDismiss}>{t("Not this month")}</button>
    </div>
  </section>;
}

function Achieved({ value, period }: { value: Achievements; period: string }) {
  return <section className="review-card glass achievements" aria-labelledby={period + '-achieved'}>
    <h2 id={period + '-achieved'}>{t("What you achieved")}</h2>
    <div className="review-tiles">
      <p><strong>{amountText('minutes', value.minutes)}</strong><span>{t("of focused time")}</span></p>
      <p><strong>{value.activeDays}</strong><span>{t("active days")}</span></p>
      {value.comebacks > 0 && <p><strong>{value.comebacks}</strong><span>{t("comebacks after a miss")}</span></p>}
      {value.longestRun && <p><strong>{value.longestRun.days}</strong><span>{t("in a row: {0}", value.longestRun.title)}</span></p>}
      {value.tasks > 0 && <p><strong>{value.tasks}</strong><span>{t("one-off tasks")}</span></p>}
    </div>
    {value.totals.length > 0 && <ul className="achievement-list">{value.totals.map((item, index) => <li key={index}>
      <strong>{item.title}</strong><span>{item.unit === 'check' ? t("done {0} times", item.days) : amountText(item.unit, item.amount) + t(" on {0} days", item.days)}</span>
      {item.unit !== 'check' && <small>{t("{0} since the start", amountText(item.unit, item.lifetime))}</small>}
    </li>)}</ul>}
    {value.milestones.length > 0 && <details><summary>{t("Milestones ({0})", value.milestones.length)}</summary>
      <ul className="achievement-list plain">{value.milestones.map((item, index) => <li key={index}><small>{dayText(item.day)}</small> {highlightText(item.highlight)}</li>)}</ul></details>}
    {!value.activeDays && <p className="group-note">{t("Nothing recorded in this period yet.")}</p>}
  </section>;
}

function Numbers({ review }: { review: MonthReview }) {
  // A column without any value yet would only be noise.
  const columns = ([['previous', 'Month before'], ['average3', '3-month average'], ['average12', '12-month average'], ['lastYear', 'Year before']] as const)
    .filter(([key]) => review.rows.some(row => row[key]));
  return <section className="review-card glass" aria-labelledby="month-numbers">
    <h2 id="month-numbers">{t("The numbers")}</h2>
    <p className="review-lead">{conclusion(review)}</p>
    <div className="review-scroll"><table className="review-table">
      <thead><tr><th scope="col">{t("Activity")}</th><th scope="col">{t("Showed up")}</th><th scope="col">{t("Goal reached")}</th><th scope="col">{t("Amount")}</th>
        {columns.map(([key, label]) => <th scope="col" key={key}>{t(label)}</th>)}<th scope="col">{t("Change")}</th></tr></thead>
      <tbody>{review.rows.map(row => <tr key={row.activity ?? 'all'} className={row.activity === null ? 'total' : ''}>
        <th scope="row">{row.title || t("All habits")}{row.rank && <small>{t("{0} of {1} months", row.rank.place, row.rank.of)}</small>}</th>
        <td>{row.now.due ? <>{percent(row.now.shown / row.now.due)}<small>{rateText(row)} · {rangeText(row.range)}</small></> : '–'}</td>
        <td>{row.now.due ? t("{0} of {1}", row.now.goal, row.now.due) : '–'}</td>
        <td>{row.activity === null || row.unit === 'check' ? '–' : amountText(row.unit, row.now.amount)}</td>
        {columns.map(([key]) => <td key={key}>{comparedText(row[key])}{row.activity !== null && row.unit !== 'check' && row[key] && <small>{amountText(row.unit, row[key].amount)}</small>}</td>)}
        <td data-change={row.change}>{changeText(row.change)}{row.difference && row.change !== 'few' && <small>{differenceText(row.difference)}</small>}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="group-note">{t("The range beside each rate holds the true value about 95 times in 100. Rest and paused days are left out, and a running month is compared with the same number of days.")}
      {!review.whole && ' ' + t("This table counts through yesterday; today is not over.")}</p>
  </section>;
}

function PatternList({ review }: { review: MonthReview }) {
  const { findings, tested, weeks, needed } = review.patterns;
  return <section className="review-card glass" aria-labelledby="month-patterns">
    <h2 id="month-patterns">{t("Patterns")}</h2>
    {findings.length > 0 && <ul className="finding-list">{findings.map((item, index) => <li key={index}>
      <span className="finding-state" data-state={item.state}>{stateText(item)}</span>
      <p>{findingText(item)}{findingRange(item) && <small>{findingRange(item)}</small>}</p>
    </li>)}</ul>}
    <p className="group-note">{needed > 0 ? t("Weekdays, trends and habits that go together need about {0} more weeks before chance can be told apart.", needed)
      : tested ? t("{0} patterns were tested over {1} weeks and corrected for chance. A candidate beat chance; a confirmed one showed up again in the newest eight weeks, kept aside for that.", tested, weeks)
        : t("None stands out from chance yet.")}</p>
  </section>;
}

function Trying({ review, busy, act }: { review: MonthReview; busy: boolean; act(work: () => Promise<unknown>): void }) {
  const [own, setOwn] = useState<{ activity: string; note: string } | null>(null);
  const choices = review.rows.filter(row => row.activity !== null && row.habit && !review.outcomes.some(item => item.activity === row.activity && !item.ended));
  const start = (activity: string, kind: ExperimentKind, note: string) => act(() => startExperiment(activity, kind, note).then(() => setOwn(null)));
  return <section className="review-card glass" aria-labelledby="month-trying">
    <h2 id="month-trying">{t("One thing to try")}</h2>
    {review.outcomes.length > 0 && <ul className="finding-list">{review.outcomes.map(item => <li key={item.id}>
      <span className="finding-state" data-state={item.verdict}>{item.ended ? t("Ended") : t("{0} days left", item.daysLeft)}</span>
      <p><strong>{item.title}</strong> {item.note}<small>{outcomeText(item)}</small></p>
      {!item.ended && <button type="button" className="text-button" disabled={busy} onClick={() => act(() => stopExperiment(item.id))}>{t("Stop trying")}</button>}
    </li>)}</ul>}
    {review.proposal && <div className="trying">
      <p><SparkIcon />{proposalText(review.proposal)}</p>
      <p className="group-note">{t("So far {0} of {1} times. In four weeks the numbers will say whether it helped. You change the plan yourself; nothing changes on its own.", review.proposal.done, review.proposal.total)}</p>
      <button type="button" className="primary" disabled={busy} onClick={() => start(review.proposal!.activity, review.proposal!.kind, proposalText(review.proposal!))}>{t("Try it for four weeks")}</button>
    </div>}
    {own ? <form className="trying" onSubmit={event => { event.preventDefault(); start(own.activity, 'own', own.note); }}>
      <div className="field"><label htmlFor="try-habit">{t("Habit")}</label><select id="try-habit" value={own.activity} disabled={busy} onChange={event => setOwn({ ...own, activity: event.target.value })}>
        {choices.map(row => <option key={row.activity} value={row.activity!}>{row.title}</option>)}</select></div>
      <label className="field">{t("What will you try?")}<input value={own.note} maxLength={300} required disabled={busy} onChange={event => setOwn({ ...own, note: event.target.value })} /></label>
      <div className="care-actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => setOwn(null)}>{t("Cancel")}</button><button className="primary" disabled={busy || !own.note.trim()}>{t("Try it for four weeks")}</button></div>
    </form> : choices.length > 0 && <button type="button" className="text-button" disabled={busy} onClick={() => setOwn({ activity: choices[0]!.activity!, note: '' })}>{t("Try something of your own")}</button>}
    {!review.proposal && !review.outcomes.length && <p className="group-note">{t("The data does not point at one change yet. That is fine; keep going.")}</p>}
  </section>;
}

function Month({ month }: { month: string }) {
  const [review, setReview] = useState<MonthReview | null>(null);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReview(null); setAnalysis(null); setError('');
    void readMonth(month).then(value => { if (active) setReview(value); }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not read this review.'); });
    void readAnalysis(month).then(value => { if (active) setAnalysis(value); }).catch(() => {});
    return () => { active = false; };
  }, [month]);
  async function act(work: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await work(); setReview(await readMonth(month)); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save.'); } finally { setBusy(false); }
  }
  if (!review) return error ? <p role="alert" className="error">{t(error)}</p> : <p className="feedback" role="status">{t("Reading the review.")}</p>;
  return <>
    <Achieved value={review.achievements} period="month" />
    <Numbers review={review} />
    <PatternList review={review} />
    <Trying review={review} busy={busy} act={work => void act(work)} />
    {review.notes.length > 0 && <section className="review-card glass"><h2>{t("In your words")}</h2>
      <ul className="achievement-list plain">{review.notes.map(item => <li key={item.week}><small>{dayText(item.week)}</small> {item.note}</li>)}</ul></section>}
    {analysis && <section className="review-card glass"><h2>{t("Analysis by your AI tool")}</h2>
      <p className="group-note">{t("Read from your AI folder and shown as it is. It can be wrong.")}</p><pre className="analysis">{analysis}</pre></section>}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </>;
}

function Year({ year }: { year: number }) {
  const [review, setReview] = useState<YearReview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setReview(null); setError('');
    void readYear(year).then(value => { if (active) setReview(value); }).catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Could not read this review.'); });
    return () => { active = false; };
  }, [year]);
  if (!review) return error ? <p role="alert" className="error">{t(error)}</p> : <p className="feedback" role="status">{t("Reading the review.")}</p>;
  const most = Math.max(1, ...review.months.map(item => item.minutes));
  return <>
    <Achieved value={review.achievements} period="year" />
    <section className="review-card glass" aria-labelledby="year-months">
      <h2 id="year-months">{t("Month by month")}</h2>
      {review.now.due > 0 && <p className="review-lead">{t("You showed up {0} of {1} times ({2}).", review.now.shown, review.now.due, percent(review.now.shown / review.now.due))}{' '}
        {review.lastYear?.due ? t("The same days a year before: {0}.", percent(review.lastYear.shown / review.lastYear.due)) + (review.difference ? ' ' + t('Likely difference: {0}', differenceText(review.difference)) : '')
          : t("A comparison with the year before starts once there is a year of records.")}</p>}
      <div className="review-scroll"><table className="review-table">
        <thead><tr><th scope="col">{t("Month")}</th><th scope="col">{t("Showed up")}</th><th scope="col">{t("Active days")}</th><th scope="col">{t("Time")}</th></tr></thead>
        <tbody>{review.months.map(item => <tr key={item.month}><th scope="row">{monthText(item.month)}</th>
          <td>{item.due ? <>{percent(item.shown / item.due)}<small>{t("{0} of {1}", item.shown, item.due)} · {rangeText(wilson(item.shown, item.due))}</small></> : '–'}</td><td>{item.activeDays}</td>
          <td><span className="year-bar" aria-hidden="true"><i style={{ width: `${item.minutes / most * 100}%` }} /></span>{amountText('minutes', item.minutes)}</td></tr>)}</tbody>
      </table></div>
    </section>
  </>;
}

// Month and year in review. Today's month opens first; months before the first record are not offered.
export function ReviewsView({ today, initial }: { today: string; initial: string }) {
  const [scope, setScope] = useState<'month' | 'year'>('month');
  const [month, setMonth] = useState(initial);
  const [year, setYear] = useState(Number(initial.slice(0, 4)));
  const [first, setFirst] = useState('');
  useEffect(() => { void readMonth(today.slice(0, 7)).then(value => setFirst(value.first)).catch(() => {}); }, [today]);
  const yearly = scope === 'year';
  const back = yearly ? year > Number(first.slice(0, 4)) : month > first.slice(0, 7), on = yearly ? year < Number(today.slice(0, 4)) : month < today.slice(0, 7);
  const move = (by: number) => yearly ? setYear(year + by) : setMonth(shiftMonth(month, by));
  return <div className="reviews">
    <div className="review-bar">
      <div className="review-scope" role="group" aria-label={t("Review")}>
        {(['month', 'year'] as const).map(key => <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>{t(key === 'month' ? 'Month' : 'Year')}</button>)}
      </div>
      <div className="review-step">
        <button type="button" className="icon-button" aria-label={t(yearly ? "Earlier year" : "Earlier month")} disabled={!first || !back} onClick={() => move(-1)}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg></button>
        <strong aria-live="polite">{yearly ? year : monthText(month)}</strong>
        <button type="button" className="icon-button" aria-label={t(yearly ? "Later year" : "Later month")} disabled={!on} onClick={() => move(1)}><svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>
      </div>
    </div>
    {yearly ? <Year year={year} /> : <Month month={month} />}
  </div>;
}
