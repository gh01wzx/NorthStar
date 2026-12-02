import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';
import type { createTicketHabitRepository } from './habits-repository.ts';

// Links a habit to a step, by hand. Finishing the step stays the owner's decision.
export function createTicketHabits(repository: ReturnType<typeof createTicketHabitRepository>, projects: ProjectRepository, transaction: ProjectTransaction) {
  return {
    links: repository.links,
    choices: repository.choices,
    steps: repository.steps,
    set: (ticketId: string, input: unknown): string => transaction(now => {
      const ticket = projects.findTicket(ticketId), { habitId, target } = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (habitId === null) { repository.remove(ticketId); return ticket.projectId; }
      if (typeof habitId !== 'string' || repository.find(ticketId)?.id !== habitId && !repository.choices().some(item => item.id === habitId)) throw new ProjectInputError('Choose one of your habits.');
      if (target !== null && (!Number.isInteger(target) || Number(target) < 1 || Number(target) > 100_000)) throw new ProjectInputError('Choose a goal from 1 to 100000, or leave it out.');
      repository.save(ticketId, habitId, target as number | null, now.toISOString());
      return ticket.projectId;
    }),
  };
}
