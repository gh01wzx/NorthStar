import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { isEntry, readAnswers } from '../shared/book.ts';
import type { Book, LogEntry } from '../shared/book.ts';
import { localDay } from '../shared/calendar.ts';

// SQL for the book of a project: the answers given before it began, the log, and the minutes it got.
export function createBookRepository(db: WorkspaceDatabase, dayOf = localDay) {
  const log = db.prepare('SELECT id,kind,ticket_id AS ticketId,milestone_id AS milestoneId,data_json AS data,created_at AS at FROM project_log WHERE project_id=? ORDER BY created_at,rowid');
  // What was logged for the habit of the book from the start until the end, and for a habit that carries a
  // step from the day the two were linked until the step was done. A record counts once. Only minutes are
  // effort.
  const logged = db.prepare(`WITH carried(id,since,until) AS (
      SELECT h.value,b.locked_at,?2 FROM project_books b,
        json_each(COALESCE(json_extract(b.answers_json,'$.habitIds'),json_array(json_extract(b.answers_json,'$.habitId')))) h WHERE b.project_id=?1 AND b.locked_at IS NOT NULL
      UNION ALL SELECT h.recurrence_id,h.since,COALESCE(t.done_at,?2) FROM ticket_habits h JOIN project_tickets t ON t.id=h.ticket_id JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=?1)
    SELECT e.day,e.minutes+COALESCE((SELECT SUM(x.minutes) FROM personal_entries x WHERE x.reference=e.id),0) AS minutes
    FROM personal_entries e JOIN tasks o ON o.id=e.subject
    WHERE e.kind='earn' AND e.unit='minutes'
      AND EXISTS (SELECT 1 FROM carried c WHERE c.id=o.recurrence_id AND e.logged_at>=c.since AND (c.until IS NULL OR e.logged_at<=c.until))`);
  return {
    find(projectId: string): Book | null {
      const row = db.prepare('SELECT answers_json AS answers,started_at AS startedAt,locked_at AS lockedAt FROM project_books WHERE project_id=?').get(projectId);
      return row ? { answers: readAnswers(JSON.parse(String(row.answers))), startedAt: String(row.startedAt), lockedAt: row.lockedAt === null ? null : String(row.lockedAt) } as Book : null;
    },
    save(projectId: string, book: Book) {
      db.prepare('INSERT INTO project_books(project_id,answers_json,started_at,locked_at) VALUES(?1,?2,?3,?4) ON CONFLICT(project_id) DO UPDATE SET answers_json=?2,locked_at=?4')
        .run(projectId, JSON.stringify(book.answers), book.startedAt, book.lockedAt);
    },
    // Only the link changes; what was written stays byte for byte.
    link(projectId: string, habitIds: string[]) { db.prepare("UPDATE project_books SET answers_json=json_set(json_remove(answers_json,'$.habitId'),'$.habitIds',json(?2)) WHERE project_id=?1").run(projectId, JSON.stringify(habitIds)); },
    log: (projectId: string) => log.all(projectId).map(row => ({ ...row, data: JSON.parse(String(row.data)) as unknown })).filter(isEntry) as unknown as LogEntry[],
    entry: (id: string) => db.prepare('SELECT project_id AS projectId,kind FROM project_log WHERE id=?').get(id) as { projectId: string; kind: string } | undefined,
    add(projectId: string, entry: LogEntry) {
      db.prepare('INSERT INTO project_log(id,project_id,kind,ticket_id,milestone_id,data_json,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(entry.id, projectId, entry.kind, entry.ticketId, entry.milestoneId, JSON.stringify(entry.data), entry.at);
    },
    remove(id: string) { db.prepare('DELETE FROM project_log WHERE id=?').run(id); },
    // The latest time anything of the project was written.
    touched: (projectId: string) => String(db.prepare(`SELECT MAX(at) AS at FROM (SELECT created_at AS at FROM projects WHERE id=?1 UNION ALL SELECT locked_at FROM project_books WHERE project_id=?1
      UNION ALL SELECT created_at FROM project_log WHERE project_id=?1 UNION ALL SELECT COALESCE(finished_at,created_at) FROM milestones WHERE project_id=?1
      UNION ALL SELECT t.updated_at FROM project_tickets t JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=?1)`).get(projectId)?.at ?? ''),
    lastMinutes: (projectId: string) => logged.all(projectId, null).map(row => String(row.day)).reduce((last, day) => day > last ? day : last, ''),
    minutes(projectId: string, until: string | null): { day: string; minutes: number }[] {
      const carried = logged.all(projectId, until) as { day: string; minutes: number }[];
      const noted = log.all(projectId).filter(row => row.kind === 'feeling').map(row => ({ at: String(row.at), minutes: (JSON.parse(String(row.data)) as { minutes: number | null }).minutes }))
        .filter(item => item.minutes).map(item => ({ day: dayOf(new Date(item.at)), minutes: item.minutes! }));
      return [...carried, ...noted];
    },
  };
}
