import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { request } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { APPLICATION_ID, MIGRATIONS, SCHEMA_VERSION } from '../src/database/schema.ts';
import { applyPendingImport, inspectDataFile } from '../src/database/data-file.ts';
import { toCsv } from '../src/database/export.ts';
import { localDay } from '../src/shared/calendar.ts';
import { createDataCare } from '../src/workspace/care.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { createTaskClient } from '../src/client/tasks.ts';
import { createProjectClient } from '../src/client/projects.ts';
import { createSelfClient } from '../src/client/self.ts';

async function folder(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-review-fixes-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return root;
}

test('import validation accepts every supported schema and refuses missing structure and broken links', async t => {
  const root = await folder(t), path = join(root, 'prior.db');
  const db = new DatabaseSync(path);
  try {
    for (const migration of MIGRATIONS) {
      db.exec(migration.sql);
      db.exec(`PRAGMA user_version=${migration.version}`);
      inspectDataFile(path);
    }
    db.exec('DROP TABLE ideal_life');
    assert.throws(() => inspectDataFile(path), /incomplete/);
  } finally { db.close(); }
  const broken = join(root, 'broken.db'), store = await openWorkspaceStore(broken);
  store.close();
  const foreign = new DatabaseSync(broken);
  try {
    foreign.exec("PRAGMA foreign_keys=OFF; INSERT INTO milestones(id,project_id,title,description,created_at) VALUES('stage','missing','A stage','','2026-11-02')");
  } finally { foreign.close(); }
  assert.throws(() => inspectDataFile(broken), /incomplete/);
});

test('data inspection reads each file and accepts an extra ordinary index without modifications', async t => {
  const root = await folder(t);
  const valid = join(root, 'valid.db'), incomplete = join(root, 'incomplete.db');
  for (const file of [valid, incomplete]) (await openWorkspaceStore(file)).close();
  const db = new DatabaseSync(valid);
  try { db.exec('CREATE INDEX additional_task_title ON tasks(title)'); }
  finally { db.close(); }
  const broken = new DatabaseSync(incomplete);
  try { broken.exec('DROP TABLE ideal_life'); }
  finally { broken.close(); }
  const checksum = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');
  const before = await checksum(valid);
  assert.equal(inspectDataFile(valid), SCHEMA_VERSION);
  assert.equal(inspectDataFile(valid), SCHEMA_VERSION);
  assert.throws(() => inspectDataFile(incomplete), { message: 'This file has incomplete NorthStar data.' });
  assert.equal(await checksum(valid), before);
});

test('an unexpected project folder error returns a general message and logs its cause', async () => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-review-fixes-'));
  const store = await openWorkspaceStore(join(root, 'tracker.db'));
  const project = store.projects.addProject({ title: 'Project with a folder' });
  store.close();
  const server = await startWorkspaceServer({ dataDirectory: root, profileDirectory: join(root, 'profile'), desktop: {
    async chooseProjectFolder() { throw new Error('Synthetic private filesystem detail'); },
  } });
  try {
    const result = await fetch(server.origin + '/api/projects/' + project.id + '/folder', {
      method: 'POST', headers: { Origin: server.origin, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(result.status, 500);
    assert.deepEqual(await result.json(), { error: 'Something went wrong. Try again, and restart NorthStar if it keeps happening.' });
    // The cause stays on this computer, in the profile's log, and never in the answer.
    let log = '';
    for (let attempt = 0; attempt < 50 && !log.includes('Synthetic'); attempt++) {
      log = await readFile(join(root, 'profile', 'logs', 'errors.log'), 'utf8').catch(() => '');
      if (!log.includes('Synthetic')) await new Promise(done => setTimeout(done, 20));
    }
    assert.match(log, /POST \/api\/projects\/[a-f0-9-]+\/folder\nError: Synthetic private filesystem detail/);
    const view = await fetch(server.origin + '/api/projects?projectId=' + project.id);
    assert.equal(view.status, 200);
    await view.json();
  } finally {
    await server.close();
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith('focusflow-review-fixes-'));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('invalid or altered imports never displace existing data at staging or startup', async t => {
  const root = await folder(t), data = join(root, 'profile'), path = join(data, 'tracker.db');
  const store = await openWorkspaceStore(path);
  store.someday.add({ title: 'Keep this' });
  const incoming = join(root, 'incoming.db');
  const other = await openWorkspaceStore(incoming);
  other.close();
  const care = createDataCare(store, { data, exports: join(root, 'exports') }, {
    openFile: async () => incoming,
    dataLocation: { defaultDirectory: data, choose: async () => null, save() {}, restart() { assert.fail('Invalid data must not restart.'); } },
  });
  try {
    const chosen = await care.chooseImport();
    const altered = new DatabaseSync(join(data, 'import-' + chosen!.confirmation + '.tmp'));
    altered.exec('DROP TABLE ideal_life'); altered.close();
    await assert.rejects(care.importData({ confirmation: chosen!.confirmation }), /Choose the file again/);
    assert.equal((await readdir(data)).includes('tracker.db.import'), false);
    assert.equal(store.someday.list()[0]?.title, 'Keep this');
  } finally { await care.close(); store.close(); }
  const before = await readFile(path), pending = join(data, 'tracker.db.import');
  const incomplete = new DatabaseSync(pending);
  incomplete.exec(`PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${SCHEMA_VERSION}`);
  incomplete.close();
  assert.throws(() => applyPendingImport(data), /incomplete/);
  assert.deepEqual(await readFile(path), before);
  assert.equal((await readdir(data)).includes('backups'), false);
  await writeFile(pending, 'not a database');
  assert.throws(() => applyPendingImport(data), /could not be opened/);
  assert.deepEqual(await readFile(path), before);
});

test('daily and quit backup failures remain visible after reopening care and clear only after success', async t => {
  const root = await folder(t), store = await openWorkspaceStore(join(root, 'tracker.db'));
  let fail = true;
  const paths = { data: root, exports: join(root, 'exports') };
  const care = createDataCare({ ...store, snapshot: async name => {
    if (fail) throw new Error('Simulated disk failure');
    return store.snapshot(name);
  } }, paths);
  try {
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
    care.schedule();
    t.mock.timers.tick(5000);
    await care.close();
    assert.match((await care.status()).folderError, /backup could not be saved/);
    await care.setPreferences({ backupMode: 'quit' });
    await care.close();
    const reopened = createDataCare(store, paths);
    assert.match((await reopened.status()).folderError, /backup could not be saved/);
    await care.clearFolder();
    assert.match((await care.status()).folderError, /backup could not be saved/, 'Clearing the extra folder does not hide a local failure.');
    fail = false;
    assert.equal((await care.backupNow()).folderError, '');
    assert.equal((await createDataCare(store, paths).status()).folderError, '');
  } finally { t.mock.timers.reset(); await care.setPreferences({ backupMode: 'daily' }); await care.close(); store.close(); }
});

for (const frequency of ['daily', 'weekly'] as const) test(`${frequency} goal bonuses follow the corrected amount without adding extra points`, async t => {
  const root = await folder(t);
  let now = new Date(2026, 10, 2, 9);
  const store = await openWorkspaceStore(join(root, 'tracker.db'), () => now);
  try {
    const habit = store.tasks.addRecurrence({ title: 'Read', plannedDate: localDay(now), frequency, weekdays: null, flexible: frequency === 'weekly', habit: true, mode: 'minutes',
      plan: { target: 10, rate: 100, ...(frequency === 'weekly' ? { timesPerWeek: 3 } : {}) } });
    const log = (minutes: number) => {
      const id = randomUUID(), task = store.tasks.view().due.find(item => item.recurrenceId === habit.id)!;
      return { id, ...store.personal.mutate('log', { id, subject: task.id, day: localDay(now), minutes }) };
    };
    // 10 minutes, the goal bonus of 2 points, and the first chain day adds a tenth of both.
    const first = log(10);
    assert.equal(first.award, 1320);
    store.personal.mutate('reverse', { id: randomUUID(), subject: first.id });
    assert.equal(store.personal.view().balance, 0);
    const second = log(10);
    assert.equal(second.award, 1320);
    store.personal.mutate('edit', { id: randomUUID(), subject: second.id, minutes: 1 });
    assert.equal(store.personal.view().balance, 110);
    // 9 more minutes and the goal bonus again; the chain bonus tops up to a tenth of 12 points.
    assert.equal(log(9).award, 1210);
    const entries = store.personal.view().entries;
    assert.equal(entries.filter(item => item.kind === 'earn' && item.bonus === 'goal' && !entries.some(reverse => reverse.kind === 'reverse' && reverse.reference === item.id)).length, 1);
    now = new Date(2026, 10, 3, 9);
    // A daily habit is on its second chain day. A weekly habit is still in its first week.
    const chain = frequency === 'daily' ? 2 : 1;
    assert.equal(log(10).award, 1200 + chain * 120, 'The next day can earn its own bonus.');
    const latest = store.personal.view().entries.find(entry => entry.kind === 'earn' && entry.bonus === 'goal' && entry.day === localDay(now))!;
    store.personal.mutate('reverse', { id: randomUUID(), subject: latest.id });
    assert.equal(store.personal.view().balance, 1320 + 1000 + chain * 100, 'Undoing the bonus still returns its points, and its share of the chain bonus.');
  } finally { store.close(); }
});

test('CSV keeps formula-like text inert and numeric corrections numeric', () => {
  const text = ['=1+1', '+SUM(A1)', '-cmd', '@SUM(A1)', ' \t=1+1', '\ttext', '\rtext', '\ntext'];
  for (const value of text) {
    const encoded = toCsv([{ value }], ['value']).split('\r\n').slice(1).join('\r\n');
    assert.ok(encoded.startsWith("'") || encoded.startsWith('"\''), value);
  }
  assert.equal(toCsv([{ value: -125 }, { value: 'Ordinary' }, { value: 'a,"b"' }], ['value']), '\ufeffvalue\r\n-125\r\nOrdinary\r\n"a,""b"""\r\n');
});

test('shared client requests keep endpoint, verb, body and error behavior', async () => {
  const sent: { path: string; init?: RequestInit | undefined }[] = [];
  const transport: typeof fetch = async (path, init) => {
    sent.push({ path: String(path), init });
    return new Response('{"error":"Keep this server error"}', { status: 409 });
  };
  await assert.rejects(createTaskClient(transport).resolve('task', 'completed'), /Keep this server error/);
  await assert.rejects(createProjectClient(transport).setResult('step', 'Kept text'), /Keep this server error/);
  await assert.rejects(createSelfClient(transport).read(), /Keep this server error/);
  assert.deepEqual(sent, [
    { path: '/api/tasks/task/resolve', init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"status":"completed"}' } },
    { path: '/api/project-tickets/step/result', init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"Kept text"}' } },
    { path: '/api/self', init: { cache: 'no-store' } },
  ]);
  const unreadable: typeof fetch = async () => new Response('invalid');
  await assert.rejects(createTaskClient(unreadable).read(), /Could not read local tasks/);
  await assert.rejects(createProjectClient(unreadable).read(), /Could not read your projects/);
});

test('overview compression preserves the complete response and honors an explicit gzip refusal', async t => {
  const root = await folder(t), store = await openWorkspaceStore(join(root, 'tracker.db'));
  for (let index = 0; index < 12; index++) store.projects.addProject({ title: 'Project ' + index, description: 'Context '.repeat(30) });
  store.close();
  const server = await startWorkspaceServer({ dataDirectory: root });
  const read = (encoding: string) => new Promise<{ bytes: Buffer; encoding: string | undefined }>((resolve, reject) => {
    const call = request(server.origin + '/api/project-actions', { headers: { 'Accept-Encoding': encoding } }, response => {
      const chunks: Buffer[] = [];
      response.on('data', chunk => chunks.push(Buffer.from(chunk)));
      response.on('end', () => resolve({ bytes: Buffer.concat(chunks), encoding: response.headers['content-encoding'] }));
      response.on('error', reject);
    });
    call.on('error', reject); call.end();
  });
  try {
    const plain = await read('identity'), compressed = await read('gzip'), refused = await read('gzip;q=0, *;q=1');
    assert.equal(compressed.encoding, 'gzip');
    assert.deepEqual(gunzipSync(compressed.bytes), plain.bytes);
    assert.equal(refused.encoding, undefined);
    assert.deepEqual(refused.bytes, plain.bytes);
    assert.ok(compressed.bytes.length < plain.bytes.length / 2);
  } finally { await server.close(); }
});
