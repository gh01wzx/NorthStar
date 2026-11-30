import type { DatabaseSync } from 'node:sqlite';
import { SPLIT_LIMIT, withoutBadLinks } from '../shared/notes.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { entityInput, ProjectInputError, ProjectNotFoundError } from './validation.ts';

export type SplitKind = 'project' | 'ticket';

// SQL for the note a project or ticket waits on, and for the smaller tickets made from a ticket.
export function createSplitRepository(db: DatabaseSync) {
  return {
    note(subject: string) {
      const row = db.prepare('SELECT id,created_at AS createdAt FROM ai_notes WHERE subject=?').get(subject);
      return row ? { id: String(row.id), createdAt: String(row.createdAt) } : null;
    },
    saveNote(subject: string, id: string, at: string) {
      db.prepare('INSERT INTO ai_notes(subject,id,created_at) VALUES(?,?,?) ON CONFLICT(subject) DO UPDATE SET id=excluded.id,created_at=excluded.created_at').run(subject, id, at);
    },
    removeNote(subject: string) { db.prepare('DELETE FROM ai_notes WHERE subject=?').run(subject); },
    // Earlier versions kept the same list beside the AI draft it came from.
    children(ticketId: string): string[] {
      const row = db.prepare("SELECT json_extract(draft_json,'$.children') AS children FROM ticket_ai WHERE ticket_id=?").get(ticketId);
      return row?.children ? JSON.parse(String(row.children)) as string[] : [];
    },
    saveChildren(ticketId: string, children: string[]) {
      db.prepare('INSERT INTO ticket_ai(ticket_id,draft_json) VALUES(?,?) ON CONFLICT(ticket_id) DO UPDATE SET draft_json=excluded.draft_json')
        .run(ticketId, JSON.stringify({ children }));
    },
  };
}

const text = (value: unknown, max: number) => {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw new ProjectInputError('Shorten the text of a ticket.');
  return value.trim();
};

// Adds the tickets the owner chose from an answer. It only adds: nothing that exists is changed or
// deleted, apart from a split ticket, which then waits for its smaller ones.
export function createSplit(repository: ReturnType<typeof createSplitRepository>, projects: ProjectRepository, transaction: ProjectTransaction, nextId: () => string) {
  function projectOf(kind: SplitKind, subject: string): string {
    if (kind === 'project') {
      if (!projects.findProject(subject)) throw new ProjectNotFoundError('Project not found.');
      return subject;
    }
    const ticket = projects.findTicket(subject);
    if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
    if (ticket.status === 'done' || ticket.status === 'review') throw new ProjectInputError('This ticket is already finished.');
    if (ticket.coding?.issueNumber || projects.publicationLocked(subject)) throw new ProjectInputError('This ticket is already on GitHub. Split the work there, or add a new ticket.');
    return ticket.projectId;
  }
  return {
    projectOf,
    note: repository.note,
    start: (subject: string, id: string) => transaction(now => { repository.saveNote(subject, id, now.toISOString()); }),
    forget: (subject: string) => transaction(() => { repository.removeNote(subject); }),
    apply: (kind: SplitKind, subject: string, input: unknown): string => transaction(now => {
      const projectId = projectOf(kind, subject), at = now.toISOString();
      const fields = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      if (!Array.isArray(fields.tickets) || !fields.tickets.length || fields.tickets.length > SPLIT_LIMIT) throw new ProjectInputError('Choose one to seven tickets.');
      const tickets = withoutBadLinks(fields.tickets.map((value: unknown) => {
        const item = value && typeof value === 'object' ? value as Record<string, unknown> : {};
        const { title } = entityInput({ title: item.title });
        const after = Array.isArray(item.after) ? item.after.filter((number): number is number => Number.isInteger(number)) : [];
        return { id: nextId(), title, description: text(item.note, 2000), acceptanceCriteria: text(item.done, 2000), coding: item.coding === true, after };
      }));
      const parent = kind === 'ticket' ? projects.findTicket(subject)! : null;
      let milestoneId = parent?.milestoneId ?? (typeof fields.milestoneId === 'string' ? fields.milestoneId : '');
      if (!milestoneId) {
        const { title } = entityInput({ title: fields.milestone });
        milestoneId = nextId();
        projects.insertMilestone({ id: milestoneId, projectId, title, description: '', createdAt: at });
      } else if (projects.findMilestone(milestoneId)?.projectId !== projectId) throw new ProjectInputError('Choose a milestone of this project.');
      for (const ticket of tickets) projects.insertTicket({ id: ticket.id, projectId, milestoneId, title: ticket.title, description: ticket.description,
        acceptanceCriteria: ticket.acceptanceCriteria, executionMode: ticket.coding ? 'codex' : 'manual', status: 'backlog', blockReason: '', createdAt: at, updatedAt: at });
      // What the split ticket waited for, its smaller ones wait for too.
      const inherited = parent ? projects.listDependencies(projectId).filter(link => link.ticketId === subject).map(link => link.prerequisiteId) : [];
      const earlier = repository.children(subject);
      for (const ticket of tickets) {
        const before = [...new Set([...inherited.filter(id => !earlier.includes(id)), ...ticket.after.map(number => tickets[number - 1]!.id)])];
        if (before.length) projects.setDependencies(ticket.id, before, at);
      }
      if (parent) {
        if (parent.executionMode === 'codex') projects.setExecutionMode(subject, 'manual', at);
        projects.setDependencies(subject, [...new Set([...inherited, ...tickets.map(ticket => ticket.id)])], at);
        projects.setStatus(subject, 'backlog', at);
        repository.saveChildren(subject, [...earlier, ...tickets.map(ticket => ticket.id)]);
      }
      repository.removeNote(subject);
      return projectId;
    }),
  };
}
export type Split = ReturnType<typeof createSplit>;
