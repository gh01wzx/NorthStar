import type { WorkspaceDatabase } from '../database/workspace-db.ts';

// SQL for the note a project, stage or step waits on, and for the smaller steps made from one.
export function createSplitRepository(db: WorkspaceDatabase) {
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
