import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrateDatabase, NewerDatabaseError } from './migrate.ts';
import { schemaVersion } from './backup.ts';
import { databasePath } from './location.ts';
import { APPLICATION_ID, SCHEMA_VERSION, MIGRATIONS } from './schema.ts';
import { heldByOther } from './sqlite-codes.ts';

// How long the app waits for another program to let go of the file, and how long it leaves between two tries.
const HELD_WAIT_MS = 3000, HELD_PAUSE_MS = 50;

export async function openDatabase(path: string): Promise<DatabaseSync> {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(databasePath(path));
  try {
    const version = schemaVersion(db);
    const applicationId = db.prepare('PRAGMA application_id').get()?.application_id;
    const nonempty = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length > 0;
    if ((version > 0 || nonempty) && applicationId !== APPLICATION_ID) throw new Error('UNRECOGNIZED_PRODUCT_DATABASE');
    if (version > SCHEMA_VERSION) throw new NewerDatabaseError();
    if (version === 0 && (nonempty || (applicationId !== 0 && applicationId !== APPLICATION_ID))) throw new Error('UNRECOGNIZED_PRODUCT_DATABASE');
    if (version > 0 && db.prepare('SELECT format FROM tracker_meta').get()?.format !== 'focusflow-tasks') throw new Error('UNRECOGNIZED_PRODUCT_DATABASE');
    db.exec('PRAGMA busy_timeout=' + HELD_WAIT_MS + '; PRAGMA foreign_keys=ON;');
    await migrateDatabase(db, path, MIGRATIONS);
    // A rollback journal keeps the data in one file; WAL would leave -wal and -shm files beside it
    // while the app runs. Switching an older WAL database folds its log back into the file. It needs
    // sole access, so while another connection holds the file the switch waits for a later start.
    db.exec('PRAGMA synchronous=FULL;');
    try { db.exec('PRAGMA journal_mode=DELETE;'); } catch { /* Keep the current journal until the file is free. */ }
  } catch (error) { db.close(); throw error; }

  return db;
}

/** Runs an operation that happens as a whole or not at all, such as one read or one transaction. While another
    program holds the file, it tries again after a pause. SQLite's own wait would stop everything in this
    process, and with it the window. */
export async function whileHeld<T>(db: DatabaseSync, operation: () => T): Promise<T> {
  const end = performance.now() + HELD_WAIT_MS;
  for (;;) {
    db.exec('PRAGMA busy_timeout=0');
    try { return operation(); }
    catch (error) { if (!heldByOther(error) || performance.now() >= end) throw error; }
    finally { db.exec('PRAGMA busy_timeout=' + HELD_WAIT_MS); }
    await new Promise(resolve => setTimeout(resolve, HELD_PAUSE_MS));
  }
}

export { inTransaction } from './workspace-transaction.ts';
