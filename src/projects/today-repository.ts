import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import type { TicketStatus } from '../shared/projects.ts';
import type { TaskStatus, TaskTicket } from '../shared/tasks.ts';

type Seen = TaskStatus | 'removed';
interface Link { taskId: string; ticketId: string; before: TicketStatus; seen: Seen; status: Seen }

// SQL for tickets put into Today: each link remembers the ticket's status before, and the task
// status it last followed.
export function createTicketTodayRepository(db: WorkspaceDatabase) {
  // Only the links with something to follow: the task changed, or the ticket was finished in its project.
  const changed = db.prepare(`SELECT l.task_id AS taskId,l.ticket_id AS ticketId,l.before_status AS before,l.task_status AS seen,COALESCE(t.status,'removed') AS status
    FROM ticket_tasks l JOIN project_tickets p ON p.id=l.ticket_id LEFT JOIN visible_tasks t ON t.id=l.task_id
    WHERE COALESCE(t.status,'removed')<>l.task_status OR l.task_status='pending' AND p.status='done'`);
  const labels = db.prepare(`SELECT l.task_id AS taskId,t.id,m.project_id AS projectId,p.title AS project FROM ticket_tasks l
    JOIN project_tickets t ON t.id=l.ticket_id JOIN milestones m ON m.id=t.milestone_id JOIN projects p ON p.id=m.project_id`);
  const add = db.prepare("INSERT INTO ticket_tasks(task_id,ticket_id,before_status,task_status,added_at) VALUES(?,?,?,'pending',?)");
  const follow = db.prepare('UPDATE ticket_tasks SET task_status=? WHERE task_id=?');
  const open = db.prepare("SELECT l.task_id AS taskId FROM ticket_tasks l JOIN visible_tasks t ON t.id=l.task_id WHERE l.ticket_id=? AND t.status='pending'");
  const planned = db.prepare("SELECT l.ticket_id AS ticketId,t.planned_date AS day FROM ticket_tasks l JOIN visible_tasks t ON t.id=l.task_id WHERE t.status='pending'");
  return {
    changed: () => changed.all() as unknown as Link[],
    add: (taskId: string, ticketId: string, before: TicketStatus, at: string) => { add.run(taskId, ticketId, before, at); },
    follow: (taskId: string, seen: Seen) => { follow.run(seen, taskId); },
    openTask: (ticketId: string) => open.get(ticketId)?.taskId as string | undefined,
    labels: () => Object.fromEntries(labels.all().map(row => [String(row.taskId), { id: String(row.id), projectId: String(row.projectId), project: String(row.project) }])) as Record<string, TaskTicket>,
    // Task -> the step it was made from, and the results that steps and their tasks share.
    ticketOf: (taskId: string) => db.prepare('SELECT ticket_id AS id FROM ticket_tasks WHERE task_id=?').get(taskId)?.id as string | undefined,
    results: () => Object.fromEntries(db.prepare("SELECT l.task_id AS id,t.result FROM ticket_tasks l JOIN project_tickets t ON t.id=l.ticket_id WHERE t.result<>''").all()
      .map(row => [String(row.id), String(row.result)])) as Record<string, string>,
    // A step that waits in Later, as an idea without a date.
    laterLabels: () => Object.fromEntries(db.prepare(`SELECT l.item_id AS itemId,t.id,m.project_id AS projectId,p.title AS project FROM ticket_someday l
      JOIN project_tickets t ON t.id=l.ticket_id JOIN milestones m ON m.id=t.milestone_id JOIN projects p ON p.id=m.project_id`).all()
      .map(row => [String(row.itemId), { id: String(row.id), projectId: String(row.projectId), project: String(row.project) }])) as Record<string, TaskTicket>,
    later: () => db.prepare('SELECT ticket_id AS id FROM ticket_someday').all().map(row => String(row.id)),
    linkLater(itemId: string, ticketId: string) { db.prepare('INSERT INTO ticket_someday(item_id,ticket_id) VALUES(?,?)').run(itemId, ticketId); },
    laterOf: (itemId: string) => db.prepare('SELECT ticket_id AS id FROM ticket_someday WHERE item_id=?').get(itemId)?.id as string | undefined,
    // A step that is done, deleted, cut or planned for a day no longer waits there.
    tidyLater() {
      db.prepare(`DELETE FROM someday_items WHERE id IN (SELECT l.item_id FROM ticket_someday l LEFT JOIN project_tickets t ON t.id=l.ticket_id
        WHERE t.id IS NULL OR t.status='done' OR EXISTS(SELECT 1 FROM ticket_ai a WHERE a.ticket_id=t.id AND json_array_length(a.draft_json,'$.children')>0)
        OR EXISTS(SELECT 1 FROM ticket_tasks k JOIN visible_tasks v ON v.id=k.task_id WHERE k.ticket_id=t.id AND v.status='pending'))`).run();
    },
    // Ticket -> the day its open task is planned for.
    planned: () => Object.fromEntries(planned.all().map(row => [String(row.ticketId), String(row.day)])) as Record<string, string>,
  };
}
