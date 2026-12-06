import { requestJson } from './request.ts';
import type { HistoryKind, HistoryPage } from '../shared/history.ts';

export async function readHistory<Kind extends HistoryKind>(kind: Kind, from: string, to: string, after = ''): Promise<HistoryPage<Kind>> {
  const fields = new URLSearchParams({ from, to, after });
  const value = await requestJson(fetch, '/api/history/' + kind + '?' + fields, { cache: 'no-store' }, 'Could not read older records.');
  if (!value || typeof value !== 'object' || !('rows' in value) || !Array.isArray(value.rows) || !('next' in value) || typeof value.next !== 'string') {
    throw new Error('Could not read older records.');
  }
  return value as HistoryPage<Kind>;
}
