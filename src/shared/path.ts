import { isTicketBlocked } from './dependencies.ts';
import type { Milestone, ProjectTicket, ProjectView } from './projects.ts';

// Where a project stands: one stage, and one small step in front.
export interface Place {
  // The first stage that is not finished. Null before the first stage and after the last.
  stage: Milestone | null;
  number: number;
  stages: number;
  // The steps of the stage in order, without those that were cut into smaller ones.
  steps: ProjectTicket[];
  done: number;
  now: ProjectTicket | null;
  next: ProjectTicket | null;
  // Open steps that cannot be worked on: they wait for something, or for a review on GitHub.
  waiting: ProjectTicket[];
}
export const stepsOf = (view: ProjectView, stageId: string) => view.tickets.filter(ticket => ticket.milestoneId === stageId && !view.parts[ticket.id]);
export function placeOf(view: ProjectView): Place {
  const index = view.milestones.findIndex(stage => !stage.finishedAt), stage = view.milestones[index] ?? null;
  const steps = stage ? stepsOf(view, stage.id) : [];
  const open = steps.filter(step => step.status !== 'done');
  const waiting = open.filter(step => step.status === 'review' || isTicketBlocked(step, view.tickets, view.dependencies));
  const ready = open.filter(step => !waiting.includes(step));
  return { stage, number: index + 1, stages: view.milestones.length, steps, done: steps.length - open.length, now: ready[0] ?? null, next: ready[1] ?? null, waiting };
}
// Longer than this and a step is worth cutting once more.
export const STEP_MINUTES = 30;
