import { DatabaseSync, backup } from 'node:sqlite';
import { constants, createReadStream } from 'node:fs';
import { access, copyFile, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { inspectDataFile } from './data-file.ts';
import { databasePath } from './location.ts';

export interface Snapshot {
  name: string;
  path: string;
  manifestPath: string;
  schemaVersion: number;
  sha256: string;
}

export function schemaVersion(db: DatabaseSync): number {
  const version = db.prepare('PRAGMA user_version').get()?.user_version;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) throw new Error('INVALID_SCHEMA_VERSION');
  return version;
}

export async function fileDigest(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export async function createSnapshot(source: DatabaseSync, directory: string, targetSchemaVersion?: number, label?: string): Promise<Snapshot> {
  await mkdir(directory, { recursive: true });
  const prefix = label ?? (targetSchemaVersion === undefined ? 'snapshot' : `before-migration-to-${targetSchemaVersion}`);
  const name = `${prefix}-${Date.now()}-${randomUUID()}.db`;
  const path = join(directory, name);
  const manifestPath = path + '.json';
  const draft = path + '.tmp', manifestDraft = manifestPath + '.tmp';
  try {
    await backup(source, databasePath(draft));
    const copy = new DatabaseSync(databasePath(draft));
    try { copy.exec('PRAGMA journal_mode=DELETE;'); } finally { copy.close(); }
    const version = inspectDataFile(draft);
    const sha256 = await fileDigest(draft);
    await writeFile(manifestDraft, JSON.stringify({
      formatVersion: 1, databaseFile: name, schemaVersion: version, sha256,
      createdAt: new Date().toISOString(),
      ...(targetSchemaVersion === undefined ? {} : { targetSchemaVersion }),
    }, null, 2) + '\n', { flag: 'wx', flush: true });
    await rename(draft, path);
    await rename(manifestDraft, manifestPath);
    return { name, path, manifestPath, schemaVersion: version, sha256 };
  } finally {
    await rm(draft, { force: true });
    await rm(manifestDraft, { force: true });
  }
}

// Snapshot files whose names start with this prefix, oldest first. Each name continues with its
// creation time, so names sort in time order.
export async function snapshotsNamed(directory: string, prefix: string): Promise<string[]> {
  const names = await readdir(directory).catch(() => [] as string[]);
  return names.filter(name => name.startsWith(prefix) && name.endsWith('.db')).sort();
}

// Check each generation once per observed file pair. Replaced and missing files get rechecked.
export function verifiedSnapshots(directory: string) {
  const cache = new Map<string, { stamp: string; valid: boolean }>();
  const stampOf = async (path: string) => {
    const value = await stat(path, { bigint: true });
    return [value.ino, value.size, value.mtimeNs, value.ctimeNs].join(':');
  };
  return async (prefix: string) => {
    const names = await snapshotsNamed(directory, prefix), valid: string[] = [];
    for (const name of cache.keys()) if (name.startsWith(prefix) && !names.includes(name)) cache.delete(name);
    for (const name of names) {
      const path = join(directory, name);
      try {
        const stamp = (await stampOf(path)) + ':' + await stampOf(path + '.json');
        let entry = cache.get(name);
        if (entry?.stamp !== stamp) {
          entry = { stamp, valid: await verifySnapshot(path).then(() => true, () => false) };
          cache.set(name, entry);
        }
        if (entry.valid) valid.push(name);
      } catch { cache.delete(name); }
    }
    return valid;
  };
}

// Keeps the newest snapshots with this prefix and removes older ones with their manifests.
export async function pruneSnapshots(directory: string, prefix: string, keep: number, verified = verifiedSnapshots(directory)): Promise<void> {
  const names = await verified(prefix);
  for (const name of names.slice(0, Math.max(0, names.length - keep))) {
    await rm(join(directory, name), { force: true });
    await rm(join(directory, name + '.json'), { force: true });
  }
}

export async function verifySnapshot(source: string) {
  const manifest: unknown = JSON.parse(await readFile(source + '.json', 'utf8'));
  if (typeof manifest !== 'object' || manifest === null
    || !('formatVersion' in manifest) || manifest.formatVersion !== 1
    || !('databaseFile' in manifest) || manifest.databaseFile !== basename(source)
    || !('schemaVersion' in manifest) || typeof manifest.schemaVersion !== 'number' || !Number.isSafeInteger(manifest.schemaVersion) || manifest.schemaVersion < 0
    || !('sha256' in manifest) || typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
    throw new Error('INVALID_BACKUP_MANIFEST');
  }
  if (await fileDigest(source) !== manifest.sha256) throw new Error('BACKUP_CHECKSUM_MISMATCH');
  if (inspectDataFile(source, true) !== manifest.schemaVersion) throw new Error('BACKUP_SCHEMA_MISMATCH');
  return { schemaVersion: Number(manifest.schemaVersion), sha256: String(manifest.sha256) };
}

export async function copySnapshot(snapshot: Snapshot, folder: string): Promise<void> {
  await mkdir(folder, { recursive: true });
  const destination = join(folder, snapshot.name), manifest = destination + '.json';
  const draft = manifest + '.' + randomUUID() + '.tmp';
  const copied = await fileDigest(destination).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (copied !== snapshot.sha256) await restoreSnapshot(snapshot.path, destination);
  try {
    await copyFile(snapshot.manifestPath, draft, constants.COPYFILE_EXCL);
    await rename(draft, manifest);
  } finally { await rm(draft, { force: true }); }
}

export async function restoreSnapshot(source: string, destination: string): Promise<void> {
  const manifest = await verifySnapshot(source);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { await access(destination + suffix); }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    throw new Error('RESTORE_TARGET_HAS_SIDECARS');
  }
  await mkdir(dirname(destination), { recursive: true });
  // COPYFILE_EXCL refuses existing targets, including the live database itself.
  await copyFile(source, destination, constants.COPYFILE_EXCL);
  try {
    if (await fileDigest(destination) !== manifest.sha256) throw new Error('RESTORE_CHECKSUM_MISMATCH');
  } catch (error) {
    // Only this exclusively created output is removed; source and existing data stay intact.
    await unlink(destination);
    throw error;
  }
}
