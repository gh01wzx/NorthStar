import type { DatabaseSync } from 'node:sqlite';
import { SPLIT_LIMIT } from '../shared/notes.ts';
import type { NoteKind } from '../shared/notes.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { entityInput, ProjectInputError, ProjectNotFoundError, ticketDetailsInput } from './validation.ts';

// SQL for the note a project, stage or step waits on, and for the smaller steps made from one.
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

// Adds what the owner wrote or chose from an answer: stages to a project, steps to a stage, or parts of
// a step. It only adds: nothing that exists is changed or deleted, apart from a cut step, which then
// waits for its parts and is done with the last one.
export function createSplit(repository: ReturnType<typeof createSplitRepository>, projects: ProjectRepository, transaction: ProjectTransaction, nextId: () => string) {
  function projectOf(kind: NoteKind, subject: string): string {
    if (kind === 'project') {
      if (!projects.findProject(subject)) throw new ProjectNotFoundError('Project not found.');
      return subject;
    }
    if (kind === 'stage') {
      const stage = projects.findMilestone(subject);
      if (!stage) throw new ProjectNotFoundError('Milestone not found.');
      return stage.projectId;
    }
    const ticket = projects.findTicket(subject);
    if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
    if (ticket.status === 'done' || ticket.status === 'review') throw new ProjectInputError('This step is already done.');
    if (ticket.coding?.issueNumber || projects.publicationLocked(subject)) throw new ProjectInputError('This step is already on GitHub. Split the work there, or add a new step.');
    return ticket.projectId;
  }
  return {
    projectOf,
    note: repository.note,
    start: (subject: string, id: string) => transaction(now => { repository.saveNote(subject, id, now.toISOString()); }),
    forget: (subject: string) => transaction(() => { repository.removeNote(subject); }),
    apply: (kind: NoteKind, subject: string, input: unknown): string => transaction(now => {
      const projectId = projectOf(kind, subject), at = now.toISOString();
      const list = input && typeof input === 'object' && 'items' in input ? input.items : null;
      if (!Array.isArray(list) || !list.length || list.length > SPLIT_LIMIT) throw new ProjectInputError('Choose one to seven of them.');
      const items = list.map((value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>);
      if (kind === 'project') {
        for (const { title, done, note } of items) {
          projects.insertMilestone({ id: nextId(), projectId, ...entityInput({ title, description: done || note || '' }), finishedAt: null, createdAt: at });
        }
      } else {
        const parent = kind === 'ticket' ? projects.findTicket(subject)! : null, milestoneId = parent?.milestoneId ?? subject;
        const before = projects.listTickets(projectId).filter(ticket => ticket.milestoneId === milestoneId).map(ticket => ticket.id);
        const added = items.map(item => {
          const id = nextId(), { title, description, acceptanceCriteria, firstStep, minutes } = ticketDetailsInput({ title: item.title, description: item.note ?? '',
            acceptanceCriteria: item.done ?? '', firstStep: item.first ?? '', minutes: item.minutes ?? null });
          projects.insertTicket({ id, projectId, milestoneId, title, description, acceptanceCriteria, firstStep: firstStep ?? '', minutes: minutes ?? null,
            executionMode: item.coding === true ? 'codex' : 'manual', status: 'backlog', blockReason: '', createdAt: at, updatedAt: at });
          return id;
        });
        if (parent) {
          // What the cut step waited for, its parts wait for too. They take its place in the order.
          const earlier = repository.children(subject);
          const inherited = projects.listDependencies(projectId).filter(link => link.ticketId === subject).map(link => link.prerequisiteId);
          const outside = inherited.filter(id => !earlier.includes(id));
          if (outside.length) for (const id of added) projects.setDependencies(id, outside, at);
          projects.order(before.flatMap(id => id === subject ? [id, ...added] : [id]));
          if (parent.executionMode === 'codex') projects.setExecutionMode(subject, 'manual', at);
          projects.setDependencies(subject, [...new Set([...inherited, ...added])], at);
          repository.saveChildren(subject, [...earlier, ...added]);
          projects.setStatus(subject, 'backlog', at);
        }
      }
      repository.removeNote(subject);
      return projectId;
    }),
  };
}
export type Split = ReturnType<typeof createSplit>;
