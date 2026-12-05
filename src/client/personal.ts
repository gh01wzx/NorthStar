import { jsonOptions, requestJson } from './request.ts';
import type { PersonalView } from '../shared/personal.ts';
import { parseHabitHistory } from '../shared/history.ts';

export async function readHabitHistory() {
  const response = await fetch('/api/habits/history', { cache: 'no-store' });
  if (!response.ok) throw new Error('Could not read habit history.');
  return parseHabitHistory(await response.json());
}

export async function readPersonal(action?: string, input?: unknown): Promise<{ view: PersonalView; award: number }> {
  const payload = await requestJson(fetch, '/api/personal' + (action ? '/' + action : ''), jsonOptions(action ? input : undefined), 'Could not save Personal data.');
  if (!payload || typeof payload !== 'object') throw new Error('Could not read Personal data.');
  const result = payload as Record<string, unknown>;
  const view = (action ? result.view : result) as PersonalView | undefined;
  if (!view || typeof view.day !== 'string' || !Number.isSafeInteger(view.balance)
      || !Number.isSafeInteger(view.earned) || !Array.isArray(view.entries) || !Array.isArray(view.rules)
      || !Array.isArray(view.rewards) || !view.progress || !view.week || !Array.isArray(view.week.days) || !view.week.minutes
      || !view.week.points || !view.recent || !view.tracks || !view.votes || !view.preferences) throw new Error('Could not read Personal data.');
  return { view, award: action && typeof result.award === 'number' && Number.isSafeInteger(result.award) ? result.award : 0 };
}
