import { isTicketStatus } from './projects.ts';
import type { HabitChoice, Project, Milestone, ProjectIdea, ProjectTicket, ProjectView, StepHabit } from './projects.ts';
import { reachesTicket } from './dependencies.ts';
import { parseGitHubRepository } from './github.ts';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}
function project(value: unknown): value is Project {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && typeof value.description === 'string' && typeof value.coding === 'boolean' && timestamp(value.createdAt);
}
function milestone(value: unknown): value is Milestone {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.description === 'string'
    && typeof value.projectId === 'string' && (value.finishedAt === null || timestamp(value.finishedAt)) && timestamp(value.createdAt);
}
function idea(value: unknown): value is ProjectIdea {
  return record(value) && typeof value.id === 'string' && (value.milestoneId === null || typeof value.milestoneId === 'string')
    && typeof value.text === 'string' && timestamp(value.createdAt);
}
function choice(value: unknown): value is HabitChoice {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string' && (value.unit === 'minutes' || value.unit === 'count');
}
function habit(value: unknown): value is StepHabit {
  return choice(value) && 'amount' in value && typeof value.amount === 'number' && 'target' in value && (value.target === null || typeof value.target === 'number');
}
function ticket(value: unknown): value is ProjectTicket {
  return record(value) && typeof value.id === 'string' && typeof value.projectId === 'string'
    && typeof value.milestoneId === 'string'
    && typeof value.title === 'string' && typeof value.description === 'string'
    && typeof value.acceptanceCriteria === 'string' && typeof value.firstStep === 'string' && (value.minutes === null || typeof value.minutes === 'number') && isTicketStatus(value.status)
    && typeof value.blockReason === 'string' && value.blockReason.length <= 1000
    && (value.executionMode === 'manual' && value.coding === undefined || value.executionMode === 'codex' && coding(value.coding))
    && timestamp(value.createdAt) && timestamp(value.updatedAt);
}
function coding(value: unknown): boolean {
  if (!record(value)) return false;
  try {
    if (value.repository !== null) parseGitHubRepository(value.repository);
    return value.issueNumber === null || (value.repository !== null && typeof value.issueNumber === 'number'
      && Number.isSafeInteger(value.issueNumber) && value.issueNumber > 0);
  } catch { return false; }
}
export function parseProject(value: unknown): Project {
  if (!project(value)) throw new Error('Invalid stored project.');
  return value;
}
export function parseMilestone(value: unknown): Milestone {
  if (!milestone(value)) throw new Error('Invalid stored milestone.');
  return value;
}
export function parseProjectTicket(value: unknown): ProjectTicket {
  if (!ticket(value)) throw new Error('Invalid stored project ticket.');
  return value;
}
export function parseProjectView(value: unknown): ProjectView {
  const fail = () => new Error('Could not read your projects. Restart FocusFlow and try again.');
  if (!record(value) || !Array.isArray(value.projects) || !value.projects.every(project)
    || !Array.isArray(value.milestones) || !value.milestones.every(milestone)
    || !Array.isArray(value.tickets) || !value.tickets.every(ticket)
    || !Array.isArray(value.dependencies)
    || !value.dependencies.every(link => record(link) && typeof link.ticketId === 'string' && typeof link.prerequisiteId === 'string')
    || (value.selectedProjectId !== null && typeof value.selectedProjectId !== 'string')
    || !Array.isArray(value.ideas) || !value.ideas.every(idea)
    || !record(value.parts) || !Object.values(value.parts).every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string'))
    || value.habits !== undefined && (!record(value.habits) || !Object.values(value.habits).every(habit))
    || value.habitChoices !== undefined && (!Array.isArray(value.habitChoices) || !value.habitChoices.every(choice))
    || value.planned !== undefined && (!record(value.planned) || !Object.values(value.planned).every(day => typeof day === 'string'))) throw fail();
  const selected = value.selectedProjectId;
  const milestones = value.milestones;
  if (selected !== null && !value.projects.some(item => item.id === selected)) throw fail();
  if (value.milestones.some(item => item.projectId !== selected)
    || value.tickets.some(item => item.projectId !== selected
      || !milestones.some(parent => parent.id === item.milestoneId))) throw fail();
  const dependencies = value.dependencies as ProjectView['dependencies'];
  const ids = new Set(value.tickets.map(ticket => ticket.id));
  if (dependencies.some(link => !ids.has(link.ticketId) || !ids.has(link.prerequisiteId)
    || reachesTicket(link.prerequisiteId, link.ticketId, dependencies))
    || new Set(dependencies.map(link => link.ticketId + '/' + link.prerequisiteId)).size !== dependencies.length) throw fail();
  return { projects: value.projects, selectedProjectId: selected, milestones: value.milestones, tickets: value.tickets, dependencies,
    ideas: value.ideas, parts: value.parts as ProjectView['parts'],
    ...(value.habits === undefined ? {} : { habits: value.habits as NonNullable<ProjectView['habits']> }),
    ...(value.habitChoices === undefined ? {} : { habitChoices: value.habitChoices }),
    ...(value.planned === undefined ? {} : { planned: value.planned as Record<string, string> }) };
}
