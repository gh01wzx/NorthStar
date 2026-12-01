import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { PublicationState } from '../src/shared/publication.ts';
import type { LinkedWorkState } from '../src/shared/linked-work.ts';

import { closeWindow, editStep, openProject, readProject } from './project-ui.ts';

/** Sends one step to a simulated repository. Nothing is sent before the text was shown and confirmed. */
export async function exercisePublicationUI(page: Page, name: string, title: string): Promise<void> {
  const view = await readProject(page, name), ticket = view.tickets.find(item => item.title === title)!, projectId = view.selectedProjectId!;
  const repository = { id: 7, fullName: 'sample/work', private: false };
  let state: PublicationState = { batch: null, busy: false, message: 'Nothing is on GitHub until you approve its full text here.' };
  let previews = 0, publications = 0;
  const pattern = '**/api/projects/*/publication**', github = '**/api/projects/*/github**';
  await page.route(github, route => route.fulfill({ json: { available: true, connected: true, account: 'simulated-account', clientId: 'Iv1.fixture',
    repository, preview: null, repositories: [repository], userCode: null, nextPollAt: 0, message: 'Simulated GitHub account for UI verification only.' } }));
  await page.route(pattern, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/preview')) {
      previews++; assert.deepEqual(route.request().postDataJSON(), { ticketId: ticket.id });
      state = { ...state, batch: { id: '11111111-1111-4111-8111-111111111111', projectId, repository, approvedAt: null, items: [{
        content: { ticketId: ticket.id, title: 'Publish <script>example</script>', description: 'Approved public description', acceptanceCriteria: 'Public steps', prerequisites: [], privatePrerequisites: 1 },
        stage: 'pending', issueNumber: null, message: '' }] } };
    }
    if (path.endsWith('/publish')) {
      publications++; assert.equal(route.request().postDataJSON().confirm, true);
      state = { ...state, batch: { ...state.batch!, approvedAt: '2026-11-08T00:00:00Z', items: state.batch!.items.map(item => ({ ...item, stage: 'published', issueNumber: 123 })) }, message: 'Approved coding Issues are linked. Nothing started.' };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) });
  });
  try {
    // Remount so the page reads the simulated connection.
    await page.getByRole('button', { name: 'All projects', exact: true }).click(); await openProject(page, name);
    const card = await editStep(page, title);
    await card.getByRole('button', { name: 'Send to GitHub', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Send to GitHub', exact: true });
    const preview = dialog.getByRole('region', { name: 'Publication preview', exact: true });
    await preview.getByRole('heading', { name: 'sample/work', exact: true }).waitFor();
    assert.equal(previews, 1); assert.equal(publications, 0);
    await preview.getByText('Public repository - anyone can read these Issues', { exact: true }).waitFor();
    await preview.getByText('Approved public description', { exact: false }).waitFor();
    assert.equal(await preview.locator('script').count(), 0);
    const approve = preview.getByRole('button', { name: 'Send to GitHub', exact: true });
    assert.equal(await approve.isDisabled(), true);
    await preview.getByRole('checkbox').check(); await approve.click();
    await preview.getByRole('link', { name: 'Open Issue #123', exact: true }).waitFor();
    assert.equal(publications, 1);
    await dialog.getByRole('button', { name: 'Close Send to GitHub', exact: true }).click();
    await closeWindow(page, 'Step');
  } finally { await page.unroute(pattern); await page.unroute(github); }
  await page.getByRole('button', { name: 'All projects', exact: true }).click(); await openProject(page, name);
}

export async function exerciseLinkedWorkUI(page: Page, name: string, title: string): Promise<void> {
  const original = await readProject(page, name), projectId = original.selectedProjectId!;
  const ticket = original.tickets.find(item => item.title === title)!;
  const local = { title: ticket.title, description: ticket.description, acceptanceCriteria: ticket.acceptanceCriteria };
  const repository = { id: 7, fullName: 'sample/work', private: false };
  const fakeView = { ...original, tickets: original.tickets.map(item => item.id === ticket.id ? { ...item, coding: { repository, issueNumber: 10 } } : item) };
  let state: LinkedWorkState = { ticketId: ticket.id, repository, issueNumber: 10, local, remote: null, pullNumber: null, pull: null,
    lastSuccess: null, error: '', token: 'a'.repeat(64), localChanged: false, remoteChanged: null, matches: false, remoteFields: null };
  let edits = 0;
  const viewPattern = '**/api/projects?projectId=' + projectId, syncPattern = '**/api/project-tickets/' + ticket.id + '/linked-work**';
  await page.route(viewPattern, route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fakeView) }));
  await page.route(syncPattern, route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/refresh')) state = { ...state, remote: { number: 10, title: '[10] ' + local.title,
      body: 'Public Issue text <script>escaped</script>', state: 'closed', updatedAt: '2026-11-08T00:00:00Z' },
      lastSuccess: '2026-11-08T00:00:00Z', remoteFields: local, remoteChanged: false, matches: true };
    if (path.endsWith('/edit')) {
      edits++; if (edits === 1) return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Simulated local requirements failure.' }) });
      const value = route.request().postDataJSON() as { fields: LinkedWorkState['local']; confirm: boolean };
      assert.equal(value.confirm, true); state = { ...state, local: value.fields, localChanged: true, matches: false, token: 'b'.repeat(64) };
    }
    if (path.endsWith('/accept-remote')) state = { ...state, local, localChanged: false, matches: true, token: 'c'.repeat(64) };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state) });
  });
  try {
    await page.getByRole('button', { name: 'All projects', exact: true }).click(); await openProject(page, name);
    const dialog = await editStep(page, title);
    await dialog.getByRole('button', { name: 'Compare linked work', exact: true }).click();
    const region = dialog.getByRole('region', { name: 'Linked work comparison', exact: true });
    await region.getByText('Last successful refresh: Never', { exact: true }).waitFor();
    await region.getByRole('button', { name: 'Refresh linked work', exact: true }).click();
    await region.getByRole('status').filter({ hasText: 'Local and GitHub fields match.' }).waitFor();
    assert.equal(await region.locator('script').count(), 0);
    await region.getByRole('button', { name: 'Edit local requirements', exact: true }).click();
    await region.getByLabel('Local title', { exact: true }).fill('A deliberate local proposal');
    await page.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), true);
    assert.equal(await dialog.getByRole('button', { name: 'Close Step', exact: true }).isDisabled(), true);
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Save local requirements', exact: true }).click();
    await region.getByRole('alert').filter({ hasText: 'Simulated local requirements failure.' }).waitFor();
    assert.equal(await region.getByLabel('Local title', { exact: true }).inputValue(), 'A deliberate local proposal');
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Save local requirements', exact: true }).click();
    await region.getByText('A deliberate local proposal', { exact: true }).waitFor();
    assert.equal(await region.getByRole('button', { name: 'Use GitHub fields locally', exact: true }).isDisabled(), true);
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Use GitHub fields locally', exact: true }).click();
    await region.getByRole('status').filter({ hasText: 'Local and GitHub fields match.' }).waitFor();
    await closeWindow(page, 'Step');
  } finally {
    await page.unroute(viewPattern); await page.unroute(syncPattern);
    await page.getByRole('button', { name: 'All projects', exact: true }).click(); await openProject(page, name);
  }
}
