import { isTicketStatus, TRAIL_SUBJECTS } from './projects.ts';
import type { HabitChoice, Project, Milestone, ProjectIdea, ProjectTicket, ProjectView, StepHabit, TrailEntry } from './projects.ts';
import { ENTRY_KINDS, isAnswers } from './book.ts';
import type { Book, Effort, LogEntry } from './book.ts';
import { reachesTicket } from './dependencies.ts';
import { isPersonas } from './personas.ts';
import { parseGitHubRepository } from './github.ts';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}
function project(value: unknown): value is Project {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string'
    && typeof value.description === 'string' && typeof value.coding === 'boolean' && timestamp(value.createdAt) && (value.archivedAt === null || timestamp(value.archivedAt));
}
function milestone(value: unknown): value is Milestone {
  return record(value) && typeof value.id === 'string' && typeof value.title === 'string' && typeof value.description === 'string'
    && typeof value.projectId === 'string' && (value.parent === null || typeof value.parent === 'string') && (value.finishedAt === null || timestamp(value.finishedAt)) && timestamp(value.createdAt);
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
    && typeof value.acceptanceCriteria === 'string' && typeof value.firstStep === 'string' && typeof value.result === 'string' && (value.minutes === null || typeof value.minutes === 'number')
    && (value.startedAt === null || timestamp(value.startedAt)) && (value.doneAt === null || timestamp(value.doneAt)) && isTicketStatus(value.status)
    && typeof value.blockReason === 'string' && value.blockReason.length <= 1000
    && (value.executionMode === 'manual' && value.coding === undefined || value.executionMode === 'codex' && coding(value.coding))
    && timestamp(value.createdAt) && timestamp(value.updatedAt);
}
function book(value: unknown): value is Book {
  return record(value) && isAnswers(value.answers) && timestamp(value.startedAt) && (value.lockedAt === null || timestamp(value.lockedAt));
}
function entry(value: unknown): value is LogEntry {
  return record(value) && typeof value.id === 'string' && ENTRY_KINDS.some(kind => kind === value.kind) && record(value.data) && timestamp(value.at)
    && (value.ticketId === null || typeof value.ticketId === 'string') && (value.milestoneId === null || typeof value.milestoneId === 'string');
}
function effort(value: unknown): value is Effort {
  return record(value) && typeof value.total === 'number' && typeof value.week === 'number' && Array.isArray(value.weeks)
    && value.weeks.every(week => record(week) && typeof week.week === 'string' && typeof week.minutes === 'number');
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
export function parseTrail(value: unknown): TrailEntry[] {
  const kept = (side: unknown) => side === null || record(side);
  if (!Array.isArray(value) || !value.every(item => record(item) && TRAIL_SUBJECTS.includes(item.subject as TrailEntry['subject']) && typeof item.subjectId === 'string'
    && ['add', 'edit', 'remove'].includes(item.change as string) && kept(item.before) && kept(item.after) && typeof item.at === 'string')) throw new Error('Could not read the changes of this project.');
  return value as TrailEntry[];
}
export function parseProjectView(value: unknown): ProjectView {
  const fail = () => new Error('Could not read your projects. Restart NorthStar and try again.');
  if (!record(value) || !Array.isArray(value.projects) || !value.projects.every(project)
    || !Array.isArray(value.milestones) || !value.milestones.every(milestone)
    || !Array.isArray(value.tickets) || !value.tickets.every(ticket)
    || !Array.isArray(value.dependencies)
    || !value.dependencies.every(link => record(link) && typeof link.ticketId === 'string' && typeof link.prerequisiteId === 'string')
    || (value.selectedProjectId !== null && typeof value.selectedProjectId !== 'string')
    || !Array.isArray(value.ideas) || !value.ideas.every(idea)
    || !record(value.parts) || !Object.values(value.parts).every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string'))
    || value.book !== null && !book(value.book) || !Array.isArray(value.log) || !value.log.every(entry) || !effort(value.effort)
    || value.habits !== undefined && (!record(value.habits) || !Object.values(value.habits).every(habit))
    || value.habitChoices !== undefined && (!Array.isArray(value.habitChoices) || !value.habitChoices.every(choice))
    || value.activeOn !== undefined && (typeof value.activeOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.activeOn))
    || value.later !== undefined && (!Array.isArray(value.later) || !value.later.every(id => typeof id === 'string'))
    || value.personas !== undefined && !isPersonas(value.personas) || value.life !== undefined && typeof value.life !== 'string'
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
    book: value.book, log: value.log, effort: value.effort,
    ...(value.habits === undefined ? {} : { habits: value.habits as NonNullable<ProjectView['habits']> }),
    ...(value.habitChoices === undefined ? {} : { habitChoices: value.habitChoices }),
    ...(value.activeOn === undefined ? {} : { activeOn: value.activeOn as string }),
    ...(value.later === undefined ? {} : { later: value.later as string[] }), ...(value.personas === undefined ? {} : { personas: value.personas }), ...(value.life === undefined ? {} : { life: value.life as string }),
    ...(value.planned === undefined ? {} : { planned: value.planned as Record<string, string> }) };
}
