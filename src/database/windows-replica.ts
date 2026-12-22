import type { WorkspaceDatabase } from './workspace-db.ts';
import { inTransaction } from './workspace-transaction.ts';
import { SCHEMA_VERSION } from './schema.ts';
import type { BrowserChange, ReplicaImage } from '../shared/browser-workspace.ts';
export type { ReplicaImage } from '../shared/browser-workspace.ts';

type Cell = string | number | null;
type Row = Cell[];

export const REPLICA_VERSION = SCHEMA_VERSION;
export const REPLICA_LIMIT = 32 * 1024 * 1024;
export const REPLICA_HASH = /^[a-f0-9]{64}$/;

// These are shared product tables. Device sessions, backups, credentials, file paths and
// old native integration tables have no place in a replica.
const work = [
  'tasks', 'recurrence_rules', 'task_exceptions', 'day_focus', 'today_order', 'task_notes', 'personal_goals',
  'personal_scoring', 'personal_rewards', 'personal_entries', 'personal_date_corrections', 'personal_plan_versions',
  'personal_experiments', 'habit_pauses', 'someday_items', 'ticket_tasks', 'ticket_someday', 'ticket_habits',
  'projects', 'milestones', 'project_tickets', 'ticket_dependencies', 'ticket_ai', 'coding_tickets',
  'project_books', 'project_log', 'project_trail', 'project_ideas', 'project_settings',
  'personas', 'persona_traits', 'workspace_timer',
] as const;
const separate = ['personal_week_notes', 'ideal_life', 'personal_preferences'] as const;
const macReads = ['publication_batches', 'issue_publications', 'linked_work'] as const;
const names = [...work, ...separate, ...macReads];
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const settingsPart = (value: Cell | undefined): Record<string, unknown> => JSON.parse(String(value ?? '{}'));
const keys = (columns: number[], row: Row) => JSON.stringify(columns.map(index => row[index]));
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function byKey(columns: number[], rows: Row[]) {
  return new Map(rows.map(row => [keys(columns, row), row]));
}
function sorted(rows: Map<string, Row>) {
  return [...rows].sort(([a], [b]) => compare(a, b)).map(([, row]) => row);
}
function cell(value: unknown): value is Cell {
  return value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value);
}
function sharedSettings(row: Row): Row {
  const { revision, requirements, decisions, references } = settingsPart(row[1]);
  return [row[0]!, JSON.stringify({ revision, requirements, decisions, references })];
}

function splitChildren(row: Row): string {
  const { children } = settingsPart(row[1]);
  if (!Array.isArray(children) || !children.length || children.some(id => typeof id !== 'string')) throw new ReplicaConflict();
  return JSON.stringify({ children });
}

export class ReplicaConflict extends Error {}
export interface JournalFailure { reason: string; current?: unknown }
export interface JournalEntry { change: BrowserChange; failure?: JournalFailure }

export function createReplicaRepository(db: WorkspaceDatabase) {
  const tables = names.map(name => {
    const metadata = db.prepare('PRAGMA table_info(' + name + ')').all();
    const columns = metadata.map(column => String(column.name));
    const primary = metadata.filter(column => Number(column.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk))
      .map(column => columns.indexOf(String(column.name)));
    if (!primary.length) throw new Error('REPLICA_TABLE_WITHOUT_KEY');
    const allowed = name === 'personal_preferences' ? " WHERE key='interface' OR key='settings'"
      : name === 'ticket_ai' ? " WHERE json_array_length(draft_json,'$.children')>0" : '';
    return { name, columns, primary, metadata,
      read: db.prepare('SELECT ' + columns.join(',') + ' FROM ' + name + allowed),
      remove: db.prepare('DELETE FROM ' + name + ' WHERE ' + primary.map(index => columns[index] + ' IS ?').join(' AND ')),
      insert: db.prepare('INSERT INTO ' + name + ' (' + columns.join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')'),
    };
  });
  const state = db.prepare('SELECT state FROM windows_replica WHERE singleton=1');
  const save = db.prepare('INSERT INTO windows_replica VALUES (1,?) ON CONFLICT(singleton) DO UPDATE SET state=excluded.state');
  const receipt = db.prepare('SELECT fingerprint FROM windows_sync_receipts WHERE id=?');
  const saveReceipt = db.prepare('INSERT INTO windows_sync_receipts VALUES (?,?)');
  const journalAdd = db.prepare('INSERT INTO windows_journal(id,change_json) VALUES(?,?)');
  const journalRows = db.prepare('SELECT change_json,failure_json FROM windows_journal ORDER BY seq');
  const journalRemove = db.prepare('DELETE FROM windows_journal WHERE id=?');
  const journalHold = db.prepare('UPDATE windows_journal SET failure_json=? WHERE id=?');
  const journalClear = db.prepare('DELETE FROM windows_journal');

  function parse(input: unknown): ReplicaImage {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== tables.length) throw new Error('INVALID_REPLICA_IMAGE');
    const record = input as Record<string, unknown>;
    return Object.fromEntries(tables.map(({ name, columns, metadata, primary }) => {
      const rows = record[name];
      if (!Array.isArray(rows)) throw new Error('INVALID_REPLICA_TABLE');
      for (const row of rows) {
        if (!Array.isArray(row) || row.length !== columns.length || !row.every(cell)
          || primary.some(index => row[index] === null)
          || metadata.some((column, index) => row[index] !== null
            && (column.type === 'INTEGER' ? !Number.isSafeInteger(row[index])
              : column.type === 'TEXT' && typeof row[index] !== 'string'))
          || name === 'personal_preferences' && row[0] !== 'interface' && row[0] !== 'settings'
          || name === 'project_settings' && !same(sharedSettings(row), row)
          || name === 'ticket_ai' && !same(splitChildren(row), row[1])) {
          throw new Error('INVALID_REPLICA_ROW');
        }
      }
      const keyed = byKey(primary, rows);
      if (keyed.size !== rows.length) throw new Error('DUPLICATE_REPLICA_ROW');
      return [name, sorted(keyed)];
    }));
  }

  function image(): ReplicaImage {
    return Object.fromEntries(tables.map(({ name, columns, primary, read }) => {
      const rows = read.all().map(record => {
        const row = columns.map(column => record[column]);
        if (!row.every(cell)) throw new Error('INVALID_LOCAL_REPLICA_ROW');
        return name === 'project_settings' ? sharedSettings(row) : name === 'ticket_ai' ? [row[0]!, splitChildren(row)] : row;
      });
      return [name, sorted(byKey(primary, rows))];
    }));
  }

  function changes(before: ReplicaImage, after: ReplicaImage) {
    return tables.flatMap(({ name, primary }) => {
      // Of two orders of Today the later one counts: there is nothing in it to review.
      if (name === 'project_trail' || name === 'personal_plan_versions' || name === 'today_order') return [];
      const original = byKey(primary, before[name]!), edited = byKey(primary, after[name]!);
      return [...new Set([...original.keys(), ...edited.keys()])].flatMap(key => {
        const row = original.get(key) ?? null, next = edited.get(key) ?? null;
        return same(row, next) ? [] : [{ table: name, key, before: row }];
      });
    });
  }

  const published = (row: Row) => !!(row[1] || row[2]);
  // The owner chose the Windows copy as the latest. It replaces the shared records, while
  // GitHub publication records stay as the Mac keeps them, because only the Mac publishes.
  function adopt(local: ReplicaImage, host: ReplicaImage): ReplicaImage {
    const result: ReplicaImage = { ...local };
    for (const name of macReads) result[name] = host[name]!;
    const coding = new Map([...byKey([0], local.coding_tickets!)].filter(([, row]) => !published(row)));
    for (const [key, row] of byKey([0], host.coding_tickets!)) if (published(row)) coding.set(key, row);
    result.coding_tickets = sorted(coding);
    return result;
  }

  // `isHost` is set on the Mac when the owner chose the Windows copy as the latest: records the Mac
  // already had may then change or disappear. New points records are still checked.
  function update(before: ReplicaImage, after: ReplicaImage, finish: () => void, isHost = false) {
    if (isHost && macReads.some(name => !same(before[name], after[name]))) throw new ReplicaConflict();
    if (isHost && !same(before.coding_tickets!.filter(published), after.coding_tickets!.filter(published))) {
      throw new ReplicaConflict();
    }
    const changed = tables.filter(({ name }) => !same(before[name], after[name]));
    if (!changed.length) { inTransaction(db, finish); return; }
    const ledger = changed.find(table => table.name === 'personal_entries');
    if (isHost && ledger) {
      const original = byKey([0], before.personal_entries!), proposed = byKey([0], after.personal_entries!);
      for (const [key, row] of proposed) {
        if (original.has(key)) continue;
        const value = Object.fromEntries(ledger.columns.map((name, index) => [name, row[index]]));
        const quantity = Number(value.minutes), rate = Number(value.rate), amount = Number(value.amount);
        if (value.kind === 'earn' && (quantity < 0 || rate < 0 || amount < 0 || quantity > 0 && quantity * rate !== amount)
          || value.kind === 'redeem' && (quantity !== 0 || rate < 1 || amount !== -rate)) throw new ReplicaConflict();
      }
    }

    // Apply observations from the original business transactions. Turning triggers and
    // cascades off for this one transaction avoids generating a second history, or cascading
    // a replacement into private data. The final foreign-key check precedes the commit.
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      inTransaction(db, () => {
        const triggers = db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").all();
        for (const trigger of triggers) db.exec('DROP TRIGGER "' + String(trigger.name).replaceAll('"', '""') + '"');
        for (const { name, primary, read, remove, insert, columns } of changed) {
          const current = byKey(primary, before[name]!);
          const next = byKey(primary, after[name]!);
          const unredacted = name === 'project_settings'
            ? new Map(read.all().map(row => [row.project_id, settingsPart(String(row.settings_json))])) : undefined;
          for (const [key, row] of current) {
            if (!same(row, next.get(key))) remove.run(...primary.map(index => row[index]!));
          }
          for (const [key, row] of next) {
            if (same(row, current.get(key))) continue;
            if (unredacted) {
              const privateValues = unredacted.get(row[0]!);
              insert.run(row[0]!, JSON.stringify({ ...privateValues, ...settingsPart(row[1]), sourcePath: privateValues?.sourcePath ?? '' }));
            } else insert.run(...columns.map((_, index) => row[index]!));
          }
        }
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new ReplicaConflict();
        if (isHost && ledger && db.prepare(`SELECT 1 FROM personal_entries e JOIN personal_rewards r ON r.id=e.subject
          WHERE r.once_only=1 AND e.kind='redeem'
            AND NOT EXISTS (SELECT 1 FROM personal_entries x WHERE x.reference=e.id AND x.kind='reverse')
          GROUP BY e.subject HAVING COUNT(*)>1`).get()) throw new ReplicaConflict();
        for (const trigger of triggers) db.exec(String(trigger.sql));
        if (!same(image(), after)) throw new ReplicaConflict();
        finish();
      });
    } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }
  // The Windows copy's saved changes, oldest first. `failure` is set when the Mac turned one down.
  const journal = {
    add: (change: BrowserChange) => { journalAdd.run(change.id, JSON.stringify(change)); },
    entries: (): JournalEntry[] => journalRows.all().map(row => ({ change: JSON.parse(String(row.change_json)) as BrowserChange,
      ...(row.failure_json === null ? {} : { failure: JSON.parse(String(row.failure_json)) as JournalFailure }) })),
    remove: (id: string) => { journalRemove.run(id); },
    hold: (id: string, failure: JournalFailure | null) => { journalHold.run(failure && JSON.stringify(failure), id); },
    clear: () => { journalClear.run(); },
  };
  return { image, parse, adopt, update, changes, journal, state: () => state.get()?.state,
    save: (value: unknown) => save.run(JSON.stringify(value)),
    receipt: (id: string) => receipt.get(id)?.fingerprint,
    saveReceipt: (id: string, fingerprint: string) => saveReceipt.run(id, fingerprint) };
}
