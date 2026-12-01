import type { DatabaseSync } from 'node:sqlite';
import type { SomedayItem } from '../shared/someday.ts';
import type { Task, TaskTicket } from '../shared/tasks.ts';
import { TaskInputError } from './validation.ts';

// SQL for ideas without a date.
export function createSomedayRepository(db: DatabaseSync) {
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

// What ties an idea to a step of a project.
export interface StepLinks {
  labels(): Record<string, TaskTicket>;
  link(itemId: string, ticketId: string): void;
  ticketOf(itemId: string): string | undefined;
  // The idea became a task.
  planned(taskId: string, ticketId: string): void;
}
// Capture an idea now and give it a date when it fits. Planning turns it into a one-off task and
// removes the idea in the same transaction.
export function createSomeday(repository: ReturnType<typeof createSomedayRepository>,
  addTask: (input: unknown, afterAdd: (task: Task) => void) => Task, nextId: () => string, clock: () => Date, steps: StepLinks) {
  const list = () => { const of = steps.labels(); return repository.list().map(item => of[item.id] ? { ...item, ticket: of[item.id]! } : item); };
  return {
    list,
    // A step of a project waits in Later until it gets a day. Runs inside the transaction of the project.
    insertStep(title: string, ticketId: string) {
      const id = nextId();
      repository.insert({ id, title, createdAt: clock().toISOString() });
      steps.link(id, ticketId);
    },
    add(input: unknown) {
      const title = input && typeof input === 'object' ? (input as Record<string, unknown>).title : undefined;
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 300) throw new TaskInputError('Enter an idea with 1 to 300 characters.');
      repository.insert({ id: nextId(), title: title.trim(), createdAt: clock().toISOString() });
      return list();
    },
    schedule(id: string, input: unknown) {
      const item = repository.find(id);
      if (!item) throw new TaskInputError('This idea is no longer in Later.');
      const plannedDate = input && typeof input === 'object' ? (input as Record<string, unknown>).plannedDate : undefined;
      const ticketId = steps.ticketOf(id);
      addTask({ title: item.title, plannedDate }, task => { repository.remove(id); if (ticketId) steps.planned(task.id, ticketId); });
      return list();
    },
    // An idea too big for one task becomes a project. `create` runs in the same transaction.
    toProject(id: string, create: (title: string) => string): { projectId: string; items: SomedayItem[] } {
      const item = repository.find(id);
      if (!item) throw new TaskInputError('This idea is no longer in Later.');
      if (steps.ticketOf(id)) throw new TaskInputError('This is a step of a project already.');
      const projectId = create(item.title);
      repository.remove(id);
      return { projectId, items: list() };
    },
    remove(id: string) {
      repository.remove(id);
      return list();
    },
  };
}
export type Someday = ReturnType<typeof createSomeday>;
