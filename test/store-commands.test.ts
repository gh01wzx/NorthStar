import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openWorkspaceStore } from '../src/workspace/store.ts';

test('a change replayed from another device keeps its own time in the project history', async () => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-command-time-'));
  const store = await openWorkspaceStore(join(root, 'tracker.db'));
  try {
    const project = store.projects.addProject({ title: 'Before', description: '' });
    const madeAt = '2026-11-30T08:15:00.000Z';
    store.atCommand('browser-change', Date.parse(madeAt), () => store.projects.editProject(project.id, { title: 'After', description: '' }));
    assert.equal(store.projects.trail(project.id).find(entry => entry.change === 'edit')?.at, madeAt);
    // A change made here afterwards keeps the database time.
    store.projects.editProject(project.id, { title: 'Later', description: '' });
    assert.notEqual(store.projects.trail(project.id).at(-1)?.at, madeAt);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
