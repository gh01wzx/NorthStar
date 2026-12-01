import assert from 'node:assert/strict';
import type { Page, Request } from 'playwright-core';
import type { ProjectView } from '../src/shared/projects.ts';
import type { TaskView } from '../src/shared/tasks.ts';
import { addPersonalTask } from './task-window-ui.ts';
import { beginStage, choosePath, crossOver, finishStep, newProject, questions, readProject, waitForStep, workspace } from './project-ui.ts';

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
    await newProject(page, PROJECT, 'One sentence that says what matters');
    await choosePath(page, ['Read', 'Write']);
    await beginStage(page, 'Begin this stage', ['Read the sample paragraph']);
    await finishStep(page, 'Read the sample paragraph');
    await crossOver(page);
    await beginStage(page, 'Begin this stage', ['Write a one-line summary', 'Compare it with the paragraph']);
    await finishStep(page, 'Write a one-line summary');
    await waitForStep(page, 'Compare it with the paragraph');
    await finishStep(page, 'Compare it with the paragraph');
    await page.getByRole('button', { name: 'Look back', exact: true }).click();
    const { card, next, finish, pick } = await questions(page, 'Looking back');
    await card.getByRole('textbox').fill('It took less than I thought');
    await next('What decided it?'); await pick('The direction');
    await next('What would you do again, and what differently?');
    await next('How does it feel?'); await card.getByRole('textbox').fill('Light');
    await next('What does it leave behind?');
    await finish();
    await page.getByRole('heading', { name: CLOSED, exact: true }).waitFor();
    const saved = await readProject(page, PROJECT);
    assert.equal(saved.milestones.length, 2); assert.equal(saved.tickets.length, 3);
    assert.ok(saved.milestones.every(stage => stage.finishedAt) && saved.tickets.every(ticket => ticket.status === 'done' && ticket.executionMode === 'manual' && ticket.coding === undefined));
    assert.deepEqual(saved.log.map(entry => entry.kind), ['gate', 'review']);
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
