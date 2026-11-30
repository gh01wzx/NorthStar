import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { readDay, readWeek, saveWeekNote } from '../../../src/client/insights.ts';
import type { DayReview, WeekReview } from '../../../src/shared/insights.ts';
import { amountText, dayText, highlightText } from '../review-text.ts';
import { CheckIcon, SparkIcon } from './Icons.tsx';

const levels = ['', 'Checked in', 'Maintained', 'Goal met'] as const;

// What today achieved, read again whenever tasks or logs change. Failing to read it only hides it.
export function useDayReview(revision: unknown): DayReview | null {
  const [review, setReview] = useState<DayReview | null>(null);
  useEffect(() => {
    if (!revision) return;
    let active = true;
    void readDay().then(value => { if (active) setReview(value); }).catch(() => {});
    return () => { active = false; };
  }, [revision]);
  return review;
}

// In the side panel, every day: the best true thing about today, and what each habit adds up to.
export function DayLine({ review, onOpen }: { review: DayReview | null; onOpen(): void }) {
  const highlight = review?.highlights[0];
  if (!review || !highlight) return null;
  return <div className="day-summary">
    <button type="button" className="day-line" onClick={onOpen}><SparkIcon /><span>{highlightText(highlight)}</span></button>
    {review.totals.length > 0 && <ul className="day-totals" aria-label={t("So far")}>{review.totals.map(item => <li key={item.activity}>
      <span title={item.title}>{item.title}</span><strong>{t("{0} in all", amountText(item.unit, item.value))}</strong></li>)}</ul>}
  </div>;
}

export function DayAchievements({ review }: { review: DayReview | null }) {
  if (!review) return null;
  return <section className="sheet-preview achievements" aria-labelledby="day-achievements">
    <p className="preview-title" id="day-achievements">{t("What you did today")}</p>
    {review.highlights[0] && <p className="achievement-lead"><SparkIcon />{highlightText(review.highlights[0])}</p>}
    {review.items.length > 0 && <ul className="achievement-list">{review.items.map(item => <li key={item.activity}>
      <strong>{item.title}</strong>
      <span>{item.unit === 'check' ? t("Done") : amountText(item.unit, item.amount)}{item.habit && item.level ? ' · ' + t(levels[item.level]) : ''}</span>
      <small>{item.unit === 'check' ? t("{0} times so far", item.totalDays) : t("{0} so far, over {1} days", amountText(item.unit, item.totalAmount), item.totalDays)}</small>
    </li>)}</ul>}
    {review.tasks > 0 && <p className="achievement-note"><CheckIcon />{t(review.tasks === 1 ? "{0} one-off task done" : "{0} one-off tasks done", review.tasks)}</p>}
    {review.highlights.slice(1, 4).filter(item => item.kind !== 'total').map((item, index) => <p key={index} className="achievement-note">{highlightText(item)}</p>)}
    {review.totalMinutes > 0 && <p className="achievement-note">{t("In all: {0} over {1} days.", amountText('minutes', review.totalMinutes), review.totalDays)}</p>}
  </section>;
}

// The week's best moments first, and one optional line about what shaped it.
export function WeekAchievements() {
  const [review, setReview] = useState<WeekReview | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const saved = useRef('');
  const latest = useRef<{ week: string; note: string } | null>(null);
  async function save() {
    const value = latest.current;
    if (!value || value.note.trim() === saved.current) return;
    const text = value.note.trim();
    try { await saveWeekNote(value.week, text); saved.current = text; setError(''); } catch { setError('Could not save the note.'); }
  }
  useEffect(() => {
    let active = true;
    void readWeek().then(value => { if (active) { setReview(value); setNote(value.note); saved.current = value.note; } }).catch(() => {});
    // Closing the review keeps a line still being typed.
    return () => { active = false; void save(); };
  }, []);
  if (!review) return null;
  const { best, improved, hardest } = review;
  return <section className="sheet-preview achievements" aria-labelledby="week-achievements">
    <p className="preview-title" id="week-achievements">{t("What you achieved")}</p>
    <ul className="achievement-list plain">
      {review.activeDays > 0 && <li>{t("{0} on {1} of 7 days.", amountText('minutes', review.minutes), review.activeDays)}
        {review.tasks > 0 ? ' ' + t(review.tasks === 1 ? "{0} one-off task done" : "{0} one-off tasks done", review.tasks) : ''}</li>}
      {best && <li><strong>{t("Most steady")}</strong> {t("{0}, {1} of {2}", best.title, best.shown, best.due)}</li>}
      {improved && <li><strong>{t("Most improved")}</strong> {improved.more === 'times' ? t("{0}, {1} more times than the week before", improved.title, improved.by)
        : t("{0}, {1} more than the week before", improved.title, amountText(improved.unit, improved.by))}</li>}
      {hardest && <li><strong>{t("Even on the quietest day")}</strong> {t("{0}: you still did {1}.", dayText(hardest.day), hardest.titles.join(t(', ')))}</li>}
      {review.comebacks > 0 && <li><strong>{t("Came back")}</strong> {t(review.comebacks === 1 ? "{0} time after a miss" : "{0} times after a miss", review.comebacks)}</li>}
      {review.milestones.slice(0, 5).map((item, index) => <li key={index}>{highlightText(item.highlight)} <small>{dayText(item.day)}</small></li>)}
      {review.activeDays === 0 && <li>{t("A quiet week. Nothing you built before it is lost.")}</li>}
    </ul>
    <label className="field">{t("What shaped this week? (optional)")}
      <textarea rows={2} maxLength={500} value={note} placeholder={t("Travel, a cold, a new job, a good night's sleep")} onBlur={() => void save()}
        onChange={event => { setNote(event.target.value); latest.current = { week: review.noteWeek, note: event.target.value }; }} /></label>
    {error && <p role="alert" className="error">{t(error)}</p>}
  </section>;
}
