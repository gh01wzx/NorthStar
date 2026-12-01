import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export async function exerciseSettings(page: Page): Promise<void> {
  const entry = page.getByRole('button', { name: 'Settings', exact: true });
  await entry.click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByLabel('Language', { exact: true }).waitFor();
  await dialog.getByLabel('Startup workspace', { exact: true }).waitFor();
  await dialog.getByRole('button', { name: 'Close Settings', exact: true }).click();
  assert.equal(await entry.evaluate(element => element === document.activeElement), true);
}
