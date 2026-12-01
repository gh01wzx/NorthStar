import { parseSomedayItems } from '../shared/someday.ts';
import type { SomedayItem } from '../shared/someday.ts';

async function send(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch('/api/someday' + path, body === undefined ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : undefined;
    throw new Error(typeof error === 'string' ? error : 'Could not reach the local service.');
  }
  return payload;
}
const request = async (path: string, body?: unknown) => parseSomedayItems(await send(path, body));

export const readSomeday = () => request('');
export const addSomeday = (title: string) => request('', { title });
export const scheduleSomeday = (id: string, plannedDate: string) => request('/' + encodeURIComponent(id) + '/schedule', { plannedDate });
export const removeSomeday = (id: string) => request('/' + encodeURIComponent(id) + '/remove', {});
export async function makeProject(id: string): Promise<{ projectId: string; items: SomedayItem[] }> {
  const value = await send('/' + encodeURIComponent(id) + '/project', {}) as { projectId?: unknown; items?: unknown } | null;
  if (typeof value?.projectId !== 'string') throw new Error('Could not make a project from this idea.');
  return { projectId: value.projectId, items: parseSomedayItems(value.items) };
}
