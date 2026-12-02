import type { TicketStatus } from '../shared/projects.ts';
import type { ProjectRepository } from './repository.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';
import { isTicketBlocked } from '../shared/dependencies.ts';
import type { createTicketTodayRepository } from './today-repository.ts';

// A ticket and the task made from it follow each other. Only the status moves between them: nothing
// else of Personal reaches a project, and a task is made only when the owner puts a ticket into Today.
export function createTicketToday(repository: ReturnType<typeof createTicketTodayRepository>, projects: ProjectRepository) {
  const published = (ticketId: string) => !!projects.findTicket(ticketId)?.coding?.issueNumber;
  // A published coding ticket is done when its pull request merges, so finishing it today asks for a review.
  const finished = (ticketId: string): TicketStatus => published(ticketId) ? 'review' : 'done';
  return {
    labels: repository.labels,
    planned: repository.planned,
    ticketOf: repository.ticketOf,
    results: repository.results,
    later: repository.later,
    laterLabels: repository.laterLabels,
    linkLater: repository.linkLater,
    laterOf: repository.laterOf,
    // The open steps of a stage that are not in Personal yet, in their order.
    waiting(stageId: string) {
      const stage = projects.findMilestone(stageId);
      if (!stage) throw new ProjectNotFoundError('Milestone not found.');
      const later = new Set(repository.later());
      const steps = projects.listTickets(stage.projectId).filter(ticket => ticket.milestoneId === stageId && ticket.status !== 'done' && ticket.status !== 'review'
        && !projects.isBreakdown(ticket.id) && !later.has(ticket.id) && !repository.openTask(ticket.id));
      return { projectId: stage.projectId, steps };
    },
    // What a ticket needs before it can be put into Today. Returns its title and current status.
    check(ticketId: string) {
      const ticket = projects.findTicket(ticketId);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (ticket.status === 'done') throw new ProjectInputError('This step is already done.');
      if (repository.openTask(ticketId)) throw new ProjectInputError('This step is already planned in Personal.');
      if (projects.isBreakdown(ticketId)) throw new ProjectInputError('Put one of its smaller steps into Today.');
      if (isTicketBlocked(ticket, projects.listTickets(ticket.projectId), projects.listDependencies(ticket.projectId))) {
        throw new ProjectInputError('Finish what this step waits for first.');
      }
      return ticket;
    },
    link(taskId: string, ticketId: string, now: Date) {
      const ticket = projects.findTicket(ticketId)!;
      repository.add(taskId, ticketId, ticket.status, now.toISOString());
      if (ticket.status === 'backlog') projects.setStatus(ticketId, 'in_progress', now.toISOString());
    },
    // Applies what changed since the last look, whichever way it changed: completed, reopened,
    // cancelled, deleted, or the ticket finished in its project. `complete` resolves a task there.
    follow(now: Date, complete: (taskId: string) => void) {
      const at = now.toISOString();
      for (const { taskId, ticketId, before, seen, status } of repository.changed()) {
        const ticket = projects.findTicket(ticketId);
        if (!ticket) continue;
        if (status !== seen) {
          if (status === 'completed') { if (ticket.status !== 'done') projects.setStatus(ticketId, finished(ticketId), at); }
          else if (status === 'pending') {
            // Undone: back to work, unless the ticket has moved on since.
            if (seen === 'completed' ? ticket.status === finished(ticketId) : ticket.status === 'backlog') projects.setStatus(ticketId, 'in_progress', at);
          } else if (seen === 'pending' && ticket.status === 'in_progress' && before === 'backlog') projects.setStatus(ticketId, 'backlog', at);
          repository.follow(taskId, status);
        } else if (status === 'pending' && ticket.status === 'done') {
          complete(taskId);
          repository.follow(taskId, 'completed');
        }
      }
      repository.tidyLater();
    },
  };
}
