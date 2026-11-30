import { parseAiFolder } from '../shared/ai-folder.ts';
import type { AiTexts } from '../shared/ai-folder.ts';
import type { DayReview, ExperimentKind, MonthReview, WeekReview, YearReview } from '../shared/insights.ts';

async function request(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch('/api/' + path, body === undefined ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const payload: unknown = await response.json().catch(() => null);
  const record = payload && typeof payload === 'object' ? payload as Record<string, unknown> : null;
  if (!response.ok) throw new Error(typeof record?.error === 'string' ? record.error : 'Could not reach the local service.');
  if (!record) throw new Error('Could not read this review.');
  return record;
}
function review<T>(value: Record<string, unknown>, ...lists: string[]): T {
  if (!lists.every(key => Array.isArray(value[key]))) throw new Error('Could not read this review.');
  return value as T;
}
export const readDay = async (day?: string) => review<DayReview>(await request('insights/day' + (day ? '/' + day : '')), 'items', 'highlights');
export const readWeek = async () => review<WeekReview>(await request('insights/week'), 'milestones');
export const readMonth = async (month: string) => review<MonthReview>(await request('insights/month/' + month), 'rows', 'outcomes');
export const readYear = async (year: number) => review<YearReview>(await request('insights/year/' + year), 'months', 'rows');
export const saveWeekNote = (week: string, note: string) => request('insights/note', { week, note });
export const startExperiment = (activity: string, kind: ExperimentKind, note: string) => request('insights/experiment', { activity, kind, note });
export const stopExperiment = (id: string) => request('insights/experiment/' + id + '/stop', {});

export const readAiFolder = async () => parseAiFolder(await request('ai-folder'));
export const chooseAiFolder = async () => parseAiFolder(await request('ai-folder/choose', {}));
export const clearAiFolder = async () => parseAiFolder(await request('ai-folder/clear', {}));
export const openAiFolder = async () => parseAiFolder(await request('ai-folder/open', {}));
export const hideAiTitles = async (hide: boolean) => parseAiFolder(await request('ai-folder/titles', { hide }));
export const writeAiFolder = async (texts: AiTexts) => parseAiFolder(await request('ai-folder/write', texts));
export const readAiReport = async (month: string) => review<MonthReview>(await request('ai-folder/report/' + month), 'rows', 'outcomes');
export async function readAnalysis(month: string): Promise<string | null> {
  const { text } = await request('ai-folder/analysis/' + month);
  return typeof text === 'string' ? text : null;
}
