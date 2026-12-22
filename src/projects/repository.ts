import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { parseProject, parseMilestone, parseProjectTicket } from '../shared/project-codec.ts';
import type { Project, Milestone, ProjectIdea, ProjectTicket, TicketStatus, EntityDraft, TicketDetailsDraft, TicketDependency, ExecutionMode, TrailEntry } from '../shared/projects.ts';

export function createProjectRepository(db: WorkspaceDatabase) {
  const projectColumns = 'SELECT id,title,description,coding,created_at AS createdAt,archived_at AS archivedAt FROM projects';
  const milestoneColumns = 'SELECT id,project_id AS projectId,parent_id AS parent,title,description,finished_at AS finishedAt,created_at AS createdAt FROM milestones';
  const ticketColumns = `SELECT t.id,m.project_id AS projectId,t.milestone_id AS milestoneId,t.title,t.description,
    t.acceptance_criteria AS acceptanceCriteria,t.first_step AS firstStep,t.minutes,t.result,t.started_at AS startedAt,t.done_at AS doneAt,t.status,t.block_reason AS blockReason,t.execution_mode AS executionMode,
    t.created_at AS createdAt,t.updated_at AS updatedAt FROM project_tickets t
    JOIN milestones m ON m.id=t.milestone_id`;
  const projects = db.prepare(projectColumns + ' ORDER BY created_at,rowid');
  const projectById = db.prepare(projectColumns + ' WHERE id=?');
  const milestoneById = db.prepare(milestoneColumns + ' WHERE id=?');
  const milestones = db.prepare(milestoneColumns + ' WHERE project_id=? ORDER BY position,created_at,rowid');
  const tickets = db.prepare(ticketColumns + ' WHERE m.project_id=? ORDER BY m.position,m.created_at,m.rowid,t.position,t.created_at,t.rowid');
  const ticketById = db.prepare(ticketColumns + ' WHERE t.id=?');
  const insertProject = db.prepare('INSERT INTO projects(id,title,description,coding,created_at) VALUES(?,?,?,?,?)');
  const insertMilestone = db.prepare(`INSERT INTO milestones(id,project_id,title,description,created_at,parent_id,position)
    VALUES(?,?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM milestones WHERE project_id=?2))`);
  const insertTicket = db.prepare(`INSERT INTO project_tickets
    (id,milestone_id,title,description,acceptance_criteria,status,execution_mode,created_at,updated_at,first_step,minutes,position)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(position),0)+1 FROM project_tickets WHERE milestone_id=?2))`);
  const updateStatus = db.prepare("UPDATE project_tickets SET status=?1,updated_at=?2,done_at=CASE WHEN ?1='done' THEN ?2 END WHERE id=?3 AND status!=?1");
  const dependencies = db.prepare(`SELECT d.ticket_id AS ticketId,d.prerequisite_id AS prerequisiteId
    FROM ticket_dependencies d JOIN project_tickets t ON t.id=d.ticket_id
    JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=? ORDER BY d.ticket_id,d.prerequisite_id`);
  const deleteDependencies = db.prepare('DELETE FROM ticket_dependencies WHERE ticket_id=?');
  const insertDependency = db.prepare('INSERT INTO ticket_dependencies VALUES(?,?)');
  const touchTicket = db.prepare('UPDATE project_tickets SET updated_at=? WHERE id=?');
  const updateProject = db.prepare('UPDATE projects SET title=?,description=?,coding=? WHERE id=?');
  const selectedTickets = 'SELECT t.id FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=?';
  const deleteTicketLinks = db.prepare(`DELETE FROM ticket_dependencies WHERE ticket_id IN (${selectedTickets}) OR prerequisite_id IN (${selectedTickets})`);
  const deleteTicketData = ['coding_reviews', 'coding_deliveries', 'coding_runs', 'coding_workspaces', 'linked_work',
    'coding_tickets', 'issue_publications'].map(table => db.prepare(`DELETE FROM ${table} WHERE ticket_id IN (${selectedTickets})`));
  const deleteProjectData = [
    'DELETE FROM project_tickets WHERE milestone_id IN (SELECT id FROM milestones WHERE project_id=?)',
    ...['milestones', 'plan_drafts', 'plan_approvals', 'publication_batches'].map(table => `DELETE FROM ${table} WHERE project_id=?`),
    'DELETE FROM projects WHERE id=?',
    // What the deletion itself left in the trail goes too: nothing of the project remains.
    'DELETE FROM project_trail WHERE project_id=?',
  ].map(sql => db.prepare(sql));
  const updateMilestone = db.prepare('UPDATE milestones SET title=?,description=? WHERE id=?');
  const updateTicket = db.prepare(`UPDATE project_tickets SET title=?1,description=?2,acceptance_criteria=?3,first_step=?4,minutes=?5,updated_at=?6
    WHERE id=?7 AND (title!=?1 OR description!=?2 OR acceptance_criteria!=?3 OR first_step!=?4 OR minutes IS NOT ?5)`);
  const place = db.prepare('UPDATE project_tickets SET position=? WHERE id=?');
  const placeMilestone = db.prepare('UPDATE milestones SET position=? WHERE id=?');
  const ideas = db.prepare('SELECT id,milestone_id AS milestoneId,text,created_at AS createdAt FROM project_ideas WHERE project_id=? ORDER BY created_at,rowid');
  const parts = db.prepare(`SELECT a.ticket_id AS id,json_extract(a.draft_json,'$.children') AS children FROM ticket_ai a JOIN project_tickets t ON t.id=a.ticket_id
    JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=? AND json_array_length(a.draft_json,'$.children')>0`);
  const row = (value: Record<string, unknown>) => parseProject({ ...value, coding: value.coding === 1 });
  // Prepared once: every project view reads the coding link for each listed ticket.
  const codingLink = db.prepare('SELECT repository_json,issue_number FROM coding_tickets WHERE ticket_id=?');
  function parseTicket(row: Record<string, unknown>) {
    const link = codingLink.get(String(row.id));
    return parseProjectTicket(link ? { ...row, executionMode: 'codex', coding: {
      repository: link.repository_json === null ? null : JSON.parse(String(link.repository_json)) as unknown,
      issueNumber: link.issue_number,
    } } : row);
  }
  function setExecutionMode(id: string, mode: ExecutionMode) {
    if (mode === 'codex') db.prepare('INSERT OR IGNORE INTO coding_tickets(ticket_id) VALUES(?)').run(id);
    else db.prepare('DELETE FROM coding_tickets WHERE ticket_id=?').run(id);
  }
  // A step that was cut is done with its last part, and open again when one of them is.
  const closeParts = db.prepare(`UPDATE project_tickets SET status='done',updated_at=?1,done_at=?1 WHERE status<>'done'
    AND id IN (SELECT ticket_id FROM ticket_ai WHERE json_array_length(draft_json,'$.children')>0)
    AND NOT EXISTS (SELECT 1 FROM ticket_ai p JOIN json_each(p.draft_json,'$.children') item LEFT JOIN project_tickets child ON child.id=item.value
      WHERE p.ticket_id=project_tickets.id AND (child.id IS NULL OR child.status<>'done'))`);
  const openParts = db.prepare(`UPDATE project_tickets SET status='backlog',updated_at=?,done_at=NULL WHERE status='done'
    AND EXISTS (SELECT 1 FROM ticket_ai p JOIN json_each(p.draft_json,'$.children') item JOIN project_tickets child ON child.id=item.value
      WHERE p.ticket_id=project_tickets.id AND child.status<>'done')`);
  function followParts(at: string) {
    // A part can have been cut itself, so a change moves up one level at a time.
    while (Number(closeParts.run(at).changes) + Number(openParts.run(at).changes) > 0);
  }
  return {
    followParts,
    archive(id: string, at: string | null) { db.prepare('UPDATE projects SET archived_at=? WHERE id=?').run(at, id); },
    trail: (id: string): TrailEntry[] => db.prepare('SELECT subject,subject_id AS subjectId,change,before_json AS before,after_json AS after,at FROM project_trail WHERE project_id=? ORDER BY id').all(id)
      .map(row => ({ ...row, before: row.before === null ? null : JSON.parse(String(row.before)), after: row.after === null ? null : JSON.parse(String(row.after)) })) as unknown as TrailEntry[],
    deleteProject(id: string) {
      deleteTicketLinks.run(id, id);
      for (const statement of deleteTicketData) statement.run(id);
      for (const statement of deleteProjectData) statement.run(id);
    },
    // Whether GitHub showed the pull request of this ticket as merged.
    merged: (id: string) => !!db.prepare("SELECT 1 FROM linked_work WHERE ticket_id=? AND json_extract(remote_pull_json,'$.merged')=1").get(id),
    publicationLocked: (id: string) => !!db.prepare(`SELECT 1 FROM issue_publications i JOIN publication_batches b ON b.id=i.batch_id
      WHERE i.ticket_id=? AND b.approved_at IS NOT NULL`).get(id),
    publicationRepositoryChanged: (projectId: string, repositoryId: unknown) => !!db.prepare(`SELECT 1 FROM publication_batches
      WHERE project_id=? AND approved_at IS NOT NULL AND json_extract(repository_json,'$.id')!=?`).get(projectId, typeof repositoryId === 'number' ? repositoryId : -1),
    listProjects: () => projects.all().map(row),
    listMilestones: (id: string) => milestones.all(id).map(parseMilestone),
    listTickets: (id: string) => tickets.all(id).map(parseTicket),
    listDependencies: (id: string): TicketDependency[] => dependencies.all(id).map(row => ({
      ticketId: String(row.ticketId), prerequisiteId: String(row.prerequisiteId),
    })),
    setDependencies(id: string, ids: string[], at: string) {
      deleteDependencies.run(id);
      for (const prerequisite of ids) insertDependency.run(id, prerequisite);
      touchTicket.run(at, id);
    },
    findProject(id: string) {
      const found = projectById.get(id);
      return found === undefined ? undefined : row(found);
    },
    findMilestone(id: string) {
      const row = milestoneById.get(id);
      return row === undefined ? undefined : parseMilestone(row);
    },
    findTicket(id: string) {
      const row = ticketById.get(id);
      return row === undefined ? undefined : parseTicket(row);
    },
    insertProject(value: Project) {
      insertProject.run(value.id, value.title, value.description, value.coding ? 1 : 0, value.createdAt);
    },
    insertMilestone(value: Milestone) {
      insertMilestone.run(value.id, value.projectId, value.title, value.description, value.createdAt, value.parent);
    },
    insertTicket(value: ProjectTicket) {
      insertTicket.run(value.id, value.milestoneId, value.title, value.description, value.acceptanceCriteria,
        value.status, 'manual', value.createdAt, value.updatedAt, value.firstStep, value.minutes);
      setExecutionMode(value.id, value.executionMode);
    },
    isBreakdown(id: string) {
      return !!db.prepare("SELECT 1 FROM ticket_ai WHERE ticket_id=? AND json_array_length(draft_json,'$.children')>0").get(id);
    },
    setStatus(id: string, status: TicketStatus, at: string) {
      updateStatus.run(status, at, id);
      followParts(at);
    },
    setBlocker(id: string, reason: string, at: string) {
      db.prepare('UPDATE project_tickets SET block_reason=?,updated_at=? WHERE id=? AND block_reason!=?').run(reason, at, id, reason);
    },
    editProject(id: string, value: EntityDraft & { coding: boolean }) {
      updateProject.run(value.title, value.description, value.coding ? 1 : 0, id);
    },
    editMilestone(id: string, value: EntityDraft) {
      updateMilestone.run(value.title, value.description, id);
    },
    // What a caller leaves out keeps its value.
    editTicket(id: string, value: TicketDetailsDraft, at: string) {
      const before = ticketById.get(id) as { firstStep: string; minutes: number | null } | undefined;
      updateTicket.run(value.title, value.description, value.acceptanceCriteria, value.firstStep ?? before?.firstStep ?? '',
        value.minutes === undefined ? before?.minutes ?? null : value.minutes, at, id);
    },
    setResult(id: string, text: string, at: string) { db.prepare('UPDATE project_tickets SET result=?1,updated_at=?2 WHERE id=?3 AND result!=?1').run(text, at, id); },
    order(ids: string[]) { ids.forEach((id, index) => place.run(index + 1, id)); },
    ownMilestone(id: string, parent: string | null) { db.prepare('UPDATE milestones SET parent_id=? WHERE id=?').run(parent, id); },
    orderMilestones(ids: string[]) { ids.forEach((id, index) => placeMilestone.run(index + 1, id)); },
    finishMilestone(id: string, at: string | null) { db.prepare('UPDATE milestones SET finished_at=? WHERE id=?').run(at, id); },
    // Removes one step with everything that hangs on it. A step it was cut from keeps its other parts.
    deleteTicket(id: string, at: string) {
      const parent = db.prepare("SELECT p.ticket_id AS id FROM ticket_ai p JOIN json_each(p.draft_json,'$.children') item WHERE item.value=?").get(id)?.id as string | undefined;
      db.prepare('DELETE FROM ticket_dependencies WHERE ticket_id=?1 OR prerequisite_id=?1').run(id);
      for (const table of ['coding_reviews', 'coding_deliveries', 'coding_runs', 'coding_workspaces', 'linked_work', 'coding_tickets', 'issue_publications']) {
        db.prepare(`DELETE FROM ${table} WHERE ticket_id=?`).run(id);
      }
      db.prepare('DELETE FROM project_tickets WHERE id=?').run(id);
      if (!parent) return;
      const left = (JSON.parse(String(db.prepare("SELECT json_extract(draft_json,'$.children') AS children FROM ticket_ai WHERE ticket_id=?").get(parent)!.children)) as string[]).filter(item => item !== id);
      db.prepare("UPDATE ticket_ai SET draft_json=json_set(draft_json,'$.children',json(?)) WHERE ticket_id=?").run(JSON.stringify(left), parent);
      followParts(at);
    },
    deleteMilestone(id: string) {
      db.prepare('DELETE FROM milestones WHERE id=?').run(id);
    },
    listIdeas: (id: string) => ideas.all(id).map(value => ({ ...value })) as unknown as ProjectIdea[],
    findIdea(id: string) {
      const value = db.prepare('SELECT id,project_id AS projectId,milestone_id AS milestoneId,text FROM project_ideas WHERE id=?').get(id);
      return value as { id: string; projectId: string; milestoneId: string | null; text: string } | undefined;
    },
    insertIdea(projectId: string, value: ProjectIdea) {
      db.prepare('INSERT INTO project_ideas(id,project_id,milestone_id,text,created_at) VALUES(?,?,?,?,?)').run(value.id, projectId, value.milestoneId, value.text, value.createdAt);
    },
    deleteIdea(id: string) { db.prepare('DELETE FROM project_ideas WHERE id=?').run(id); },
    listParts: (id: string): Record<string, string[]> => Object.fromEntries(parts.all(id).map(value => [String(value.id), JSON.parse(String(value.children)) as string[]])),
    setExecutionMode(id: string, mode: ExecutionMode, at: string) {
      setExecutionMode(id, mode);
      touchTicket.run(at, id);
    },
  };
}
export type ProjectRepository = ReturnType<typeof createProjectRepository>;
