import { isTicketStatus } from '../shared/projects.ts';
import type { EntityDraft, ProjectDraft, TicketDraft, TicketDetailsDraft, TicketStatus } from '../shared/projects.ts';

export class ProjectInputError extends Error {}
export class ProjectNotFoundError extends Error {}

function record(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null ? input as Record<string, unknown> : {};
}
export function entityInput(input: unknown): EntityDraft {
  const value = record(input);
  if (typeof value.title !== 'string' || !value.title.trim() || value.title.trim().length > 300) {
    throw new ProjectInputError('Enter a title with 1 to 300 characters.');
  }
  const description = value.description ?? '';
  if (typeof description !== 'string' || description.length > 2000) {
    throw new ProjectInputError('Keep the description within 2000 characters.');
  }
  return { title: value.title.trim(), description };
}
export function projectInput(input: unknown): ProjectDraft {
  const { coding } = record(input);
  if (coding !== undefined && typeof coding !== 'boolean') throw new ProjectInputError('Choose whether this project is about code.');
  return { ...entityInput(input), ...(coding === undefined ? {} : { coding }) };
}
export function ideaInput(input: unknown): { text: string; milestoneId: string | null } {
  const { text, milestoneId } = record(input);
  if (typeof text !== 'string' || !text.trim() || text.trim().length > 1000) throw new ProjectInputError('Write the idea in 1 to 1000 characters.');
  return { text: text.trim(), milestoneId: typeof milestoneId === 'string' && milestoneId ? milestoneId : null };
}
export function parentId(input: unknown, field: 'projectId' | 'milestoneId'): string {
  const id = record(input)[field];
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) {
    throw new ProjectInputError(field === 'projectId' ? 'Choose a project.' : 'Choose a milestone.');
  }
  return id;
}
// The stage another one belongs to, when the caller says something about it.
export function ownerInput(input: unknown): string | null | undefined {
  const { parent } = record(input);
  if (parent !== undefined && parent !== null && (typeof parent !== 'string' || !/^[a-f0-9-]{36}$/.test(parent))) throw new ProjectInputError('Choose a stage of this project.');
  return parent;
}
export function ticketDetailsInput(input: unknown): TicketDetailsDraft {
  const value = record(input);
  if (value.executionMode !== undefined && value.executionMode !== 'manual' && value.executionMode !== 'codex') {
    throw new ProjectInputError('Choose Manual or Coding work.');
  }
  const acceptanceCriteria = value.acceptanceCriteria ?? '';
  if (typeof acceptanceCriteria !== 'string' || acceptanceCriteria.length > 2000) {
    throw new ProjectInputError('Keep acceptance criteria within 2000 characters.');
  }
  const { firstStep, minutes } = value;
  if (firstStep !== undefined && (typeof firstStep !== 'string' || firstStep.length > 500)) throw new ProjectInputError('Keep the first move within 500 characters.');
  if (minutes !== undefined && minutes !== null && (!Number.isInteger(minutes) || Number(minutes) < 1 || Number(minutes) > 600)) {
    throw new ProjectInputError('Choose 1 to 600 minutes.');
  }
  return { ...entityInput(input), acceptanceCriteria,
    ...(firstStep === undefined ? {} : { firstStep: firstStep.trim() }), ...(minutes === undefined ? {} : { minutes: minutes as number | null }),
    ...(value.executionMode === undefined ? {} : { executionMode: value.executionMode as 'manual' | 'codex' }) };
}
export function ticketInput(input: unknown): TicketDraft {
  return { ...ticketDetailsInput(input), milestoneId: parentId(input, 'milestoneId') };
}
export function ticketStatus(input: unknown): TicketStatus {
  if (!isTicketStatus(input)) throw new ProjectInputError('Choose a valid ticket status.');
  return input;
}
export function noteInput(input: unknown): string {
  const value = record(input).text;
  if (typeof value !== 'string' || value.length > 4000) throw new ProjectInputError('Keep the note within 4000 characters.');
  return value.trim();
}
export function blockerInput(input: unknown): string {
  const value = record(input).reason;
  if (typeof value !== 'string' || value.length > 1000) throw new ProjectInputError('Describe the blocker using at most 1000 characters, or clear it explicitly.');
  return value.trim();
}
export function prerequisiteInput(input: unknown): string[] {
  const ids = record(input).prerequisiteIds;
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id))
    || new Set(ids).size !== ids.length) throw new ProjectInputError('Choose each prerequisite once from this project.');
  return [...ids].sort();
}
