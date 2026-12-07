import type { WorkspaceDatabase } from './workspace-db.ts';
import { inTransaction } from './workspace-transaction.ts';
import { SCHEMA_VERSION } from './schema.ts';
import type { ReplicaImage } from '../shared/browser-workspace.ts';
import type { WindowsNoteConflict } from '../shared/devices.ts';
export type { ReplicaImage } from '../shared/browser-workspace.ts';

type Cell = string | number | null;
type Row = Cell[];

export const REPLICA_VERSION = SCHEMA_VERSION;
export const REPLICA_LIMIT = 32 * 1024 * 1024;
export const REPLICA_HASH = /^[a-f0-9]{64}$/;

// These are shared product tables. Device sessions, backups, credentials, file paths and
// old native integration tables have no place in a replica.
const work = [
  'tasks', 'recurrence_rules', 'task_exceptions', 'day_focus', 'task_notes', 'personal_goals',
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
      if (name === 'project_trail' || name === 'personal_plan_versions') return [];
      const original = byKey(primary, before[name]!), edited = byKey(primary, after[name]!);
      return [...new Set([...original.keys(), ...edited.keys()])].flatMap(key => {
        const row = original.get(key) ?? null, next = edited.get(key) ?? null;
        return same(row, next) ? [] : [{ table: name, key, before: row }];
      });
    });
  }

  const noteTables = ['task_notes', 'personal_week_notes'] as const;
  function noteReview(base: ReplicaImage, local: ReplicaImage, mac: ReplicaImage, kept: string[]): WindowsNoteConflict[] {
    const notes: WindowsNoteConflict[] = [];
    for (const name of noteTables) {
      const original = byKey([0], base[name]!), windows = byKey([0], local[name]!), host = byKey([0], mac[name]!);
      for (const rowKey of new Set([...windows.keys(), ...host.keys()])) {
        const left = windows.get(rowKey), right = host.get(rowKey), before = original.get(rowKey);
        const item = String((left ?? right)![0]);
        const key = name + ':' + rowKey;
        const localText = String(left?.[1] ?? ''), hostText = String(right?.[1] ?? ''), initial = String(before?.[1] ?? '');
        if (localText === hostText || !(kept.includes(key) || localText !== initial && hostText !== initial)) continue;
        const task = name === 'task_notes' ? mac.tasks!.find(row => row[0] === item) : undefined;
        if (name === 'task_notes' && (!task || !local.tasks!.some(row => row[0] === item))) continue;
        notes.push({ key, label: task ? String(task[1]) : item, windows: localText, mac: hostText });
      }
    }
    return notes;
  }

  function takeNotes(image: ReplicaImage, from: ReplicaImage, keysToUse: string[]): ReplicaImage {
    if (!keysToUse.length) return image;
    const result = { ...image };
    for (const name of noteTables) {
      const updates = keysToUse.filter(key => key.startsWith(name + ':')).map(key => key.slice(name.length + 1));
      if (!updates.length) continue;
      const rows = byKey([0], result[name]!), source = byKey([0], from[name]!);
      for (const key of updates) {
        const row = source.get(key);
        if (row) rows.set(key, row); else rows.delete(key);
      }
      result[name] = sorted(rows);
    }
    return result;
  }

  function reconcileCatchUp(base: ReplicaImage, local: ReplicaImage, host: ReplicaImage): ReplicaImage {
    const { columns } = tables.find(table => table.name === 'tasks')!;
    const recurrence = columns.indexOf('recurrence_id');
    const status = columns.indexOf('status');
    const created = columns.indexOf('created_at');
    const resolved = columns.indexOf('resolved_at');
    const sameLedger = same(base.personal_entries, local.personal_entries) && same(base.personal_entries, host.personal_entries);
    const known = byKey([0], base.tasks!);
    const current = byKey([0], host.tasks!);
    const normalized = local.tasks!.map(row => {
      const mac = current.get(keys([0], row));
      if (!mac || row[recurrence] === null || row[status] !== mac[status]) return row;
      const original = known.get(keys([0], row));
      // Catch-up can reach the same terminal state at different times. Preserve
      // Mac's timestamp when there are no competing ledger effects or row edits.
      if (original && row[status] !== 'missed' && !(sameLedger && row[status] === 'completed')) return row;
      const value = [...row];
      if (!original) value[created] = mac[created]!;
      value[resolved] = mac[resolved]!;
      return same(value, mac) ? mac : row;
    });
    return { ...local, tasks: normalized };
  }

  function mergeIndependentObservations(base: ReplicaImage, local: ReplicaImage, host: ReplicaImage): Row[] | undefined {
    const name = 'personal_entries';
    // Only observations against disjoint stable habits may bypass the shared
    // ledger conflict. Other domain changes follow the conservative merge.
    const related = ['tasks', 'recurrence_rules', 'task_exceptions', 'personal_scoring', 'personal_plan_versions', 'personal_rewards',
      'personal_date_corrections', 'habit_pauses', 'workspace_timer'] as const;
    if (related.some(table => !same(base[table], local[table]) || !same(base[table], host[table]))) return;
    const columns = tables.find(table => table.name === name)!.columns;
    const original = byKey([0], base[name]!);
    const additions = (image: ReplicaImage) => {
      const rows = byKey([0], image[name]!);
      if ([...original].some(([id, row]) => !same(row, rows.get(id)))) return;
      const extra = [...rows].filter(([id]) => !original.has(id)).map(([, row]) => row);
      return extra.length && extra.every(row => row[columns.indexOf('kind')] === 'earn' && row[columns.indexOf('reference')] === null)
        ? extra : undefined;
    };
    const left = additions(local), right = additions(host);
    if (!left || !right) return;
    const subject = columns.indexOf('subject');
    const rightSubjects = new Set(right.map(row => row[subject]));
    const rows = [...base[name]!, ...left, ...right];
    const keyed = byKey([0], rows);
    if (left.some(row => rightSubjects.has(row[subject])) || keyed.size !== rows.length) return;
    return sorted(keyed);
  }

  function merge(base: ReplicaImage, local: ReplicaImage, host: ReplicaImage): ReplicaImage {
    local = reconcileCatchUp(base, local, host);
    const observations = mergeIndependentObservations(base, local, host);
    if (observations) local = { ...local, personal_entries: base.personal_entries! };
    // An ordinary task with no links or scoring can merge by ID. A task referenced
    // by any version stays with the records that drive its business rules.
    const recurrence = tables[0]!.columns.indexOf('recurrence_id');
    const taskTables = new Map<string, number>([['tasks', 0], ['task_notes', 0], ['personal_scoring', 0], ['personal_plan_versions', 1]]);
    const linked = new Set<Cell>();
    const goal = tables.find(table => table.name === 'personal_scoring')!.columns.indexOf('goal_id');
    for (const candidate of [base, local, host]) {
      for (const row of candidate.tasks!) if (row[recurrence] !== null) linked.add(row[0]!);
      for (const row of candidate.personal_scoring!) if (row[goal] !== null) linked.add(row[0]!);
      for (const [name, column] of [
        ['task_exceptions', 'task_id'], ['day_focus', 'task_id'], ['personal_entries', 'subject'], ['personal_experiments', 'subject'],
        ['ticket_tasks', 'task_id'], ['workspace_timer', 'task_id'],
      ] as const) {
        const index = tables.find(table => table.name === name)!.columns.indexOf(column);
        for (const row of candidate[name]!) linked.add(row[index]!);
      }
    }
    const taskIds = new Set([...base.tasks!, ...local.tasks!, ...host.tasks!].map(row => row[0]));
    const independent = (name: string, row: Row) => {
      const subject = row[taskTables.get(name)!];
      return taskIds.has(subject) && !linked.has(subject!);
    };
    // Project data merges as one unit per project. Projects linked to Personal stay in
    // the shared work group so a step and its tasks or habits cannot be merged apart.
    const projectIds = new Set<Cell>(), coupled = new Set<Cell>();
    const stageProjects = new Map<Cell, Cell>(), ticketProjects = new Map<Cell, Cell>();
    const column = (table: string, name: string) => tables.find(item => item.name === table)!.columns.indexOf(name);
    const milestone = column('project_tickets', 'milestone_id');
    const stageProject = column('milestones', 'project_id');
    for (const image of [base, host, local]) {
      for (const row of image.projects!) projectIds.add(row[0]!);
      for (const row of image.milestones!) stageProjects.set(row[0]!, row[stageProject]!);
      for (const row of image.project_tickets!) {
        const project = stageProjects.get(row[milestone]!);
        if (project) ticketProjects.set(row[0]!, project);
      }
    }
    for (const name of ['ticket_tasks', 'ticket_someday', 'ticket_habits'] as const) {
      const index = column(name, 'ticket_id');
      for (const image of [base, host, local]) {
        for (const row of image[name]!) coupled.add(ticketProjects.get(row[index]!) ?? null);
      }
    }
    const issue = column('coding_tickets', 'issue_number');
    for (const image of [base, host, local]) for (const row of image.coding_tickets!) {
      if (row[issue] !== null) coupled.add(ticketProjects.get(row[0]!) ?? null);
    }
    const byProject = ['projects', 'milestones', 'project_tickets', 'ticket_dependencies', 'ticket_ai', 'coding_tickets',
      'project_books', 'project_log', 'project_trail', 'project_ideas', 'project_settings'] as const;
    const projectFor = new Map<string, (row: Row) => Cell | undefined>([
      ['projects', row => row[0]], ['project_tickets', row => ticketProjects.get(row[0]!)],
      ['ticket_dependencies', row => ticketProjects.get(row[0]!)], ['ticket_ai', row => ticketProjects.get(row[0]!)],
      ['coding_tickets', row => ticketProjects.get(row[0]!)],
    ]);
    for (const name of byProject) {
      if (projectFor.has(name)) continue;
      const index = column(name, 'project_id');
      projectFor.set(name, row => row[index]);
    }
    const separateProject = (name: string, row: Row) => {
      const id = projectFor.get(name)?.(row);
      return id !== undefined && projectIds.has(id) && !coupled.has(id) ? id : undefined;
    };
    const group = (image: ReplicaImage, name: string) => {
      const rows = image[name]!;
      if (taskTables.has(name)) return rows.filter(row => !independent(name, row));
      return projectFor.has(name) ? rows.filter(row => separateProject(name, row) === undefined) : rows;
    };
    const differs = (a: ReplicaImage, b: ReplicaImage) => work.some(name => !same(group(a, name), group(b, name)));
    const localWork = differs(base, local), hostWork = differs(base, host);
    // Repeated work, points and project steps have rules wider than a single row.
    // When both devices edit that work, keep both versions for the owner.
    if (localWork && hostWork && differs(local, host)) throw new ReplicaConflict();
    const combined: ReplicaImage = { ...(localWork ? local : host) };
    if (observations) combined.personal_entries = observations;
    const sourceByProject = new Map<Cell, ReplicaImage>();
    const bundlesOf = (image: ReplicaImage) => {
      const bundles = new Map<Cell, Record<string, Row[]>>();
      for (const name of byProject) for (const row of image[name]!) {
        const id = separateProject(name, row);
        if (id === undefined) continue;
        const bundle = bundles.get(id) ?? bundles.set(id, {}).get(id)!;
        (bundle[name] ??= []).push(row);
      }
      return bundles;
    };
    const originalProjects = bundlesOf(base), windowsProjects = bundlesOf(local), macProjects = bundlesOf(host);
    for (const id of projectIds) {
      if (coupled.has(id)) continue;
      const before = originalProjects.get(id), saved = windowsProjects.get(id), current = macProjects.get(id);
      if (same(saved, before) || same(saved, current)) sourceByProject.set(id, host);
      else if (same(before, current)) sourceByProject.set(id, local);
      else throw new ReplicaConflict();
    }
    let nextTrailId = Math.max(...[base, local, host].map(image =>
      image.project_trail!.reduce((max, row) => Math.max(max, Number(row[0])), 0))) + 1;
    for (const name of byProject) {
      const primary = tables.find(table => table.name === name)!.primary;
      const core = group(combined, name);
      const rows = byKey(primary, [
        ...(name === 'project_trail' && localWork ? [] : core),
        ...host[name]!.filter(row => sourceByProject.get(separateProject(name, row) ?? null) === host),
      ]);
      const incoming = local[name]!.filter(row => sourceByProject.get(separateProject(name, row) ?? null) === local);
      if (name === 'project_trail' && localWork) incoming.push(...core);
      for (const row of incoming) {
        const key = keys(primary, row);
        if (!rows.has(key)) rows.set(key, row);
        else if (name === 'project_trail' && Number.isSafeInteger(nextTrailId)) {
          const reassigned = [nextTrailId++, ...row.slice(1)];
          rows.set(keys(primary, reassigned), reassigned);
        } else throw new ReplicaConflict();
      }
      combined[name] = sorted(rows);
    }
    for (const name of macReads) combined[name] = host[name]!;
    type TaskBundle = Record<string, Row[]>;
    function bundles(image: ReplicaImage) {
      const result = new Map<Cell, TaskBundle>();
      for (const [name, index] of taskTables) for (const row of image[name]!) {
        if (!independent(name, row)) continue;
        const subject = row[index]!;
        const bundle = result.get(subject) ?? {};
        (bundle[name] ??= []).push(row);
        result.set(subject, bundle);
      }
      return result;
    }
    const parts = (bundle?: TaskBundle) => [...taskTables.keys()].map(name => (bundle?.[name] ?? [])
      .map(row => name === 'personal_plan_versions' ? row.slice(1) : row));
    const first = bundles(local), last = bundles(host), original = bundles(base);
    const chosen = new Map(last);
    for (const id of new Set([...original.keys(), ...first.keys()])) {
      const saved = first.get(id), before = original.get(id), current = last.get(id);
      if (same(parts(saved), parts(before)) || same(parts(saved), parts(current))) continue;
      if (!same(parts(before), parts(current))) throw new ReplicaConflict();
      if (saved) chosen.set(id, saved); else chosen.delete(id);
    }
    // Plan history uses local integer IDs. Keep the Mac IDs where possible, and
    // give colliding history rows a fresh ID without changing what was recorded.
    let nextVersion = Math.max(
      ...[base, local, host].map(image => image.personal_plan_versions!.reduce((max, row) => Math.max(max, Number(row[0])), 0)),
    ) + 1;
    const hostBundles = new Set(last.values());
    const ordered = [...chosen.values()].sort((a, b) => Number(hostBundles.has(b)) - Number(hostBundles.has(a)));
    for (const name of taskTables.keys()) {
      const rows = byKey([0], group(combined, name));
      for (const bundle of ordered) {
        for (const row of bundle[name] ?? []) {
          const key = keys([0], row);
          if (!rows.has(key)) rows.set(key, row);
          else if (name === 'personal_plan_versions' && Number.isSafeInteger(nextVersion)) {
            const reassigned = [nextVersion++, ...row.slice(1)];
            rows.set(keys([0], reassigned), reassigned);
          } else throw new ReplicaConflict();
        }
      }
      combined[name] = sorted(rows);
    }
    for (const name of separate) {
      const primary = tables.find(table => table.name === name)!.primary;
      const baseRows = byKey(primary, base[name]!), localRows = byKey(primary, local[name]!), hostRows = byKey(primary, host[name]!);
      const result = new Map(hostRows);
      for (const key of new Set([...baseRows.keys(), ...localRows.keys()])) {
        const saved = localRows.get(key), before = baseRows.get(key), current = hostRows.get(key);
        if (same(saved, before) || same(saved, current)) continue;
        if (!same(before, current)) throw new ReplicaConflict();
        if (saved) result.set(key, saved); else result.delete(key);
      }
      combined[name] = sorted(result);
    }
    return combined;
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

  // `replace` is set when the owner chose another copy as the latest: records the Mac
  // already had may then change or disappear. New points records are still checked.
  function update(before: ReplicaImage, after: ReplicaImage, finish: () => void, isHost = false, replace = false) {
    if (isHost && macReads.some(name => !same(before[name], after[name]))) throw new ReplicaConflict();
    if (isHost && !same(before.coding_tickets!.filter(published), after.coding_tickets!.filter(published))) {
      throw new ReplicaConflict();
    }
    const changed = tables.filter(({ name }) => !same(before[name], after[name]));
    if (!changed.length) { inTransaction(db, finish); return; }
    const ledger = changed.find(table => table.name === 'personal_entries');
    if (isHost && ledger) {
      const original = byKey([0], before.personal_entries!), proposed = byKey([0], after.personal_entries!);
      for (const [key, row] of replace ? [] : original) {
        const next = proposed.get(key);
        if (!next || ledger.columns.some((name, index) => name !== 'day' && name !== 'subject' && row[index] !== next[index])) throw new ReplicaConflict();
      }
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
  return { image, parse, merge, adopt, update, changes, noteReview, takeNotes, state: () => state.get()?.state,
    save: (value: unknown) => save.run(JSON.stringify(value)),
    receipt: (id: string) => receipt.get(id)?.fingerprint,
    saveReceipt: (id: string, fingerprint: string) => saveReceipt.run(id, fingerprint) };
}
