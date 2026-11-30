import { exerciseSettings } from './settings-ui.ts';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { exerciseGitHubUI } from './github-ui.ts';
import { EDITED_PROJECT, exerciseProjectUI, openProject, waitForStep, workspace } from './project-ui.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import { completeManualProject, verifyCompletedManualProject } from './manual-project-ui.ts';

const root = await mkdtemp(join(tmpdir(), 'focusflow-project-browser-'));
const artifacts = resolve('artifacts', 'project-browser');
await mkdir(artifacts, { recursive: true });
let server = await startWorkspaceServer({ dataDirectory: join(root, 'data') });
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
let stage = 'launch-browser';
try {
  browser = await chromium.launch({ headless: true, chromiumSandbox: true, timeout: 30000 });
  let context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let page = await context.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor();
  stage = 'settings';
  await exerciseSettings(page);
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
