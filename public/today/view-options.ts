import type { Frequency, HabitStep, Task, TaskView } from '../../src/shared/tasks.ts';
import type { HabitPlan } from '../../src/shared/personal.ts';
import { occurrenceEnd } from '../../src/shared/weekdays.ts';
import { cueLine } from '../../src/shared/habits.ts';
import { writeDay } from '../../src/shared/calendar.ts';
import { t } from '../workspace/locale.ts';

// The cue in the chosen language. Chinese shows the moment as written, such as "after a shower".
export const afterCue = (cue: string) => t('After I {0}', cue);
export const cueText = (plan: Pick<HabitPlan, 'cue' | 'time' | 'place'> | undefined) => cueLine(plan, afterCue);
// "After I shower → open the book": the moment and the way in, as a habit card shows them.
export const startText = (plan: Pick<HabitPlan, 'cue' | 'starter'> | undefined) =>
  plan ? [plan.cue && afterCue(plan.cue), plan.starter].filter(Boolean).join(' → ') : '';
// Time and place, without the cue.
export const whenText = (plan: Pick<HabitPlan, 'time' | 'place'> | undefined) => plan ? [plan.time, plan.place].filter(Boolean).join(' · ') : '';

// How much a habit has carried a step so far.
export const habitAmount = ({ unit, amount, target }: Pick<HabitStep, 'unit' | 'amount' | 'target'>) =>
  t(unit === 'count' ? (target === null ? '{0} times' : '{0} of {1} times') : target === null ? '{0} min' : '{0} of {1} min', amount, target ?? 0);

// The project a card of Today belongs to, or the step it carries and how far that is.
export interface TaskStep { name: string; amount?: string; open(): void }

export type Tab = 'due' | 'upcoming' | 'history';
// Mirrors the server rule: a repeating occurrence can be reopened only during its period.
export function canReopen(task: Task, view: TaskView): boolean {
  if (task.status !== 'completed' && task.status !== 'cancelled') return false;
  if (!task.recurrenceId) return true;
  const rule = view.recurrences.find(item => item.id === task.recurrenceId);
  if (!rule) return false;
  const end = occurrenceEnd(task, rule);
  return end === null || end > view.today;
}
export const frequencyLabels: Record<Frequency, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' };
export const labels: Record<Tab, string> = { due: 'Today', upcoming: 'Later', history: 'Reviews' };
export const tabText: Record<Exclude<Tab, 'history'>, { emptyTitle: string; emptyDescription: string }> = {
  due: {
    emptyTitle: "You're clear for today",
    emptyDescription: 'Choose New task or New habit to plan your day.',
  },
  upcoming: {
    emptyTitle: 'Nothing waiting for later',
    emptyDescription: 'Keep ideas that are not urgent here, so Today stays clear.',
  },
};
export const dayIn = (day: string, parts: Intl.DateTimeFormatOptions) => writeDay(document.documentElement.lang, day, parts);
export const dateText = (day: string) => dayIn(day, { month: 'short', day: 'numeric', year: 'numeric' });
