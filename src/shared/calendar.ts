import { monthsBetween } from './tasks.ts';
import type { Frequency } from './tasks.ts';

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const zones = new WeakMap<Date, string>();
export function workspaceDate(date: Date, timeZone: string): Date {
  if (!timeZone) return date;
  const copy = new Date(date);
  zones.set(copy, timeZone);
  return copy;
}
export const calendarTimeZone = (date: Date) => zones.get(date) ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
export function calendarOffset(date: Date): number {
  const timeZone = zones.get(date);
  if (!timeZone) return date.getTimezoneOffset();
  const zone = new Intl.DateTimeFormat('en', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date)
    .find(part => part.type === 'timeZoneName')?.value;
  const offset = /^GMT([+-])(\d\d):(\d\d)$/.exec(zone ?? '');
  return offset ? (offset[1] === '+' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) : 0;
}

export function localDay(date: Date, timeZone = zones.get(date)): string {
  if (timeZone) {
    const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    const part = (type: string) => parts.find(value => value.type === type)!.value;
    return part('year').padStart(4, '0') + '-' + part('month') + '-' + part('day');
  }
  return `${date.getFullYear().toString().padStart(4, '0')}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;
}

// A day in words. Making the tool that writes it takes far longer than writing, and a long history writes
// thousands of days, so each tool is made once. Noon in UTC keeps the day the same in every time zone.
const writers = new Map<string, Intl.DateTimeFormat>();
export function writeDay(language: string, day: string, parts: Intl.DateTimeFormatOptions): string {
  const key = language + JSON.stringify(parts);
  let writer = writers.get(key);
  if (!writer) writers.set(key, writer = new Intl.DateTimeFormat(language, { ...parts, timeZone: 'UTC' }));
  return writer.format(new Date(day + 'T12:00:00Z'));
}

// Moves a date by whole months. In a month without the intended day, such as 31 or 29 February,
// the date falls on that month's last day. `day` keeps the intended day across shorter months.
export function addMonths(date: string, months: number, day = Number(date.slice(8, 10))): string | null {
  const [year, month] = date.split('-').map(Number) as [number, number];
  const index = year * 12 + month - 1 + months;
  const targetYear = Math.floor(index / 12), targetMonth = index % 12;
  if (targetYear > 9999) return null;
  const last = new Date(0);
  last.setUTCFullYear(targetYear, targetMonth + 1, 0);
  return `${targetYear.toString().padStart(4, '0')}-${(targetMonth + 1).toString().padStart(2, '0')}-${Math.min(day, last.getUTCDate()).toString().padStart(2, '0')}`;
}

// Date-only arithmetic deliberately avoids local DST hours and UTC instant slicing. Month-based
// schedules keep `day`, the day of month they started on.
export function nextOccurrence(date: string, frequency: Frequency, day?: number): string | null {
  const months = monthsBetween(frequency);
  if (months !== null) return addMonths(date, months, day);
  const result = new Date(date + 'T12:00:00Z');
  result.setUTCDate(result.getUTCDate() + (frequency === 'daily' ? 1 : 7));
  if (result.getUTCFullYear() > 9999) return null;
  return result.toISOString().slice(0, 10);
}

// Moves a date by whole days, for example the 14 days before today.
export function addDays(date: string, count: number): string {
  const result = new Date(date + 'T12:00:00Z');
  result.setUTCDate(result.getUTCDate() + count);
  return result.toISOString().slice(0, 10);
}

// Whole days from one date to a later one.
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000);
}
