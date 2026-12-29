import { _electron as electron } from 'playwright-core';
import type { ElectronApplication, Page, Request } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, SCHEMA_VERSION, APPLICATION_ID } from '../src/database/schema.ts';
import { restoreSnapshot } from '../src/database/backup.ts';
import { localDay, nextOccurrence } from '../src/shared/calendar.ts';
import type { TaskView, Weekday } from '../src/shared/tasks.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import { EDITED_PROJECT, exerciseProjectUI, openProject, waitForStep, workspace } from './project-ui.ts';
import { exerciseWeekdayUI } from './weekday-ui.ts';
import { completeManualProject, verifyCompletedManualProject } from './manual-project-ui.ts';
import { addPersonalTask, fillTaskWindow, waitForPersonalReady } from './task-window-ui.ts';

const argument = process.argv[2];
assert.ok(argument, 'Provide the installed NorthStar executable.');
const executable = resolve(argument);
const recovery = process.argv.includes('--recovery');
const manualCompletion = process.argv.includes('--manual-completion');
const root = await mkdtemp(join(tmpdir(), 'focusflow-today-smoke-'));
const profile = join(root, 'product');
const data = join(profile, 'data');
const artifacts = resolve('artifacts', recovery ? 'product-recovery' : manualCompletion ? 'manual-project' : 'today');
await mkdir(artifacts, { recursive: true });
const environment: Record<string, string> = {};
for (const key of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'COMSPEC']) {
  const value = process.env[key];
  if (value) environment[key] = value;
}
environment.FOCUSFLOW_TEST_PROFILE = profile;
environment.FOCUSFLOW_SHUTDOWN_TRACE = '1';
let application: ElectronApplication | undefined;
let stage = 'prepare';
const mark = (name: string) => { stage = name; console.log(`SMOKE_STAGE: ${name}`); };

async function closeApp() {
  if (!application) return;
  const owned = application; application = undefined;
  const child = owned.process();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const exited = child.exitCode !== null ? Promise.resolve(child.exitCode) : new Promise<number | null>(resolveExit => child.once('exit', code => resolveExit(code)));
    // Close the real window as a user would. A driver acknowledgement is not
    // success: the owned native process must still exit with code zero below.
    const window = owned.windows()[0];
    if (window) void window.close().catch(() => console.log('DESKTOP_CLOSE_REQUEST_ENDED'));
    const code = await Promise.race([exited, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Owned desktop did not close within 15 seconds.')), 15_000);
    })]);
    assert.equal(code, 0, 'The desktop must exit gracefully.');
  } catch (error) {
    if (child.pid && child.exitCode === null) {
      if (process.platform === 'win32') {
        const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        killer.on('error', () => child.kill('SIGKILL'));
      } else child.kill('SIGKILL');
    }
    throw error;
  } finally { if (timer) clearTimeout(timer); }
}
// Reviews keeps past tasks in a line that opens, and remembers it.
async function openPast(page: Page) {
  const past = page.getByRole('button', { name: /^Past tasks/ });
  if (await past.getAttribute('aria-expanded') === 'false') await past.click();
}
async function launch() {
  application = await electron.launch({ executablePath: executable, env: environment, timeout: 30_000 });
  let lifecycleOutput = '';
  application.process().stdout?.on('data', (chunk: Buffer) => {
    lifecycleOutput += chunk.toString('utf8');
    const lines = lifecycleOutput.split(/\r?\n/);
    lifecycleOutput = lines.pop() ?? '';
    if (lifecycleOutput.length > 1024) lifecycleOutput = '';
    for (const line of lines) {
      if (/^FOCUSFLOW_LIFECYCLE:(before-quit|window-all-closed|will-quit|quit)$/.test(line)
        || /^FOCUSFLOW_SHUTDOWN:[a-z:-]+$/.test(line)) console.log(line);
    }
  });
  await application.evaluate(({ app }) => {
    app.on('before-quit', () => console.log('FOCUSFLOW_LIFECYCLE:before-quit'));
    app.on('window-all-closed', () => console.log('FOCUSFLOW_LIFECYCLE:window-all-closed'));
    app.on('will-quit', () => console.log('FOCUSFLOW_LIFECYCLE:will-quit'));
    app.on('quit', () => console.log('FOCUSFLOW_LIFECYCLE:quit'));
  });
  const page = await application.firstWindow({ timeout: 15_000 });
  page.setDefaultTimeout(10_000);
  await page.getByRole('heading', { name: 'Today', exact: true }).waitFor();
  await waitForPersonalReady(page);
  assert.deepEqual(await page.evaluate(() => ({ requireType: typeof (globalThis as Record<string, unknown>).require,
    processType: typeof (globalThis as Record<string, unknown>).process })), { requireType: 'undefined', processType: 'undefined' });
  // A test profile keeps what the browser part writes inside itself.
  assert.equal(await application.evaluate(({ app }) => app.getPath('userData')), join(profile, 'browser'));
  return page;
}

try {
  // A sentinel stands in for the separate spike profile; the product must never open it.
  const sentinel = join(root, 'phase0.db');
  const spike = new DatabaseSync(sentinel); spike.exec("CREATE TABLE probe_note(body); INSERT INTO probe_note VALUES('preserve spike');"); spike.close();
  const sentinelBytes = await readFile(sentinel);
  if (recovery) {
    await mkdir(data, { recursive: true });
    const db = new DatabaseSync(join(data, 'tracker.db'));
    for (const migration of MIGRATIONS.slice(0, 3)) db.exec(migration.sql);
    db.exec('PRAGMA user_version=3');
    db.prepare("INSERT INTO tasks VALUES('prior-product-task','Retained through product migration',?,'pending',?,NULL,NULL)")
      .run(localDay(new Date()), new Date().toISOString());
    db.prepare("INSERT INTO recurrence_rules VALUES('prior-rule','Retained repeating task','daily',?,?,?,NULL)")
      .run(localDay(new Date()), nextOccurrence(localDay(new Date()), 'daily'), new Date().toISOString());
    db.prepare("INSERT INTO tasks VALUES('prior-repeat','Retained repeating task',?,'pending',?,NULL,'prior-rule')")
      .run(localDay(new Date()), new Date().toISOString());
    db.close();
  }
  mark('launch-installed-product');
  let page = await launch();
  if (recovery) {
    await page.getByText('Retained through product migration', { exact: true }).waitFor();
    await page.getByText('Retained repeating task', { exact: true }).waitFor();
    mark('close-after-product-migration'); await closeApp();
    const db = new DatabaseSync(join(data, 'tracker.db'), { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, SCHEMA_VERSION);
      assert.equal(db.prepare('PRAGMA application_id').get()?.application_id, APPLICATION_ID);
    } finally { db.close(); }
    const snapshots = (await readdir(join(data, 'backups'))).filter(name => name.endsWith('.db'));
    assert.equal(snapshots.length, 1);
    const source = join(data, 'tracker.db'); const before = await readFile(source);
    const restored = join(root, 'recovered.db');
    await restoreSnapshot(join(data, 'backups', snapshots[0]!), restored);
    const reader = new DatabaseSync(restored, { readOnly: true });
    try {
      assert.equal(reader.prepare('PRAGMA user_version').get()?.user_version, 3);
      assert.equal(reader.prepare('SELECT title FROM tasks WHERE id=?').get('prior-product-task')?.title, 'Retained through product migration');
      assert.equal(reader.prepare('SELECT title FROM recurrence_rules').get()?.title, 'Retained repeating task');
    } finally { reader.close(); }
    assert.deepEqual(await readFile(source), before);
    mark('relaunch-after-migration'); page = await launch();
    await page.getByText('Retained through product migration', { exact: true }).waitFor();
    await page.screenshot({ path: join(artifacts, 'product-recovery.png'), fullPage: true });
  } else if (manualCompletion) {
    mark('complete-manual-project');
    const saved = await completeManualProject(page);
    await page.screenshot({ path: join(artifacts, 'completed-project.png'), fullPage: true });
    mark('restart-completed-manual-project'); await closeApp(); page = await launch();
    await verifyCompletedManualProject(page, saved);
  } else {
    await page.getByRole('heading', { name: "You're clear for today" }).waitFor();
    const today = (await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView).today;
    const shift = (days: number) => { const date = new Date(today + 'T12:00:00'); date.setDate(date.getDate() + days); return localDay(date); };
    async function add(title: string, date = today, frequency: 'none' | 'daily' | 'weekly' = 'none') {
      await addPersonalTask(page, title, { date, frequency,
        ...(frequency === 'weekly' ? { weekdays: [new Date(date + 'T12:00:00Z').getUTCDay() as Weekday] } : {}) });
      // Look in task titles: some titles, such as Weekly review, also name a button on the page.
      await page.locator('.task-title').getByText(title, { exact: true }).waitFor();
    }
    mark('save-failure-keeps-input');
    await page.route('**/api/tasks', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: 'Could not save local data. Check disk space and try again.' }) });
    });
    // A failed save keeps the window open with the typed title, and saving again succeeds.
    const failed = await fillTaskWindow(page, 'Review the first Today workflow');
    await failed.getByRole('button', { name: 'Add task', exact: true }).click();
    await failed.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
    assert.equal(await failed.getByLabel('Task title', { exact: true }).inputValue(), 'Review the first Today workflow');
    await page.unroute('**/api/tasks');
    await failed.getByRole('button', { name: 'Add task', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Task added.' }).waitFor();
    await page.getByText('Review the first Today workflow', { exact: true }).waitFor();
    await add('Finish a small task');
    mark('stale-read-cannot-undo-completion');
    const beforeCompletion = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    let releaseRead = () => {};
    let signalRead = (_request: Request) => {};
    const readStarted = new Promise<Request>(resolveRead => { signalRead = resolveRead; });
    const readReleased = new Promise<void>(resolveRead => { releaseRead = resolveRead; });
    // Only the read that began before the completion gets the old list. A later one is answered as usual.
    let held = false;
    await page.route('**/api/tasks', async route => {
      if (held || route.request().method() !== 'GET') return route.continue();
      held = true;
      signalRead(route.request());
      await readReleased;
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(beforeCompletion) });
    });
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const heldRead = await Promise.race([readStarted, new Promise<never>((_, reject) => {
        refreshTimer = setTimeout(() => reject(new Error('Refresh did not start.')), 10_000);
      })]);
      const staleResponse = page.waitForResponse(response => response.request() === heldRead);
      await page.getByRole('button', { name: 'Complete Finish a small task' }).click();
      await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
      releaseRead();
      await (await staleResponse).finished();
      await page.evaluate(() => new Promise<void>(resolveFrame => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()));
      }));
      assert.equal(await page.getByRole('button', { name: 'Complete Finish a small task' }).count(), 0);
    } finally {
      if (refreshTimer) clearTimeout(refreshTimer);
      releaseRead();
      await page.unroute('**/api/tasks');
    }
    await add('An optional task');
    // Cancel sits in the card's details.
    await page.getByRole('article', { name: 'An optional task', exact: true }).locator('.day-card-summary').click();
    await page.getByRole('button', { name: 'Cancel An optional task' }).click();
    await page.getByRole('status').filter({ hasText: 'Task cancelled.' }).waitFor();
    await add('Follow up on yesterday', shift(-1));
    await page.getByText('Overdue', { exact: true }).waitFor();
    await add('Plan tomorrow', shift(1));
    await page.getByRole('heading', { name: 'Later', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Personal views', exact: true }).getByRole('button', { name: /^.?Today/ }).click();
    // The page before stays until this one is ready.
    await page.getByRole('heading', { level: 1, name: 'Today', exact: true }).waitFor();
    assert.equal(await page.getByText('Plan tomorrow', { exact: true }).count(), 0);
    await page.screenshot({ path: join(artifacts, 'today.png'), fullPage: true });
    await add('\u4fdd\u7559\u539f\u6587 <img src=x onerror=alert(1)>');
    assert.equal(await page.locator('img').count(), 0);
    await page.getByRole('navigation', { name: 'Personal views', exact: true }).getByRole('button', { name: /Reviews/ }).click();
    await openPast(page);
    await page.locator('.task-title').getByText('Finish a small task', { exact: true }).waitFor();
    await page.locator('.task-title').getByText('An optional task', { exact: true }).waitFor();
    mark('repeating-task-controls');
    // Reviews only looks back, so new tasks are added from Today.
    await page.getByRole('navigation', { name: 'Personal views', exact: true }).getByRole('button', { name: /^.?Today/ }).click();
    // A repeating task records counts toward its target with Record; one count meets the default target.
    await add('Daily check-in', today, 'daily');
    await page.getByRole('button', { name: 'Record Daily check-in', exact: true }).click();
    await page.getByRole('group', { name: 'Record Daily check-in', exact: true }).getByRole('button', { name: '+1 count', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Logged 1 count for Daily check-in.' }).waitFor();
    await page.getByText('Done today · 1 count', { exact: true }).waitFor();
    await add('Weekly review', today, 'weekly');
    // Cancelling a repeating task skips only this occurrence. It sits in the card's details.
    await page.getByRole('article', { name: 'Weekly review', exact: true }).locator('.day-card-summary').click();
    await page.getByRole('article', { name: 'Weekly review', exact: true }).getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Task cancelled.' }).waitFor();
    await add('Daily unfinished', today, 'daily');
    await add('Future repeat', shift(1), 'weekly');
    // A repeating plan ends from its editor. Deleting it hides its open occurrence and keeps past records.
    await page.getByRole('navigation', { name: 'Personal views' }).getByRole('button', { name: /Later/ }).click();
    await page.getByRole('button', { name: 'Edit plan for Future repeat', exact: true }).click();
    await page.getByRole('button', { name: 'Delete plan', exact: true }).click();
    await page.getByRole('button', { name: 'Confirm deletion', exact: true }).click();
    await page.getByRole('button', { name: 'Edit plan for Future repeat', exact: true }).waitFor({ state: 'detached' });
    let repeatView = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    assert.equal(repeatView.recurrences.length, 3);
    assert.ok(![...repeatView.upcoming, ...repeatView.history].some(task => task.title === 'Future repeat'));
    mark('second-instance');
    await promisify(execFile)(executable, [], { env: environment, timeout: 20_000, windowsHide: true });
    mark('close-and-relaunch'); await closeApp(); page = await launch();
    await page.getByText('Review the first Today workflow', { exact: true }).waitFor();
    repeatView = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    // A repeating task that met its target stays on Today until its period ends.
    assert.equal(repeatView.due.length, 5); assert.equal(repeatView.upcoming.length, 1); assert.equal(repeatView.history.length, 3);
    // Seed the disposable profile as if its last run was in the previous period.
    // The installed app then reconciles using its real clock, with no product clock override.
    mark('seed-previous-periods'); await closeApp();
    const writer = new DatabaseSync(join(data, 'tracker.db'));
    try {
      writer.exec('BEGIN IMMEDIATE');
      for (const rule of repeatView.recurrences) {
        const previous = shift(rule.frequency === 'daily' ? -1 : -7);
        writer.prepare('UPDATE tasks SET planned_date=? WHERE recurrence_id=?').run(previous, rule.id);
        writer.prepare('UPDATE recurrence_rules SET start_date=?,next_date=? WHERE id=?').run(previous, today, rule.id);
      }
      writer.exec('COMMIT');
    } finally { writer.close(); }
    mark('installed-period-rollover'); page = await launch();
    for (const title of ['Daily check-in', 'Weekly review', 'Daily unfinished']) {
      await page.getByRole('button', { name: 'Record ' + title, exact: true }).waitFor();
    }
    const rolled = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    assert.equal(rolled.due.length, 6); assert.equal(rolled.upcoming.length, 1); assert.equal(rolled.history.length, 5);
    assert.ok(rolled.due.filter(task => task.recurrenceId).every(task => task.plannedDate === today));
    assert.equal(rolled.history.find(task => task.title === 'Daily unfinished')?.status, 'missed');
    assert.equal(rolled.history.find(task => task.title === 'Daily check-in')?.status, 'completed');
    assert.equal(rolled.history.find(task => task.title === 'Weekly review')?.status, 'cancelled');
    await page.getByRole('navigation', { name: 'Personal views', exact: true }).getByRole('button', { name: /Reviews/ }).click();
    await openPast(page);
    // Past tasks list what was done or cancelled; a missed repeat is only counted.
    await page.locator('.task-title').getByText('Daily check-in', { exact: true }).waitFor();
    assert.equal(await page.locator('.task-title').getByText('Daily unfinished', { exact: true }).count(), 0);
    await page.screenshot({ path: join(artifacts, 'recurrence-history.png'), fullPage: true });
    mark('repeat-rollover-restart'); await closeApp(); page = await launch();
    const reopened = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    assert.deepEqual(reopened, rolled);
    mark('manual-project-hierarchy');
    const projects = await exerciseProjectUI(page, join(artifacts, 'action-center.png'), join(artifacts, 'project-edit.png'));
    await page.screenshot({ path: join(artifacts, 'projects.png'), fullPage: true });
    mark('project-restart'); await closeApp(); page = await launch();
    const personalAfterProjects = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    // Projects adds to Personal only the task that was put into Today from a ticket, and the habit made for the project.
    const made = personalAfterProjects.recurrences.filter(rule => !rolled.recurrences.some(item => item.id === rule.id));
    assert.deepEqual(made.map(rule => rule.title), ['Work on the video']);
    assert.equal(Object.keys(personalAfterProjects.tickets).length, 1);
    const other = (task: TaskView['due'][number]) => task.recurrenceId !== made[0]!.id && !personalAfterProjects.tickets[task.id];
    assert.deepEqual({ ...personalAfterProjects, tickets: {}, due: personalAfterProjects.due.filter(other), history: personalAfterProjects.history.filter(other),
      recurrences: personalAfterProjects.recurrences.filter(rule => rule.id !== made[0]!.id) }, rolled);
    await workspace(page, 'Projects'); await openProject(page, EDITED_PROJECT);
    await waitForStep(page, 'Begin with the tower');
    assert.deepEqual(await page.evaluate(async () => (await fetch('/api/project-actions')).json()) as ProjectView[], projects);
    mark('weekly-weekday-selection');
    const selectedDays = await exerciseWeekdayUI(page, today);
    mark('weekday-selection-restart'); await closeApp(); page = await launch();
    const selectedAfterRestart = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
    assert.deepEqual(selectedAfterRestart, selectedDays);
  }
  mark('final-close'); await closeApp();
  assert.deepEqual(await readFile(join(root, 'phase0.db')), sentinelBytes);
  assert.ok(!resolve(profile).startsWith(dirname(executable)), 'Product data is outside installation output.');
  await writeFile(join(artifacts, 'report.json'), JSON.stringify({ status: 'verified', commit: process.env.GITHUB_SHA ?? 'unknown',
    scope: recovery ? 'Schema 3 Personal/repeating data migration and separate snapshot recovery.'
      : manualCompletion ? 'Take a project from its stages to the finish, step by step, and restart the installed app, without an AI app or GitHub.'
      : 'Installed Personal and manual projects, weekday selection/save-failure retention, recurrence rollover, restart and request guards.',
    productDataSeparate: true, spikeUnchanged: true, rendererNodeAccess: false }, null, 2));
  console.log('TODAY_SMOKE_VERIFIED');
} catch (error) {
  await writeFile(join(artifacts, 'failure.json'), JSON.stringify({ stage, message: error instanceof Error ? error.message : 'Smoke failed' }));
  throw error;
} finally {
  await closeApp();
  assert.equal(dirname(resolve(root)), resolve(tmpdir()));
  assert.ok(basename(root).startsWith('focusflow-today-smoke-'));
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
