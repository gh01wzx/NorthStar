import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';
import { placeOf } from '../src/shared/path.ts';
import type { ProjectView } from '../src/shared/projects.ts';
import type { TaskView } from '../src/shared/tasks.ts';
import { exerciseLinkedWorkUI, exercisePublicationUI } from './ticket-work-ui.ts';

export const EDITED_PROJECT = 'A long video';
const TRICKY = 'List five \u9879\u76ee <img src=x onerror=alert(1)>';

export const workspace = (page: Page, name: string) => page.getByRole('navigation', { name: 'Workspaces', exact: true }).getByRole('button', { name, exact: true }).click();
export const openProject = (page: Page, name: string) => page.getByRole('navigation', { name: 'Project list', exact: true }).getByRole('button', { name, exact: true }).click();
export const readProject = (page: Page, title: string) => page.evaluate(async title => {
  const views = await (await fetch('/api/project-actions')).json() as ProjectView[];
  return views.find(view => view.projects[0]!.title === title)!;
}, title) as Promise<ProjectView>;
const region = (page: Page) => page.getByRole('article', { name: 'The step in front of you', exact: true });
// The one step in front. The card before it is still leaving for a moment.
export async function waitForStep(page: Page, title: string): Promise<Locator> {
  const card = region(page).filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await card.waitFor();
  return card;
}
export async function finishStep(page: Page, title: string) { await (await waitForStep(page, title)).getByRole('button', { name: 'Done', exact: true }).click(); }
export async function writeLines(page: Page, lines: string[], button: string, inside: Page | Locator = page) {
  await inside.locator('.cut-lines').fill(lines.join('\n'));
  await inside.getByRole('button', { name: button, exact: true }).click();
}
export async function editStep(page: Page, title: string): Promise<Locator> {
  await (await waitForStep(page, title)).getByRole('button', { name: 'Edit ' + title, exact: true }).click();
  const window = page.getByRole('dialog', { name: 'Step', exact: true });
  await window.waitFor();
  return window;
}
export async function openWindow(page: Page, button: string, name: string): Promise<Locator> {
  await page.locator('.project-header').getByRole('button', { name: button, exact: true }).click();
  const window = page.getByRole('dialog', { name, exact: true });
  await window.waitFor();
  return window;
}
export async function closeWindow(page: Page, name: string) {
  await page.getByRole('button', { name: 'Close ' + name, exact: true }).click();
  await page.getByRole('dialog', { name, exact: true }).waitFor({ state: 'hidden' });
}
export async function newProject(page: Page, title: string, goal: string): Promise<void> {
  await page.getByRole('button', { name: 'New project', exact: true }).last().click();
  const window = page.getByRole('dialog', { name: 'New project', exact: true });
  await window.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).fill(title);
  await window.getByRole('textbox', { name: 'What does it look like when it is done? (optional)', exact: true }).fill(goal);
  await window.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
}

/** Takes one project along its path: stages, steps, cutting, waiting, ideas, Today, and code. No AI app is opened and nothing is sent. */
export async function exerciseProjectUI(page: Page, homeScreenshot?: string, pathScreenshot?: string): Promise<ProjectView[]> {
  await page.route('**/api/project-actions', route => route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.continue());
  await workspace(page, 'Projects');
  await page.getByRole('alert').filter({ hasText: 'Could not load projects.' }).waitFor();
  await page.unroute('**/api/project-actions');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByRole('heading', { name: 'What do you want to get done?', exact: true }).waitFor();
  await page.route('**/api/projects', route => route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'Could not save local data. Check disk space and try again.' } }) : route.continue());
  await page.getByRole('button', { name: 'New project', exact: true }).last().click();
  const created = page.getByRole('dialog', { name: 'New project', exact: true });
  await created.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).fill('A video');
  await created.getByRole('button', { name: 'Start', exact: true }).click();
  await created.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  assert.equal(await created.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).inputValue(), 'A video');
  await page.unroute('**/api/projects');
  await created.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('heading', { name: 'A video', exact: true }).waitFor();

  // First the stages, then only the steps of the first one.
  await writeLines(page, ['Read', 'Write', '', 'Record', 'Publish'], 'Add these stages');
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 1 \u00b7 Read' }).waitFor();
  assert.equal(await page.getByText('Publish', { exact: true }).count(), 0, 'Later stages stay out of sight.');
  await writeLines(page, [TRICKY, 'Choose one', 'Read the book'], 'Add these steps');
  await waitForStep(page, TRICKY);
  assert.equal(await page.locator('img').count(), 0);
  await page.getByText('Next: Choose one', { exact: true }).waitFor();
  if (pathScreenshot) await page.screenshot({ path: pathScreenshot, fullPage: true });

  // Make it clear, with a save that fails first.
  let window = await editStep(page, TRICKY);
  await window.getByRole('textbox', { name: 'The very first move', exact: true }).fill('Open a note');
  await window.getByRole('textbox', { name: 'Done when', exact: true }).fill('Five lines');
  await window.getByRole('button', { name: '15 min', exact: true }).click();
  await page.route('**/api/project-tickets/*/details', route => route.fulfill({ status: 500, json: { error: 'Could not save local data. Try again.' } }));
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await window.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  assert.equal(await window.getByRole('textbox', { name: 'The very first move', exact: true }).inputValue(), 'Open a note');
  await page.unroute('**/api/project-tickets/*/details');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await window.waitFor({ state: 'hidden' });
  await (await waitForStep(page, TRICKY)).getByText('Open a note', { exact: true }).waitFor();

  // Done, taken back, another one first, waiting, and cut.
  await finishStep(page, TRICKY);
  await waitForStep(page, 'Choose one');
  await page.getByRole('button', { name: 'Undo ' + TRICKY, exact: true }).click();
  await finishStep(page, TRICKY);
  await (await waitForStep(page, 'Choose one')).getByRole('button', { name: 'Another one first', exact: true }).click();
  window = await editStep(page, 'Read the book');
  await window.getByRole('textbox', { name: 'Waiting for something?', exact: true }).fill('The library');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await waitForStep(page, 'Choose one');
  await page.getByText('1 step is waiting.', { exact: true }).waitFor();
  await finishStep(page, 'Choose one');
  await page.getByRole('heading', { name: 'Everything left here is waiting.', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Read the book', exact: true }).click();
  await page.getByRole('dialog', { name: 'Step', exact: true }).getByRole('textbox', { name: 'Waiting for something?', exact: true }).fill('');
  await page.getByRole('dialog', { name: 'Step', exact: true }).getByRole('button', { name: 'Save', exact: true }).click();
  await (await waitForStep(page, 'Read the book')).getByRole('button', { name: 'Still too big', exact: true }).click();
  const cutting = page.getByRole('dialog', { name: 'Make it smaller: Read the book', exact: true });
  await writeLines(page, ['Chapter 1', 'Chapter 2'], 'Cut it like this', cutting);
  await waitForStep(page, 'Chapter 1');
  assert.equal(placeOf(await readProject(page, 'A video')).steps.length, 4);

  await exerciseThinkingUI(page, 'A video');
  await exerciseTodayUI(page, 'A video', 'Chapter 1');

  // An idea for a later stage shows up when that stage comes.
  await page.getByRole('button', { name: 'Note an idea for later', exact: true }).click();
  const idea = page.getByRole('dialog', { name: 'An idea for later', exact: true });
  await idea.getByRole('textbox', { name: 'An idea for later', exact: true }).fill('Begin with the tower');
  await idea.getByRole('button', { name: 'Note it', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Noted.' }).waitFor();
  assert.equal(await page.getByText('Begin with the tower', { exact: true }).count(), 0);

  // The whole path: rename, order, remove, add.
  const map = await openWindow(page, 'The whole path', 'The whole path');
  await map.getByRole('button', { name: /Publish/ }).click();
  await map.getByRole('button', { name: 'Earlier', exact: true }).click();
  await map.getByRole('button', { name: 'Rename', exact: true }).click();
  await map.getByRole('textbox', { name: 'Name of the stage', exact: true }).fill('Show it');
  await map.getByRole('button', { name: 'Save', exact: true }).click();
  await map.getByRole('button', { name: /Show it/ }).waitFor();
  await map.getByRole('button', { name: /Record/ }).click();
  await map.getByRole('button', { name: 'Delete', exact: true }).click();
  await map.getByRole('group', { name: 'Delete Record?', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click();
  await map.getByRole('button', { name: /Record/ }).waitFor({ state: 'hidden' });
  await map.getByRole('textbox', { name: 'Add a stage and press Enter', exact: true }).fill('Answer comments');
  await page.keyboard.press('Enter');
  await map.getByRole('button', { name: /Answer comments/ }).waitFor();
  await closeWindow(page, 'The whole path');
  assert.deepEqual((await readProject(page, 'A video')).milestones.map(stage => stage.title), ['Read', 'Write', 'Show it', 'Answer comments']);

  // The stage is done when its steps are, and the next one opens on a click.
  await finishStep(page, 'Chapter 2');
  await finishStep(page, 'Tell someone about it');
  await page.getByRole('heading', { name: 'Stage 1 is done.', exact: true }).waitFor();
  await page.getByRole('button', { name: 'On to: Write', exact: true }).click();
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 2 \u00b7 Write' }).waitFor();
  await page.getByRole('region', { name: 'Ideas noted for it earlier', exact: true }).getByRole('button', { name: 'Make it a step', exact: true }).click();
  await waitForStep(page, 'Begin with the tower');

  // Settings in a window: the name, and code only when it matters.
  const settings = await openWindow(page, 'Settings', 'Project settings');
  assert.equal(await settings.getByRole('tab').count(), 2);
  await settings.getByRole('textbox', { name: 'Name of the project', exact: true }).fill(EDITED_PROJECT);
  await settings.getByRole('button', { name: 'Save', exact: true }).click();
  await settings.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
  await settings.getByRole('checkbox', { name: 'This project is about code', exact: true }).click();
  await settings.getByRole('tab', { name: 'Code and GitHub', exact: true }).click();
  await settings.getByRole('heading', { name: 'GitHub connection', exact: true }).waitFor();
  await closeWindow(page, 'Project settings');
  await page.getByRole('heading', { name: EDITED_PROJECT, exact: true }).waitFor();
  window = await editStep(page, 'Begin with the tower');
  assert.equal(await window.getByRole('region', { name: 'Code', exact: true }).count(), 0);
  await window.getByRole('combobox', { name: 'Work type', exact: true }).selectOption('codex');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await window.waitFor({ state: 'hidden' });
  window = await editStep(page, 'Begin with the tower');
  await window.getByRole('region', { name: 'Let AI do it', exact: true }).getByRole('button', { name: 'Choose the project folder', exact: true }).waitFor();
  assert.equal(await window.getByRole('button', { name: 'Send to GitHub', exact: true }).count(), 0, 'Without a repository nothing can be sent.');
  await closeWindow(page, 'Step');
  await exercisePublicationUI(page, EDITED_PROJECT, 'Begin with the tower');
  await exerciseLinkedWorkUI(page, EDITED_PROJECT, 'Begin with the tower');

  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  await page.getByRole('button', { name: 'Open ' + EDITED_PROJECT, exact: true }).filter({ hasText: 'Begin with the tower' }).waitFor();
  if (homeScreenshot) await page.screenshot({ path: homeScreenshot, fullPage: true });
  return await page.evaluate(async () => (await fetch('/api/project-actions')).json()) as ProjectView[];
}

/** Adds steps from an answer of an AI app. The app, the clipboard and the conversation are simulated here. */
async function exerciseThinkingUI(page: Page, title: string): Promise<void> {
  const before = await readProject(page, title);
  let asked = 0, clipboard = '';
  await page.route('**/api/notes/chat', route => { asked++; assert.match(String(route.request().postDataJSON().text), /Finish before spring/); return route.fulfill({ json: { opened: true, filled: false, copied: true } }); });
  await page.route('**/api/notes/copy', route => route.fulfill({ json: { copied: true } }));
  await page.route('**/api/notes/paste', route => route.fulfill({ json: { text: clipboard } }));
  try {
    await page.getByRole('button', { name: 'Add steps', exact: true }).click();
    const window = page.getByRole('dialog', { name: 'Add steps', exact: true });
    await window.getByRole('button', { name: 'Let AI cut it', exact: true }).click();
    await window.getByRole('textbox', { name: 'What matters to you here? (optional)', exact: true }).fill('Finish before spring');
    assert.equal(await window.getByRole('button', { name: 'Conversation', exact: true }).getAttribute('aria-pressed'), 'true');
    await window.getByRole('button', { name: 'Open a conversation in Claude', exact: true }).click();
    await window.getByRole('status').filter({ hasText: 'Claude is open and the note is copied.' }).waitFor();
    assert.equal(asked, 1);
    await window.getByRole('button', { name: 'What the note says', exact: true }).click();
    await window.locator('.note-preview').filter({ hasText: 'Finish before spring' }).waitFor();
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    await window.getByRole('status').filter({ hasText: /The clipboard is empty|Nothing usable/ }).waitFor();
    clipboard = 'Nothing to see here.';
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    await window.getByRole('status').filter({ hasText: 'Nothing usable was found' }).waitFor();
    clipboard = 'Here you are:\n\n```json\n' + JSON.stringify({ steps: [{ title: 'Not this one' }, { title: 'Tell <b>someone</b>', first: 'Open the chat', done: 'They answered', minutes: 10 }] }) + '\n```';
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    assert.equal(await window.locator('b').count(), 0);
    await window.getByRole('checkbox', { name: 'Add Not this one', exact: true }).uncheck();
    await window.getByRole('textbox', { name: 'Title 2', exact: true }).fill('Tell someone about it');
    assert.deepEqual((await readProject(page, title)).tickets, before.tickets, 'Nothing is added before the choice.');
    await window.getByRole('button', { name: 'Add 1 steps', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Steps added.' }).waitFor();
  } finally { for (const name of ['chat', 'copy', 'paste']) await page.unroute('**/api/notes/' + name); }
  const after = await readProject(page, title), added = after.tickets.filter(ticket => !before.tickets.some(item => item.id === ticket.id));
  assert.deepEqual(added.map(step => [step.title, step.firstStep, step.acceptanceCriteria, step.minutes]), [['Tell someone about it', 'Open the chat', 'They answered', 10]]);
  assert.deepEqual(after.tickets.filter(ticket => before.tickets.some(item => item.id === ticket.id)), before.tickets);
}

/** Puts a step into Today by hand, opens it from there and finishes it there. */
async function exerciseTodayUI(page: Page, project: string, step: string): Promise<void> {
  await (await waitForStep(page, step)).getByRole('button', { name: 'Put ' + step + ' into Today', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'In Today.' }).waitFor();
  await (await waitForStep(page, step)).getByText('In Personal for', { exact: false }).waitFor();
  await workspace(page, 'Personal');
  await page.getByRole('checkbox', { name: 'Complete ' + step, exact: true }).waitFor();
  await page.locator('.task-project').filter({ hasText: project }).click();
  await page.getByRole('dialog', { name: 'Step', exact: true }).waitFor();
  await closeWindow(page, 'Step');
  await workspace(page, 'Personal');
  await page.getByRole('checkbox', { name: 'Complete ' + step, exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Task completed.' }).waitFor();
  const tasks = await page.evaluate(async () => (await fetch('/api/tasks')).json()) as TaskView;
  const of = Object.values(tasks.tickets).find(item => item.project === project)!;
  assert.equal((await readProject(page, project)).tickets.find(ticket => ticket.id === of.id)!.status, 'done');
  await workspace(page, 'Projects');
  await openProject(page, project);
}
