import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import type { WorkspaceTimer } from '../shared/devices.ts';

export function createTimerRepository(db: WorkspaceDatabase) {
  const active = db.prepare('SELECT id,task_id AS taskId,started_at AS startedAt,day FROM workspace_timer WHERE singleton=1');
  const start = db.prepare('INSERT INTO workspace_timer(singleton,id,task_id,started_at,day) VALUES(1,?,?,?,?)');
  const clear = db.prepare('DELETE FROM workspace_timer WHERE singleton=1');
  return {
    timer: () => active.get() as (WorkspaceTimer & { day: string }) | undefined,
    putTimer: (value: WorkspaceTimer, day: string) => start.run(value.id, value.taskId, value.startedAt, day),
    clearTimer: () => clear.run(),
  };
}
