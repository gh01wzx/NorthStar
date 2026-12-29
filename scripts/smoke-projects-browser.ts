import { exerciseSettings, exerciseSettingsKeyboard, exerciseSettingsReplies } from './settings-ui.ts';
import { exerciseInterface } from './interface-ui.ts';
import { chromium } from 'playwright-core';
import type { Browser } from 'playwright-core';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { exerciseGitHubUI } from './github-ui.ts';
import { EDITED_PROJECT, exerciseProjectUI, openProject, waitForStep, workspace } from './project-ui.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import { completeManualProject, verifyCompletedManualProject } from './manual-project-ui.ts';
import { offlineAssets } from '../src/shared/offline-assets.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';
import { createReplicaHost } from '../src/workspace/windows-replication.ts';
import { createBrowserSync } from '../src/workspace/browser-sync.ts';
import type { BrowserChange, BrowserSeed, BrowserSyncState } from '../src/shared/browser-workspace.ts';
import { localBrowserRequest } from '../public/workspace/browser-workspace.ts';

async function verifyOfflineAssets(origin: string) {
  // Keep this independent of the server table and fingerprint inputs.
  const contract = [
    ['/app.js', 'today/app.js', 'text/javascript; charset=utf-8'],
    ['/browser-workspace.js', 'today/browser-workspace.js', 'text/javascript; charset=utf-8'],
    ['/browser-sql.js', 'today/browser-sql.js', 'text/javascript; charset=utf-8'],
    ['/browser-sql.wasm', 'today/browser-sql.wasm', 'application/wasm'],
    ['/browser-shell.html', 'today/browser-shell.html', 'text/html; charset=utf-8'],
    ['/manifest.webmanifest', 'today/manifest.webmanifest', 'application/manifest+json'],
    ['/touch-icon.png', 'today/touch-icon.png', 'image/png'],
    ['/style.css', 'today/style.css', 'text/css; charset=utf-8'],
    ['/projects.css', 'projects/style.css', 'text/css; charset=utf-8'],
    ['/fonts/inter-latin.woff2', 'today/fonts/inter-latin-wght-normal.woff2', 'font/woff2'],
    ['/fonts/inter-latin-ext.woff2', 'today/fonts/inter-latin-ext-wght-normal.woff2', 'font/woff2'],
    ['/offline.html', 'today/offline.html', 'text/html; charset=utf-8'],
  ] as const;
  assert.deepEqual([...offlineAssets].sort(), contract.map(([url]) => url).sort());
  const hash = createHash('sha256');
  for (const [url, file, mime] of contract) {
    const expected = await readFile(new URL('../public/' + file, import.meta.url));
    const response = await fetch(origin + url);
    assert.equal(response.status, 200, url);
    assert.equal(response.headers.get('content-type'), mime, url);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), expected, url);
    hash.update(expected);
  }
  const worker = await fetch(origin + '/device-worker.js');
  assert.equal(worker.status, 200);
  assert.ok((await worker.text()).includes(hash.digest('hex')), 'The worker must name the cache for the served assets.');
}

async function verifyLateSaveReply() {
  type SaveRequest = { id: number; request: { change: BrowserChange } };
  const messages: SaveRequest[] = [];
  let expire: () => void = () => {};
  let worker: DeferredWorker | undefined;
  class DeferredWorker {
    onmessage?: (event: { data: object }) => void;
    constructor() { worker = this; }
    postMessage(message: SaveRequest) { messages.push(message); }
  }
  const originalTimer = globalThis.setTimeout;
  const immediateTimeout = ((callback: () => void, milliseconds?: number) => {
    assert.equal(milliseconds, 30_000);
    expire = callback;
    return originalTimer(() => {}, 30_000).unref();
  }) as typeof setTimeout;
  const replace = (key: string, value: unknown) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    return () => previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key);
  };
  const restore = [
    replace('Worker', DeferredWorker), replace('window', new EventTarget()),
    replace('document', { documentElement: { dataset: { remote: 'true', browserAddress: 'true' } } }),
    replace('setTimeout', immediateTimeout),
  ];
  const send = () => localBrowserRequest('/api/tasks', {
    method: 'POST', body: JSON.stringify({ title: 'Late reply fixture', plannedDate: '2026-11-02' }),
  })!;
  const success = (message: SaveRequest) =>
    worker?.onmessage?.({ data: { id: message.id, reply: { status: 201, body: {} } } });
  try {
    const original = send(), timedOut = assert.rejects(original, /This device took too long/);
    expire();
    await timedOut;
    success(messages[0]!);
    for (let index = 1; index < 3; index++) {
      const next = send();
      success(messages[index]!);
      assert.equal((await next).status, 201);
    }
    assert.equal(new Set(messages.map(message => message.request.change.id)).size, 3);
  } finally {
    for (const reset of restore.reverse()) reset();
  }
}

async function exerciseBrowserRecovery(browser: Browser, origin: string, fixture: string) {
  const at = Date.parse('2026-11-02T12:00:00Z');
  const clock = () => new Date(at);
  const mac = await openWorkspaceStore(join(fixture, 'tracker.db'), clock);
  const context = await browser.newContext();
  try {
    const authority = 'a'.repeat(64), host = createReplicaHost(mac, authority, 'UTC');
    const sync = createBrowserSync(mac, host, clock);
    const seed = (): BrowserSeed => ({ head: sync.head(), image: host.head().image, verifiedAt: at });
    const task = mac.tasks.add({ title: 'Browser recovery fixture', plannedDate: '2026-11-02' });
    const path = '/api/tasks/' + task.id + '/note';
    const change: BrowserChange = { id: randomUUID(), path, at, input: { text: 'Browser note', previous: '' }, guards: [] };
    const page = await context.newPage();
    // The blank same-origin page keeps the fixture isolated from app polling and the service worker.
    const blank = origin + '/worker-fixture';
    await page.route(blank, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Worker fixture</title>' }));
    await page.goto(blank);
    async function workerCall<Result>(request: object): Promise<Result> {
      return page.evaluate(message => new Promise((resolve, reject) => {
        const worker = new Worker('/browser-workspace.js');
        const timer = setTimeout(() => { worker.terminate(); reject(new Error('Workspace worker fixture timed out')); }, 15_000);
        worker.onmessage = event => {
          if (event.data.id !== 1) return;
          clearTimeout(timer);
          worker.terminate();
          if (event.data.error) reject(new Error(event.data.error));
          else resolve(event.data.reply);
        };
        worker.onerror = event => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
        worker.postMessage({ id: 1, request: message });
      }), request);
    }
    const install = (next: BrowserSeed, previous: string | null, held: BrowserSyncState['held'] = [], replace = false) =>
      workerCall<BrowserSyncState>({ kind: 'install', seed: next, previous, complete: [], held, replace });
    const first = seed();
    assert.equal((await install(first, null)).ready, true);
    assert.equal((await workerCall<{ status: number }>({ kind: 'save', change })).status, 200);
    const pending = await workerCall<{ entries: { change: BrowserChange }[] }>({ kind: 'pending' });
    assert.equal(pending.entries[0]?.change.id, change.id);
    mac.tasks.note(task.id, { text: 'Mac note' });
    const updated = seed();
    const conflict = sync.apply({ authority, version: updated.head.version, change: pending.entries[0]!.change }, 'fixture');
    assert.equal(conflict.status, 412);
    const failure = conflict.body as { error: string; current: string };
    const hold = { id: change.id, path, input: change.input, reason: failure.error, current: failure.current };
    assert.deepEqual((await install(updated, first.head.digest, [hold])).held, [hold]);
    const copy = await workerCall<{ journal: { entries: { change: BrowserChange; failure?: unknown }[] } }>({ kind: 'export' });
    assert.deepEqual(copy.journal.entries[0]?.failure, { reason: failure.error, current: 'Mac note' });
    assert.equal((await workerCall<BrowserSyncState>({ kind: 'resolve', id: change.id, take: 'mac' })).pending, 0);
    const restored = await workerCall<BrowserSyncState>({ kind: 'restore', copy });
    assert.equal(restored.pending, 1);
    assert.deepEqual(restored.held, []);
    assert.equal((await workerCall<BrowserSyncState>({ kind: 'restore', copy })).pending, 1);
    assert.equal((await workerCall<{ entries: { change: BrowserChange }[] }>({ kind: 'pending' })).entries[0]?.change.id, change.id);

    // Restore the held baseline for the archive check, independently of the import assertion.
    assert.deepEqual((await install(updated, updated.head.digest, [hold])).held, [hold]);
    const second = { ...updated, head: { ...updated.head, authority: 'b'.repeat(64) } };
    const archived = await install(second, updated.head.digest, [], true);
    const archive = archived.archives?.[0];
    assert.ok(archive);
    const archiveRequest = { kind: 'export-archived', id: archive.id };
    assert.deepEqual((await workerCall<typeof copy>({ ...archiveRequest, full: false })).journal.entries, copy.journal.entries);
    const database = join(fixture, 'archived-working-copy.db');
    await writeFile(database, await workerCall<Uint8Array>({ ...archiveRequest, full: true }));
    const saved = new DatabaseSync(database, { readOnly: true });
    try { assert.equal(saved.prepare('SELECT text FROM task_notes WHERE task_id=?').get(task.id)?.text, 'Mac note'); }
    finally { saved.close(); }

    const failingWorker = origin + '/worker-open-fixture.js';
    await page.route(failingWorker, route => route.fulfill({
      contentType: 'text/javascript',
      body: `const open = indexedDB.open.bind(indexedDB);
        let attempts = 0;
        indexedDB.open = (...args) => {
          if (++attempts > 1) return open(...args);
          const request = { error: new Error('Synthetic storage open failure') };
          setTimeout(() => request.onerror(), 0);
          return request;
        };
        self.addEventListener('unhandledrejection', event => event.preventDefault());
        self.addEventListener('message', event => {
          if (event.data.request.kind === 'open-count') self.postMessage({ id: event.data.id, reply: attempts });
        });
        importScripts('/browser-workspace.js');`,
    }));
    const failures = await page.evaluate(url => new Promise((resolve, reject) => {
      const worker = new Worker(url), responses: unknown[] = [];
      const timer = setTimeout(() => { worker.terminate(); reject(new Error('Storage-open fixture timed out')); }, 15_000);
      worker.onmessage = event => {
        const { id, reply, error } = event.data;
        if (id !== responses.length + 1) return;
        responses.push(error ?? reply);
        if (id === 3) { clearTimeout(timer); worker.terminate(); resolve(responses); }
        else worker.postMessage({ id: id + 1, request: { kind: id === 1 ? 'status' : 'open-count' } });
      };
      worker.onerror = event => { clearTimeout(timer); worker.terminate(); reject(new Error(event.message)); };
      worker.postMessage({ id: 1, request: { kind: 'status' } });
    }), failingWorker);
    assert.deepEqual(failures, ['Synthetic storage open failure', 'Synthetic storage open failure', 1]);
    assert.equal((await workerCall<BrowserSyncState>({ kind: 'status' })).authority, second.head.authority);
  } finally {
    await context.close();
    mac.close();
  }
}

const root = await mkdtemp(join(tmpdir(), 'focusflow-project-browser-'));
const artifacts = resolve('artifacts', 'project-browser');
await mkdir(artifacts, { recursive: true });
let server = await startWorkspaceServer({ dataDirectory: join(root, 'data') });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let stage = 'offline-assets';
try {
  await verifyOfflineAssets(server.origin);
  console.log('OFFLINE_ASSETS_VERIFIED');
  stage = 'browser-late-reply';
  await verifyLateSaveReply();
  console.log('BROWSER_LATE_REPLY_VERIFIED');
  stage = 'launch-browser';
  browser = await chromium.launch({ headless: true, chromiumSandbox: true, timeout: 30000 });
  stage = 'browser-recovery';
  await exerciseBrowserRecovery(browser, server.origin, join(root, 'browser-recovery'));
  stage = 'interface';
  await exerciseInterface(browser, join(root, 'interface'));
  console.log('INTERFACE_VERIFIED');
  stage = 'workspace-entry';
  let context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor();
  stage = 'settings';
  await exerciseSettings(page);
  stage = 'settings-keyboard';
  await exerciseSettingsKeyboard(page);
  stage = 'settings-reply-order';
  await exerciseSettingsReplies(page);
  stage = 'project-interactions';
  const saved = await exerciseProjectUI(page, join(artifacts, 'actions.png'), join(artifacts, 'ticket-edit.png'));
  stage = 'simulated-github-ui';
  await exerciseGitHubUI(page, EDITED_PROJECT, join(artifacts, 'github-connection-simulated.png'));
  await page.screenshot({ path: join(artifacts, 'project-cards.png'), fullPage: true });
  const readAll = () => page.evaluate(async () => (await fetch('/api/project-actions')).json()) as Promise<ProjectView[]>;
  assert.ok(saved.some(view => view.dependencies.length > 0));
  stage = 'restart-server-and-browser-context';
  await context.close();
  await server.close();
  server = await startWorkspaceServer({ dataDirectory: join(root, 'data') });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
  await workspace(page, 'Projects'); await openProject(page, EDITED_PROJECT);
  await waitForStep(page, 'Begin with the tower');
  assert.deepEqual(await readAll(), saved);
  await page.screenshot({ path: join(artifacts, 'after-restart.png'), fullPage: true });
  stage = 'complete-a-manual-project';
  await context.close(); await server.close();
  server = await startWorkspaceServer({ dataDirectory: join(root, 'manual-completion') });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
  const completed = await completeManualProject(page);
  stage = 'restart-completed-manual-project';
  await context.close(); await server.close();
  server = await startWorkspaceServer({ dataDirectory: join(root, 'manual-completion') });
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); page = await context.newPage(); page.setDefaultTimeout(10000);
  await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
  await verifyCompletedManualProject(page, completed);
  await writeFile(join(artifacts, 'report.json'), JSON.stringify({
    status: 'verified', commit: process.env.GITHUB_SHA ?? 'unknown',
    interface: 'Standard and large size in two window sizes, page changes, finishing a task, failed saves in Settings and a service that does not answer.',
    scope: 'Browser project UI: stages, steps, cutting, waiting, ideas, Today, settings and code, failed saves, and a restart of server and browser with disposable data.',
    ai: 'A note was prepared and an answer pasted; no AI app was opened and no model ran.',
    github: 'Simulated account/repository UI, explicit confirmation and late-read protection; no live provider requests.',
    limits: 'Does not verify Electron launch, native window close or Windows installation.',
    manualCompletion: 'Two stages and three steps to the finish, unchanged Personal data and exact restart persistence.',
  }, null, 2));
  console.log('PROJECT_BROWSER_VERIFIED');
} catch (error) {
  await writeFile(join(artifacts, 'failure.json'), JSON.stringify({ stage,
    message: error instanceof Error ? error.message : 'Project browser check failed' }, null, 2));
  throw error;
} finally {
  if (browser) await browser.close();
  await server.close();
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  assert.ok(basename(root).startsWith('focusflow-project-browser-'));
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
