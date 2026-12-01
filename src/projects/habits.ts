import type { DatabaseSync } from 'node:sqlite';
import type { HabitChoice, StepHabit } from '../shared/projects.ts';
import type { HabitStep } from '../shared/tasks.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { BOOK, guardOf } from './today.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';

// SQL for the habit that carries a step. What is logged for the habit stays in Personal; a step only
// reads how much came together since the two were linked.
export function createTicketHabitRepository(db: DatabaseSync) {
  const amount = `(SELECT COALESCE(SUM(e.minutes+COALESCE((SELECT SUM(x.minutes) FROM personal_entries x WHERE x.reference=e.id),0)),0)
    FROM personal_entries e JOIN tasks o ON o.id=e.subject WHERE e.kind='earn' AND o.recurrence_id=h.recurrence_id AND e.logged_at>=h.since)`;
  const links = `SELECT h.ticket_id AS ticketId,h.recurrence_id AS id,r.title,COALESCE(s.unit,'minutes') AS unit,h.target,${amount} AS amount
    FROM ticket_habits h JOIN recurrence_rules r ON r.id=h.recurrence_id AND r.removed=0 LEFT JOIN personal_scoring s ON s.subject=r.id
    JOIN project_tickets t ON t.id=h.ticket_id JOIN milestones m ON m.id=t.milestone_id`;
  const open = db.prepare(links + " WHERE t.status<>'done'");
  // The steps in front of the owner: only those of a stage that is being worked on.
  const current = db.prepare(`SELECT q.*,t.title AS step,m.project_id AS projectId,p.title AS project,${BOOK} FROM (${links} WHERE t.status<>'done') q
    JOIN project_tickets t ON t.id=q.ticketId JOIN milestones m ON m.id=t.milestone_id JOIN projects p ON p.id=m.project_id
    WHERE m.finished_at IS NULL AND NOT EXISTS (SELECT 1 FROM milestones o WHERE o.project_id=m.project_id AND o.finished_at IS NULL AND o.position<m.position)
    ORDER BY p.created_at DESC,t.position DESC`);
  const choices = db.prepare(`SELECT r.id,r.title,s.unit FROM recurrence_rules r JOIN personal_scoring s ON s.subject=r.id
    WHERE r.removed=0 AND r.stopped_at IS NULL AND s.mode='minutes' ORDER BY r.category='habit' DESC,r.created_at`);
  return {
    links: () => Object.fromEntries(open.all().map(row => [String(row.ticketId), { id: String(row.id), title: String(row.title),
      unit: row.unit === 'count' ? 'count' : 'minutes', amount: Number(row.amount), target: row.target === null ? null : Number(row.target) }])) as Record<string, StepHabit>,
    choices: () => choices.all().map(row => ({ id: String(row.id), title: String(row.title), unit: row.unit === 'count' ? 'count' : 'minutes' })) as HabitChoice[],
    // The first such step of the first project wins when a habit carries more than one.
    steps: () => Object.fromEntries(current.all().map(row => [String(row.id), { id: String(row.ticketId), step: String(row.step), projectId: String(row.projectId), project: String(row.project), ...guardOf(row.book, 'effort'),
      unit: row.unit === 'count' ? 'count' : 'minutes', amount: Number(row.amount), target: row.target === null ? null : Number(row.target) }])) as Record<string, HabitStep>,
    find: (ticketId: string) => db.prepare('SELECT recurrence_id AS id FROM ticket_habits WHERE ticket_id=?').get(ticketId) as { id: string } | undefined,
    save(ticketId: string, habitId: string, target: number | null, since: string) {
      db.prepare(`INSERT INTO ticket_habits(ticket_id,recurrence_id,target,since) VALUES(?1,?2,?3,?4) ON CONFLICT(ticket_id) DO UPDATE
        SET target=?3,since=CASE WHEN recurrence_id=?2 THEN since ELSE ?4 END,recurrence_id=?2`).run(ticketId, habitId, target, since);
    },
    remove(ticketId: string) { db.prepare('DELETE FROM ticket_habits WHERE ticket_id=?').run(ticketId); },
  };
}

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
