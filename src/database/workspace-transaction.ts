import type { WorkspaceDatabase } from './workspace-db.ts';

export function inTransaction<T>(db: WorkspaceDatabase, operation: () => T): T {
  const nested = db.isTransaction;
  db.exec(nested ? 'SAVEPOINT workspace_operation' : 'BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec(nested ? 'RELEASE workspace_operation' : 'COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec(nested ? 'ROLLBACK TO workspace_operation; RELEASE workspace_operation' : 'ROLLBACK');
    throw error;
  }
}
