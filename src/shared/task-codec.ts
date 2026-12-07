import { validDate } from './calendar.ts';
import { validWeekdays } from './weekdays.ts';
import { FOCUS_LIMIT, FREQUENCIES } from './tasks.ts';
import type { Frequency, HabitStep, RecurrenceRule, Task, TaskStatus, TaskTicket, TaskView } from './tasks.ts';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function frequency(value: unknown): value is Frequency {
  return FREQUENCIES.includes(value as Frequency);
}

function status(value: unknown): value is TaskStatus {
  return value === 'pending' || value === 'completed' || value === 'cancelled' || value === 'missed';
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function task(value: unknown): value is Task {
  if (!record(value)) return false;
  const validRecurrence = value.recurrenceId === null
    ? value.frequency === null
    : typeof value.recurrenceId === 'string' && frequency(value.frequency);
  return typeof value.id === 'string' && typeof value.title === 'string'
    && (value.category === undefined || value.category === 'task' || value.category === 'habit' && value.recurrenceId !== null)
    && (value.periodFrequency == null || frequency(value.periodFrequency))
    && validDate(value.plannedDate) && status(value.status) && timestamp(value.createdAt)
    && (value.status === 'pending' ? value.resolvedAt === null : timestamp(value.resolvedAt))
    && (value.status !== 'missed' || value.recurrenceId !== null) && validRecurrence;
}

function rule(value: unknown): value is RecurrenceRule {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && (value.category === undefined || value.category === 'task' || value.category === 'habit')
    && frequency(value.frequency) && validDate(value.startDate)
    && (value.weekdays === null || (value.frequency === 'weekly' && validWeekdays(value.weekdays)))
    && (value.nextDate === null || validDate(value.nextDate))
    && timestamp(value.createdAt) && (value.stoppedAt === null || timestamp(value.stoppedAt));
}

function step(value: unknown): value is HabitStep {
  return record(value) && typeof value.id === 'string' && typeof value.step === 'string' && typeof value.projectId === 'string' && typeof value.project === 'string'
    && typeof value.amount === 'number' && (value.target === null || typeof value.target === 'number');
}
export function isTaskTicket(value: unknown): value is TaskTicket {
  return record(value) && typeof value.id === 'string' && typeof value.projectId === 'string' && typeof value.project === 'string';
}

export function parseTask(value: unknown): Task {
  if (!task(value)) throw new Error('Invalid stored task.');
  return value;
}

export function parseRecurrenceRule(value: unknown): RecurrenceRule {
  if (!rule(value)) throw new Error('Invalid stored repeating task.');
  return value;
}

function ids(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= FOCUS_LIMIT && value.every(item => typeof item === 'string');
}

export function parseTaskView(value: unknown): TaskView {
  if (!record(value) || !validDate(value.today)
    || !Array.isArray(value.due) || !value.due.every(task)
    || !Array.isArray(value.upcoming) || !value.upcoming.every(task)
    || !Array.isArray(value.history) || !value.history.every(task)
    || !Array.isArray(value.recurrences) || !value.recurrences.every(rule)
    || !record(value.focus) || !ids(value.focus.today) || !ids(value.focus.tomorrow)
    || !record(value.tickets) || !Object.values(value.tickets).every(isTaskTicket) || !record(value.steps) || !Object.values(value.steps).every(step)
    || !record(value.notes) || !Object.values(value.notes).every(note => typeof note === 'string')) {
    throw new Error('Could not read local tasks. Restart NorthStar and try again.');
  }
  return { today: value.today, due: value.due, upcoming: value.upcoming,
    history: value.history, recurrences: value.recurrences, focus: { today: value.focus.today, tomorrow: value.focus.tomorrow },
    tickets: value.tickets as TaskView['tickets'], steps: value.steps as TaskView['steps'], notes: value.notes as TaskView['notes'] };
}
