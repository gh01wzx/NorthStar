import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright-core';
import { addDays, localDay } from '../src/shared/calendar.ts';
import type { InterfaceSettings } from '../src/shared/interface.ts';
import { translate } from '../src/shared/translate.ts';
import { startWorkspaceServer } from '../src/workspace/server.ts';
import { openWorkspaceStore } from '../src/workspace/store.ts';

const FULL = { width: 1120, height: 840 }, SMALL = { width: 800, height: 640 };

async function change(page: Page, value: Partial<InterfaceSettings>): Promise<void> {
  await page.evaluate(async value => {
    const current = await (await fetch('/api/interface')).json() as object;
    await fetch('/api/interface', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...current, ...value }) });
  }, value);
  await reload(page);
}
async function reload(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('.day-list > li').first().waitFor();
}
const dialog = (page: Page) => page.locator('dialog[open]');
async function closeDialog(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await dialog(page).waitFor({ state: 'hidden' });
}
// Waits for the opening animation, then compares the element with the window.
async function insideWindow(page: Page, selector: string, name: string): Promise<void> {
  await page.waitForTimeout(450);
  const box = await page.locator(selector).last().evaluate(element => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return { top, bottom, left, right, width: innerWidth, height: innerHeight };
  });
  assert.ok(box.top >= 0 && box.left >= 0 && box.bottom <= box.height + .5 && box.right <= box.width + .5, `${name} is outside the window: ${JSON.stringify(box)}`);
}

// Settings and the buttons of each window stay reachable without scrolling the page.
async function exerciseSizes(page: Page): Promise<void> {
  for (const size of ['standard', 'large'] as const) {
    await change(page, { size });
    for (const viewport of [FULL, SMALL]) {
      await page.setViewportSize(viewport);
      const at = `at ${size}, ${viewport.width} by ${viewport.height}`;
      await insideWindow(page, '#workspace-settings', 'Settings ' + at);
      await page.getByRole('button', { name: 'New habit', exact: true }).click();
      await insideWindow(page, 'dialog[open]', 'New habit ' + at);
      await insideWindow(page, 'dialog[open] .sheet-footer button', 'The button of New habit ' + at);
      await closeDialog(page);
      await page.locator('#workspace-settings').click();
      await insideWindow(page, 'dialog[open]', 'The Settings window ' + at);
      await closeDialog(page);
    }
  }
  await change(page, { size: 'standard' });
  await page.setViewportSize(FULL);
}

async function exercisePageTop(page: Page): Promise<void> {
  const nav = (name: string) => page.locator('nav .nav-item', { hasText: name }).first();
  for (const name of ['Later', 'Today']) {
    await page.evaluate(() => window.scrollTo(0, 900));
    assert.ok(await page.evaluate(() => window.scrollY) > 500, 'The page before ' + name + ' is long enough to scroll.');
    await nav(name).click();
    await page.getByRole('heading', { level: 1, name, exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.scrollY), 0, name + ' opens at its top.');
  }
}

// The finished card leaves the list at once, so the page never grows past its size before or after.
// The animation needs one empty style element. Any other inline style stays blocked.
async function exerciseFinish(page: Page): Promise<void> {
  const blocked: string[] = [];
  // Edge and Chrome also report a missing /favicon.ico there, which is not about styles.
  page.on('console', message => { if (/Content Security Policy/i.test(message.text())) blocked.push(message.text()); });
  const heights = page.evaluate(() => new Promise<number[]>(resolve => {
    const start = performance.now(), found: number[] = [];
    const look = () => {
      found.push(document.documentElement.scrollHeight);
      if (performance.now() - start < 1500) requestAnimationFrame(look); else resolve(found);
    };
    look();
  }));
  await page.locator('.day-card-end button', { hasText: /^Done$/ }).first().click();
  await page.getByText('Tasks completed today').waitFor();
  const seen = await heights, limit = Math.max(seen[0]!, seen.at(-1)!);
  assert.deepEqual(blocked, [], 'The page reports no blocked styles.');
  assert.ok(Math.max(...seen) <= limit + 2, `The page grew to ${Math.max(...seen)} while a task was finished; before ${seen[0]}, after ${seen.at(-1)}.`);
  const refused = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'body { outline: 1px solid red; }';
    document.head.append(style);
    const sheet = style.sheet;
    style.remove();
    return sheet === null;
  });
  assert.equal(refused, true, 'An inline style with content is still blocked.');
}

async function visibleAlert(page: Page): Promise<string> {
  const alert = dialog(page).getByRole('alert');
  await alert.waitFor();
  await page.waitForTimeout(100);
  const place = await alert.evaluate(element => {
    const box = element.getBoundingClientRect(), pane = element.closest('.dialog-body')!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, from: pane.top, to: pane.bottom };
  });
  assert.ok(place.top >= place.from && place.bottom <= place.to, 'The message is out of sight: ' + JSON.stringify(place));
  return alert.innerText();
}

// A save that fails says so where the owner is looking, and nothing looks saved that is not.
async function exerciseFailedSettings(page: Page): Promise<void> {
  const refuse = (url: string) => page.route(url, route => route.request().method() === 'POST'
    ? route.fulfill({ status: 500, json: { error: 'Could not save local data. Check disk space and try again.' } }) : route.fallback());
  await refuse('**/api/interface'); await refuse('**/api/care/**');
  try {
    await page.locator('#workspace-settings').click();
    const motion = dialog(page).getByLabel('Reduce motion', { exact: true });
    await motion.click();
    assert.match(await visibleAlert(page), /Could not save/);
    assert.equal(await motion.isChecked(), false, 'A setting that was not saved goes back.');
    await page.locator('#settings-tab-data').click();
    await dialog(page).getByRole('button', { name: 'Back up now', exact: true }).click();
    assert.match(await visibleAlert(page), /Could not save local data/);
    await page.locator('#settings-tab-reminders').click();
    assert.equal(await dialog(page).getByRole('alert').count(), 0, 'The message stays with the button it belongs to.');
    await closeDialog(page);
  } finally { await page.unroute('**/api/interface'); await page.unroute('**/api/care/**'); }
}

// Without an answer the page says what happened, once, in the chosen language, and Retry brings everything back.
async function exerciseNoAnswer(page: Page): Promise<void> {
  for (const language of ['en', 'zh-CN'] as const) {
    await change(page, { language });
    const lost = (url: URL) => ['/api/tasks', '/api/personal'].includes(url.pathname);
    await page.route(lost, route => route.abort());
    await page.reload({ waitUntil: 'domcontentloaded' });
    const alert = page.getByRole('alert');
    await alert.first().waitFor();
    await page.waitForTimeout(300);
    const texts = await alert.allInnerTexts();
    assert.equal(texts.length, 1, 'One message, not one for each part: ' + texts.join(' | '));
    assert.ok(texts[0]!.includes(translate(language, 'NorthStar did not answer. Try again, and restart NorthStar if it keeps happening.')), texts[0]);
    await page.unroute(lost);
    await alert.getByRole('button').click();
    await page.locator('.day-list > li').first().waitFor();
    await page.locator('.day-top').waitFor();
    assert.equal(await alert.count(), 0);
  }
  await change(page, { language: 'en' });
}

/** Window sizes, page changes, finishing a task and failures, with enough tasks to make the pages long. */
export async function exerciseInterface(browser: Browser, directory: string): Promise<void> {
  const store = await openWorkspaceStore(join(directory, 'tracker.db'));
  const today = localDay(new Date());
  for (let i = 1; i <= 24; i++) {
    store.tasks.add({ title: 'Open task ' + i, plannedDate: today });
    store.tasks.add({ title: 'Planned task ' + i, plannedDate: addDays(today, i) });
  }
  store.close();
  const server = await startWorkspaceServer({ dataDirectory: directory });
  const context = await browser.newContext({ viewport: FULL });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    await page.goto(server.origin, { waitUntil: 'domcontentloaded' });
    await page.locator('.day-list > li').first().waitFor();
    const failures: string[] = [];
    for (const [name, check] of Object.entries({ sizes: exerciseSizes, 'page top': exercisePageTop, 'finish a task': exerciseFinish, 'failed settings': exerciseFailedSettings, 'no answer': exerciseNoAnswer })) {
      try { await check(page); }
      catch (error) {
        failures.push(name + ': ' + (error instanceof Error ? error.message : String(error)));
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        await page.setViewportSize(FULL);
        await change(page, { size: 'standard', language: 'en', reducedMotion: false });
      }
    }
    assert.deepEqual(failures, []);
  } finally {
    await context.close();
    await server.close();
  }
}
