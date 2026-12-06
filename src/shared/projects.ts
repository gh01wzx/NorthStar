import type { Book, Effort, LogEntry } from './book.ts';
import type { Persona } from './personas.ts';

export const TICKET_STATUSES = ['backlog', 'in_progress', 'review', 'done'] as const;
export type TicketStatus = typeof TICKET_STATUSES[number];
export type ExecutionMode = 'manual' | 'codex';
export interface CodingLink {
  repository: { id: number; fullName: string; private: boolean } | null;
  issueNumber: number | null;
}
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  backlog: 'Backlog', in_progress: 'In Progress', review: 'Review', done: 'Done',
};

export interface Project {
  id: string;
  title: string;
  // What the project looks like when it is done.
  description: string;
  // Only a project about software shows code and GitHub.
  coding: boolean;
  createdAt: string;
  // Out of the lists, with everything kept. Only an archived project can be deleted.
  archivedAt: string | null;
}
// A stage of the path. The first one that is not finished is worked on; the others stay out of sight.
export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  finishedAt: string | null;
  createdAt: string;
}
// Something noticed for a later stage, so it can be forgotten until then.
export interface ProjectIdea { id: string; milestoneId: string | null; text: string; createdAt: string }
// A habit that carries a step: what was logged for it since they were linked counts here.
export interface StepHabit { id: string; title: string; unit: 'minutes' | 'count'; amount: number; target: number | null }
export interface HabitChoice { id: string; title: string; unit: 'minutes' | 'count' }
export interface ProjectTicket {
  id: string;
  projectId: string;
  milestoneId: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  // The very first move, and about how long the step takes.
  firstStep: string;
  minutes: number | null;
  // What came out of it: text, a link, a number.
  result: string;
  // When work on it began: when it went into Today or was started. Unknown for a step that was done at once.
  startedAt: string | null;
  doneAt: string | null;
  status: TicketStatus;
  blockReason: string;
  executionMode: ExecutionMode;
  coding?: CodingLink;
  createdAt: string;
  updatedAt: string;
}
export interface ProjectView {
  projects: Project[];
  selectedProjectId: string | null;
  milestones: Milestone[];
  tickets: ProjectTicket[];
  dependencies: TicketDependency[];
  ideas: ProjectIdea[];
  // A step that was cut -> its smaller ones.
  parts: Record<string, string[]>;
  // What was thought before the start, what happened since, and the minutes given to it.
  book: Book | null;
  log: LogEntry[];
  effort: Effort;
  // The last local day anything happened in the project: a change, a line, or minutes of its habits.
  activeOn?: string;
  // Ticket -> the day it is planned for in Personal, while that task is open.
  planned?: Record<string, string>;
  // The steps that wait in Later without a day.
  later?: string[];
  // Who the owner works like, and the life they want, for the questions to show.
  personas?: Persona[];
  life?: string;
  // Ticket -> the habit that carries it, and the habits to choose from.
  habits?: Record<string, StepHabit>;
  habitChoices?: HabitChoice[];
}
// One change of a project, its stages or steps, or a line taken out of its book, as it was kept.
export const TRAIL_SUBJECTS = ['project', 'stage', 'step', 'line'] as const;
export interface TrailEntry { subject: typeof TRAIL_SUBJECTS[number]; subjectId: string; change: 'add' | 'edit' | 'remove'; before: Record<string, unknown> | null; after: Record<string, unknown> | null; at: string }
export interface TicketDependency { ticketId: string; prerequisiteId: string }
export interface EntityDraft {
  title: string;
  description: string;
}
export interface ProjectDraft extends EntityDraft { coding?: boolean }
export interface TicketDetailsDraft extends EntityDraft {
  acceptanceCriteria: string;
  firstStep?: string;
  minutes?: number | null;
  executionMode?: ExecutionMode;
}
export function ticketEditBase(ticket: ProjectTicket, habit?: StepHabit) {
  return { title: ticket.title, description: ticket.description, acceptanceCriteria: ticket.acceptanceCriteria,
    firstStep: ticket.firstStep, minutes: ticket.minutes, executionMode: ticket.executionMode, reason: ticket.blockReason,
    status: ticket.status, habitId: habit?.id ?? null, target: habit?.target ?? null };
}
export interface TicketEdit {
  previous: ReturnType<typeof ticketEditBase>;
  details?: TicketDetailsDraft;
  blocker?: { reason: string };
  habit?: { habitId: string | null; target: number | null };
  status?: 'done' | 'backlog';
}
export function ticketLabel(ticket: ProjectTicket): string {
  return ticket.coding?.issueNumber ? '#' + ticket.coding.issueNumber + ' ' + ticket.title : ticket.title;
}
export interface TicketDraft extends TicketDetailsDraft {
  milestoneId: string;
}
export function isTicketStatus(value: unknown): value is TicketStatus {
  return TICKET_STATUSES.some(status => status === value);
}
