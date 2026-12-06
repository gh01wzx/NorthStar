import { createDeviceRepository } from './device-repository.ts';
import { createProjectSettings } from '../projects/settings.ts';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createSnapshot } from '../database/backup.ts';
import { exportPointRows, exportTables, exportTaskRows } from '../database/export.ts';
import { recoverPlanVersions } from '../database/plan-recovery.ts';
import { openDatabase } from '../database/connection.ts';
import { createReplicaRepository } from '../database/windows-replica.ts';
import { createPublicationRepository } from '../publication/repository.ts';
import { createLinkedWorkRepository } from '../sync/repository.ts';
import { createWorkspaceModel } from './model.ts';

// Catch-up can run on several devices. Keep existing stored IDs, and give any new
// occurrence for the same stored rule and calendar day one identity.
function occurrenceId(rule: string, day: string): string {
  const id = createHash('sha256').update('FocusFlow occurrence v1:' + rule + ':' + day).digest('hex');
  return id.slice(0, 8) + '-' + id.slice(8, 12) + '-8' + id.slice(13, 16) + '-a' + id.slice(17, 20) + '-' + id.slice(20, 32);
}

export async function openWorkspaceStore(path: string, clock: () => Date = () => new Date(), replica = false) {
  const db = await openDatabase(path);
  try {
    if (!replica) recoverPlanVersions(db, join(dirname(path), 'backups'));
    const model = createWorkspaceModel(db, clock, replica, randomUUID, occurrenceId);
    return {
      ...model,
      devices: createDeviceRepository(db),
      publications: createPublicationRepository(db),
      linkedWork: createLinkedWorkRepository(db),
      projectSettings: createProjectSettings(db),
      snapshot(name?: string) {
        model.catchUp();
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
        db.prepare("INSERT INTO personal_preferences(key,value) VALUES('care',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
