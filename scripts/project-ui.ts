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
  return { card, heading, next, finish: () => card.locator('.actions .primary').click(), pick: (name: string) => card.locator('.chip').filter({ hasText: name }).first().click() };
}
// Written from the end, saved in the order it is done in.
export async function choosePath(page: Page, stages: string[], test?: { name: string; after: string }) {
  const { card, next, finish } = await questions(page, 'The way there');
  await fillRows(card, 'Stage', [...stages].reverse());
  await card.locator('.question-recall').filter({ hasText: stages.join(' \u2192 ') }).waitFor();
  if (test) {
    await next('In which stage can you test it early?');
    await card.getByRole('group', { name: test.name, exact: true }).getByRole('button', { name: test.after }).click();
  }
  await finish();
}
export async function beginStage(page: Page, steps: string[]) {
  const { card, finish } = await questions(page, 'Begin this stage');
  await fillRows(card, 'Step', steps);
  await finish();
}
// The crossing at the end of a stage: what there is now, whether the rule was held, and the decision.
export async function crossOver(page: Page) {
  await page.getByRole('button', { name: 'Yes, it is there', exact: true }).click();
  const { next, finish, pick } = await questions(page, 'Crossing');
  await pick('Not held');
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
// A small project: what it will be, one way it may fail, and nothing else. Then the book is locked.
export async function newProject(page: Page, title: string, goal: string): Promise<void> {
  await page.getByRole('button', { name: 'New project', exact: true }).last().click();
  const window = page.getByRole('dialog', { name: 'New project', exact: true });
  await window.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).fill(title);
  await window.getByRole('button', { name: 'Think it through', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  const { card, next, finish } = await questions(page, 'Before the start');
  await card.getByRole('textbox', { name: 'On the day it is done, what can you point at?', exact: true }).fill(goal);
  await next('Which ways lead there? Tick the ones you take.');
  await card.getByRole('button', { name: 'Skip', exact: true }).click();
  await card.getByRole('heading', { name: 'What do you bet on this?', exact: true }).waitFor();
  await next('You did it all, and still it failed. Why?');
  await next('You did not get through. Why?');
  assert.equal(await card.locator('.actions .primary').isDisabled(), true, 'How it may fail has to be thought about.');
  await card.getByRole('textbox', { name: 'It stopped because', exact: true }).fill('I never begin');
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
  await choosePath(page, ['Read', 'Write', 'Record', 'Publish'], { name: 'Tell it to a friend', after: 'Write' });
  await beginStage(page, ['Find the library']);
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 1 \u00b7 Read' }).waitFor();
  assert.equal(await page.getByText('Publish', { exact: true }).count(), 0, 'Later stages stay out of sight.');
  await exerciseGuardsUI(page, 'A video');
  await page.getByRole('button', { name: 'Add steps', exact: true }).click();
  const adding = page.getByRole('dialog', { name: 'Add steps', exact: true });
  await fillRows(adding, 'Step', [TRICKY, 'Choose one', 'Read the book']);
  await adding.getByRole('button', { name: 'Add these steps', exact: true }).click();
  await finishStep(page, 'Find the library');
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
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('.step-details input')?.value === 'Open a note');

  // Done, taken back, another one first, waiting, and cut.
  await finishStep(page, TRICKY);
  await waitForStep(page, 'Choose one');
  await page.getByRole('button', { name: 'Undo ' + TRICKY, exact: true }).click();
  await finishStep(page, TRICKY);
  await page.getByRole('group', { name: 'Steps of this stage', exact: true }).getByRole('button', { name: 'Read the book' }).click();
  await page.locator('.now-step').getByRole('button', { name: 'Do this first', exact: true }).click();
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
  await page.getByRole('heading', { name: 'These steps are done. Is it there now: Read?', exact: true }).waitFor();
  await crossOver(page);
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 2 \u00b7 Write' }).waitFor();
  const stage = await questions(page, 'Begin this stage');
  await stage.card.locator('.question-recall').filter({ hasText: 'Begin with the tower' }).getByRole('button', { name: 'Add it', exact: true }).click();
  await stage.finish();
  await waitForStep(page, 'Begin with the tower');
  const second = await readProject(page, 'A video');
  assert.deepEqual([second.ideas.map(item => item.text.slice(0, 10)), second.log.find(entry => entry.kind === 'gate')!.milestoneId], [['Test early'], second.milestones[0]!.id]);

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

/** Five questions, one at a time, with a save that fails. Locked answers stay; a line can be added. */
async function exerciseBookUI(page: Page, title: string): Promise<void> {
  const { card, heading, next, finish, pick } = await questions(page, 'Before the start');
  const line = (name: string) => card.getByRole('textbox', { name, exact: true });
  await heading('On the day it is done, what can you point at?');
  const primary = card.locator('.actions .primary');
  assert.equal(await primary.isDisabled(), true);
  await page.route('**/api/projects/*/book', route => route.fulfill({ status: 500, json: { error: 'Could not save local data. Try again.' } }));
  const want = line('On the day it is done, what can you point at?');
  await want.fill('Ten minutes, online');
  await line('What do you want it for? (optional)').fill('So that people can retell it');
  await card.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  await page.unroute('**/api/projects/*/book');
  await next('Which ways lead there? Tick the ones you take.');
  await card.getByRole('button', { name: 'Previous', exact: true }).click();
  await heading('On the day it is done, what can you point at?');
  assert.equal(await want.inputValue(), 'Ten minutes, online');
  await next('Which ways lead there? Tick the ones you take.');
  await line('Way 1').fill('A video'); await card.getByRole('checkbox', { name: 'I take it: A video', exact: true }).check(); await line('I take it because').fill('It can be shared');
  await line('Way 2').fill('An article'); await line('Not this one, because').fill('Nobody reads it');
  await card.getByRole('button', { name: 'Add a way', exact: true }).click(); await line('Way 3').fill('A podcast'); await card.getByRole('checkbox', { name: 'I take it: A podcast', exact: true }).check();
  await next('What do you bet on this?');
  const scale = card.getByRole('slider', { name: 'How sure are you?', exact: true });
  assert.equal(await scale.inputValue(), '50');
  await pick('In 30 days'); await line('Besides the thing itself, I expect (optional)').fill('Five comments'); await card.locator('.scale-stops').getByText('40', { exact: true }).click(); await line('If I lose, it costs at most').fill('A month of evenings');
  assert.equal(await scale.inputValue(), '40');
  await next('You did it all, and still it failed. Why?');
  await line('It failed because').fill('It is all <b>facts</b>');
  await line('So while I work I hold on to').fill('Every part begins with a story');
  await card.getByRole('button', { name: 'Add another reason', exact: true }).click();
  const second = card.getByRole('region', { name: 'It failed because 2', exact: true });
  await second.getByRole('textbox', { name: 'It failed because', exact: true }).fill('It is too long');
  await second.getByRole('textbox', { name: 'So while I work I hold on to', exact: true }).fill('Ten minutes at most');
  await card.getByRole('region', { name: 'It failed because 1', exact: true }).getByRole('textbox', { name: 'Before it is finished, how can I test whether it fails because of this: It is all <b>facts</b> (optional)', exact: true }).fill('Tell it to a friend');
  await next('You did not get through. Why?');
  await line('It stopped because').fill('I only collect material'); await pick('3 h');
  // The habit that gives its time is made right here.
  await card.getByRole('button', { name: 'Make a new daily habit for it', exact: true }).click();
  const habit = card.getByRole('region', { name: 'Make a new daily habit for it', exact: true });
  assert.equal(await habit.getByRole('spinbutton', { name: 'Minutes a day', exact: true }).inputValue(), '25');
  await habit.getByRole('textbox', { name: 'Habit', exact: true }).fill('Work on the video');
  await habit.getByRole('textbox', { name: 'On a bad day, only two minutes of it', exact: true }).fill('Open the draft');
  await habit.getByRole('button', { name: 'Make the habit', exact: true }).click();
  await habit.waitFor({ state: 'hidden' });
  assert.equal(await card.getByRole('button', { name: 'Work on the video', exact: true }).getAttribute('aria-pressed'), 'true');
  await finish();
  await page.getByRole('status').filter({ hasText: 'Locked.' }).waitFor();
  const book = (await readProject(page, title)).book!;
  assert.deepEqual([book.lockedAt !== null, book.answers.confidence, book.answers.ways.map(way => [way.text, way.chosen]), book.answers.direction.map(guard => guard.rule), book.answers.effort, book.answers.hours, book.answers.habitIds.length],
    [true, 40, [['A video', true], ['An article', false], ['A podcast', true]], ['Every part begins with a story', 'Ten minutes at most'], [{ cause: 'I only collect material', rule: '', test: '' }], 3, 1]);
  await page.locator('.project-header').getByRole('button', { name: 'The book', exact: true }).click();
  await page.getByRole('button', { name: 'Add to: On the day it is done, what can you point at?', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add to it', exact: true }).fill('Someone who knows nothing about it');
  await page.getByRole('button', { name: 'Write it down', exact: true }).click();
  await page.locator('.book-more').filter({ hasText: 'Someone who knows nothing about it' }).waitFor();
  assert.equal(await page.locator('.book b').filter({ hasText: 'facts' }).count(), 0);
  await page.getByRole('button', { name: 'Back to the work', exact: true }).click();
}

/** The rules against failing stay in sight. After a drift, putting it right is the step in front. */
async function exerciseGuardsUI(page: Page, title: string): Promise<void> {
  const guards = page.getByRole('region', { name: 'What to hold on to', exact: true });
  await guards.getByText('Every part begins with a story', { exact: true }).waitFor();
  await guards.getByText('Or else: It is all <b>facts</b>', { exact: true }).waitFor();
  await guards.getByText('I only collect material', { exact: true }).waitFor();
  await guards.getByRole('button', { name: 'I drifted: Every part begins with a story', exact: true }).click();
  const right = guards.getByRole('form', { name: 'Put it right', exact: true });
  await right.getByRole('textbox').fill('Tell the first part as a story');
  await right.getByRole('button', { name: 'Do this first', exact: true }).click();
  // What is thought of on the way is added, and the fourth rule is one click away.
  await guards.getByRole('button', { name: 'Another way it may fail', exact: true }).click();
  const more = guards.getByRole('form', { name: 'Another way it may fail', exact: true });
  await more.getByRole('textbox', { name: 'Because', exact: true }).fill('The room is too loud');
  await more.getByRole('textbox', { name: 'So I hold on to', exact: true }).fill('A microphone in every room');
  await more.getByRole('button', { name: 'Add', exact: true }).click();
  await guards.getByText('A microphone in every room', { exact: true }).waitFor();
  await guards.getByRole('button', { name: 'Show fewer', exact: true }).click();
  assert.equal(await guards.getByRole('button', { name: 'Another way it may fail', exact: true }).count(), 0);
  await guards.getByText('A microphone in every room', { exact: true }).waitFor({ state: 'hidden' });
  // The step is made concrete where it is done.
  const step = await waitForStep(page, 'Tell the first part as a story');
  await step.getByRole('textbox', { name: 'Start with', exact: true }).fill('Say the first sentence aloud');
  await step.getByRole('textbox', { name: 'Result', exact: true }).fill('Forty seconds, recorded');
  // Any step of the stage can be looked at and prepared by its number.
  await page.getByRole('button', { name: 'Step 2: Find the library', exact: true }).click();
  const second = page.getByRole('article', { name: 'Step 2', exact: true });
  await second.getByRole('textbox', { name: 'Done when', exact: true }).fill('The address is in the note');
  await second.getByRole('textbox', { name: 'Done when', exact: true }).press('Tab');
  await page.getByRole('button', { name: 'Step 1: Tell the first part as a story', exact: true }).click();
  await waitForStep(page, 'Tell the first part as a story');
  await finishStep(page, 'Tell the first part as a story');
  const line = page.getByRole('form', { name: 'How was it?', exact: true });
  assert.equal(await line.getByRole('textbox', { name: 'Result', exact: true }).inputValue(), 'Forty seconds, recorded');
  await line.getByRole('textbox', { name: 'How was it?', exact: true }).fill('Better');
  await line.getByRole('spinbutton', { name: 'Minutes it took', exact: true }).fill('20');
  await line.getByRole('button', { name: 'Write it down', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Written down.' }).waitFor();
  await guards.getByText('drifted once', { exact: false }).waitFor();
  await waitForStep(page, 'Find the library');
  const view = await readProject(page, title);
  const [told, library] = ['Tell the first part as a story', 'Find the library'].map(name => view.tickets.find(ticket => ticket.title === name)!);
  assert.deepEqual([told!.firstStep, told!.result, library!.acceptanceCriteria], ['Say the first sentence aloud', 'Forty seconds, recorded', 'The address is in the note']);
  // The early test waits at the stage the owner chose for it.
  assert.deepEqual(view.ideas.map(idea => [idea.text, view.milestones.find(stage => stage.id === idea.milestoneId)!.title]), [['Test early: Tell it to a friend. Does it fail because of this: It is all <b>facts</b>?', 'Write']]);
  assert.deepEqual([view.log.map(entry => entry.kind), view.effort.total], [['addition', 'signal', 'addition', 'feeling'], 20]);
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
