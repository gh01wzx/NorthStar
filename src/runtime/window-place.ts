import { readFileSync } from 'node:fs';

export interface Area { x: number; y: number; width: number; height: number }
export interface WindowPlace extends Area { maximized: boolean }

export const DEFAULT_SIZE = { width: 1120, height: 840 };
export const SMALLEST_SIZE = { width: 800, height: 640 };
// The part of the window's top that must be on a screen, so the owner can still take hold of it.
const GRIP = { width: 160, height: 36 };
// Windows counts an invisible border of a few pixels in the size, so a snapped window is a little larger than its screen.
const BORDER = 16;

export function readPlace(path: string): WindowPlace | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<Record<keyof WindowPlace, unknown>>;
    const { x, y, width, height } = value;
    if (![x, y, width, height].every(part => Number.isSafeInteger(part)) || Number(width) < 1 || Number(height) < 1) return null;
    return { x: Number(x), y: Number(y), width: Number(width), height: Number(height), maximized: value.maximized === true };
  } catch { return null; }
}

const shared = (from: number, length: number, start: number, size: number) => Math.min(from + length, start + size) - Math.max(from, start);
const fit = (size: number, room: number, smallest: number) => Math.max(smallest, size > room + BORDER ? room : size);

/** Where the window opens. The first area belongs to the main screen. A place on a screen that is gone moves
    to the middle of the main one, and a window never opens larger than its screen. */
export function windowBounds(saved: Area | null, areas: Area[]): Area {
  const main = areas[0]!;
  const home = saved && areas.find(area => shared(saved.x, saved.width, area.x, area.width) >= GRIP.width
    && saved.y >= area.y - BORDER && saved.y + GRIP.height <= area.y + area.height);
  const area = home || main, wanted = saved ?? DEFAULT_SIZE;
  const width = fit(wanted.width, area.width, SMALLEST_SIZE.width), height = fit(wanted.height, area.height, SMALLEST_SIZE.height);
  if (home) return { x: saved.x, y: saved.y, width, height };
  return { x: Math.round(main.x + Math.max(0, main.width - width) / 2), y: Math.round(main.y + Math.max(0, main.height - height) / 2), width, height };
}
