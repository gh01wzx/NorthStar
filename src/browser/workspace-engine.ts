import { browserSqlite } from '../database/browser-sqlite.ts';
import type { BrowserSqlite } from '../database/browser-sqlite.ts';
import { MIGRATIONS, SCHEMA_VERSION } from '../database/schema.ts';
import { inTransaction } from '../database/workspace-transaction.ts';
import { createReplicaRepository } from '../database/windows-replica.ts';
import { UPGRADABLE_IMAGES, upgradeReplicaImage, type BrowserChange, type BrowserSeed } from '../shared/browser-workspace.ts';
import { workspaceDate } from '../shared/calendar.ts';
import { commandIds, occurrenceId } from '../shared/workspace-ids.ts';
import { sharedRoute } from '../shared/device-routes.ts';
import { createWorkspaceModel } from '../workspace/model.ts';
import { dispatchWorkspace } from '../workspace/dispatch.ts';
import { BookDraftConflict } from '../projects/book-service.ts';
import { ProjectInputError, ProjectNotFoundError } from '../projects/validation.ts';
import { TaskInputError } from '../tasks/validation.ts';

export interface SQLiteModule { Database: new () => BrowserSqlite & { close(): void; export(): Uint8Array } }
type Reply = { status: number; body: unknown };
class UncommittedReply {
  readonly reply: Reply;
  constructor(reply: Reply) { this.reply = reply; }
}

export function browserWorkspaceEngine(sqlite: SQLiteModule, seed: BrowserSeed, now = Date.now) {
  if (seed.head.version !== SCHEMA_VERSION && !UPGRADABLE_IMAGES.includes(seed.head.version)) throw new Error('Reconnect to the Mac to update this workspace.');
  new Intl.DateTimeFormat('en', { timeZone: seed.head.timeZone });
  const memory = new sqlite.Database(), db = browserSqlite(memory);
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    db.exec('PRAGMA user_version=' + SCHEMA_VERSION);
    const replica = createReplicaRepository(db);
    replica.update(replica.image(), replica.parse(seed.head.version === SCHEMA_VERSION ? seed.image : upgradeReplicaImage(seed.image, seed.head.version)), () => {});
    let acting: { time: number; id: () => string } | undefined;
    const model = createWorkspaceModel(db, () => workspaceDate(new Date(acting?.time ?? now()), seed.head.timeZone),
      true, () => acting?.id() ?? crypto.randomUUID(), occurrenceId);
    function apply(change: BrowserChange, compare: boolean) {
      if (!sharedRoute('POST', change.path)) return { reply: { status: 403, body: { error: 'This action is available on the Mac only.' } }, guards: [] };
      acting = { time: change.at, id: commandIds(change.id) };
      try {
        return inTransaction(db, () => {
          model.catchUp();
          const log = change.path === '/api/personal/log' && change.input && typeof change.input === 'object'
            ? change.input as Record<string, unknown> : undefined;
          const rate = log && log.recordedRate === undefined ? model.personal.logRate(log.subject) : undefined;
          const before = replica.image(), reply = dispatchWorkspace(model, 'POST', change.path, change.input, true, compare);
          if (!reply || reply.status >= 300) throw new UncommittedReply(reply ?? { status: 404, body: { error: 'This action is unavailable.' } });
          const guards = replica.changes(before, replica.image());
          if (compare) {
            const expected = new Map(change.guards.map(guard => [guard.table + ':' + guard.key, JSON.stringify(guard.before)]));
            if (guards.some(guard => expected.get(guard.table + ':' + guard.key) !== JSON.stringify(guard.before))) {
              throw new UncommittedReply({ status: 412, body: { error: 'This record changed. Your saved edits can be recovered in Device sharing.' } });
            }
          }
          return { reply, guards, ...(rate === undefined ? {} : { input: { ...log, recordedRate: rate } }) };
        });
      } catch (error) {
        const reply = error instanceof UncommittedReply ? error.reply
          : error instanceof BookDraftConflict ? { status: 412, body: { error: error.message, current: error.current } }
            : error instanceof ProjectInputError || error instanceof ProjectNotFoundError || error instanceof TaskInputError
              ? { status: 400, body: { error: error.message } } : { status: 500, body: { error: 'Could not prepare this change on this device.' } };
        return { reply, guards: [] };
      } finally { acting = undefined; }
    }
    return {
      apply,
      read: (path: string): Reply => sharedRoute('GET', path)
        ? dispatchWorkspace(model, 'GET', path, undefined, true) ?? { status: 404, body: { error: 'This action requires the Mac.' } }
        : { status: 403, body: { error: 'This action is available on the Mac only.' } },
      exportData() {
        const bytes = new Uint8Array(memory.export());
        db.exec('PRAGMA foreign_keys=ON');
        return bytes;
      },
      close: () => memory.close(),
    };
  } catch (error) { memory.close(); throw error; }
}
