// SQLite result codes. Node puts the extended code on its database errors; the low byte is the base code.
const SQLITE_BUSY = 5, SQLITE_LOCKED = 6;
export const SQLITE_CORRUPT = 11, SQLITE_FULL = 13, SQLITE_CONSTRAINT = 19, SQLITE_NOTADB = 26;
export function sqliteCode(error: unknown): number | undefined {
  return error instanceof Error && 'errcode' in error && typeof error.errcode === 'number' ? error.errcode & 0xff : undefined;
}
export const HELD_MESSAGE = 'Another program is using your NorthStar data file. Close that program, then try again.';
// Another connection holds the file, and it stayed so for the whole wait.
export function heldByOther(error: unknown): boolean {
  const code = sqliteCode(error);
  return code === SQLITE_BUSY || code === SQLITE_LOCKED || error instanceof Error && error.cause !== undefined && heldByOther(error.cause);
}
