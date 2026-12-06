import type { WorkspaceDatabase } from '../database/workspace-db.ts';

// SQL for the note on a task.
export function createTaskNoteRepository(db: WorkspaceDatabase) {
  return {
    read: (id: string) => String(db.prepare('SELECT text FROM task_notes WHERE task_id=?').get(id)?.text ?? ''),
    all: () => Object.fromEntries(db.prepare('SELECT task_id AS id,text FROM task_notes').all().map(row => [String(row.id), String(row.text)])) as Record<string, string>,
    set(id: string, text: string, at: string) {
      if (text) db.prepare('INSERT INTO task_notes(task_id,text,updated_at) VALUES(?1,?2,?3) ON CONFLICT(task_id) DO UPDATE SET text=?2,updated_at=?3').run(id, text, at);
      else db.prepare('DELETE FROM task_notes WHERE task_id=?').run(id);
    },
  };
}
