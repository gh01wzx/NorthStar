import test from 'node:test';
import assert from 'node:assert/strict';
import { createDraftQueue } from '../public/projects/draft-queue.ts';

test('a failed draft is retried before a later edit and keeps the latest text last', async () => {
  const saved: string[] = [], errors: string[] = [];
  let offline = true;
  const drafts = createDraftQueue<string>(async operation => {
    try { saved.push(await operation()); return true; }
    catch (error) { errors.push(String(error)); return false; }
  }, () => true);
  await drafts.keep(async () => { if (offline) throw new Error('Offline'); return 'First text'; });
  assert.equal(drafts.hasPending(), true);
  await drafts.keep(async () => 'Newer text');
  assert.deepEqual(saved, []);
  assert.equal(errors.length, 2);
  offline = false;
  await drafts.flush();
  assert.deepEqual(saved, ['First text', 'Newer text']);
  assert.equal(drafts.hasPending(), false);
  await drafts.flush();
  assert.deepEqual(saved, ['First text', 'Newer text'], 'Successful drafts are not replayed.');
});

test('drafts never overlap a pending reply or an explicit write', async () => {
  let busy = true, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), events: string[] = [];
  const drafts = createDraftQueue<void>(async operation => { await operation(); return true; }, () => !busy);
  await drafts.keep(async () => { events.push('first started'); await held; events.push('first saved'); });
  assert.deepEqual([...events], []);
  busy = false;
  const first = drafts.flush();
  await Promise.resolve();
  const second = drafts.keep(async () => { events.push('second saved'); });
  assert.deepEqual([...events], ['first started']);
  release(); await first; await second;
  assert.deepEqual([...events], ['first started', 'first saved', 'second saved']);
  assert.equal(drafts.hasPending(), false);
});
