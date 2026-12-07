import { calendarTimeZone, localDay, workspaceDate } from '../shared/calendar.ts';
import { TaskInputError } from '../tasks/validation.ts';
import type { createTimerRepository } from './timer-repository.ts';
import type { TaskTransaction } from '../tasks/service.ts';
import type { createTaskRepository } from '../tasks/repository.ts';
import type { createTaskService } from '../tasks/service.ts';
import type { createPersonalService } from '../tasks/personal-service.ts';

export function createWorkspaceTimer(repository: ReturnType<typeof createTimerRepository>, transaction: TaskTransaction,
  tasks: ReturnType<typeof createTaskRepository>, service: ReturnType<typeof createTaskService>, personal: ReturnType<typeof createPersonalService>,
  nextId: () => string) {
  const view = () => {
    const running = repository.timer();
    if (!running) return null;
    const task = tasks.findTask(running.taskId);
    return { id: running.id, taskId: running.taskId, startedAt: running.startedAt, ...(task ? { task } : {}) };
  };

  function change(action: string, input: unknown, local: boolean) {
    const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
    return transaction(now => {
      const running = repository.timer();
      if (action === 'start') {
        if (running) {
          if (running.taskId === value.taskId) return view();
          throw new TaskInputError('A timer is already running on this workspace.');
        }
        const task = typeof value.taskId === 'string' ? tasks.findTask(value.taskId) : undefined;
        const day = localDay(now);
        if (!task || task.status !== 'pending' || task.plannedDate > day) throw new TaskInputError('This task is no longer available today.');
        const saved = typeof value.previousStart === 'number' && Number.isSafeInteger(value.previousStart) ? new Date(value.previousStart) : now;
        const startedAt = local && saved.getTime() <= now.getTime() && localDay(saved, calendarTimeZone(now)) === day ? saved.getTime() : now.getTime();
        repository.putTimer({ id: nextId(), taskId: task.id, startedAt }, day);
        return view();
      }
      if (!running || running.id !== value.id) throw new TaskInputError('This timer has already ended. Refresh to see the latest activity.');
      if (action === 'stop') {
        const task = tasks.findTask(running.taskId);
        const day = localDay(now);
        if (!task || task.status === 'cancelled' || running.day > day) throw new TaskInputError('This task is no longer available today.');
        const started = workspaceDate(new Date(running.startedAt), calendarTimeZone(now));
        const rule = personal.ruleForTime(task, started);
        if (rule?.mode === 'minutes') {
          const unit = rule.unit ?? 'minutes';
          personal.recordTimer({ id: running.id, subject: task.id, unit,
            minutes: unit === 'count' ? 1 : value.minutes, startedAt: started.toISOString() }, running.day);
        } else if (task.status === 'pending' && running.day === day) service.resolve(task.id, 'completed');
        else if (task.status !== 'completed' && (task.status === 'pending' || task.status === 'missed')) {
          personal.completeTimer(task, started, rule);
          tasks.completeFromTimer(task.id, started.toISOString());
        } else if (task.status !== 'completed') throw new TaskInputError('This task is no longer available today.');
      }
      repository.clearTimer();
      return null;
    });
  }

  return { view, change };
}
