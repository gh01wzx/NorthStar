import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { dispatchWorkspace } from '../src/workspace/dispatch.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { defaultInterface } from '../src/shared/interface.ts';

test('settings saved before the dark theme keep their values, and follow the system', async t => {
  const root = await mkdtemp(join(tmpdir(), 'northstar-interface-')), path = join(root, 'tracker.db');
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  (await openWorkspaceStore(path)).close();
  const db = new DatabaseSync(path);
  db.prepare("INSERT INTO personal_preferences(key,value) VALUES('interface',?)").run(JSON.stringify({ language: 'zh-CN', start: 'projects', size: 'large' }));
  db.close();
  const store = await openWorkspaceStore(path);
  try {
    const earlier = { ...defaultInterface, language: 'zh-CN', start: 'projects', size: 'large' };
    assert.deepEqual(store.interfaceSettings(), { ...earlier, appearance: 'system' });
    const save = (value: unknown, shared = false) => dispatchWorkspace(store, 'POST', '/api/interface', value, shared)?.body;
    assert.deepEqual(save({ ...earlier, appearance: 'dark' }), { ...earlier, appearance: 'dark' });
    // A page of an earlier version does not know the appearance, and another device has its own.
    const { appearance: _appearance, ...older } = { ...earlier, size: 'standard' };
    assert.deepEqual(save(older), { ...older, appearance: 'dark' });
    assert.deepEqual(save({ ...older, language: 'en', appearance: 'light' }, true), { ...older, language: 'en', appearance: 'dark' });
    assert.throws(() => save({ ...earlier, appearance: 'sepia' }), /Invalid interface settings/);
  } finally { store.close(); }
});

test('the desktop hears the language when its page reads or saves it', async t => {
  const root = await mkdtemp(join(tmpdir(), 'northstar-language-')), heard: string[] = [];
  const server = await startWorkspaceServer({ dataDirectory: root, onLanguage: language => { heard.push(language); } });
  t.after(async () => { await server.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
  const call = async (body?: object) => (await fetch(server.origin + '/api/interface', body && { method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: server.origin }, body: JSON.stringify(body) })).status;
  assert.equal(await call(), 200);
  assert.equal(await call({ ...defaultInterface, language: 'zh-CN' }), 200);
  assert.equal(await call(), 200);
  assert.equal(await call({ ...defaultInterface, language: 'xx' }), 400);
  assert.deepEqual(heard, ['en', 'zh-CN', 'zh-CN']);
});
