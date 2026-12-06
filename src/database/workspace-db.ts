export type DatabaseValue = string | number | bigint | Uint8Array | null;

type Row = Record<string, DatabaseValue>;

export interface WorkspaceStatement {
  all(...parameters: DatabaseValue[]): Row[];
  get(...parameters: DatabaseValue[]): Row | undefined;
  iterate(...parameters: DatabaseValue[]): Iterable<Row>;
  run(...parameters: DatabaseValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
}

// Shared repositories use only synchronous SQL. The native file lifecycle stays with node:sqlite.
export interface WorkspaceDatabase {
  readonly isTransaction: boolean;
  exec(sql: string): void;
  prepare(sql: string): WorkspaceStatement;
}
