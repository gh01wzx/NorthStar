import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { parseTask, parseRecurrenceRule } from '../shared/task-codec.ts';
import type { RecurrenceRule, Task, TaskResolution } from '../shared/tasks.ts';
import { WEEKDAYS } from '../shared/weekdays.ts';
import { HISTORY_PAGE } from '../shared/history.ts';
import type { HistoryRange } from '../shared/history.ts';

function storedRule(value: unknown): RecurrenceRule {
  if (typeof value !== 'object' || value === null || !('weekdaysMask' in value)) throw new Error('Invalid stored schedule.');
  const { weekdaysMask: mask, ...rule } = value;
  if (mask !== null && (typeof mask !== 'number' || !Number.isInteger(mask) || mask < 1 || mask > 127)) {
    throw new Error('Invalid stored weekdays.');
  }
  return parseRecurrenceRule({ ...rule, weekdays: mask === null ? null
    : WEEKDAYS.filter(day => (mask & (1 << day.value)) !== 0).map(day => day.value) });
}

// SQL and row decoding stay here. Business rules belong to the service.
export function createTaskRepository(db: WorkspaceDatabase) {
  const taskColumns = `SELECT t.id,t.title,t.planned_date AS plannedDate,t.status,t.created_at AS createdAt,
    t.resolved_at AS resolvedAt,t.recurrence_id AS recurrenceId,COALESCE(x.frequency,r.frequency) AS frequency,x.period_frequency AS periodFrequency, COALESCE(r.category, 'task') AS category
    FROM visible_tasks t LEFT JOIN task_exceptions x ON x.task_id=t.id LEFT JOIN recurrence_rules r ON r.id=t.recurrence_id`;
  const ruleColumns = `SELECT id,title,category,frequency,start_date AS startDate,next_date AS nextDate,
    created_at AS createdAt,stopped_at AS stoppedAt,weekdays_mask AS weekdaysMask FROM recurrence_rules`;

  const pendingTasks = db.prepare(taskColumns + " WHERE t.status='pending' ORDER BY t.planned_date,t.created_at,t.id");
  const recentHistory = db.prepare(taskColumns
    + " WHERE t.status!='pending' ORDER BY t.resolved_at DESC,t.planned_date DESC,t.id DESC LIMIT ?");
  const taskById = db.prepare(taskColumns + ' WHERE t.id=?');
  const ruleById = db.prepare(ruleColumns + ' WHERE id=? AND removed=0');
  const activeRules = db.prepare(ruleColumns + ' WHERE stopped_at IS NULL ORDER BY created_at,id');
  const dueRules = db.prepare(ruleColumns + ' WHERE stopped_at IS NULL AND next_date<=?');
  const pendingOccurrenceSql = taskColumns + " WHERE t.status='pending' AND t.recurrence_id IS NOT NULL";
  const pendingOccurrences = db.prepare(pendingOccurrenceSql);
  const pastPendingOccurrences = db.prepare(pendingOccurrenceSql + ' AND t.planned_date<?');
  const insertTask = db.prepare('INSERT INTO tasks(id,title,planned_date,status,created_at,resolved_at,recurrence_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT(recurrence_id,planned_date) DO NOTHING');
  const insertRule = db.prepare('INSERT INTO recurrence_rules(id,title,frequency,start_date,next_date,created_at,stopped_at,weekdays_mask,category) VALUES(?,?,?,?,?,?,?,?,?)');
  const expire = db.prepare("UPDATE tasks SET status='missed',resolved_at=? WHERE id=?");
  const advance = db.prepare('UPDATE recurrence_rules SET next_date=? WHERE id=?');
  const stop = db.prepare('UPDATE recurrence_rules SET stopped_at=? WHERE id=? AND stopped_at IS NULL');
  const cancelFuture = db.prepare("UPDATE tasks SET status='cancelled',resolved_at=? WHERE recurrence_id=? AND status='pending' AND planned_date>?");
  const resolve = db.prepare("UPDATE tasks SET status=?, resolved_at=? WHERE id=? AND status='pending'");
  const reopenResolved = db.prepare("UPDATE tasks SET status='pending',resolved_at=NULL WHERE id=? AND status IN ('completed','cancelled')");
  const focusForDay = db.prepare('SELECT task_id AS taskId FROM day_focus WHERE day=? ORDER BY position');
  const clearFocus = db.prepare('DELETE FROM day_focus WHERE day=?');
  const addFocus = db.prepare('INSERT INTO day_focus(day,task_id,position) VALUES(?,?,?)');
  const dropEarlierFocus = db.prepare('DELETE FROM day_focus WHERE task_id=? AND day<?');
  const orderedSubjects = db.prepare('SELECT subject FROM today_order ORDER BY position,subject');
  const openSubjects = db.prepare(`SELECT id FROM recurrence_rules WHERE stopped_at IS NULL AND removed=0
    UNION SELECT id FROM visible_tasks WHERE status='pending' AND recurrence_id IS NULL`);
  const clearOrder = db.prepare('DELETE FROM today_order');
  const addOrder = db.prepare('INSERT INTO today_order(subject,position) VALUES(?,?)');
  const moveTask = db.prepare("UPDATE tasks SET planned_date=? WHERE id=? AND status='pending' AND recurrence_id IS NULL");

  return {
    listPendingTasks: () => pendingTasks.all().map(parseTask),
    listRecentHistory: (limit: number) => recentHistory.all(limit).map(parseTask),
    // What was done or cancelled. A missed occurrence is an empty square in the review, not an entry to read.
    historyPage({ from, to, after, id }: HistoryRange) {
      return db.prepare(taskColumns + ` WHERE t.status IN ('completed','cancelled') AND t.planned_date BETWEEN ? AND ?
        AND (t.planned_date,t.id)<(?,?) ORDER BY t.planned_date DESC,t.id DESC LIMIT ?`)
        .all(from, to, after, id, HISTORY_PAGE + 1).map(parseTask);
    },
    listActiveRules: () => activeRules.all().map(storedRule),
    listDueRules: (today: string) => dueRules.all(today).map(storedRule),
    listPendingOccurrences: (before?: string) =>
      (before === undefined ? pendingOccurrences.all() : pastPendingOccurrences.all(before)).map(parseTask),
    occurrenceAt(recurrenceId: string, day: string): Task | undefined {
      const row = db.prepare(taskColumns + ' WHERE t.recurrence_id=? AND t.planned_date<=? ORDER BY t.planned_date DESC LIMIT 1')
        .get(recurrenceId, day);
      return row === undefined ? undefined : parseTask(row);
    },
    adjustDurationHistory(id: string, reached: boolean) {
      db.prepare("UPDATE tasks SET status=? WHERE id=? AND status IN ('completed','missed')")
        .run(reached ? 'completed' : 'missed', id);
    },
    findTask(id: string): Task | undefined {
      const row = taskById.get(id);
      return row === undefined ? undefined : parseTask(row);
    },
    findRule(id: string): RecurrenceRule | undefined {
      const row = ruleById.get(id);
      return row === undefined ? undefined : storedRule(row);
    },
    insertTask(task: Task) {
      insertTask.run(task.id, task.title, task.plannedDate, task.status, task.createdAt, task.resolvedAt, task.recurrenceId);
    },
    removeOccurrence(id: string) {
      db.prepare('DELETE FROM day_focus WHERE task_id=?').run(id);
      db.prepare('INSERT INTO task_exceptions(task_id,removed) VALUES(?,1) ON CONFLICT(task_id) DO UPDATE SET removed=1').run(id);
    },
    removePlan(id: string, at: string) {
      db.prepare('UPDATE recurrence_rules SET stopped_at=COALESCE(stopped_at,?),removed=1 WHERE id=?').run(at, id);
      db.prepare(`INSERT INTO task_exceptions(task_id,removed)
        SELECT id,1 FROM tasks WHERE recurrence_id=? AND status='pending'
        ON CONFLICT(task_id) DO UPDATE SET removed=1`).run(id);
    },
    // Unstarted occurrences planned from this date can be regenerated. Preserve any occurrence with
    // recorded activity, and every occurrence before the date, which keeps the old schedule.
    // One that was starred for its day leaves the focus with it.
    clearUnstarted(ruleId: string, from: string) {
      const unstarted = `tasks WHERE recurrence_id=? AND status='pending' AND planned_date>=?
        AND NOT EXISTS(SELECT 1 FROM personal_entries p WHERE p.subject=tasks.id)
        AND NOT EXISTS(SELECT 1 FROM task_exceptions x WHERE x.task_id=tasks.id AND x.removed=1)`;
      db.prepare(`DELETE FROM day_focus WHERE task_id IN (SELECT id FROM ${unstarted})`).run(ruleId, from);
      db.prepare('DELETE FROM ' + unstarted).run(ruleId, from);
    },
    // Existing occurrences keep the frequency and period they were created with.
    keepScheduleOfExisting(rule: RecurrenceRule) {
      db.prepare(`INSERT INTO task_exceptions(task_id,frequency,period_frequency)
        SELECT id,?,? FROM tasks WHERE recurrence_id=?
        ON CONFLICT(task_id) DO UPDATE SET frequency=excluded.frequency,period_frequency=excluded.period_frequency
        WHERE task_exceptions.frequency IS NULL`).run(rule.frequency, rule.weekdays === null ? rule.frequency : 'daily', rule.id);
    },
    hasOccurrence(id: string, day: string) {
      return !!db.prepare('SELECT 1 FROM tasks WHERE recurrence_id=? AND planned_date=?').get(id, day);
    },
    updateSchedule(rule: RecurrenceRule) {
      const mask = rule.weekdays?.reduce<number>((bits, day) => bits | (1 << day), 0) ?? null;
      db.prepare('UPDATE recurrence_rules SET frequency=?,weekdays_mask=?,start_date=?,next_date=? WHERE id=?')
        .run(rule.frequency, mask, rule.startDate, rule.nextDate, rule.id);
    },
    // A new name applies to the plan and its open occurrences. Resolved ones keep the name they had.
    renamePlan(id: string, title: string) {
      db.prepare('UPDATE recurrence_rules SET title=? WHERE id=?').run(title, id);
      db.prepare("UPDATE tasks SET title=? WHERE recurrence_id=? AND status='pending'").run(title, id);
    },
    renameTask(id: string, title: string) {
      db.prepare("UPDATE tasks SET title=? WHERE id=? AND status='pending' AND recurrence_id IS NULL").run(title, id);
    },
    setCategory(id: string, category: 'task' | 'habit') {
      db.prepare('UPDATE recurrence_rules SET category=? WHERE id=?').run(category, id);
    },
    insertRule(rule: RecurrenceRule) {
      const mask = rule.weekdays === null ? null : rule.weekdays.reduce<number>((bits, day) => bits | (1 << day), 0);
      insertRule.run(rule.id, rule.title, rule.frequency, rule.startDate, rule.nextDate, rule.createdAt, rule.stoppedAt, mask, rule.category ?? 'habit');
    },
    expireTask: (id: string, at: string) => { expire.run(at, id); },
    advanceRule: (id: string, date: string | null) => { advance.run(date, id); },
    stopRule: (id: string, at: string) => { stop.run(at, id); },
    // A stopped schedule starts again from this date.
    resumeRule: (id: string, nextDate: string) => {
      db.prepare('UPDATE recurrence_rules SET stopped_at=NULL,next_date=? WHERE id=? AND removed=0').run(nextDate, id);
    },
    cancelFutureTasks: (id: string, today: string, at: string) => { cancelFuture.run(at, id, today); },
    reopenTask: (id: string) => {
      db.prepare("UPDATE tasks SET status='pending',resolved_at=NULL WHERE id=? AND status='completed'").run(id);
    },
    reopenResolvedTask: (id: string) => { reopenResolved.run(id); },
    focus: (day: string) => focusForDay.all(day).map(row => String(row.taskId)),
    replaceFocus(day: string, ids: string[]) {
      clearFocus.run(day);
      ids.forEach((id, position) => addFocus.run(day, id, position));
    },
    order: () => orderedSubjects.all().map(row => String(row.subject)),
    // Plans that ended and tasks that are done lose their place here.
    replaceOrder(subjects: string[]) {
      const open = new Set(openSubjects.all().map(row => String(row.id)));
      clearOrder.run();
      subjects.filter(subject => open.has(subject)).forEach((subject, position) => addOrder.run(subject, position));
    },
    // A task moved to a later date leaves the focus of the days it no longer belongs to.
    rescheduleTask(id: string, plannedDate: string) {
      moveTask.run(plannedDate, id);
      dropEarlierFocus.run(id, plannedDate);
    },
    resolveTask: (id: string, status: TaskResolution, at: string) => { resolve.run(status, at, id); },
    completeFromTimer(id: string, at: string) {
      db.prepare("UPDATE tasks SET status='completed',resolved_at=? WHERE id=? AND status IN ('pending','missed')").run(at, id);
    },
    // Repeating occurrences planned for this day and resolved as rest or skipped.
    cancelledOccurrencesOn(day: string) {
      return db.prepare(taskColumns + " WHERE t.status='cancelled' AND t.recurrence_id IS NOT NULL AND t.planned_date=?").all(day).map(parseTask);
    },
  };
}

export type TaskRepository = ReturnType<typeof createTaskRepository>;
