import type { Task } from './tasks.ts';
import type { ActivityEntry } from './personal.ts';

// A long view of each habit: one mark per day over about half a year.
export type DayMark = 'rest' | 'missed' | 'low' | 'check' | 'maintain' | 'goal';
export interface HabitHistory {
  id: string;
  title: string;
  // Stopped schedules include graduated habits; they can start again.
  stoppedAt: string | null;
  days: Record<string, DayMark>;
}
export interface HabitHistoryView { from: string; to: string; habits: HabitHistory[] }
export const HISTORY_WEEKS = 26;

export type HistoryKind = 'tasks' | 'points';
export interface HistoryRange { from: string; to: string; after: string; id: string }
export const HISTORY_PAGE = 40;
export const historyRoute = /^\/api\/history\/(tasks|points)(?:\?([^#]{0,360}))?$/;
export interface HistoryPoint extends ActivityEntry { reversed: number; correction: number }
export interface HistoryRows { tasks: Task; points: HistoryPoint }
export interface HistoryPage<Kind extends HistoryKind> { rows: HistoryRows[Kind][]; next: string }

export function parseHabitHistory(value: unknown): HabitHistoryView {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  if (typeof record.from !== 'string' || typeof record.to !== 'string' || !Array.isArray(record.habits)) throw new Error('Could not read habit history.');
  return record as unknown as HabitHistoryView;
}
