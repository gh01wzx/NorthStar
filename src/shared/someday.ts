import { isTaskTicket } from './task-codec.ts';
import type { TaskTicket } from './tasks.ts';

// An idea without a date, waiting in the Someday list.
export interface SomedayItem {
  id: string;
  title: string;
  createdAt: string;
  // The step of a project it stands for.
  ticket?: TaskTicket;
}

export function parseSomedayItems(value: unknown): SomedayItem[] {
  if (!Array.isArray(value) || !value.every(item => item && typeof item === 'object'
    && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.createdAt === 'string' && (item.ticket === undefined || isTaskTicket(item.ticket)))) {
    throw new Error('Could not read your ideas for later.');
  }
  return value as SomedayItem[];
}
