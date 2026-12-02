import { jsonOptions, requestJson } from './request.ts';
import { parseGoalsView } from '../shared/goals.ts';
import type { GoalAction } from '../shared/goals.ts';

async function request(path: string, body?: unknown) {
  const payload = await requestJson(fetch, '/api/goals' + path, jsonOptions(body, { cache: 'no-store' }), 'Could not reach the local service.', null);
  return parseGoalsView(payload);
}

export const readGoals = () => request('');
export const addGoal = (title: string) => request('', { title });
export const updateGoal = (id: string, action: GoalAction) => request('/' + encodeURIComponent(id) + '/' + action, {});
