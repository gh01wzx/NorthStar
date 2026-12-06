import type { DatabaseValue, WorkspaceDatabase, WorkspaceStatement } from './workspace-db.ts';

type SqlValue = Exclude<DatabaseValue, bigint>;
type SqlRow = Record<string, SqlValue>;

interface PreparedSqlite {
  bind(values: SqlValue[]): boolean;
  step(): boolean;
  getAsObject(): SqlRow;
  free(): boolean;
}

// The port accepts a sql.js database without importing its loader into native builds.
export interface BrowserSqlite {
  prepare(sql: string): PreparedSqlite;
  run(sql: string, values?: SqlValue[]): unknown;
  exec(sql: string): { columns: string[]; values: SqlValue[][] }[];
  getRowsModified(): number;
}

function bindings(parameters: DatabaseValue[]): SqlValue[] {
  return parameters.map(value => {
    if (typeof value !== 'bigint') return value;
    const converted = Number(value);
    if (!Number.isSafeInteger(converted)) throw new Error('UNSAFE_SQLITE_INTEGER');
    return converted;
  });
}

export function browserSqlite(database: BrowserSqlite): WorkspaceDatabase {
  let active = false;

  function rows(sql: string, parameters: DatabaseValue[]): IterableIterator<SqlRow> {
    return (function* () {
      const statement = database.prepare(sql);
      try {
        statement.bind(bindings(parameters));
        while (statement.step()) yield statement.getAsObject();
      } finally { statement.free(); }
    })();
  }

  function prepare(sql: string): WorkspaceStatement {
    return {
      all: (...values) => Array.from(rows(sql, values)),
      get: (...values) => {
        for (const row of rows(sql, values)) return row;
        return undefined;
      },
      iterate: (...values) => rows(sql, values),
      run(...values) {
        database.run(sql, bindings(values));
        const changes = database.getRowsModified();
        const value = database.exec('SELECT last_insert_rowid() AS id')[0]?.values[0]?.[0];
        return { changes, lastInsertRowid: typeof value === 'number' ? value : 0 };
      },
    };
  }

  return {
    get isTransaction() { return active; },
    exec(sql) {
      database.exec(sql);
      if (/^\s*BEGIN\b/i.test(sql)) active = true;
      else if (/^\s*(?:COMMIT\b|ROLLBACK\s*(?:;|$))/i.test(sql)) active = false;
    },
    prepare,
  };
}
