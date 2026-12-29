import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { verifySnapshot } from './backup.ts';
import { heldByOther, SQLITE_CORRUPT, SQLITE_NOTADB, sqliteCode } from './sqlite-codes.ts';

/** The data file is there but does not open. The file is never changed. Keeps the technical text for the log. */
export class UnreadableDataError extends Error {
  readonly reason: 'damaged' | 'busy';
  readonly path: string;
  /** The newest backup beside the data that passes its checks. */
  readonly backup: string | null;
  constructor(reason: 'damaged' | 'busy', path: string, backup: string | null, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'UnreadableDataError';
    this.reason = reason; this.path = path; this.backup = backup;
  }
}

async function newestGoodBackup(directory: string): Promise<string | null> {
  const names = await readdir(directory).catch(() => [] as string[]);
  const made = (name: string) => Number(/-(\d{13})-[^\\/]*\.db$/.exec(name)?.[1] ?? 0);
  for (const name of names.filter(made).sort((a, b) => made(b) - made(a))) {
    const path = join(directory, name);
    if (await verifySnapshot(path).then(() => true, () => false)) return path;
  }
  return null;
}

/** Names the reason when a data file is damaged, belongs to another product or is held by another program. */
export async function explainUnreadable(error: unknown, path: string): Promise<unknown> {
  if (heldByOther(error)) return new UnreadableDataError('busy', path, null, error);
  const code = sqliteCode(error), foreign = error instanceof Error && error.message === 'UNRECOGNIZED_PRODUCT_DATABASE';
  if (code !== SQLITE_CORRUPT && code !== SQLITE_NOTADB && !foreign) return error;
  return new UnreadableDataError('damaged', path, await newestGoodBackup(join(dirname(path), 'backups')), error);
}

/** The message for the owner, with its values. A left-over journal would spoil a restored copy, so all files move. */
export function unreadableText({ reason, path, backup }: UnreadableDataError): [string, ...string[]] {
  if (reason === 'busy') return ['Another program is using your NorthStar data file:\n{0}\n\nClose that program, such as a database viewer or a backup or sync tool, then open NorthStar again.', path];
  return backup
    ? ['Your NorthStar data file is damaged, or it is not a NorthStar file. Nothing was changed.\n{0}\n\nThe newest good backup is:\n{1}\n\nTo go back to it, move every file whose name starts with tracker.db to another folder. Then copy the backup to where the data file was and name the copy tracker.db.', path, backup]
    : ['Your NorthStar data file is damaged, or it is not a NorthStar file. Nothing was changed.\n{0}\n\nThere is no good backup in {1}. Keep the file, and look for a copy in your backup folder or cloud drive.', path, join(dirname(path), 'backups')];
}
