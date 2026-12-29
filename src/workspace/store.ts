import { createDeviceRepository } from './device-repository.ts';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import { createSnapshot } from '../database/backup.ts';
import { exportPointRows, exportTables, exportTaskRows } from '../database/export.ts';
import { recoverPlanVersions } from '../database/plan-recovery.ts';
import { openDatabase, whileHeld } from '../database/connection.ts';
import { explainUnreadable } from '../database/unreadable-data.ts';
import { createReplicaRepository } from '../database/windows-replica.ts';
import { createPublicationRepository } from '../publication/repository.ts';
import { createLinkedWorkRepository } from '../sync/repository.ts';
import { createWorkspaceModel } from './model.ts';
import { commandIds, occurrenceId } from '../shared/workspace-ids.ts';
import { calendarTimeZone, workspaceDate } from '../shared/calendar.ts';

export class WorkspaceSwitching extends Error {
  constructor() { super('NorthStar is switching data. Open it again before saving.'); }
}

export async function openWorkspaceStore(path: string, clock?: () => Date, replica?: boolean) {
  try { return await openStore(path, clock, replica); }
  catch (error) { throw await explainUnreadable(error, path); }
}

async function openStore(path: string, clock: () => Date = () => new Date(), replica = false) {
  const db = await openDatabase(path);
  try {
    if (!replica) recoverPlanVersions(db, join(dirname(path), 'backups'));
    let switching = false;
    const checkAvailable = () => { if (switching) throw new WorkspaceSwitching(); };
    let command: { time: Date; generate: () => string } | undefined;
    const model = createWorkspaceModel(db, () => command?.time ?? clock(), replica, () => command?.generate() ?? randomUUID(), occurrenceId, checkAvailable, isAbsolute);
    return {
      ...model,
      checkAvailable,
      /** For one read, or one change that is a single transaction. */
      whileHeld: <T>(operation: () => T) => whileHeld(db, operation),
      /** Waits until the file can be read or written, before work that is not a single transaction. Changes nothing. */
      whenFree: (use: 'read' | 'write') => whileHeld(db, () => { db.exec(use === 'read' ? 'PRAGMA schema_version' : 'BEGIN EXCLUSIVE; ROLLBACK'); }),
      beginDataTransition() {
        checkAvailable();
        model.catchUp();
        switching = true;
        return () => { switching = false; };
      },
      devices: createDeviceRepository(db),
      publications: createPublicationRepository(db),
      linkedWork: createLinkedWorkRepository(db),
      atCommand<T>(id: string, time: number, operation: () => T): T {
        command = { time: workspaceDate(new Date(time), calendarTimeZone(clock())), generate: commandIds(id) };
        // Database triggers stamp project changes with the current time. A replayed change keeps
        // the time it was made on its device, like every other record it writes.
        const lastTrail = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM project_trail').get()?.id ?? 0);
        try {
          const result = operation();
          db.prepare('UPDATE project_trail SET at=? WHERE id>?').run(new Date(time).toISOString(), lastTrail);
          return result;
        } finally { command = undefined; }
      },
      snapshot(name?: string) {
        if (name !== 'before-moving') model.catchUp();
        return createSnapshot(db, join(dirname(path), 'backups'), undefined, name);
      },
      replica: () => createReplicaRepository(db),
      replicaBackup: (name: string) => createSnapshot(db, join(dirname(path), 'backups'), undefined, name),
      backupDirectory: join(dirname(path), 'backups'),
      exportTables: () => exportTables(db),
      exportTaskRows: () => exportTaskRows(db),
      exportPointRows: () => exportPointRows(db),
      // Backup folder and reminder choices, kept with the data so they follow its profile.
      careSettings(): unknown {
        const row = db.prepare("SELECT value FROM personal_preferences WHERE key='care'").get();
        return row ? JSON.parse(String(row.value)) : null;
      },
      saveCareSettings(value: unknown) {
        checkAvailable();
        db.prepare("INSERT INTO personal_preferences(key,value) VALUES('care',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
