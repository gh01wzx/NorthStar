import { subjectOf } from '../shared/tasks.ts';
import type { RecurrenceRule, Task, TaskView } from '../shared/tasks.ts';

// order: the subjects in the order the owner dragged them into. What is new comes after them.
export function buildTaskView(today: string, pending: Task[], order: string[], history: Task[], recurrences: RecurrenceRule[],
  focus: TaskView['focus'], links: Pick<TaskView, 'tickets' | 'steps' | 'notes'>): TaskView {
  const places = new Map(order.map((subject, index) => [subject, index]));
  const place = (task: Task) => places.get(subjectOf(task)) ?? places.size;
  return {
    today,
    due: pending.filter(task => task.plannedDate <= today).sort((a, b) => place(a) - place(b)),
    upcoming: pending.filter(task => task.plannedDate > today),
    history: [...history].sort((a, b) =>
      (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? '')
      || b.plannedDate.localeCompare(a.plannedDate) || b.id.localeCompare(a.id)),
    recurrences,
    focus,
    ...links,
  };
}
