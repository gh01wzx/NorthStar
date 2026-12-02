import { GOAL_ACTIONS, quarterOf, quarterRange } from '../shared/goals.ts';
import type { GoalAction, GoalsView } from '../shared/goals.ts';
import { TaskInputError } from './validation.ts';
import type { createGoalRepository } from './goals-repository.ts';

export function createGoals(repository: ReturnType<typeof createGoalRepository>, nextId: () => string, clock: () => Date,
  today: (now: Date) => string) {
  function view(): GoalsView {
    const quarter = quarterOf(today(clock()));
    const links = repository.links();
    return { quarter, goals: repository.list().map(goal => {
      const { start, end } = quarterRange(goal.quarter);
      return { ...goal, links: links.filter(link => link.goalId === goal.id).map(link => ({ subject: link.subject, title: link.title, habit: link.habit })),
        done: repository.done(goal.id, start, end) };
    }) };
  }
  return {
    view,
    add(input: unknown) {
      const title = input && typeof input === 'object' ? (input as Record<string, unknown>).title : undefined;
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 200) throw new TaskInputError('Name the goal in 1 to 200 characters.');
      repository.insert({ id: nextId(), title: title.trim(), quarter: quarterOf(today(clock())), createdAt: clock().toISOString() });
      return view();
    },
    // done and drop close a goal; carry moves an earlier goal into this quarter.
    act(id: string, action: string) {
      const goal = repository.find(id);
      if (!goal || !GOAL_ACTIONS.includes(action as GoalAction)) throw new TaskInputError('Choose a current goal.');
      const now = clock(), quarter = quarterOf(today(now));
      repository.update(id, { status: action === 'done' ? 'done' : action === 'drop' ? 'dropped' : 'active',
        quarter: action === 'carry' ? quarter : goal.quarter, reviewedAt: now.toISOString() });
      return view();
    },
  };
}
export type Goals = ReturnType<typeof createGoals>;
