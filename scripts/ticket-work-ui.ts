import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { PublicationState } from '../src/shared/publication.ts';
import type { LinkedWorkState } from '../src/shared/linked-work.ts';
import type { ProjectView } from '../src/shared/projects.ts';

import { closeTicket, openTicket } from './project-edit-ui.ts';
import type { TaskView } from '../src/shared/tasks.ts';

const projectView = (page: Page, id: string) => page.evaluate(async id => (await fetch('/api/projects?projectId=' + id)).json(), id) as Promise<ProjectView>;

/** Splits the open project from a pasted answer. No AI app is ever opened: the route that would is answered here. */
export async function exerciseSplitUI(page: Page): Promise<void> {
  const entry = page.locator('.project-tools').getByRole('button', { name: 'Split into small tickets', exact: true });
  const projectId = (await entry.getAttribute('id'))!.slice('split-'.length);
  const before = await projectView(page, projectId), title = before.projects.find(item => item.id === projectId)!.title;
  const pattern = '**/api/notes/*/*/open';
  let opened = 0;
  await page.route(pattern, route => { opened++; return route.fulfill({ json: { opened: false } }); });
  // The clipboard of the person at this computer stays as it is.
  await page.route('**/api/notes/copy', route => route.fulfill({ json: { copied: true } }));
  try {
    await entry.click();
    const dialog = page.getByRole('dialog', { name: 'Split: ' + title, exact: true });
    await dialog.getByRole('textbox', { name: 'What do you want to get done? (optional)', exact: true }).fill('Finish before spring');
    await dialog.getByRole('button', { name: 'Open Claude', exact: true }).click();
    await dialog.getByRole('status').filter({ hasText: 'Claude could not be opened on this computer.' }).waitFor();
    await dialog.getByRole('status').filter({ hasText: 'Waiting for the answer.' }).waitFor();
    assert.equal(opened, 1);
    await dialog.getByText('What the note says', { exact: true }).click();
    await dialog.getByText('Finish before spring', { exact: false }).last().waitFor();
    const paste = dialog.getByRole('textbox', { name: 'Or paste the answer here', exact: true });
    await paste.fill('Nothing to see here.');
    await dialog.getByRole('button', { name: 'Read this answer', exact: true }).click();
    await dialog.getByRole('status').filter({ hasText: 'No ticket was found in this text.' }).waitFor();
    await paste.fill('Here you are:\n\n```json\n' + JSON.stringify({ tickets: [
      { title: 'Choose a <b>date</b>', done: 'The date is in the calendar.' }, { title: 'Not this one' }, { title: 'Tell everyone', after: [1] }] }) + '\n```');
    await dialog.getByRole('button', { name: 'Read this answer', exact: true }).click();
    assert.equal(await dialog.locator('b').count(), 0);
    await dialog.getByRole('checkbox', { name: 'Add ticket 2', exact: true }).uncheck();
    await dialog.getByLabel('Title of ticket 3', { exact: true }).fill('Tell everyone the date');
    assert.deepEqual((await projectView(page, projectId)).tickets, before.tickets, 'Nothing is added before the choice.');
    await dialog.getByRole('button', { name: 'Add 2 tickets', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Tickets added.' }).waitFor();
  } finally { await page.unroute(pattern); await page.unroute('**/api/notes/copy'); }
  const after = await projectView(page, projectId), added = after.tickets.filter(ticket => !before.tickets.some(item => item.id === ticket.id));
  assert.deepEqual(added.map(ticket => ticket.title).sort(), ['Choose a <b>date</b>', 'Tell everyone the date']);
  assert.equal(after.dependencies.filter(link => added.some(ticket => ticket.id === link.ticketId)).length, 1);
  assert.deepEqual(after.tickets.filter(ticket => before.tickets.some(item => item.id === ticket.id)), before.tickets);
}

/** Puts a ticket into Today by hand, opens it from there and finishes it there. */
export async function exerciseTicketToday(page: Page): Promise<void> {
  const title = 'Choose a <b>date</b>';
  await page.getByRole('button', { name: 'Put ' + title + ' into Today', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'In Today.' }).waitFor();
  await page.locator('.manual-ticket').filter({ hasText: title }).getByText('In Personal for', { exact: false }).waitFor();
  const name = (await page.locator('h1').innerText()).trim();
  const workspace = (label: string) => page.getByRole('navigation', { name: 'Workspaces', exact: true }).getByRole('button', { name: label, exact: true }).click();
  await workspace('Personal');
  await page.getByRole('checkbox', { name: 'Complete ' + title, exact: true }).waitFor();
  await page.locator('.task-project').filter({ hasText: name }).click();
  const dialog = page.getByRole('dialog', { name: title, exact: true });
  await dialog.waitFor();
  await closeTicket(page, title);
  await workspace('Personal');
  await page.getByRole('checkbox', { name: 'Complete ' + title, exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
  const task = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
  const of = Object.values(task.tickets).find(item => item.project === name)!;
  assert.equal((await projectView(page, of.projectId)).tickets.find(ticket => ticket.id === of.id)!.status, 'done');
  await workspace('Projects');
  await page.getByRole('navigation', { name: 'Project list', exact: true }).getByRole('button', { name, exact: true }).click();
}

/** Sends one ticket to a simulated repository. Nothing is sent before the text was shown and confirmed. */
export async function exercisePublicationUI(page: Page, title: string): Promise<void> {
  const entry = page.locator('.project-tools').getByRole('button', { name: 'Split into small tickets', exact: true });
  const projectId = (await entry.getAttribute('id'))!.slice('split-'.length);
  const view = await projectView(page, projectId), ticket = view.tickets.find(item => item.title === title)!, name = view.projects.find(item => item.id === projectId)!.title;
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
  const open = () => page.getByRole('navigation', { name: 'Project list', exact: true }).getByRole('button', { name, exact: true }).click();
  try {
    // Remount so the page reads the simulated connection.
    await page.getByRole('button', { name: 'Action center', exact: true }).click(); await open();
    const card = await openTicket(page, title);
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
    await closeTicket(page, title);
  } finally { await page.unroute(pattern); await page.unroute(github); }
  await page.getByRole('button', { name: 'Action center', exact: true }).click(); await open();
}

export async function exerciseLinkedWorkUI(page: Page): Promise<void> {
  const entry = page.locator('.project-tools').getByRole('button', { name: 'Split into small tickets', exact: true });
  const projectId = (await entry.getAttribute('id'))!.slice('split-'.length);
  const original = await page.evaluate(async id => (await fetch('/api/projects?projectId=' + id)).json(), projectId) as ProjectView;
  const ticket = original.tickets.find(item => item.title === 'Unpublished coding example')!;
  const title = original.projects.find(item => item.id === projectId)!.title;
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
    await page.getByRole('navigation', { name: 'Project list', exact: true }).getByRole('button', { name: title, exact: true }).click();
    await page.getByRole('button', { name: 'Open ticket ' + ticket.title, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: ticket.title, exact: true });
    await dialog.getByRole('button', { name: 'Compare linked work', exact: true }).click();
    const region = dialog.getByRole('region', { name: 'Linked work comparison', exact: true });
    await region.getByText('Last successful refresh: Never', { exact: true }).waitFor();
    await region.getByRole('button', { name: 'Refresh linked work', exact: true }).click();
    await region.getByRole('status').filter({ hasText: 'Local and GitHub fields match.' }).waitFor();
    assert.equal(await region.locator('script').count(), 0);
    await region.getByRole('button', { name: 'Edit local requirements', exact: true }).click();
    await region.getByLabel('Local title', { exact: true }).fill('A deliberate local proposal');
    await page.keyboard.press('Escape'); assert.equal(await dialog.isVisible(), true);
    assert.equal(await dialog.getByRole('button', { name: 'Close ' + ticket.title, exact: true }).isDisabled(), true);
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Save local requirements', exact: true }).click();
    await region.getByRole('alert').filter({ hasText: 'Simulated local requirements failure.' }).waitFor();
    assert.equal(await region.getByLabel('Local title', { exact: true }).inputValue(), 'A deliberate local proposal');
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Save local requirements', exact: true }).click();
    await region.getByText('A deliberate local proposal', { exact: true }).waitFor();
    assert.equal(await region.getByRole('button', { name: 'Use GitHub fields locally', exact: true }).isDisabled(), true);
    await region.getByRole('checkbox').check(); await region.getByRole('button', { name: 'Use GitHub fields locally', exact: true }).click();
    await region.getByRole('status').filter({ hasText: 'Local and GitHub fields match.' }).waitFor();
    await dialog.getByRole('button', { name: 'Close ' + ticket.title, exact: true }).click();
  } finally {
    await page.unroute(viewPattern); await page.unroute(syncPattern);
    await page.getByRole('navigation', { name: 'Project list', exact: true }).getByRole('button', { name: title, exact: true }).click();
  }
}
