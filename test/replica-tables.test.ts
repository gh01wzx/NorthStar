import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../src/database/connection.ts';
import { createReplicaRepository } from '../src/database/windows-replica.ts';

// Tables that stay on one computer: device sessions and receipts, the Windows copy's own bookkeeping,
// schema details and the old in-app AI tables kept for their data.
const localOnly = ['ai_notes', 'coding_deliveries', 'coding_reviews', 'coding_runs', 'coding_workspaces', 'device_receipts',
  'plan_approvals', 'plan_drafts', 'ticket_previews', 'tracker_meta', 'windows_journal', 'windows_replica', 'windows_sync_receipts'];

test('every table is either shared by device sync or listed here as local-only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'focusflow-replica-tables-'));
  const db = await openDatabase(join(root, 'tracker.db'));
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
      .map(row => String(row.name));
    const shared = Object.keys(createReplicaRepository(db).image());
    assert.deepEqual(tables.filter(name => !shared.includes(name) && !localOnly.includes(name)), [],
      'Add each new table to the lists in src/database/windows-replica.ts, or to localOnly here if it must stay on one computer.');
    assert.deepEqual(localOnly.filter(name => !tables.includes(name) || shared.includes(name)), []);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
