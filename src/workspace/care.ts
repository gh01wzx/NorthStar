import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { renameSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { copySnapshot, fileDigest, pruneSnapshots, restoreSnapshot, verifiedSnapshots, verifySnapshot } from '../database/backup.ts';
import type { Snapshot } from '../database/backup.ts';
import { DATA_FILE, DataFileError, IMPORT_FILE, copyDataFile, inspectDataFile, keepLocalCare, setAside } from '../database/data-file.ts';
import { toCsv } from '../database/export.ts';
import { SCHEMA_VERSION } from '../database/schema.ts';
import { heldByOther } from '../database/sqlite-codes.ts';
import { localDay } from '../shared/calendar.ts';
import type { BackupMode, CareStatus, DataImport, DataMove } from '../shared/care.ts';

// Backups kept beside the data, and in the chosen folder.
const KEPT_BACKUPS = 30;
const PREFIX = 'daily-';
const FOLDER_ERROR = 'The backup folder could not be reached. The backup is still saved with your data.';
const BACKUP_ERROR = 'The backup could not be saved. Check the data folder and try again.';

// What only the desktop app can do. The browser development service has none of them.
export interface DesktopHooks {
  chooseFolder?(): Promise<string | null>;
  // Asks where to save a file with this name, or which NorthStar data file to open.
  saveFile?(name: string): Promise<string | null>;
  openFile?(): Promise<string | null>;
  reveal?(path: string): void;
  loginItem?: { get(): boolean; set(on: boolean): void };
  notify?(title: string, body: string): boolean;
  // API keys and sign-ins that earlier versions saved and nothing uses now.
  savedKeys?: { exist(): boolean; remove(): void };
  // Only the everyday desktop profile can keep its data in another folder. save(null) returns to the
  // default folder; restart reopens the app on the saved folder.
  dataLocation?: { defaultDirectory: string; choose(): Promise<string | null>; save(directory: string | null): void; restart(): void };
}

interface CareStore {
  whenFree(use: 'read' | 'write'): Promise<void>;
  snapshot(name?: string): Promise<Snapshot>;
  backupDirectory: string;
  exportTables(): Record<string, unknown[]>;
  exportTaskRows(): Record<string, unknown>[];
  exportPointRows(): Record<string, unknown>[];
  careSettings(): unknown;
  saveCareSettings(value: unknown): void;
  beginDataTransition(): () => void;
}

export class CareInputError extends Error {}

const same = (a: string, b: string) => relative(resolve(a), resolve(b)) === '';
const inside = (child: string, parent: string) => {
  const path = relative(resolve(parent), resolve(child));
  return !!path && !path.startsWith('..') && !isAbsolute(path);
};
const changedAt = (file: string) => stat(file).then(value => value.mtime.toISOString(), () => null);
function inspect(path: string): void {
  try { inspectDataFile(path); } catch (error) { throw new CareInputError(error instanceof DataFileError ? error.message : 'This file could not be opened as NorthStar data.'); }
}
async function fileIdentity(path: string): Promise<string> {
  const parts = await Promise.all(['', '-wal', '-journal'].map(suffix => fileDigest(path + suffix).catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  })));
  return parts.join(':');
}

export function createDataCare(store: CareStore, paths: { data: string; exports: string; keepTrustForCopy?(directory: string): (() => void) | undefined },
  desktop: DesktopHooks = {}, clock: () => Date = () => new Date()) {
  const exportsDirectory = paths.exports;
  const previous = store.careSettings();
  let folderError = previous && typeof previous === 'object' && 'backupError' in previous && typeof previous.backupError === 'string' ? previous.backupError : '';
  // The folder or file last chosen. Moving and importing accept only these.
  let pendingMove: { choice: DataMove; identity: string } | null = null;
  let pendingImport: { choice: DataImport; path: string; digest: string } | null = null;
  let restarting = false;
  const verified = verifiedSnapshots(store.backupDirectory);
  let queue: Promise<unknown> = Promise.resolve();
  const timers: ReturnType<typeof setTimeout>[] = [];
  // One backup, export or import at a time, in the order asked.
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work, work);
    queue = result.catch(() => {});
    return result;
  }
  function settings(): { backupFolder: string; reminders: boolean; backupMode: BackupMode } {
    const value = store.careSettings();
    const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return { backupFolder: typeof saved.backupFolder === 'string' ? saved.backupFolder : '', reminders: saved.reminders !== false,
      backupMode: saved.backupMode === 'quit' ? 'quit' : 'daily' };
  }
  async function status(): Promise<CareStatus> {
    const names = await verified(PREFIX);
    // Names are daily-YYYY-MM-DD-<milliseconds>-<id>.db.
    const time = Number(names.at(-1)?.slice(PREFIX.length + 11).split('-')[0]);
    const { backupFolder, reminders, backupMode } = settings();
    return { lastBackup: Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : null, backups: names.length,
      folder: backupFolder, folderError, canChooseFolder: !!desktop.chooseFolder, backupMode,
      loginItem: desktop.loginItem ? desktop.loginItem.get() : null, reminders,
      dataFile: join(resolve(paths.data), DATA_FILE), defaultData: !desktop.dataLocation || same(paths.data, desktop.dataLocation.defaultDirectory),
      canMoveData: !!desktop.dataLocation, canReveal: !!desktop.reveal, canImport: !!desktop.dataLocation && !!desktop.openFile,
      savedKeys: !!desktop.savedKeys?.exist() };
  }
  // A folder that already has NorthStar data is used as it is. An empty folder receives the data; any
  // other folder gets a FocusFlow folder inside it, so the data never mixes with other files. The folder keeps
  // the first name of the app, so choosing the same place again finds it.
  async function planMove(folder: string, exact: boolean): Promise<DataMove> {
    if (same(folder, paths.data)) throw new CareInputError('Your data is already in this folder.');
    if (inside(folder, paths.data)) throw new CareInputError('Choose a folder outside the current data folder.');
    const empty = async (directory: string) => (await readdir(directory).catch(() => [] as string[])).length === 0;
    const target = exact || await changedAt(join(folder, DATA_FILE)) || await empty(folder) ? resolve(folder) : join(resolve(folder), 'FocusFlow');
    const existing = await changedAt(join(target, DATA_FILE));
    if (existing) inspect(join(target, DATA_FILE));
    else if (!same(target, folder) && !await empty(target)) throw new CareInputError('Choose an empty folder, or one with NorthStar data.');
    const choice = { directory: target, existing, confirmation: randomUUID() };
    pendingMove = { choice, identity: await fileIdentity(join(target, DATA_FILE)) };
    return choice;
  }
  function restart(location: NonNullable<DesktopHooks['dataLocation']>) {
    // The reply reaches the window before the app restarts.
    restarting = true;
    setTimeout(() => location.restart(), 400).unref?.();
    return { restarting: true as const };
  }
  // Written only when it changes: opening the data and backing it up must leave the data file as it was.
  function backupError(message: string) {
    folderError = message;
    const saved = store.careSettings(), record = saved && typeof saved === 'object' ? saved as Record<string, unknown> : {};
    if ((typeof record.backupError === 'string' ? record.backupError : '') === message) return;
    store.saveCareSettings({ ...record, backupError: message });
  }
  function failedBackup(error: unknown) {
    // While another program holds the file, the message cannot be saved in it either.
    if (heldByOther(error)) { folderError = BACKUP_ERROR; return; }
    try { backupError(BACKUP_ERROR); }
    catch { console.error(BACKUP_ERROR); }
  }
  async function backup(): Promise<void> {
    let snapshot: Snapshot;
    try {
      snapshot = await store.snapshot(PREFIX + localDay(clock()));
      await pruneSnapshots(store.backupDirectory, PREFIX, KEPT_BACKUPS, verified);
    } catch (error) { failedBackup(error); throw error; }
    await copyToBackupFolder(snapshot);
  }
  async function copyToBackupFolder(snapshot: Snapshot): Promise<void> {
    const folder = settings().backupFolder;
    if (!folder) { backupError(''); return; }
    try {
      await copySnapshot(snapshot, folder);
      await pruneSnapshots(folder, PREFIX, KEPT_BACKUPS);
      backupError('');
    } catch { backupError(FOLDER_ERROR); }
  }
  // Daily mode makes the first backup of each local day. It runs shortly after opening and then
  // hourly, so an app left in the tray across midnight still makes one.
  async function daily(): Promise<void> {
    if (settings().backupMode !== 'daily') return;
    if (restarting) return;
    const name = (await verified(PREFIX + localDay(clock()))).at(-1);
    if (!name) { await backup(); return; }
    if (!folderError || !settings().backupFolder) return;
    const path = join(store.backupDirectory, name);
    await copyToBackupFolder({ ...await verifySnapshot(path), name, path, manifestPath: path + '.json' });
  }
  function save(change: Partial<{ backupFolder: string; reminders: boolean; backupMode: BackupMode }>) {
    // Other settings are kept in the same record.
    const saved = store.careSettings();
    store.saveCareSettings({ ...(saved && typeof saved === 'object' ? saved : {}), ...settings(), ...change });
  }
  const stamp = () => clock().toISOString().replace(/[:.]/g, '') + '-' + randomUUID().slice(0, 8);
  return {
    status,
    reminders: () => settings().reminders,
    schedule(enabled = () => true) {
      const run = () => { if (enabled()) void serial(async () => { await store.whenFree('write'); await daily(); }).catch(failedBackup); };
      const first = setTimeout(run, 5000), hourly = setInterval(run, 3_600_000);
      first.unref?.(); hourly.unref?.();
      timers.push(first, hourly);
    },
    backupNow: () => serial(backup).then(status),
    async chooseFolder() {
      const folder = await desktop.chooseFolder?.();
      if (!folder) return status();
      save({ backupFolder: folder });
      return serial(backup).then(status);
    },
    removeSavedKeys() {
      desktop.savedKeys?.remove();
      return status();
    },
    clearFolder() {
      save({ backupFolder: '' });
      if (folderError === FOLDER_ERROR) backupError('');
      return status();
    },
    setPreferences(input: unknown) {
      const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      if (value.reminders !== undefined) {
        if (typeof value.reminders !== 'boolean') throw new CareInputError('Choose whether to show reminders.');
        save({ reminders: value.reminders });
      }
      if (value.backupMode !== undefined) {
        if (value.backupMode !== 'daily' && value.backupMode !== 'quit') throw new CareInputError('Choose when to back up.');
        save({ backupMode: value.backupMode });
      }
      if (value.loginItem !== undefined) {
        if (typeof value.loginItem !== 'boolean' || !desktop.loginItem) throw new CareInputError('Starting at login is available in the desktop app.');
        desktop.loginItem.set(value.loginItem);
      }
      return status();
    },
    revealData() {
      desktop.reveal?.(join(resolve(paths.data), DATA_FILE));
      return status();
    },
    // JSON and CSV go to the exports folder. A data file is one complete, verified copy that can be
    // imported again; the desktop app asks where to save it.
    async exportData(format: unknown): Promise<{ files: string[] }> {
      if (format !== 'json' && format !== 'csv' && format !== 'file') throw new CareInputError('Choose JSON, CSV or a data file.');
      const stampOfExport = stamp();
      const name = `NorthStar-${stampOfExport}.focusflow`;
      const target = format !== 'file' ? null : desktop.saveFile ? await desktop.saveFile(name) : join(exportsDirectory, name);
      if (format === 'file' && !target) return { files: [] };
      return serial(async () => {
        await mkdir(exportsDirectory, { recursive: true });
        const files: string[] = [];
        if (target) {
          const live = join(paths.data, DATA_FILE);
          const [active, destination] = await Promise.all([stat(live, { bigint: true }), stat(target, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null;
            throw error;
          })]);
          if (same(target, live) || destination && active.dev === destination.dev && active.ino === destination.ino
            || inside(target, store.backupDirectory) || same(target, join(paths.data, IMPORT_FILE))
            || ['-wal', '-shm', '-journal'].some(suffix => same(target, live + suffix))) {
            throw new CareInputError('Choose an export location outside the live data and backup files.');
          }
          const snapshot = await store.snapshot('export');
          const draft = target + '.' + randomUUID() + '.tmp';
          try {
            await copyFile(snapshot.path, draft);
            if (await fileDigest(draft) !== snapshot.sha256) throw new CareInputError('The exported file did not pass its check.');
            await rename(draft, target);
          } finally {
            await rm(draft, { force: true });
            await rm(snapshot.path, { force: true });
            await rm(snapshot.manifestPath, { force: true });
          }
          files.push(target);
        } else if (format === 'json') {
          const path = join(exportsDirectory, `focusflow-${stampOfExport}.json`);
          await writeFile(path, JSON.stringify({ format: 'focusflow-export', version: 1, schemaVersion: SCHEMA_VERSION,
            exportedAt: clock().toISOString(), tables: store.exportTables() }, null, 2) + '\n');
          files.push(path);
        } else {
          const tasks = join(exportsDirectory, `focusflow-tasks-${stampOfExport}.csv`), points = join(exportsDirectory, `focusflow-points-${stampOfExport}.csv`);
          await writeFile(tasks, toCsv(store.exportTaskRows(), ['title', 'plannedDate', 'status', 'resolvedAt', 'category', 'repeats']));
          await writeFile(points, toCsv(store.exportPointRows(), ['day', 'loggedAt', 'kind', 'title', 'amount', 'unit', 'pointsPerUnit', 'points']));
          files.push(tasks, points);
        }
        desktop.reveal?.(files[0]!);
        return { files };
      });
    },
    // A data file to import: an export, a backup or another profile's tracker.db. It is checked now
    // and confirmed before anything changes.
    async chooseImport(): Promise<DataImport | null> {
      if (!desktop.dataLocation || !desktop.openFile) throw new CareInputError('Data files can be imported in the everyday desktop app.');
      const file = await desktop.openFile();
      if (!file) return null;
      if (same(file, join(paths.data, DATA_FILE))) throw new CareInputError('This is the data file in use.');
      return serial(async () => {
        if (restarting) throw new CareInputError('NorthStar is switching data. Open it again before saving.');
        if (pendingImport) await rm(pendingImport.path, { force: true });
        pendingImport = null;
        const confirmation = randomUUID(), path = join(paths.data, 'import-' + confirmation + '.tmp');
        try {
          const changed = await changedAt(file);
          await copyDataFile(file, path);
          inspect(path);
          const choice = { file: resolve(file), changedAt: changed ?? clock().toISOString(), confirmation };
          pendingImport = { choice, path, digest: await fileDigest(path) };
          return choice;
        } catch (error) {
          await rm(path, { force: true });
          throw error instanceof CareInputError ? error : new CareInputError('This file could not be opened as NorthStar data.');
        }
      });
    },
    cancelImport(input: unknown) {
      return serial(async () => {
        if (pendingImport?.choice.confirmation !== input || !pendingImport) return;
        await rm(pendingImport.path, { force: true });
        pendingImport = null;
      });
    },
    // Copies the file beside the data and restarts. At start it takes the data's place, and the
    // current data is kept in backups.
    importData(input: unknown): Promise<{ restarting: true }> {
      const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const location = desktop.dataLocation;
      return serial(async () => {
        const chosen = pendingImport;
        if (!location || !chosen || restarting || value.confirmation !== chosen.choice.confirmation) throw new CareInputError('Choose the file again.');
        const staged = join(paths.data, IMPORT_FILE);
        const end = store.beginDataTransition();
        try {
          if (await fileDigest(chosen.path) !== chosen.digest) throw new CareInputError('Choose the file again.');
          keepLocalCare(chosen.path, store.careSettings());
          await rename(chosen.path, staged);
        }
        catch (error) {
          end();
          throw error instanceof CareInputError ? error : new CareInputError('This file could not be opened as NorthStar data.');
        }
        pendingImport = null;
        return restart(location);
      });
    },
    async chooseDataFolder(): Promise<DataMove | null> {
      if (!desktop.dataLocation) throw new CareInputError('The data folder can be changed in the everyday desktop app.');
      const folder = await desktop.dataLocation.choose();
      return folder ? planMove(folder, false) : null;
    },
    defaultDataFolder(): Promise<DataMove> {
      if (!desktop.dataLocation) throw new CareInputError('The data folder can be changed in the everyday desktop app.');
      return planMove(desktop.dataLocation.defaultDirectory, true);
    },
    // Copies the data with a verified backup, or switches to data already there, then restarts. The
    // previous folder keeps its copy; data that is replaced is kept as a backup file.
    moveData(input: unknown): Promise<{ restarting: true }> {
      const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const location = desktop.dataLocation;
      return serial(async () => {
        const selected = pendingMove, move = selected?.choice;
        if (!location || !move || restarting || value.confirmation !== move.confirmation) throw new CareInputError('Choose the folder again.');
        if (value.mode !== (move.existing ? 'switch' : 'copy') && !(value.mode === 'replace' && move.existing)) {
          throw new CareInputError('Choose how to use this folder.');
        }
        const target = join(move.directory, DATA_FILE);
        const checkTarget = async () => {
          if (selected.identity !== await fileIdentity(target)) throw new CareInputError('The chosen data folder changed. Choose the folder again.');
        };
        await checkTarget();
        const end = store.beginDataTransition();
        try {
          if (value.mode === 'switch') inspect(target);
          else {
            const snapshot = await store.snapshot('before-moving');
            if (value.mode === 'replace') {
              const draft = target + '.' + randomUUID() + '.tmp';
              try {
                await restoreSnapshot(snapshot.path, draft);
                await checkTarget();
                const undo = setAside(move.directory);
                try { renameSync(draft, target); }
                catch (error) { undo(); throw error; }
              } finally { await rm(draft, { force: true }); }
            } else await restoreSnapshot(snapshot.path, target);
          }
          const restoreTrust = value.mode === 'switch' ? undefined : paths.keepTrustForCopy?.(move.directory);
          try { location.save(same(move.directory, location.defaultDirectory) ? null : move.directory); }
          catch (error) { restoreTrust?.(); throw error; }
          pendingMove = null;
          return restart(location);
        } catch (error) { end(); throw error; }
      });
    },
    // In quit mode the data is backed up as the app closes, before the database closes.
    async close(backupOnQuit = true) {
      for (const timer of timers) clearTimeout(timer);
      if (backupOnQuit && !restarting && settings().backupMode === 'quit') await serial(backup).catch(failedBackup);
      await queue;
      if (pendingImport) await rm(pendingImport.path, { force: true });
    },
  };
}
export type DataCare = ReturnType<typeof createDataCare>;
