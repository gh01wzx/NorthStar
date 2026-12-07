// SQLite result codes. Node puts the extended code on its database errors; the low byte is the base code.
export const SQLITE_BUSY = 5, SQLITE_LOCKED = 6, SQLITE_FULL = 13, SQLITE_CONSTRAINT = 19;
export function sqliteCode(error: unknown): number | undefined {
  return error instanceof Error && 'errcode' in error && typeof error.errcode === 'number' ? error.errcode & 0xff : undefined;
}
