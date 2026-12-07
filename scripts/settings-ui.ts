import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { defaultInterface, isInterface } from '../src/shared/interface.ts';
import { translate } from '../src/shared/translate.ts';

export async function exerciseSettings(page: Page): Promise<void> {
  const entry = page.getByRole('button', { name: 'Settings', exact: true });
  await entry.click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByLabel('Language', { exact: true }).waitFor();
  await dialog.getByLabel('Startup workspace', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Close Settings', exact: true }).click();
  assert.equal(await entry.evaluate(element => element === document.activeElement), true);
}

export async function exerciseSettingsKeyboard(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  assert.ok(viewport);
  const entry = page.locator('#workspace-settings');
  const dialog = page.getByRole('dialog');
  const closeByKeyboard = async () => {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await entry.evaluate(element => element === document.activeElement), true);
  };
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await entry.press('Enter');
    const general = dialog.getByRole('tab', { name: 'General' });
    await general.press('ArrowUp');
    const last = dialog.getByRole('tab', { name: 'Data', exact: true });
    assert.equal(await last.getAttribute('aria-selected'), 'true');
    assert.equal(await last.evaluate(element => element === document.activeElement), true);
    assert.equal(await dialog.getByRole('tabpanel').getAttribute('aria-labelledby'), 'settings-tab-data');
    await last.press('ArrowDown');
    assert.equal(await general.getAttribute('aria-selected'), 'true');
    assert.equal(await general.evaluate(element => element === document.activeElement), true);
    for (const key of ['Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
    }
    const language = dialog.locator('#settings-language'), size = dialog.locator('#settings-size');
    await language.selectOption('zh-CN');
    await page.waitForFunction(() => document.documentElement.lang === 'zh-CN');
    assert.equal(await dialog.getByRole('heading', { name: translate('zh-CN', 'Settings'), exact: true }).count(), 1);
    await size.selectOption('large');
    await page.waitForFunction(() => document.documentElement.dataset.size === 'large');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await size.selectOption('standard');
    await page.waitForFunction(() => document.documentElement.dataset.size === 'standard');
    await language.selectOption('en');
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await closeByKeyboard();
  } finally {
    await page.setViewportSize(viewport);
  }
}

export async function exerciseSettingsReplies(page: Page): Promise<void> {
  const entry = page.locator('#workspace-settings');
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  let releaseFirst: () => void = () => {};
  const firstReply = new Promise<void>(resolve => { releaseFirst = resolve; });
  const endpoint = '**/api/interface';
  const snapshots: unknown[] = [];
  await page.route(endpoint, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const snapshot: unknown = request.postDataJSON();
    assert.ok(isInterface(snapshot));
    snapshots.push(snapshot);
    if (snapshots.length === 1) await firstReply;
    await route.fulfill({ json: snapshot });
  });
  try {
    await entry.click();
    const size = settings.locator('#settings-size');
    const firstRequest = page.waitForRequest(request => request.url().endsWith('/api/interface') && request.method() === 'POST');
    await size.selectOption('large');
    await firstRequest;
    const secondReply = page.waitForResponse(response => {
      if (!response.url().endsWith('/api/interface') || response.request().method() !== 'POST') return false;
      const value: unknown = response.request().postDataJSON();
      return isInterface(value) && value.size === 'standard';
    });
    await size.selectOption('standard');
    const lastResponse = await secondReply;
    assert.equal(lastResponse.status(), 200);
    releaseFirst();
    await page.waitForFunction(() => document.documentElement.dataset.size === 'large');
    assert.deepEqual(snapshots, [{ ...defaultInterface, size: 'large' }, defaultInterface]);
    await page.keyboard.press('Escape');
    await entry.click();
    assert.equal(await size.inputValue(), 'large');
  } finally {
    releaseFirst();
    await page.unroute(endpoint);
  }
  const reset = page.waitForResponse(response => response.url().endsWith('/api/interface') && response.request().method() === 'POST');
  await settings.locator('#settings-size').selectOption('standard');
  assert.equal((await reset).status(), 200);
  await page.waitForFunction(() => document.documentElement.dataset.size === 'standard');
  await page.keyboard.press('Escape');
  await settings.waitFor({ state: 'hidden' });
}
