import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { inTransaction } from '../database/connection.ts';
import { HttpError } from '../http/request.ts';
import { OPERATION_ID, OPERATION_WINDOW, type WorkspaceTimer } from '../shared/devices.ts';

type Result = { status: number; body: unknown };

class RejectedWrite {
  readonly result: Result;
  constructor(result: Result) { this.result = result; }
}

export class WriteBusy extends HttpError {
  constructor() { super(503, 'The Mac is saving another change. Try again.'); }
}

export function createDeviceRepository(db: DatabaseSync) {
  const find = db.prepare('SELECT fingerprint,status,body FROM device_receipts WHERE actor=? AND id=?');
  const insert = db.prepare('INSERT INTO device_receipts(actor,id,fingerprint,created_at,status,body) VALUES(?,?,?,?,?,?)');
  const trim = db.prepare('DELETE FROM device_receipts WHERE created_at<?');
  const timer = db.prepare('SELECT id,task_id AS taskId,started_at AS startedAt,day FROM workspace_timer WHERE singleton=1');
  const start = db.prepare('INSERT INTO workspace_timer(singleton,id,task_id,started_at,day) VALUES(1,?,?,?,?)');
  const clear = db.prepare('DELETE FROM workspace_timer WHERE singleton=1');
  let writing = false;
  function commit(operation: () => Result): Result {
    if (writing) throw new WriteBusy();
    writing = true;
    try {
      return inTransaction(db, () => {
        const result = operation();
        if (result.status < 200 || result.status >= 300) throw new RejectedWrite(result);
        return result;
      });
    } catch (failure) {
      if (failure instanceof RejectedWrite) return failure.result;
      // Node exposes SQLite's numeric result code on its database errors.
      if (failure instanceof Error && 'errcode' in failure && typeof failure.errcode === 'number'
        && [5, 6].includes(failure.errcode & 0xff)) {
        throw new WriteBusy();
      }
      throw failure;
    } finally { writing = false; }
  }
  return {
    commit,
    revision: () => Number(db.prepare('SELECT total_changes() AS count').get()?.count),
    received: (actor: string, id: string) => !!find.get(actor, id),
    write(actor: string, id: string, route: string, input: unknown, fresh: boolean, operation: () => Result): Result {
      const now = Date.now(), createdAt = Number(OPERATION_ID.exec(id)?.[1]);
      if (!Number.isFinite(createdAt) || createdAt < now - OPERATION_WINDOW || createdAt > now + 300_000) {
        throw new HttpError(400, 'This save request expired. Check the current data before retrying.');
      }
      const fingerprint = createHash('sha256').update(JSON.stringify([route, input])).digest('hex');
      return commit(() => {
        const prior = find.get(actor, id);
        if (prior) {
          if (prior.fingerprint !== fingerprint) throw new HttpError(409, 'This save request was already used for a different change.');
          return { status: Number(prior.status), body: JSON.parse(gunzipSync(prior.body as Uint8Array).toString('utf8')) };
        }
        if (!fresh) throw new HttpError(409, 'The host restarted. Refresh your data before saving again.');
        const result = operation();
        if (result.status >= 200 && result.status < 300) {
          trim.run(now - OPERATION_WINDOW);
          insert.run(actor, id, fingerprint, now, result.status, gzipSync(JSON.stringify(result.body), { level: 1 }));
        }
        return result;
      });
    },
    timer: () => timer.get() as (WorkspaceTimer & { day: string }) | undefined,
    putTimer: (value: WorkspaceTimer, day: string) => start.run(value.id, value.taskId, value.startedAt, day),
    clearTimer: () => clear.run(),
  };
}
