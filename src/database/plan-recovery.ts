import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { localDay } from '../shared/calendar.ts';

const DONE = 'planRecovery';
const columns = ['mode', 'unit', 'target', 'start_amount', 'maintain_amount', 'times_per_week', 'plan_time'] as const;
type Plan = Record<typeof columns[number], string | number | null>;
const defaults: Plan = { mode: 'minutes', unit: 'minutes', target: 0, start_amount: null, maintain_amount: null, times_per_week: null, plan_time: '' };
const same = (a: Plan, b: Plan) => columns.every(column => a[column] === b[column]);

// Plans changed before their history was kept. Each backup still holds the plans of its day, so
// they are read back once, oldest first. A backup only says that a change happened by then.
export function recoverPlanVersions(db: DatabaseSync, backups: string): void {
  if (db.prepare('SELECT 1 FROM personal_preferences WHERE key=?').get(DONE)) return;
  const found: { subject: string; at: number; plan: Plan }[] = [];
  let names: string[] = [];
  try { names = readdirSync(backups); } catch { /* A new profile has no backups. */ }
  const files = names.map(name => ({ name, at: Number(/^(?:before-migration-to-\d+|daily-\d{4}-\d{2}-\d{2}|snapshot|before-moving)-(\d{13})-.*\.db$/.exec(name)?.[1]) }))
    .filter(file => file.at > 0).sort((a, b) => a.at - b.at);
  for (const file of files) {
    let old: DatabaseSync | undefined;
    try {
      // Immutable: reading a backup never creates or changes a file beside it.
      const url = pathToFileURL(join(backups, file.name));
      url.searchParams.set('immutable', '1');
      old = new DatabaseSync(url, { readOnly: true });
      const has = new Set(old.prepare('PRAGMA table_info(personal_scoring)').all().map(row => String(row.name)));
      if (!has.has('subject')) continue;
      const kept = columns.filter(column => has.has(column));
      for (const row of old.prepare(`SELECT subject,${kept.join(',')} FROM personal_scoring`).all()) {
        found.push({ subject: String(row.subject), at: file.at, plan: { ...defaults, ...Object.fromEntries(kept.map(column => [column, row[column]])) } as Plan });
      }
    } catch { /* An unreadable backup only leaves a gap. */ } finally { old?.close(); }
  }
  const insert = db.prepare(`INSERT INTO personal_plan_versions(subject,saved_at,day,${columns.join(',')},source) VALUES (?,?,?,?,?,?,?,?,?,?,'backup')`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = new Map(db.prepare(`SELECT subject,${columns.join(',')} FROM personal_plan_versions WHERE source='start'`).all()
      .map(row => [String(row.subject), row as unknown as Plan]));
    const last = new Map<string, Plan>();
    for (const { subject, at, plan } of found) {
      const before = last.get(subject);
      if (!current.has(subject) || before && same(before, plan)) continue;
      insert.run(subject, new Date(at).toISOString(), localDay(new Date(at)), ...columns.map(column => plan[column]));
      last.set(subject, plan);
    }
    // The plan found at the upgrade adds nothing where the newest backup already had it.
    for (const [subject, plan] of last) if (same(current.get(subject)!, plan)) {
      db.prepare("DELETE FROM personal_plan_versions WHERE subject=? AND source='start'").run(subject);
    }
    db.prepare("INSERT INTO personal_preferences(key,value) VALUES(?,'1')").run(DONE);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
