import type { DatabaseSync } from 'node:sqlite';
import { localDay, validDate } from '../shared/calendar.ts';
import { dayReview, mondayOf, monthReview, openBook, weekReview, withoutWords } from '../shared/insights.ts';
import { analysis, stats } from '../shared/periods.ts';
import type { Scope } from '../shared/periods.ts';
import type { Activity, Book, InsightData, Log, Occurrence, PlanVersion } from '../shared/insights.ts';
import type { TaskTransaction } from './service.ts';
import { TaskInputError } from './validation.ts';

// SQL for the reviews: the saved records as they are, with each log net of its corrections.
export function createInsightRepository(db: DatabaseSync) {
  const changes = db.prepare('SELECT total_changes() AS count');
  return {
    data(today: string): InsightData {
      const activities = db.prepare(`SELECT r.id,r.title,r.category,r.frequency,r.weekdays_mask AS mask,r.start_date AS startDate,r.stopped_at AS stoppedAt,
          COALESCE(s.mode,'complete') AS mode,COALESCE(s.unit,'minutes') AS unit,COALESCE(s.target,0) AS target,s.start_amount AS start,s.maintain_amount AS maintain,
          s.times_per_week AS timesPerWeek,COALESCE(s.plan_time,'') AS time
        FROM recurrence_rules r LEFT JOIN personal_scoring s ON s.subject=r.id WHERE r.removed=0 ORDER BY r.category='habit' DESC,r.created_at`).all()
        .map(row => ({ id: String(row.id), title: String(row.title), habit: row.category === 'habit', frequency: String(row.frequency),
          anyDays: row.frequency === 'weekly' && row.mask === null, startDate: String(row.startDate), stopped: row.stoppedAt !== null,
          mode: row.mode, unit: row.unit, target: Number(row.target), start: row.start, maintain: row.maintain, timesPerWeek: row.timesPerWeek, time: String(row.time) }) as Activity);
      const occurrences = db.prepare(`SELECT id,recurrence_id AS activity,planned_date AS day,status FROM visible_tasks WHERE recurrence_id IS NOT NULL AND planned_date<=? ORDER BY planned_date`)
        .all(today) as unknown as Occurrence[];
      const logs = db.prepare(`SELECT t.recurrence_id AS activity,e.subject AS occurrence,e.day,e.logged_at AS loggedAt,e.offset_minutes AS offset,e.started_at AS startedAt,e.ended_at AS endedAt,
          e.minutes+COALESCE((SELECT SUM(x.minutes) FROM personal_entries x WHERE x.reference=e.id),0) AS amount,
          EXISTS(SELECT 1 FROM personal_entries x JOIN personal_date_corrections c ON c.operation_id=x.id WHERE x.reference=e.id) AS moved
        FROM personal_entries e JOIN visible_tasks t ON t.id=e.subject WHERE e.kind='earn' AND e.minutes>0 AND t.recurrence_id IS NOT NULL ORDER BY e.logged_at,e.rowid`).all()
        .map(row => ({ ...row, moved: row.moved === 1 }) as unknown as Log).filter(log => log.amount > 0);
      const versions = db.prepare(`SELECT subject,day,mode,unit,target,start_amount AS start,maintain_amount AS maintain,times_per_week AS timesPerWeek,plan_time AS time
        FROM personal_plan_versions ORDER BY subject,day,saved_at,id`).all() as unknown as PlanVersion[];
      const tasksDone: Record<string, number> = {};
      for (const row of db.prepare("SELECT resolved_at AS at FROM visible_tasks WHERE recurrence_id IS NULL AND status='completed' AND resolved_at IS NOT NULL").all()) {
        const day = localDay(new Date(String(row.at)));
        tasksDone[day] = (tasksDone[day] ?? 0) + 1;
      }
      return { today, activities, occurrences, logs, versions, tasksDone,
        notes: Object.fromEntries(db.prepare('SELECT week,note FROM personal_week_notes').all().map(row => [String(row.week), String(row.note)])) };
    },
    // Changes with every saved row, so a reader can tell whether what it holds is still current.
    version: () => Number(changes.get()!.count),
    saveNote(week: string, note: string, at: string) {
      if (!note) db.prepare('DELETE FROM personal_week_notes WHERE week=?').run(week);
      else db.prepare('INSERT INTO personal_week_notes VALUES (?,?,?) ON CONFLICT(week) DO UPDATE SET note=excluded.note,saved_at=excluded.saved_at').run(week, note, at);
    },
    // Every saved row an outside reader needs, for the AI folder.
    planRows() {
      return db.prepare(`SELECT v.subject AS activity,v.day,v.mode,v.unit,v.target,v.start_amount AS checkIn,v.maintain_amount AS maintain,v.times_per_week AS timesPerWeek,v.plan_time AS planTime,v.source
        FROM personal_plan_versions v JOIN recurrence_rules r ON r.id=v.subject AND r.removed=0 ORDER BY v.subject,v.day,v.saved_at,v.id`).all() as Record<string, unknown>[];
    },
    pauseRows() { return db.prepare('SELECT start_date AS fromDay,end_date AS toDay FROM habit_pauses ORDER BY start_date').all() as Record<string, unknown>[]; },
    goalRows() { return db.prepare('SELECT title,quarter,status FROM personal_goals ORDER BY quarter,created_at').all() as Record<string, unknown>[]; },
  };
}

export function createInsights(repository: ReturnType<typeof createInsightRepository>, transaction: TaskTransaction) {
  // Records are read again only after something was saved, so moving between periods stays quick.
  let kept: { version: string; book: Book } | null = null;
  const read = <T>(work: (book: Book, today: string) => T) => transaction(now => {
    const today = localDay(now), version = today + ':' + repository.version();
    if (kept?.version !== version) kept = { version, book: openBook(repository.data(today)) };
    return work(kept.book, today);
  });
  // A period that has begun: a week by its Monday, a month or a year. All time has no value.
  const period = (scope: Scope, value: string, today: string): [Scope, string] => {
    if (scope === 'all') return [scope, ''];
    if (scope === 'month') return [scope, month(value, today)];
    if (scope === 'year' ? !/^20\d{2}$/.test(value) || value > today.slice(0, 4) : !validDate(value) || mondayOf(value) !== value || value > today) throw new TaskInputError('Choose a period that has begun.');
    return [scope, value];
  };
  const month = (value: unknown, today: string) => {
    if (typeof value !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) || value > today.slice(0, 7)) throw new TaskInputError('Choose a month that has begun.');
    return value;
  };
  return {
    day: () => read((book, today) => dayReview(book, today)),
    week: () => read((book, today) => weekReview(book, today)),
    // Without words, titles become codes and notes are left out.
    month: (value: unknown, wordless = false) => read((book, today) => monthReview(wordless ? openBook(withoutWords(book.data)) : book, month(value, today))),
    // What was counted in a period, and what it compares with.
    stats: (scope: Scope, value = '') => read((book, today) => stats(book, ...period(scope, value, today))),
    analysis: (scope: Scope, value = '') => read((book, today) => analysis(book, ...period(scope, value, today))),
    note: (input: unknown) => transaction(now => {
      const { week, note } = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      if (!validDate(week) || mondayOf(week) !== week || week > localDay(now)) throw new TaskInputError('Choose a week.');
      if (typeof note !== 'string' || note.trim().length > 500) throw new TaskInputError('Keep the note within 500 characters.');
      repository.saveNote(week, note.trim(), now.toISOString());
      return { saved: true };
    }),
    // What the AI folder is written from.
    book: () => read(book => ({ book, plans: repository.planRows(), pauses: repository.pauseRows(), goals: repository.goalRows() })),
  };
}
export type Insights = ReturnType<typeof createInsights>;
