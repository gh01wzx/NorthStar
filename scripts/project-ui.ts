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
// The stages in the order they are done in. A stage may already have its steps.
async function fillPath(card: Locator, stages: { title: string; steps?: string[] }[]) {
  const stage = (index: number) => card.getByRole('textbox', { name: 'Stage ' + index, exact: true });
  for (const [index, { title }] of stages.entries()) {
    if (index) await card.getByRole('button', { name: 'Another stage', exact: true }).click();
    await stage(index + 1).fill(title);
  }
  for (const [index, { steps = [] }] of stages.entries()) {
    for (const [place, title] of steps.entries()) {
      const row = card.getByRole('textbox', { name: `Step ${index + 1}.${place + 1}`, exact: true });
      if (!await row.count()) await card.getByRole('button', { name: `Add a step to stage ${index + 1}`, exact: true }).click();
      await row.fill(title);
    }
  }
  await card.locator('.question-recall').filter({ hasText: stages.map((item, index) => `${index + 1} ${item.title}`).join(' \u2192 ') }).waitFor();
}
// The last two pages of the start: who else it needs, and every answer once more. Then the reminder that all of it is a guess.
async function lockBook(page: Page, { next, finish }: Awaited<ReturnType<typeof questions>>) {
  await next('If this is to succeed, who needs to do something? Why would they want to?');
  await next('Look it over before you start');
  await finish();
  const reminder = page.getByRole('dialog', { name: 'All of this is a guess', exact: true });
  await reminder.getByRole('button', { name: 'Begin', exact: true }).click();
  await reminder.waitFor({ state: 'hidden' });
}
export async function beginStage(page: Page, steps: string[]) {
  const { card, finish } = await questions(page, 'Begin this stage');
  await fillRows(card, 'Step', steps);
  await finish();
}
// The crossing at the end of a stage: what there is now, whether the owner did what they hold on to, and the decision.
export async function crossOver(page: Page, stage: string, held = true) {
  const { heading, next, finish, pick } = await questions(page, 'Crossing');
  await heading(stage + ': is it there? What exactly do you have now?');
  if (held) { await next('Did you do what they do?'); await pick('Did not'); }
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
// A small project: what it will be, the way there, one way it may fail, and nothing else. Then the book is locked.
export async function newProject(page: Page, title: string, goal: string, stages: { title: string; steps?: string[] }[]): Promise<void> {
  await page.getByRole('button', { name: 'New project', exact: true }).last().click();
  const window = page.getByRole('dialog', { name: 'New project', exact: true });
  await window.getByRole('textbox', { name: 'What do you want to get done?', exact: true }).fill(title);
  await window.getByRole('button', { name: 'Think it through', exact: true }).click();
  await page.getByRole('heading', { name: title, exact: true }).waitFor();
  const start = await questions(page, 'Before the start'), { card, next } = start;
  await card.getByRole('textbox', { name: 'What are you going to do?', exact: true }).fill(goal);
  await next('How will you get there? Take it apart.');
  await fillPath(card, stages);
  await next('What do you expect to happen?');
  await card.getByRole('button', { name: 'Skip', exact: true }).click();
  await card.getByRole('heading', { name: 'If it fails, where may it die?', exact: true }).waitFor();
  for (const question of ['Who would do this with ease?', 'Does it help towards the life you want?', 'If it fails, what do you lose?', 'What do you have, and what is missing?']) await next(question);
  await next('If this is to succeed, who needs to do something? Why would they want to?'); await next('Look it over before you start');
  assert.equal(await card.locator('.actions .primary').isDisabled(), true, 'How it may fail has to be thought about.');
  for (let back = 0; back < 6; back++) await card.getByRole('button', { name: 'Previous', exact: true }).click();
  await card.getByRole('textbox', { name: 'It may die here 1', exact: true }).fill('I never begin');
  for (const question of ['Who would do this with ease?', 'Does it help towards the life you want?', 'If it fails, what do you lose?', 'What do you have, and what is missing?']) await next(question);
  await lockBook(page, start);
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

  // Only the first stage and its steps are in sight.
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
  await page.route('**/api/project-tickets/*/edit', route => route.fulfill({ status: 500, json: { error: 'Could not save local data. Try again.' } }));
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await window.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  assert.equal(await window.getByRole('textbox', { name: 'The very first move', exact: true }).inputValue(), 'Open a note');
  await page.unroute('**/api/project-tickets/*/edit');
  await window.getByRole('button', { name: 'Save', exact: true }).click();
  await window.waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('.step-details input')?.value === 'Open a note');
  await exerciseAutosaveUI(page, 'A video', TRICKY);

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
  // The window it was written in fades out first.
  await page.locator('.project-dialog').waitFor({ state: 'detached' });
  assert.equal(await page.getByText('Begin with the tower', { exact: true }).count(), 0);

  // The whole path: what belongs to what, rename, order, remove, add.
  const map = await openWindow(page, 'The whole path', 'The whole path');
  await map.locator('.map-parts').getByRole('button', { name: 'Edit Write', exact: true }).click();
  await map.getByRole('combobox', { name: 'Belongs to', exact: true }).selectOption({ label: 'The project itself' });
  await map.getByRole('button', { name: 'Save', exact: true }).click();
  await map.locator('.map-parts').waitFor({ state: 'detached' });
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
  await crossOver(page, 'Read');
  await page.getByRole('region', { name: 'The stage you are in', exact: true }).filter({ hasText: 'Stage 2 \u00b7 Write' }).waitFor();
  const stage = await questions(page, 'Begin this stage');
  await stage.card.locator('.question-recall').filter({ hasText: 'Begin with the tower' }).getByRole('button', { name: 'Add it', exact: true }).click();
  await stage.finish();
  await waitForStep(page, 'Begin with the tower');
  const second = await readProject(page, 'A video');
  assert.deepEqual([second.ideas, second.log.find(entry => entry.kind === 'gate')!.milestoneId], [[], second.milestones[0]!.id]);
  assert.deepEqual(second.personas!.map(persona => persona.traits.map(trait => [trait.text, trait.lost])), [[['Begins every part with a story', 1], ['Takes a microphone into every room', 0]]]);

  await exerciseLaterUI(page, 'A video', 'Begin with the tower');
  await exerciseSelfUI(page, 'A video');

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

// A failed automatic save remains a draft. Retry saves it, and an older reply cannot erase typing.
async function exerciseAutosaveUI(page: Page, project: string, title: string): Promise<void> {
  const card = await waitForStep(page, title), first = card.getByRole('textbox', { name: 'Start with', exact: true });
  const result = card.getByRole('textbox', { name: 'Result', exact: true });
  const saved = (await readProject(page, project)).tickets.find(step => step.title === title)!;
  const details = '**/api/project-tickets/' + saved.id + '/details', results = '**/api/project-tickets/' + saved.id + '/result';
  const failure = 'Could not save local data. Try again.';
  await page.route(details, route => route.fulfill({ status: 500, json: { error: failure } }));
  await first.fill('Retry this first move'); await first.blur();
  const alert = page.getByRole('alert').filter({ hasText: failure });
  await alert.waitFor();
  await card.getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal((await readProject(page, project)).tickets.find(step => step.id === saved.id)!.status, saved.status, 'Done waits while the draft is unsaved.');
  assert.equal(await first.inputValue(), 'Retry this first move');
  await page.unroute(details);
  const retried = page.waitForResponse(response => response.url().endsWith('/' + saved.id + '/details') && response.ok());
  await alert.getByRole('button', { name: 'Retry', exact: true }).click(); await retried;
  await alert.waitFor({ state: 'hidden' });
  assert.equal((await readProject(page, project)).tickets.find(step => step.id === saved.id)!.firstStep, 'Retry this first move');

  let release!: () => void, received!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; }), arrived = new Promise<void>(resolve => { received = resolve; });
  await page.route(details, async route => { const reply = await route.fetch(); received(); await held; await route.fulfill({ response: reply }); });
  await first.fill('Earlier reply'); await first.blur(); await arrived;
  await first.fill('Still typing');
  const replied = page.waitForResponse(response => response.url().endsWith('/' + saved.id + '/details') && response.ok());
  release(); await replied; await page.unroute(details);
  assert.equal(await first.inputValue(), 'Still typing');
  const typed = page.waitForResponse(response => response.url().endsWith('/' + saved.id + '/details') && response.ok());
  await first.blur(); await typed;
  assert.equal((await readProject(page, project)).tickets.find(step => step.id === saved.id)!.firstStep, 'Still typing');

  // The server saved this one, but its reply was lost. Repeating the text must still be safe.
  await page.route(results, async route => { await route.fetch(); await route.fulfill({ status: 500, json: { error: failure } }); });
  await result.fill('A result kept through a lost reply'); await result.blur(); await alert.waitFor();
  await page.unroute(results);
  const resultRetry = page.waitForResponse(response => response.url().endsWith('/' + saved.id + '/result') && response.ok());
  await alert.getByRole('button', { name: 'Retry', exact: true }).click(); await resultRetry; await alert.waitFor({ state: 'hidden' });
  assert.equal((await readProject(page, project)).tickets.find(step => step.id === saved.id)!.result, 'A result kept through a lost reply');
  const restored = page.waitForResponse(response => response.url().endsWith('/' + saved.id + '/details') && response.ok());
  await first.fill(saved.firstStep); await first.blur(); await restored;
}

/** Nine questions, one at a time, with a save that fails. Locked answers stay; a line can be added. */
async function exerciseBookUI(page: Page, title: string): Promise<void> {
  const start = await questions(page, 'Before the start'), { card, heading, next, pick } = start;
  const line = (name: string) => card.getByRole('textbox', { name, exact: true });
  await heading('What are you going to do?');
  const primary = card.locator('.actions .primary');
  assert.equal(await primary.isDisabled(), true);
  await page.route('**/api/projects/*/book', route => route.fulfill({ status: 500, json: { error: 'Could not save local data. Try again.' } }));
  const want = line('What are you going to do?');
  await want.fill('Ten minutes, online');
  await card.getByRole('alert').filter({ hasText: 'Could not save local data.' }).waitFor();
  await page.unroute('**/api/projects/*/book');
  await next('How will you get there? Take it apart.');
  // The goal stands over the path: the stages together are all of it.
  await card.locator('.path-goal').filter({ hasText: 'Ten minutes, online' }).waitFor();
  await card.getByRole('button', { name: 'Previous', exact: true }).click();
  await heading('What are you going to do?');
  assert.equal(await want.inputValue(), 'Ten minutes, online');
  await next('How will you get there? Take it apart.');
  await fillPath(card, [{ title: 'Read', steps: ['Find the library'] }, { title: 'Write' }, { title: 'Record' }, { title: 'Publish' }]);
  // What was written is saved without greying out the page or taking the cursor away.
  await line('Stage 4').focus(); await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Stage 4');
  // Enter leads from a stage to its steps, and from an empty step to the next stage.
  await line('Stage 2').press('Enter'); await page.keyboard.type('Write the first line'); await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Stage 3');
  await card.getByRole('button', { name: 'Delete Write the first line', exact: true }).click();
  // The text is a part of the recording, so it stands inside it and still comes first.
  await card.getByRole('region', { name: 'Stage 2', exact: true }).getByRole('combobox', { name: 'Belongs to', exact: true }).selectOption({ label: 'Record' });
  await card.getByRole('region', { name: 'Stage 3', exact: true }).getByRole('region', { name: 'Stage 2', exact: true }).waitFor();
  assert.deepEqual([await line('Stage 2').inputValue(), await line('Stage 3').inputValue()], ['Write', 'Record']);
  await next('What do you expect to happen?');
  await line('Because I do this').fill('A first line that asks'); await line('this happens').fill('people stay'); await line('and so I see').fill('30% to the end');
  await card.getByRole('button', { name: 'Another guess', exact: true }).click();
  await next('If it fails, where may it die?');
  await line('It may die here 1').fill('It is all <b>facts</b>'); await line('It may die here 1').press('Enter'); await page.keyboard.type('I only collect material');
  await next('Who would do this with ease?');
  await line('A new persona').fill('Professional writer'); await line('A new persona').press('Enter');
  assert.equal(await card.getByRole('button', { name: 'Professional writer', exact: true }).getAttribute('aria-pressed'), 'true');
  await card.getByRole('region', { name: 'It is all <b>facts</b>', exact: true }).getByRole('textbox').fill('Begins every part with a story');
  await card.getByRole('button', { name: 'Something else they do', exact: true }).click();
  await next('Does it help towards the life you want?');
  await pick('It helps'); await line('Because when this is done, it brings me').fill('Viewers'); await line('and that helps me').fill('Work for myself');
  await next('If it fails, what do you lose?');
  await line('I lose 1').fill('A month of evenings');
  await next('What do you have, and what is missing?');
  await pick('In 30 days'); await card.getByRole('button', { name: '3 h', exact: true }).click();
  // The habit that gives its time is made right here.
  await card.getByRole('button', { name: 'Make a new daily habit for it', exact: true }).click();
  const habit = card.getByRole('region', { name: 'Make a new daily habit for it', exact: true });
  assert.equal(await habit.getByRole('spinbutton', { name: 'Minutes a day', exact: true }).inputValue(), '25');
  await habit.getByRole('textbox', { name: 'Habit', exact: true }).fill('Work on the video');
  await habit.getByRole('textbox', { name: 'Way in: the first small move', exact: true }).fill('Open the draft');
  await habit.getByRole('button', { name: 'Make the habit', exact: true }).click();
  await habit.waitFor({ state: 'hidden' });
  assert.equal(await card.getByRole('button', { name: 'Work on the video', exact: true }).getAttribute('aria-pressed'), 'true');
  // What is missing is solved by a step, one that is there or one that is made here.
  await line('I have 1').fill('A camera');
  await line('Still missing 1').fill('A microphone');
  const solve = card.getByRole('combobox', { name: 'The step that gets it: A microphone', exact: true });
  assert.deepEqual((await solve.locator('option').allTextContents()).slice(0, 3), ['Choose a step', '1.1 Find the library', '+ A new step in: 1 Read']);
  await solve.selectOption({ label: '+ A new step in: 3 Record' });
  await line('Name of the new step').fill('Borrow a microphone');
  await lockBook(page, start);
  await page.getByRole('status').filter({ hasText: 'Locked.' }).waitFor();
  const view = await readProject(page, title), { answers, lockedAt } = view.book!, borrow = view.tickets.find(step => step.title === 'Borrow a microphone')!;
  assert.deepEqual([lockedAt !== null, answers.guesses.map(guess => guess.sign), answers.deaths.map(death => death.text), answers.personas, answers.holds.map(hold => [hold.text, hold.persona]), answers.life, answers.losses, answers.hours, answers.habitIds.length, answers.have],
    [true, ['30% to the end'], ['It is all <b>facts</b>', 'I only collect material'], ['Professional writer'], [['Begins every part with a story', 'Professional writer']], 'yes', ['A month of evenings'], 3, 1, ['A camera']]);
  assert.deepEqual([view.milestones.map(stage => stage.title), answers.lacks.map(lack => lack.stepId), view.milestones.find(stage => stage.id === borrow.milestoneId)!.title], [['Read', 'Write', 'Record', 'Publish'], [borrow.id], 'Record']);
  assert.deepEqual(view.milestones.map(stage => view.milestones.find(item => item.id === stage.parent)?.title ?? null), [null, 'Record', null, null]);
  // Who it is done like is on every page of it.
  await page.locator('.persona-tag').filter({ hasText: 'Professional writer' }).waitFor();
  await page.locator('.project-header').getByRole('button', { name: 'The book', exact: true }).click();
  await page.locator('.persona-tag').filter({ hasText: 'Professional writer' }).waitFor();
  await page.locator('.answer-chain').filter({ hasText: 'A microphone' }).filter({ hasText: '3.1 Borrow a microphone' }).waitFor();
  await page.getByRole('button', { name: 'Add to: What are you going to do?', exact: true }).click();
  await page.getByRole('textbox', { name: 'Add to it', exact: true }).fill('Someone who knows nothing about it');
  await page.getByRole('button', { name: 'Write it down', exact: true }).click();
  await page.locator('.book-more').filter({ hasText: 'Someone who knows nothing about it' }).waitFor();
  assert.equal(await page.locator('.book b').filter({ hasText: 'facts' }).count(), 0);
  await page.getByRole('button', { name: 'Back to the work', exact: true }).click();
}

/** Puts a whole stage into Later, gives a step a day there, and takes another one out again. */
async function exerciseLaterUI(page: Page, project: string, step: string): Promise<void> {
  await page.getByRole('button', { name: 'Put the stage into Personal', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'In Later.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Put the stage into Personal', exact: true }).count(), 0);
  await workspace(page, 'Personal');
  await page.getByRole('navigation', { name: 'Personal views', exact: true }).getByRole('button', { name: /^Later/ }).click();
  const row = page.locator('.someday-row').filter({ hasText: step });
  await row.locator('.task-project').filter({ hasText: project }).waitFor();
  assert.equal(await row.getByRole('button', { name: 'Make a project', exact: true }).count(), 0);
  await row.getByRole('button', { name: 'Delete ' + step, exact: true }).click();
  await row.getByText('Take it out of Later? The step stays in its project.', { exact: true }).waitFor();
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await row.waitFor({ state: 'hidden' });
  await workspace(page, 'Projects');
  await openProject(page, project);
  await waitForStep(page, step);
  await page.getByRole('button', { name: 'Put the stage into Personal', exact: true }).waitFor();
}

/** The pages that belong to no single project: personas with their lines, and the life the owner wants. */
async function exerciseSelfUI(page: Page, project: string): Promise<void> {
  const views = page.getByRole('navigation', { name: 'Project views', exact: true });
  await page.locator('.persona-tag').click();
  const card = page.getByRole('region', { name: 'Professional writer', exact: true });
  await card.getByText('Begins every part with a story', { exact: false }).waitFor();
  await card.getByText('Only thought \u00b7 not held: 1 \u00b7 from A video', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Something else they do', exact: true }).click();
  await card.getByRole('textbox', { name: 'Something else they do', exact: true }).fill('Reads widely');
  await page.keyboard.press('Enter');
  await card.getByRole('button', { name: 'Edit Reads widely', exact: true }).click();
  await card.getByRole('textbox', { name: 'What they do', exact: true }).fill('Reads every day');
  await page.keyboard.press('Enter');
  await card.getByRole('button', { name: 'Set aside Reads every day', exact: true }).click();
  await card.getByRole('button', { name: 'Set aside (1)', exact: true }).click();
  await card.getByRole('button', { name: 'Bring back Reads every day', exact: true }).click();
  await card.getByRole('button', { name: 'Set aside Reads every day', exact: true }).waitFor();
  await page.getByRole('button', { name: 'A new persona', exact: true }).click();
  await page.getByRole('textbox', { name: 'A new persona', exact: true }).fill('Editor');
  await page.keyboard.press('Enter');
  await page.getByRole('region', { name: 'Editor', exact: true }).getByRole('button', { name: 'Delete Editor', exact: true }).click();
  await page.getByRole('region', { name: 'Editor', exact: true }).waitFor({ state: 'hidden' });
  await views.getByRole('button', { name: 'Ideal life', exact: true }).click();
  await page.getByRole('textbox', { name: 'The life you want', exact: true }).fill('A morning without a clock');
  await page.getByRole('status').filter({ hasText: 'Saved.' }).waitFor();
  await views.getByRole('button', { name: 'Personas', exact: true }).click();
  await card.waitFor();
  await openProject(page, project);
  assert.equal((await readProject(page, project)).life, 'A morning without a clock');
  // Archived: out of the lists, its record kept, and back with one click. Deleting stands right below.
  const settings = await openWindow(page, 'Settings', 'Project settings');
  await settings.getByRole('button', { name: 'Delete project', exact: true }).click();
  assert.equal(await settings.getByRole('button', { name: 'Delete project permanently', exact: true }).isDisabled(), true, 'One click deletes nothing.');
  await settings.getByRole('button', { name: 'Keep', exact: true }).click();
  await settings.getByRole('button', { name: 'Archive the project', exact: true }).click();
  await settings.getByRole('status').filter({ hasText: 'Archived.' }).waitFor();
  await settings.getByRole('button', { name: 'Delete project', exact: true }).waitFor();
  await closeWindow(page, 'Project settings');
  await page.getByRole('region', { name: 'Archived', exact: true }).waitFor();
  await page.getByRole('button', { name: 'All projects', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Open ' + project, exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Archived (1)', exact: true }).click();
  await page.getByRole('button', { name: 'Open ' + project, exact: true }).click();
  await page.getByRole('region', { name: 'Archived', exact: true }).getByRole('button', { name: 'Bring it back', exact: true }).click();
  await page.getByRole('region', { name: 'Archived', exact: true }).waitFor({ state: 'hidden' });
  assert.equal((await readProject(page, project)).projects[0]!.archivedAt, null);
  // The book shows how the path changed since the start.
  await page.locator('.project-header').getByRole('button', { name: 'The book', exact: true }).click();
  const changes = page.getByRole('region', { name: 'How the path changed', exact: true });
  await changes.getByText('The project was archived', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Back to the work', exact: true }).click();
}

/** The rules against failing stay in sight. After a drift, putting it right is the step in front. */
async function exerciseGuardsUI(page: Page, title: string): Promise<void> {
  const guards = page.getByRole('region', { name: 'What to hold on to', exact: true });
  await guards.getByText('Begins every part with a story', { exact: true }).waitFor();
  await guards.getByText('Professional writer \u00b7 Or else: It is all <b>facts</b>', { exact: true }).waitFor();
  await guards.getByText('I only collect material', { exact: true }).waitFor();
  await guards.getByRole('button', { name: 'I drifted: Begins every part with a story', exact: true }).click();
  const right = guards.getByRole('form', { name: 'Put it right', exact: true });
  await right.getByRole('textbox').fill('Tell the first part as a story');
  await right.getByRole('button', { name: 'Do this first', exact: true }).click();
  // What is thought of on the way is added, and becomes a line of the persona.
  await guards.getByRole('button', { name: 'Another way it may fail', exact: true }).click();
  const more = guards.getByRole('form', { name: 'Another way it may fail', exact: true });
  await more.getByRole('textbox', { name: 'It may die here', exact: true }).fill('The room is too loud');
  await more.getByRole('textbox', { name: 'What would they do, so that it does not die here?', exact: true }).fill('Takes a microphone into every room');
  assert.equal(await more.getByRole('combobox', { name: 'Persona', exact: true }).inputValue(), 'Professional writer');
  await more.getByRole('button', { name: 'Add', exact: true }).click();
  await guards.getByText('Takes a microphone into every room', { exact: true }).waitFor();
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
