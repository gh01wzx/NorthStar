import type { DatabaseSync } from 'node:sqlite';
import { addDays, localDay, validDate } from '../shared/calendar.ts';
import { baseline, dayReview, mondayOf, monthReview, openBook, TRY_DAYS, weekReview, withoutWords, yearReview } from '../shared/insights.ts';
import type { Activity, Book, Experiment, ExperimentKind, InsightData, Log, Occurrence, PlanVersion } from '../shared/insights.ts';
import type { TaskTransaction } from './service.ts';
import { TaskInputError } from './validation.ts';

// SQL for the reviews: the saved records as they are, with each log net of its corrections.
export function createInsightRepository(db: DatabaseSync) {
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
        notes: Object.fromEntries(db.prepare('SELECT week,note FROM personal_week_notes').all().map(row => [String(row.week), String(row.note)])),
        experiments: db.prepare(`SELECT id,subject AS activity,kind,note,start_day AS startDay,end_day AS endDay,baseline_done AS baselineDone,baseline_total AS baselineTotal,status='stopped' AS stopped
          FROM personal_experiments ORDER BY created_at`).all().map(row => ({ ...row, stopped: row.stopped === 1 }) as unknown as Experiment) };
    },
    saveNote(week: string, note: string, at: string) {
      if (!note) db.prepare('DELETE FROM personal_week_notes WHERE week=?').run(week);
      else db.prepare('INSERT INTO personal_week_notes VALUES (?,?,?) ON CONFLICT(week) DO UPDATE SET note=excluded.note,saved_at=excluded.saved_at').run(week, note, at);
    },
    insertExperiment(item: Omit<Experiment, 'stopped'>, at: string) {
      db.prepare('INSERT INTO personal_experiments(id,subject,kind,note,start_day,end_day,baseline_done,baseline_total,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(item.id, item.activity, item.kind, item.note, item.startDay, item.endDay, item.baselineDone, item.baselineTotal, at);
    },
    // A change dropped today was tried until yesterday.
    stopExperiment(id: string, day: string) {
      db.prepare("UPDATE personal_experiments SET status='stopped',end_day=MAX(start_day,MIN(end_day,?)) WHERE id=? AND status='active'").run(day, id);
    },
    removeExperiment(id: string, today: string) { db.prepare('DELETE FROM personal_experiments WHERE id=? AND start_day>=?').run(id, today); },
    // Every saved row an outside reader needs, for the AI folder.
    planRows() {
      return db.prepare(`SELECT v.subject AS activity,v.day,v.mode,v.unit,v.target,v.start_amount AS checkIn,v.maintain_amount AS maintain,v.times_per_week AS timesPerWeek,v.plan_time AS planTime,v.source
        FROM personal_plan_versions v JOIN recurrence_rules r ON r.id=v.subject AND r.removed=0 ORDER BY v.subject,v.day,v.saved_at,v.id`).all() as Record<string, unknown>[];
    },
    pauseRows() { return db.prepare('SELECT start_date AS fromDay,end_date AS toDay FROM habit_pauses ORDER BY start_date').all() as Record<string, unknown>[]; },
    goalRows() { return db.prepare('SELECT title,quarter,status FROM personal_goals ORDER BY quarter,created_at').all() as Record<string, unknown>[]; },
  };
}

const kinds: readonly ExperimentKind[] = ['time', 'smaller', 'weekday', 'own'];
export function createInsights(repository: ReturnType<typeof createInsightRepository>, transaction: TaskTransaction, nextId: () => string) {
  const read = <T>(work: (book: Book, today: string, now: Date) => T) => transaction(now => {
    const today = localDay(now);
    return work(openBook(repository.data(today)), today, now);
  });
  const month = (value: unknown, today: string) => {
    if (typeof value !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value) || value > today.slice(0, 7)) throw new TaskInputError('Choose a month that has begun.');
    return value;
  };
  return {
    day: (value?: unknown) => read((book, today) => {
      if (value !== undefined && (!validDate(value) || value > today)) throw new TaskInputError('Choose today or an earlier day.');
      return dayReview(book, (value as string | undefined) ?? today);
    }),
    week: () => read((book, today) => weekReview(book, today)),
    // Without words, titles become codes and notes are left out.
    month: (value: unknown, wordless = false) => read((book, today) => monthReview(wordless ? openBook(withoutWords(book.data)) : book, month(value, today))),
    year: (value: unknown) => read((book, today) => {
      const year = Number(value);
      if (!Number.isInteger(year) || year < 2000 || year > Number(today.slice(0, 4))) throw new TaskInputError('Choose a year that has begun.');
      return yearReview(book, year);
    }),
    note: (input: unknown) => transaction(now => {
      const { week, note } = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      if (!validDate(week) || mondayOf(week) !== week || week > localDay(now)) throw new TaskInputError('Choose a week.');
      if (typeof note !== 'string' || note.trim().length > 500) throw new TaskInputError('Keep the note within 500 characters.');
      repository.saveNote(week, note.trim(), now.toISOString());
      return { saved: true };
    }),
    // Tries one change for four weeks, against the eight weeks before it.
    experiment: (input: unknown) => read((book, today, now) => {
      const { activity, kind, note } = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      const found = typeof activity === 'string' ? book.byId.get(activity) : undefined;
      if (!found || !found.habit || found.stopped) throw new TaskInputError('Choose a current habit.');
      if (!kinds.includes(kind as ExperimentKind)) throw new TaskInputError('Choose what to try.');
      if (typeof note !== 'string' || note.trim().length > 300 || kind === 'own' && !note.trim()) throw new TaskInputError('Write what you will try, within 300 characters.');
      if (book.data.experiments.some(item => !item.stopped && item.endDay >= today && item.activity === activity)) throw new TaskInputError('This habit already has a change being tried.');
      const before = baseline(book, found.id, today);
      const item = { id: nextId(), activity: found.id, kind: kind as ExperimentKind, note: note.trim(), startDay: today, endDay: addDays(today, TRY_DAYS - 1), baselineDone: before.done, baselineTotal: before.total };
      repository.insertExperiment(item, now.toISOString());
      return { id: item.id };
    }),
    // Dropping a change on its first day leaves no trace of it.
    stopExperiment: (id: string) => transaction(now => {
      const today = localDay(now);
      repository.removeExperiment(id, today);
      repository.stopExperiment(id, addDays(today, -1));
      return { stopped: true };
    }),
    // What the AI folder is written from.
    book: () => read(book => ({ book, plans: repository.planRows(), pauses: repository.pauseRows(), goals: repository.goalRows() })),
  };
}
export type Insights = ReturnType<typeof createInsights>;
