import { toNamespacedPath } from 'node:path';
import { pathToFileURL } from 'node:url';

// Windows refuses a path of 260 characters or more unless it has the long-path prefix. Node adds that prefix to its
// own file calls, SQLite does not. SQLite also adds up to eight characters for a journal, so this starts earlier.
const LONG = 240;
const needsPrefix = (path: string) => process.platform === 'win32' && path.length >= LONG;

/** The absolute path as SQLite can open it. */
export const databasePath = (path: string): string => needsPrefix(path) ? toNamespacedPath(path) : path;

/** The same file for reading only. An immutable one never gets -wal or -shm files beside it. */
export function readOnlyLocation(path: string, immutable = false): string | URL {
  // A URL object would lose the prefix, so SQLite gets the text of the address.
  if (needsPrefix(path)) return 'file:' + encodeURIComponent(toNamespacedPath(path)) + (immutable ? '?immutable=1' : '');
  const file = pathToFileURL(path);
  if (immutable) file.searchParams.set('immutable', '1');
  return file;
}
