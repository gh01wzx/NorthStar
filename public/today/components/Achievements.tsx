import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { readDay, readWeek, saveWeekNote } from '../../../src/client/insights.ts';
import type { DayReview, WeekReview } from '../../../src/shared/insights.ts';
import { amountText, dayText, highlightText } from '../review-text.ts';
import { SparkIcon } from './Icons.tsx';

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

// In the side panel, every day: the best true thing about today, in one line.
export function DayLine({ review, onOpen }: { review: DayReview | null; onOpen(): void }) {
  if (!review) return null;
  return <button type="button" className="day-line" onClick={onOpen}><SparkIcon /><span>{highlightText(review.highlight)}</span></button>;
}

// Closing the day: the same line, and what one habit adds up to so far.
export function DayAchievements({ review }: { review: DayReview | null }) {
  if (!review) return null;
  return <section className="sheet-preview achievements" aria-label={t("What you did today")}>
    <p className="achievement-lead"><SparkIcon />{highlightText(review.highlight)}</p>
    {review.soFar && <p className="achievement-note">{highlightText(review.soFar)}</p>}
  </section>;
}

// At most three of the week's best moments, best first, and no habit praised twice in a row.
function moments({ milestones, improved, best, comebacks, hardest }: WeekReview): string[] {
  return [
    milestones[0] ? highlightText(milestones[0].highlight) : '',
    improved ? improved.more === 'times' ? t("{0}, {1} more times than the week before", improved.title, improved.by)
      : t("{0}, {1} more than the week before", improved.title, amountText(improved.unit, improved.by)) : '',
    best && best.title !== improved?.title ? t("{0}, {1} of {2}", best.title, best.shown, best.due) : '',
    comebacks ? t(comebacks === 1 ? "You came back after a miss." : "You came back after a miss {0} times.", comebacks) : '',
    hardest ? t("{0}: you still did {1}.", dayText(hardest.day), hardest.titles.join(t(', '))) : '',
  ].filter(Boolean).slice(0, 3);
}

// The week's best moments, and one optional line about what shaped it.
export function WeekAchievements({ lead }: { lead: string }) {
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
  const lines = review ? moments(review) : [];
  return <section className="sheet-preview achievements" aria-label={t("Last seven days")}>
    <p className="achievement-lead"><SparkIcon />{lead}</p>
    {lines.map(line => <p key={line} className="achievement-note">{line}</p>)}
    {review && review.activeDays === 0 && <p className="achievement-note">{t("A quiet week. Nothing you built before it is lost.")}</p>}
    {review && <input className="week-note" aria-label={t("What shaped this week? (optional)")} maxLength={500} value={note} placeholder={t("What shaped this week? (optional)")}
      onBlur={() => void save()} onChange={event => { setNote(event.target.value); latest.current = { week: review.noteWeek, note: event.target.value }; }} />}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </section>;
}
