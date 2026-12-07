import { appendFile, mkdir, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';

const LIMIT = 1024 * 1024;

// Unexpected errors are written to errors.log in the given folder, so a general message on
// screen still leaves a cause to read later. Each entry holds the time, the request and the error
// with its stack, never request bodies. A full log moves to errors.old.log, replacing the older one.
export function createErrorLog(folder: string) {
  const file = join(folder, 'errors.log');
  let writing: Promise<void> = Promise.resolve();
  return function record(where: string, error: unknown): Promise<void> {
    const detail = error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error);
    const entry = `${new Date().toISOString()} ${where}\n${detail}\n\n`;
    writing = writing.then(async () => {
      await mkdir(folder, { recursive: true });
      if (await stat(file).then(value => value.size > LIMIT, () => false)) await rename(file, join(folder, 'errors.old.log'));
      await appendFile(file, entry, 'utf8');
    }).catch(() => {});
    return writing;
  };
}
