import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { databasePath, readOnlyLocation } from './location.ts';
import { APPLICATION_ID, MIGRATIONS, SCHEMA_VERSION } from './schema.ts';

// The task data is one SQLite file. An import waits beside it under another name until the next
// start, when nothing has the data open.
export const DATA_FILE = 'tracker.db';
export const IMPORT_FILE = 'tracker.db.import';

export class DataFileError extends Error {}

const schemaQuery = "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name";
const normalizeSql = (sql: unknown) => String(sql).replace(/\s+/g, ' ').trim();
type SchemaObject = { type: unknown; name: unknown; sql: string };
let referenceSchema: { version: number; objects: SchemaObject[] } | undefined;

function expectedSchema(version: number): SchemaObject[] {
  if (referenceSchema?.version === version) return referenceSchema.objects;
  const reference = new DatabaseSync(':memory:');
  let objects: SchemaObject[];
  try {
    for (const migration of MIGRATIONS) if (migration.version <= version) reference.exec(migration.sql);
    objects = reference.prepare(schemaQuery).all().map(row =>
      ({ type: row.type, name: row.name, sql: normalizeSql(row.sql) }));
  } finally { reference.close(); }
  referenceSchema = { version, objects };
  return objects;
}

// Restoring records must not restore a different device's permission to write files.
export function keepLocalCare(path: string, current: unknown): void {
  const db = new DatabaseSync(databasePath(path));
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='personal_preferences'").get()) return;
    if (current && typeof current === 'object') {
      const local = { ...current, aiWritten: '' };
      db.prepare("INSERT INTO personal_preferences(key,value) VALUES('care',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(local));
    } else db.prepare("DELETE FROM personal_preferences WHERE key='care'").run();
  } finally { db.close(); }
}

// Checks, without changing it, that a file is complete NorthStar data this version can open.
export function inspectDataFile(path: string, immutable = false): number {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(readOnlyLocation(path, immutable), { readOnly: true });
    const id = db.prepare('PRAGMA application_id').get()?.application_id;
    const version = db.prepare('PRAGMA user_version').get()?.user_version;
    if (id !== APPLICATION_ID || typeof version !== 'number' || version < 1) throw new DataFileError('This file is not NorthStar data.');
    if (version > SCHEMA_VERSION) throw new DataFileError('This file belongs to a newer NorthStar version.');
    const check = db.prepare('PRAGMA integrity_check').all();
    if (check.length !== 1 || check[0]?.integrity_check !== 'ok') throw new DataFileError('This file is damaged.');
    // A valid SQLite file can still be missing NorthStar tables, columns or constraints. Compare
    // it with the supported schema at its own version, without migrating or writing to the file.
    const expected = expectedSchema(version);
    const schema = db.prepare(schemaQuery).all();
    for (const object of expected) {
      const actual = schema.find(item => item.name === object.name && item.type === object.type);
      if (!actual || normalizeSql(actual.sql) !== object.sql) throw new DataFileError('This file has incomplete NorthStar data.');
    }
    const format = db.prepare('SELECT format FROM tracker_meta').all();
    if (format.length !== 1 || format[0]?.format !== 'focusflow-tasks') throw new DataFileError('This file is not NorthStar data.');
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new DataFileError('This file has incomplete NorthStar data.');
    return version;
  } catch (error) {
    throw error instanceof DataFileError ? error : new DataFileError('This file could not be opened as NorthStar data.');
  } finally { db?.close(); }
}

// Copies a data file through SQLite, so changes an open or crashed app still holds in a -wal file come
// along; copying the file alone would lose them. The copy is one file and the source is not changed.
export async function copyDataFile(source: string, target: string): Promise<void> {
  const from = new DatabaseSync(databasePath(source), { readOnly: true });
  try { await backup(from, databasePath(target)); } finally { from.close(); }
  const copy = new DatabaseSync(databasePath(target));
  try { copy.exec('PRAGMA journal_mode=DELETE;'); } finally { copy.close(); }
}

// Moves the data file and any journal beside it into backups as replaced-<time>.db, so nothing is
// deleted when other data takes its place.
export function setAside(directory: string): () => void {
  const backups = join(directory, 'backups');
  mkdirSync(backups, { recursive: true });
  const name = 'replaced-' + Date.now() + '.db';
  const moved: [string, string][] = [];
  const undo = () => {
    for (const [from, to] of moved.reverse()) renameSync(to, from);
  };
  try {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const from = join(directory, DATA_FILE + suffix), to = join(backups, name + suffix);
      if (!existsSync(from)) continue;
      if (existsSync(to)) throw new DataFileError('A replacement backup already exists. Try again.');
      renameSync(from, to);
      moved.push([from, to]);
    }
  } catch (error) {
    undo();
    throw error;
  }
  return undo;
}

// Puts an import in place before the data opens. Returns whether there was one.
export function applyPendingImport(directory: string): boolean {
  const pending = join(directory, IMPORT_FILE);
  if (!existsSync(pending)) return false;
  inspectDataFile(pending);
  const undo = setAside(directory);
  try { renameSync(pending, join(directory, DATA_FILE)); }
  catch (error) { undo(); throw error; }
  return true;
}
