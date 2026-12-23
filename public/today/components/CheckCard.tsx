import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { motion } from 'motion/react';
import { isHabit } from '../../../src/shared/tasks.ts';
import type { Task, TaskResolution } from '../../../src/shared/tasks.ts';
import { points } from '../../../src/shared/personal.ts';
import type { ScoringRule } from '../../../src/shared/personal.ts';
import type { HabitInsight } from '../../../src/shared/habits.ts';
import { dateText, frequencyLabels, startText, whenText } from '../view-options.ts';
import type { TaskStep } from '../view-options.ts';
import { spring } from './Animated.tsx';
import { HabitTrack, VoteCount } from './HabitCard.tsx';
import { CheckIcon, CloseIcon, MoonIcon, PencilIcon } from './Icons.tsx';
import { DayCard, WayIn } from './DayCard.tsx';
import type { Star } from './DayCard.tsx';

// A habit or task of Today that is done or not, with nothing to count. Its ring closes with one click.
export function CheckCard({ task, today, busy, rule, insight, star, votes, link, note, onResolve, onEdit }: {
  task: Task; today: string; busy: boolean; rule?: ScoringRule | undefined; insight?: HabitInsight | undefined; star?: Star | undefined;
  // Votes cast so far for the identity in this habit's plan.
  votes: number; link?: TaskStep | undefined; note?: string | undefined;
  onResolve(status: TaskResolution): Promise<boolean>; onEdit?: ((task: Task) => void) | undefined;
}) {
  // The ring closes at once; it opens again only if saving fails.
  const [checking, setChecking] = useState(false);
  const habit = isHabit(task), late = !task.frequency && task.plannedDate < today;
  const start = startText(rule), where = whenText(rule);
  async function check() {
    setChecking(true);
    if (!await onResolve('completed')) setChecking(false);
  }
  return <DayCard task={task} busy={busy || checking} className={`check-card ${habit ? 'habit' : ''} ${checking ? 'checking' : ''}`} star={star} link={link}
    earns={rule?.mode === 'complete' && rule.rate > 0 ? { text: '+' + points(rule.rate), title: t("Points when done") } : undefined}
    ring={<label className={`step-ring check-ring ${checking ? 'done' : ''}`}>
      <input type="checkbox" aria-label={t(habit ? 'Check in {0}' : 'Complete {0}', task.title)} checked={checking} disabled={busy || checking} onChange={() => void check()} />
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle className="track" cx="24" cy="24" r="20" />
        <motion.circle className="fill" cx="24" cy="24" r="20" initial={false} animate={{ pathLength: checking ? 1 : 0, opacity: checking ? 1 : 0 }} transition={spring} />
      </svg>
      <span className="ring-check" aria-hidden="true"><CheckIcon /></span>
    </label>}
    action={<button type="button" className="secondary-button" disabled={busy || checking} aria-label={t(habit ? 'Check in {0}' : 'Complete {0}', task.title)}
      onClick={() => void check()}>{t("Done")}</button>}
    details={<>
      {!late && <p className="tier-line">{(task.frequency ? t(frequencyLabels[task.frequency]) + ' · ' : '') + dateText(task.plannedDate)}</p>}
      {where && <p className="cue">{where}</p>}
      {rule?.identity && <p className="identity">{rule.identity}<VoteCount votes={votes} /></p>}
      {insight && <HabitTrack insight={insight} />}
      <div className="actions">
        {/* Skipping a repeating occurrence is a planned rest day; it never breaks the habit chain. */}
        <button type="button" className="secondary-button" disabled={busy || checking} aria-label={t(habit ? "Rest today {0}" : "Cancel {0}", task.title)}
          onClick={() => void onResolve('cancelled')}>{habit ? <MoonIcon /> : <CloseIcon />}{t(habit ? 'Rest today' : 'Cancel')}</button>
        {onEdit && <button type="button" className="secondary-button" disabled={busy} aria-label={t("Edit plan for {0}", task.title)} onClick={() => onEdit(task)}>
          <PencilIcon />{t("Edit plan")}</button>}
      </div>
    </>}>
    {late && <span className="step-line"><span className="overdue">{t("Overdue")}</span> · {dateText(task.plannedDate)}</span>}
    {start && <span className="step-line"><WayIn text={start} /></span>}
    {note && <span className="day-card-note">{note}</span>}
  </DayCard>;
}
