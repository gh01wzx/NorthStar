import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BrowserWindow } from 'electron';
import { windowBounds, type Area, type WindowPlace } from '../runtime/window-place.ts';

const SAVE_DELAY_MS = 500;

/** Saves the place while the owner moves the window, and shows the window where they can reach it. `asked` is
    what the window was opened with. */
export function keepPlace(window: BrowserWindow, path: string, asked: Area, maximize: boolean, areas: () => Area[]) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // On a scaled screen Windows rounds a window up by a few pixels. A side the owner left alone is saved as it
  // was asked for, so the window does not grow each time it opens.
  const opened = window.getNormalBounds();
  const side = (now: Area, name: keyof Area) => now[name] === opened[name] ? asked[name] : now[name];
  let last = '';
  function save() {
    clearTimeout(timer);
    // Until the window was shown, it has nothing new to say.
    if (window.isDestroyed() || maximize || window.isMinimized()) return;
    const now = window.getNormalBounds();
    const text = JSON.stringify({ x: side(now, 'x'), y: side(now, 'y'), width: side(now, 'width'), height: side(now, 'height'),
      maximized: window.isMaximized() } satisfies WindowPlace);
    if (text === last) return;
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path + '.tmp', text + '\n');
      renameSync(path + '.tmp', path);
      last = text;
    } catch { /* The window opens at its earlier place next time. */ }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(save, SAVE_DELAY_MS); };
  window.on('resize', later);
  window.on('move', later);
  window.on('maximize', later);
  window.on('unmaximize', later);
  window.on('close', save);
  return {
    save,
    show() {
      if (window.isDestroyed()) return;
      if (window.isMinimized()) window.restore();
      // The screen it stood on may be gone since it was hidden.
      if (!window.isMaximized() && !window.isFullScreen()) {
        const now = window.getBounds(), next = windowBounds(now, areas());
        if (next.x !== now.x || next.y !== now.y || next.width !== now.width || next.height !== now.height) window.setBounds(next);
      }
      // Maximizing shows a hidden window, so it waits until the window should appear.
      if (maximize) { maximize = false; window.maximize(); }
      window.show();
      window.focus();
    },
  };
}
