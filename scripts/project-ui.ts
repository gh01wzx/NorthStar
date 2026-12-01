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
// Writes a list row by row, the way the keyboard does it.
async function fillRows(inside: Page | Locator, label: string, rows: string[]) {
  const row = (index: number) => inside.getByRole('textbox', { name: label + ' ' + (index + 1), exact: true });
  for (const [index, text] of rows.entries()) {
    if (!await row(index).count()) await row(index - 1).press('Enter');
    await row(index).fill(text);
  }
}
// One card of questions. The next one is there when its heading is.
export async function questions(page: Page, label: string) {
  const card = page.getByRole('region', { name: label, exact: true });
  await card.waitFor();
  const heading = (title: string) => card.getByRole('heading', { name: title, exact: true }).waitFor();
  const next = async (title: string) => { await card.locator('.actions .primary').click(); await heading(title); };
  return { card, heading, next, finish: () => card.locator('.actions .primary').click(), pick: (name: string) => card.locator('.chip').filter({ hasText: name }).click() };
}
export async function choosePath(page: Page, stages: string[]) {
  const { card, finish } = await questions(page, 'The way there');
  await fillRows(card, 'Stage', stages);
  await finish();
}
export async function beginStage(page: Page, label: string, steps: string[]) {
  const { card, next, finish } = await questions(page, label);
  await next('What is still missing before you can begin?');
  await next('Which small steps do you begin with?');
  await fillRows(card, 'Step', steps);
  await finish();
}
// The crossing at the end of a stage: what happened, the effort, the sign, and the decision.
export async function crossOver(page: Page) {
  await page.getByRole('button', { name: 'To the crossing', exact: true }).click();
  const { next, finish, pick } = await questions(page, 'Crossing');
  await next('Was the effort enough?'); await pick('Not enough');
  await next('Did the sign of its death show? Which belief changed?'); await pick('A little');
  await next('Go on, change direction, make it smaller, or stop?'); await pick('Go on');
  await finish();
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
// A small project: four questions, then the book is locked.
export async function newProject(page: Page, title: string, goal: string): Promise<void> {
  await page.getByRole('button', { name: 'New project', exact: true }).last().click();
  const window = page.getByRole('dialog', { name: 'New project', exact: true });
  await window.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).fill(title);
  await window.getByRole('button', { name: 'Think it through', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  const { card, next, finish, pick } = await questions(page, 'Before the start');
  await card.getByRole('textbox').fill(goal); await pick('Small: 4 questions');
  await next('What is the smallest version you would still call done?'); await card.getByRole('textbox').fill(goal);
  await next('A month from now this is dead. What killed it?'); await card.getByRole('textbox', { name: 'Why', exact: true }).fill('I never begin');
  await next('What is the cheapest way to test what you are least sure of?');
  await finish();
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
  await created.getByRole('button', { name: 'Think it through', exact: true }).click();
  await created.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  assert.equal(await created.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).inputValue(), 'A video');
  await page.unroute('**/api/projects');
  await created.getByRole('button', { name: 'Think it through', exact: true }).click();
  await page.getByRole('heading', { name: 'A video', exact: true }).waitFor();
  await exerciseBookUI(page, 'A video');

  // First the stages, then only the steps of the first one, which begins with the test.
  await choosePath(page, ['Read', 'Write', 'Record', 'Publish']);
  await beginStage(page, 'Begin this stage', ['Tell it to a friend']);
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 1 \u00b7 Read' }).waitFor();
  assert.equal(await page.getByText('Publish', { exact: true }).count(), 0, 'Later stages stay out of sight.');
  await exerciseDangerUI(page, 'A video');
  await page.getByRole('button', { name: 'Add steps', exact: true }).click();
  const adding = page.getByRole('dialog', { name: 'Add steps', exact: true });
  await fillRows(adding, 'Step', [TRICKY, 'Choose one', 'Read the book']);
  await adding.getByRole('button', { name: 'Add these steps', exact: true }).click();
  await finishStep(page, 'Tell it to a friend');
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
  await page.getByRole('button', { name: 'Edit Read the book', exact: true }).click();
  await page.getByRole('dialog', { name: 'Step', exact: true }).getByRole('textbox', { name: 'Waiting for something?', exact: true }).fill('');
  await page.getByRole('dialog', { name: 'Step', exact: true }).getByRole('button', { name: 'Save', exact: true }).click();
  await (await waitForStep(page, 'Read the book')).getByRole('button', { name: 'Still too big', exact: true }).click();
  const cutting = page.getByRole('dialog', { name: 'Make it smaller: Read the book', exact: true });
  await fillRows(cutting, 'Smaller step', ['Chapter 1', 'Chapter 2']);
  await cutting.getByRole('button', { name: 'Cut it like this', exact: true }).click();
  await waitForStep(page, 'Chapter 1');
  assert.equal(placeOf(await readProject(page, 'A video')).steps.length, 6);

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
  await map.getByRole('button', { name: 'Move up Publish', exact: true }).click();
  await map.getByRole('button', { name: 'Edit Publish', exact: true }).click();
  await map.getByRole('textbox', { name: 'Name of the stage', exact: true }).fill('Show it');
  await map.getByRole('button', { name: 'Save', exact: true }).click();
  await map.getByRole('button', { name: 'Edit Show it', exact: true }).waitFor();
  await map.locator('.map-stage').filter({ hasText: 'Record' }).click();
  await map.getByRole('button', { name: 'Delete', exact: true }).click();
  await map.getByRole('group', { name: 'Delete Record?', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click();
  await map.getByRole('button', { name: 'Edit Record', exact: true }).waitFor({ state: 'hidden' });
  await map.getByRole('button', { name: 'Add a stage', exact: true }).click();
  await map.getByRole('textbox', { name: 'Add a stage', exact: true }).fill('Answer comments');
  await page.keyboard.press('Enter');
  await map.getByRole('button', { name: 'Edit Answer comments', exact: true }).waitFor();
  await closeWindow(page, 'The whole path');
  assert.deepEqual((await readProject(page, 'A video')).milestones.map(stage => stage.title), ['Read', 'Write', 'Show it', 'Answer comments']);

  // The stage is done when its steps are. The crossing decides, and the next one takes the idea noted for it.
  await finishStep(page, 'Chapter 2');
  await finishStep(page, 'Tell someone about it');
  await page.getByRole('heading', { name: 'Stage 1 is done.', exact: true }).waitFor();
  await crossOver(page);
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 2 \u00b7 Write' }).waitFor();
  const stage = await questions(page, 'Begin this stage');
  await stage.next('What is still missing before you can begin?'); await fillRows(stage.card, 'Missing', ['A map']);
  await stage.next('Which small steps do you begin with?');
  await stage.card.getByRole('button', { name: 'Add them', exact: true }).click();
  await stage.finish();
  await waitForStep(page, 'Begin with the tower');
  const second = await readProject(page, 'A video');
  assert.deepEqual([second.ideas, second.log.filter(entry => entry.kind === 'need').length, second.log.find(entry => entry.kind === 'gate')!.milestoneId], [[], 1, second.milestones[0]!.id]);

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

/** Ten questions, one at a time, with a save that fails. Locked answers stay; a line can be added. */
async function exerciseBookUI(page: Page, title: string): Promise<void> {
  const { card, heading, next, finish, pick } = await questions(page, 'Before the start');
  await heading('What do you really want to have in the end?');
  const primary = card.locator('.actions .primary');
  assert.equal(await primary.isDisabled(), true);
  await page.route('**/api/projects/*/book', route => route.fulfill({ status: 500, json: { error: 'Could not save local data. Try again.' } }));
  await card.getByRole('textbox').fill('People can retell it');
  await card.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  await page.unroute('**/api/projects/*/book');
  await next('What is the smallest version you would still call done?');
  await card.getByRole('button', { name: 'Previous', exact: true }).click();
  await heading('What do you really want to have in the end?');
  assert.equal(await card.getByRole('textbox').inputValue(), 'People can retell it');
  await next('What is the smallest version you would still call done?'); await card.getByRole('textbox').fill('Ten minutes, online');
  await next('What do you expect to happen, and how sure are you?'); await card.getByRole('slider').fill('40');
  await next('Which two other ways lead to the same thing?'); await fillRows(card, 'Another way', ['An article', 'A talk']);
  await next('For this way to work, what has to be true?'); await fillRows(card, 'It has to be true that', ['People care', 'I can tell it']); await card.locator('.row .chip').last().click();
  await next('A month from now this is dead. What killed it?');
  assert.equal(await primary.isDisabled(), true, 'How it may die has to be thought about.');
  await card.getByRole('textbox', { name: 'Why', exact: true }).fill('I only collect <b>material</b>');
  await card.getByRole('textbox', { name: 'What shows first', exact: true }).fill('Three days without a line');
  await card.getByRole('textbox', { name: 'When I see it, I will', exact: true }).fill('Write a bad page');
  await next('If it fails, what do you lose, and what is left?');
  await next('What is the cheapest way to test what you are least sure of?'); await card.getByText('I can tell it', { exact: false }).waitFor(); await card.getByRole('textbox').fill('Tell it to a friend');
  await next('How much time will it get each week?'); await pick('3 h');
  await next('On which day, and by which sign, will you go on, turn or stop?'); await pick('In 30 days');
  await finish();
  await page.getByRole('status').filter({ hasText: 'Locked.' }).waitFor();
  const book = (await readProject(page, title)).book!;
  assert.deepEqual([book.lockedAt !== null, book.answers.confidence, book.answers.others, book.answers.weakest, book.answers.hours], [true, 40, ['An article', 'A talk'], 1, 3]);
  await page.locator('.project-header').getByRole('button', { name: 'The book', exact: true }).click();
  await page.getByRole('button', { name: 'Add to: What do you really want to have in the end?', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add to it', exact: true }).fill('Someone who knows nothing about it');
  await page.getByRole('button', { name: 'Write it down', exact: true }).click();
  await page.locator('.book-more').filter({ hasText: 'Someone who knows nothing about it' }).waitFor();
  assert.equal(await page.locator('.book b').filter({ hasText: 'material' }).count(), 0);
  await page.getByRole('button', { name: 'Back to the work', exact: true }).click();
}

/** The death that was foreseen stays in sight. When its sign shows, the answer to it becomes the step in front. */
async function exerciseDangerUI(page: Page, title: string): Promise<void> {
  const strip = page.getByRole('region', { name: 'How it may die', exact: true });
  await strip.getByText('Most likely it dies of: I only collect <b>material</b>', { exact: true }).waitFor();
  await strip.getByRole('button', { name: 'It showed', exact: true }).click();
  await waitForStep(page, 'Write a bad page');
  await finishStep(page, 'Write a bad page');
  const line = page.getByRole('form', { name: 'How was it?', exact: true });
  await line.getByRole('textbox', { name: 'How was it?', exact: true }).fill('Bad, but written');
  await line.getByRole('spinbutton', { name: 'Minutes it took', exact: true }).fill('20');
  await line.getByRole('button', { name: 'Write it down', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Written down.' }).waitFor();
  await waitForStep(page, 'Tell it to a friend');
  const view = await readProject(page, title);
  assert.deepEqual([view.log.map(entry => entry.kind), view.effort.total], [['addition', 'signal', 'feeling'], 20]);
}

/** Asks an AI app for gaps. The app, the clipboard and the conversation are simulated here. */
async function exerciseThinkingUI(page: Page, title: string): Promise<void> {
  const before = await readProject(page, title);
  let asked = 0, clipboard = '';
  await page.route('**/api/notes/chat', route => { asked++; assert.match(String(route.request().postDataJSON().text), /Tell someone about it/); return route.fulfill({ json: { opened: true, filled: false, copied: true } }); });
  await page.route('**/api/notes/copy', route => route.fulfill({ json: { copied: true } }));
  await page.route('**/api/notes/paste', route => route.fulfill({ json: { text: clipboard } }));
  try {
    await page.getByRole('button', { name: 'Add steps', exact: true }).click();
    const adding = page.getByRole('dialog', { name: 'Add steps', exact: true });
    const help = adding.getByRole('button', { name: 'Look up, fill gaps', exact: true });
    assert.equal(await help.count(), 0, 'AI waits until the owner wrote something.');
    await fillRows(adding, 'Step', ['Tell someone about it']);
    await help.click();
    const window = page.getByRole('dialog', { name: 'Which small steps do you begin with?', exact: true });
    await window.getByRole('button', { name: 'Fill gaps', exact: true }).click();
    await window.getByRole('button', { name: 'Open a conversation in Claude', exact: true }).click();
    await window.getByRole('status').filter({ hasText: 'Claude is open and the note is copied.' }).waitFor();
    assert.equal(asked, 1);
    await window.getByRole('button', { name: 'What the note says', exact: true }).click();
    await window.locator('.note-preview').filter({ hasText: 'Never rewrite or complete their answer.' }).waitFor();
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    await window.getByRole('status').filter({ hasText: /The clipboard is empty|Nothing usable/ }).waitFor();
    clipboard = 'Nothing to see here.';
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    await window.getByRole('status').filter({ hasText: 'Nothing usable was found' }).waitFor();
    clipboard = 'Here you are:\n\n```json\n' + JSON.stringify({ items: [{ title: 'Not this one' }, { title: 'Ask <b>what</b> they remember', note: 'It is the test' }] }) + '\n```';
    await window.getByRole('button', { name: 'Read the clipboard', exact: true }).click();
    assert.equal(await window.locator('.cut-list b').count(), 0);
    await window.getByRole('checkbox').last().check();
    await window.getByRole('button', { name: 'Keep 1', exact: true }).click();
    await window.waitFor({ state: 'hidden' });
    const row = adding.getByRole('textbox', { name: 'Step 2', exact: true });
    assert.equal(await row.inputValue(), 'Ask <b>what</b> they remember');
    assert.deepEqual((await readProject(page, title)).tickets, before.tickets, 'Nothing is added before the owner says so.');
    await adding.getByRole('button', { name: 'Delete Ask <b>what</b> they remember', exact: true }).click();
    await adding.getByRole('button', { name: 'Add these steps', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Steps added.' }).waitFor();
  } finally { for (const name of ['chat', 'copy', 'paste']) await page.unroute('**/api/notes/' + name); }
  const after = await readProject(page, title), added = after.tickets.filter(ticket => !before.tickets.some(item => item.id === ticket.id));
  assert.deepEqual(added.map(step => step.title), ['Tell someone about it']);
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
