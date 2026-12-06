import { calendarTimeZone, localDay } from '../shared/calendar.ts';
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
    return running ? { id: running.id, taskId: running.taskId, startedAt: running.startedAt } : null;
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
        if (day !== running.day) throw new TaskInputError('The host date changed. Cancel this timer and record the activity separately.');
        if (!task || task.status !== 'pending' || task.plannedDate > day) throw new TaskInputError('This task is no longer available today.');
        const rule = personal.view().rules.find(item => item.subject === (task.recurrenceId ?? task.id));
        if (rule?.mode === 'minutes') {
          const unit = rule.unit ?? 'minutes';
          personal.mutate('log', { id: running.id, day, subject: task.id, unit,
            minutes: unit === 'count' ? 1 : value.minutes, startedAt: new Date(running.startedAt).toISOString() });
        } else service.resolve(task.id, 'completed');
      }
      repository.clearTimer();
      return null;
    });
  }

  return { view, change };
}
