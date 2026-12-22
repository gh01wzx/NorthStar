import { isTicketBlocked } from './dependencies.ts';
import type { Milestone, ProjectTicket, ProjectView } from './projects.ts';
import { parentOf } from './stages.ts';

// Where a project stands: one stage, and one small step in front.
export interface Place {
  // The first stage that is not finished. Null before the first stage and after the last.
  stage: Milestone | null;
  // The stage it belongs to, if any.
  owner: Milestone | null;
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
// The ids of a stage with one step brought to the front: what is done keeps its place before it.
export function inFront(tickets: ProjectTicket[], stageId: string | null, id: string): string[] {
  const others = tickets.filter(ticket => ticket.milestoneId === stageId && ticket.id !== id);
  const at = others.findIndex(ticket => ticket.status !== 'done'), place = at < 0 ? others.length : at;
  return [...others.slice(0, place).map(ticket => ticket.id), id, ...others.slice(place).map(ticket => ticket.id)];
}
export function placeOf(view: ProjectView): Place {
  const index = view.milestones.findIndex(stage => !stage.finishedAt), stage = view.milestones[index] ?? null;
  const steps = stage ? stepsOf(view, stage.id) : [];
  const open = steps.filter(step => step.status !== 'done');
  const waiting = open.filter(step => step.status === 'review' || isTicketBlocked(step, view.tickets, view.dependencies));
  const ready = open.filter(step => !waiting.includes(step));
  return { stage, owner: stage && parentOf(view.milestones, stage), number: index + 1, stages: view.milestones.length, steps, done: steps.length - open.length, now: ready[0] ?? null, next: ready[1] ?? null, waiting };
}
// Longer than this and a step is worth cutting once more.
export const STEP_MINUTES = 30;
