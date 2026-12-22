import { ROWS_LIMIT } from '../shared/notes.ts';
import type { NoteKind } from '../shared/notes.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { entityInput, ProjectInputError, ProjectNotFoundError } from './validation.ts';
import type { createSplitRepository } from './split-repository.ts';

// Adds what the owner wrote, row by row: stages to a project, steps to a stage, or parts of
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
      const list = input && typeof input === 'object' && 'titles' in input ? input.titles : null;
      if (!Array.isArray(list) || !list.length || list.length > ROWS_LIMIT) throw new ProjectInputError('Write one to twelve rows.');
      const titles: unknown[] = list;
      if (kind === 'project') {
        for (const title of titles) projects.insertMilestone({ id: nextId(), projectId, parent: null, ...entityInput({ title }), finishedAt: null, createdAt: at });
      } else {
        const parent = kind === 'ticket' ? projects.findTicket(subject)! : null, milestoneId = parent?.milestoneId ?? subject;
        const before = projects.listTickets(projectId).filter(ticket => ticket.milestoneId === milestoneId).map(ticket => ticket.id);
        const added = titles.map(value => {
          const id = nextId(), { title } = entityInput({ title: value });
          projects.insertTicket({ id, projectId, milestoneId, title, description: '', acceptanceCriteria: '', firstStep: '', minutes: null, result: '', startedAt: null, doneAt: null,
            executionMode: parent?.executionMode ?? 'manual', status: 'backlog', blockReason: '', createdAt: at, updatedAt: at });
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
