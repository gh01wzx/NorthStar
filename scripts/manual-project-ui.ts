import assert from 'node:assert/strict';
import type { Page, Request } from 'playwright-core';
import type { ProjectView } from '../src/shared/projects.ts';
import type { TaskView } from '../src/shared/tasks.ts';
import { addPersonalTask } from './task-window-ui.ts';
import { beginStage, crossOver, finishStep, newProject, questions, readProject, waitForStep, workspace } from './project-ui.ts';

const PROJECT = 'Complete a reading exercise';
const CLOSED = 'This project is over. Its book stays.';
const personalTitle = 'Personal task stays separate';
const personalView = (page: Page) => page.evaluate(async () => (await fetch('/api/tasks')).json()) as Promise<TaskView>;

/** Two stages and three steps from the first idea to the finish, without AI, code or GitHub. */
export async function completeManualProject(page: Page): Promise<ProjectView> {
  let forbidden = 0;
  const observe = (request: Request) => {
    if (request.method() === 'POST' && /\/(?:publication\/publish|notes\/|work|github\/start)$/.test(new URL(request.url()).pathname)) forbidden++;
  };
  page.on('request', observe);
  try {
    await addPersonalTask(page, personalTitle);
    const beforePersonal = (await personalView(page)).due;
    await workspace(page, 'Projects');
    await newProject(page, PROJECT, 'One sentence that says what matters', [{ title: 'Read', steps: ['Read the sample paragraph'] }, { title: 'Write' }]);
    await finishStep(page, 'Read the sample paragraph');
    await crossOver(page, 'Read', false);
    await beginStage(page, ['Write a one-line summary', 'Compare it with the paragraph']);
    await finishStep(page, 'Write a one-line summary');
    await waitForStep(page, 'Compare it with the paragraph');
    await finishStep(page, 'Compare it with the paragraph');
    await page.getByRole('button', { name: 'Yes, it is there', exact: true }).click();
    const { card, next, finish, pick } = await questions(page, 'Looking back');
    await card.getByRole('textbox').fill('It took less than I thought'); await pick('It is done');
    await next('Where did it die, or nearly?'); await pick('I never begin');
    await next('What did they teach you? New lines for a persona');
    await card.getByRole('combobox', { name: 'Persona', exact: true }).fill('Reader'); await card.getByRole('textbox', { name: 'What they do', exact: true }).fill('Writes one line right after reading');
    await next('How does it feel, and what does it leave you?'); await card.getByRole('textbox').fill('Light');
    await finish();
    await page.getByRole('heading', { name: CLOSED, exact: true }).waitFor();
    const saved = await readProject(page, PROJECT);
    assert.equal(saved.milestones.length, 2); assert.equal(saved.tickets.length, 3);
    assert.ok(saved.milestones.every(stage => stage.finishedAt) && saved.tickets.every(ticket => ticket.status === 'done' && ticket.executionMode === 'manual' && ticket.coding === undefined));
    assert.deepEqual(saved.log.map(entry => entry.kind), ['gate', 'review']);
    assert.deepEqual(saved.personas!.map(persona => [persona.name, persona.traits.map(trait => trait.text)]), [['Reader', ['Writes one line right after reading']]]);
    assert.deepEqual((await personalView(page)).due, beforePersonal);
    assert.equal(forbidden, 0); return saved;
  } finally { page.off('request', observe); }
}

export async function verifyCompletedManualProject(page: Page, expected: ProjectView): Promise<void> {
  await page.getByText(personalTitle, { exact: true }).waitFor();
  await workspace(page, 'Projects');
  await page.getByRole('button', { name: 'Finished projects (1)', exact: true }).click();
  await page.getByRole('button', { name: 'Open ' + PROJECT, exact: true }).click();
  await page.getByRole('heading', { name: CLOSED, exact: true }).waitFor();
  assert.deepEqual(await readProject(page, PROJECT), expected);
}
