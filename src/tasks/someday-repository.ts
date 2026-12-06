import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import type { SomedayItem } from '../shared/someday.ts';

// SQL for ideas without a date.
export function createSomedayRepository(db: WorkspaceDatabase) {
  return {
    list: (): SomedayItem[] => db.prepare('SELECT id,title,created_at AS createdAt FROM someday_items ORDER BY created_at DESC, rowid DESC').all()
      .map(row => ({ id: String(row.id), title: String(row.title), createdAt: String(row.createdAt) })),
    find(id: string): SomedayItem | undefined {
      const row = db.prepare('SELECT id,title,created_at AS createdAt FROM someday_items WHERE id=?').get(id);
      return row ? { id: String(row.id), title: String(row.title), createdAt: String(row.createdAt) } : undefined;
    },
    insert: (item: SomedayItem) => { db.prepare('INSERT INTO someday_items(id,title,created_at) VALUES(?,?,?)').run(item.id, item.title, item.createdAt); },
    remove: (id: string) => { db.prepare('DELETE FROM someday_items WHERE id=?').run(id); },
  };
}
