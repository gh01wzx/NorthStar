import { localDay, nextOccurrence, validDate } from '../shared/calendar.ts';
import { firstSelectedDate, nextScheduledDate, occurrenceEnd, scheduleDay } from '../shared/weekdays.ts';
import { FOCUS_LIMIT, HABIT_FREQUENCIES, HISTORY_LIMIT, isHabit, rearranged } from '../shared/tasks.ts';
import type { RecurrenceRule, Task, TaskView } from '../shared/tasks.ts';
import type { TaskRepository } from './repository.ts';
import { noteText, recurrenceInput, taskInput, TaskInputError } from './validation.ts';
import { buildTaskView } from './view.ts';

export type TaskTransaction = <T>(operation: (now: Date) => T) => T;

export function createTaskService(repository: TaskRepository, transaction: TaskTransaction, nextId: () => string,
  onComplete: (task: Task, now: Date) => void = () => {},
  onCreate: (subject: string, repeating: boolean, input: unknown, now: Date) => void = () => {},
  onReopen: (task: Task, now: Date) => void = () => {},
  links: () => Pick<TaskView, 'tickets' | 'steps' | 'notes'> = () => ({ tickets: {}, steps: {}, notes: {} }),
  saveNote: (id: string, text: string, at: string) => void = () => {}) {
  const tomorrowOf = (today: string) => nextOccurrence(today, 'daily') ?? today;
  return {
    view: () => transaction(now => {
      const today = localDay(now);
      return buildTaskView(today, repository.listPendingTasks(), repository.order(), repository.listRecentHistory(HISTORY_LIMIT),
        repository.listActiveRules(), { today: repository.focus(today), tomorrow: repository.focus(tomorrowOf(today)) }, links());
    }),
    // Replace the focus for today or tomorrow. A new choice must be an open task due by that day, one-off or repeating;
    // tasks already in the list stay allowed after they are completed.
    setFocus: (input: unknown) => transaction(now => {
      const value = typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
      const today = localDay(now), tomorrow = tomorrowOf(today);
      const day = value.day === today ? today : value.day === tomorrow ? tomorrow : null;
      if (!day) throw new TaskInputError('Choose a focus for today or tomorrow.');
      const ids = value.taskIds;
      if (!Array.isArray(ids) || ids.length > FOCUS_LIMIT || new Set(ids).size !== ids.length || !ids.every(id => typeof id === 'string')) {
        throw new TaskInputError('Choose up to three different tasks.');
      }
      const kept = new Set(repository.focus(day));
      for (const id of ids as string[]) {
        const task = repository.findTask(id);
        if (!task || isHabit(task) || (!kept.has(id) && (task.status !== 'pending' || task.plannedDate > day))) {
          throw new TaskInputError('Choose open tasks that are due by that day.');
        }
      }
      repository.replaceFocus(day, ids as string[]);
    }),
    // One list of Today in its new order, by subject. The other lists keep theirs.
    setOrder: (input: unknown) => transaction(() => {
      const subjects = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).subjects : undefined;
      if (!Array.isArray(subjects) || subjects.length > 1000 || new Set(subjects).size !== subjects.length
        || !subjects.every(subject => typeof subject === 'string' && subject.length <= 100)) throw new TaskInputError('Could not read the new order.');
      repository.replaceOrder(rearranged(repository.order(), subjects as string[]));
    }),
    // Move an open one-off task to another date, for example during the evening close.
    reschedule: (id: string, input: unknown): Task | undefined => transaction(now => {
      const plannedDate = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).plannedDate : undefined;
      if (!validDate(plannedDate)) throw new TaskInputError('Choose a valid date.');
      if (plannedDate < localDay(now)) throw new TaskInputError('Choose today or a later date.');
      const task = repository.findTask(id);
      if (!task) return undefined;
      if (task.status !== 'pending' || task.recurrenceId !== null) throw new TaskInputError('Only an open one-off task can move to another date.');
      repository.rescheduleTask(id, plannedDate);
      return repository.findTask(id);
    }),
    // A note on a task, open or done. One that came from a step of a project shares the step's result.
    note: (id: string, input: unknown): Task | undefined => transaction(now => {
      const task = repository.findTask(id);
      if (task) saveNote(id, noteText(input), now.toISOString());
      return task;
    }),
    // afterAdd runs in the same transaction, for example to remove the Someday idea it came from.
    add: (input: unknown, afterAdd: (task: Task) => void = () => {}): Task => transaction(now => {
      const { title, plannedDate } = taskInput(input);
      const task: Task = {
        id: nextId(), title, plannedDate, status: 'pending',
        createdAt: now.toISOString(), resolvedAt: null, recurrenceId: null, frequency: null,
      };
      repository.insertTask(task);
      onCreate(task.id, false, input, now);
      const note = (input as { note?: unknown }).note;
      if (note !== undefined) saveNote(task.id, noteText({ text: note }), now.toISOString());
      afterAdd(task);
      return task;
    }),
    addRecurrence: (input: unknown): RecurrenceRule => transaction(now => {
      const { title, plannedDate, frequency, weekdays } = recurrenceInput(input, localDay(now));
      const value = input as Record<string, unknown>;
      // Clients predating categories treated every repeating schedule as a habit.
      const category = value.category ?? 'habit';
      if (category !== 'habit' && category !== 'task' || category === 'task' && value.habit === true) {
        throw new TaskInputError('Choose a valid activity category.');
      }
      if (category === 'habit' && !HABIT_FREQUENCIES.includes(frequency)) throw new TaskInputError('Habits repeat daily or weekly.');
      if (value.flexible === true) {
        const plan = value.plan && typeof value.plan === 'object' ? value.plan as Record<string, unknown> : {};
        const times = plan.timesPerWeek;
        if (category !== 'habit' || value.mode !== 'minutes' || weekdays !== null || typeof times !== 'number' || !Number.isInteger(times) || times < 1 || times > 7) {
          throw new TaskInputError('A flexible habit repeats weekly on any days, 1 to 7 days a week.');
        }
      }
      const firstDate = weekdays === null ? plannedDate : firstSelectedDate(plannedDate, weekdays);
      if (firstDate === null) throw new TaskInputError('No selected weekday remains in the supported date range.');
      const rule: RecurrenceRule = {
        id: nextId(), title, category, frequency, weekdays, startDate: plannedDate,
        nextDate: nextScheduledDate(firstDate, frequency, weekdays, scheduleDay({ startDate: plannedDate })), createdAt: now.toISOString(), stoppedAt: null,
      };
      repository.insertRule(rule);
      repository.insertTask({
        id: nextId(), title, plannedDate: firstDate, status: 'pending', createdAt: now.toISOString(),
        resolvedAt: null, recurrenceId: rule.id, frequency,
      });
      onCreate(rule.id, true, input, now);
      return rule;
    }),
    // A graduated or stopped schedule starts again today, or on its next chosen weekday.
    resumeRecurrence: (id: string): RecurrenceRule | undefined => transaction(now => {
      const rule = repository.findRule(id);
      if (!rule) return undefined;
      if (!rule.stoppedAt) return rule;
      const today = localDay(now);
      const next = rule.weekdays === null ? today : firstSelectedDate(today, rule.weekdays);
      if (next === null) throw new TaskInputError('No scheduled date remains in the supported range.');
      repository.resumeRule(id, next);
      return repository.findRule(id);
    }),
    stopRecurrence: (id: string): RecurrenceRule | undefined => transaction(now => {
      const rule = repository.findRule(id);
      if (!rule) return undefined;
      repository.stopRule(id, now.toISOString());
      repository.cancelFutureTasks(id, localDay(now), now.toISOString());
      return repository.findRule(id);
    }),
    resolve: (id: string, status: unknown): Task | undefined => transaction(now => {
      if (status !== 'completed' && status !== 'cancelled') throw new TaskInputError('Choose complete or cancel.');
      const task = repository.findTask(id);
      if (!task) return undefined;
      if (task.status !== 'pending' && task.status !== status) {
        throw new TaskInputError('This task is already resolved. Refresh to see its current period.');
      }
      if (task.status === 'pending' && status === 'completed') onComplete(task, now);
      repository.resolveTask(id, status, now.toISOString());
      return repository.findTask(id);
    }),
    // Undo a completion or cancellation. A repeating occurrence can return only while its
    // period is current, and a stopped schedule never brings back a future occurrence.
    reopen: (id: string): Task | undefined => transaction(now => {
      const task = repository.findTask(id);
      if (!task) return undefined;
      if (task.status === 'pending') return task;
      if (task.status === 'missed') throw new TaskInputError('A missed occurrence stays in History.');
      if (task.recurrenceId !== null) {
        const today = localDay(now);
        const rule = repository.findRule(task.recurrenceId);
        const end = rule ? occurrenceEnd(task, rule) : today;
        if (!rule || (end !== null && end <= today) || (rule.stoppedAt !== null && task.plannedDate > today)) {
          throw new TaskInputError('Only the current occurrence of a repeating task can be reopened.');
        }
      }
      if (task.status === 'completed') onReopen(task, now);
      repository.reopenResolvedTask(id);
      return repository.findTask(id);
    }),
  };
}
