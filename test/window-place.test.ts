import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readPlace, windowBounds } from '../src/runtime/window-place.ts';

const main = { x: 0, y: 0, width: 1707, height: 912 }, left = { x: -1920, y: 100, width: 1920, height: 1040 };

test('a first window opens in the middle, no larger than the screen', () => {
  assert.deepEqual(windowBounds(null, [main]), { x: 294, y: 36, width: 1120, height: 840 });
  assert.deepEqual(windowBounds(null, [{ x: 0, y: 0, width: 1280, height: 680 }]), { x: 80, y: 0, width: 1120, height: 680 });
  assert.deepEqual(windowBounds(null, [{ x: 0, y: 0, width: 700, height: 500 }]), { x: 0, y: 0, width: 800, height: 640 }, 'the smallest size wins');
});

test('a window comes back where it was, on any screen', () => {
  for (const place of [{ x: 40, y: 20, width: 900, height: 700 }, { x: -1800, y: 160, width: 1200, height: 900 },
    { x: -7, y: 0, width: 860, height: 919 }, { x: 1500, y: 300, width: 900, height: 700 }]) {
    assert.deepEqual(windowBounds(place, [main, left]), place);
  }
});

test('a window whose screen is gone moves to the middle of the main screen', () => {
  assert.deepEqual(windowBounds({ x: -1800, y: 160, width: 1200, height: 900 }, [main]), { x: 254, y: 6, width: 1200, height: 900 });
  // Its top is above the screen, below it, or beside it but for a sliver, so nobody could take hold of it.
  for (const place of [{ x: 100, y: -200 }, { x: 100, y: 900 }, { x: 1690, y: 100 }, { x: -880, y: 100 }]) {
    assert.deepEqual(windowBounds({ ...place, width: 900, height: 700 }, [main]), { x: 404, y: 106, width: 900, height: 700 });
  }
  assert.deepEqual(windowBounds({ x: 0, y: 0, width: 3000, height: 1600 }, [main]), { x: 0, y: 0, width: 1707, height: 912 });
});

test('a missing or damaged place opens the window as if it were new', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'northstar-place-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'window.json');
  assert.equal(readPlace(path), null);
  for (const text of ['', '{', 'null', '[]', '{"x":1,"y":2,"width":900}', '{"x":"1","y":2,"width":900,"height":700}', '{"x":1.5,"y":2,"width":900,"height":700}',
    '{"x":1,"y":2,"width":0,"height":700}']) {
    await writeFile(path, text);
    assert.equal(readPlace(path), null, text);
  }
  await writeFile(path, '{"x":-7,"y":2,"width":900,"height":700,"maximized":true,"more":1}');
  assert.deepEqual(readPlace(path), { x: -7, y: 2, width: 900, height: 700, maximized: true });
});
