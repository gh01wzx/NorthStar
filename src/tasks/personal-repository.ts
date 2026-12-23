import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { calendarOffset, calendarTimeZone, localDay } from '../shared/calendar.ts';
import { identityKey, outcomeOf } from '../shared/habits.ts';
import type { PlanVersion } from '../shared/insights.ts';
import type { ActivityEntry, Bonus, Outcome, Reward, ScoringRule } from '../shared/personal.ts';
import type { TaskStatus } from '../shared/tasks.ts';
import { HISTORY_PAGE } from '../shared/history.ts';
import type { HistoryPoint, HistoryRange } from '../shared/history.ts';

const entryColumns = 'id,kind,subject,title,day,logged_at AS loggedAt,minutes,rate,amount,reference,unit,started_at AS startedAt,ended_at AS endedAt,bonus';
const ruleColumns = 'subject,mode,rate,target,cue,identity,plan_time AS time,place,starter,bundle,unit,start_amount AS start,maintain_amount AS maintain,goal_id AS goalId,times_per_week AS timesPerWeek,stop_at_goal AS stopAtGoal';
const rewardColumns = 'r.id,r.title,r.cost,r.note,r.once_only AS onceOnly,r.archived';
const activeRedemption = `p.kind='redeem' AND p.subject=r.id AND NOT EXISTS (
  SELECT 1 FROM personal_entries x WHERE x.reference=p.id AND x.kind='reverse')`;
// Scoring subjects that the current Personal view can show: open one-off tasks,
// active schedules and schedules that still have an open occurrence.
const currentSubjects = `SELECT id FROM visible_tasks WHERE status='pending' AND recurrence_id IS NULL
  UNION SELECT recurrence_id FROM visible_tasks WHERE status='pending' AND recurrence_id IS NOT NULL
  UNION SELECT id FROM recurrence_rules WHERE stopped_at IS NULL`;

export function createPersonalRepository(db: WorkspaceDatabase) {
  const rewardsQuery = `SELECT ${rewardColumns}, EXISTS(SELECT 1 FROM personal_entries p WHERE ${activeRedemption}) AS used FROM personal_rewards r`;
  const ruleBySubject = db.prepare(`SELECT ${ruleColumns} FROM personal_scoring WHERE subject=?`);
  const currentRules = db.prepare(`SELECT ${ruleColumns} FROM personal_scoring WHERE subject IN (${currentSubjects})`);
  const upsertRule = db.prepare(`INSERT INTO personal_scoring(subject,mode,rate,target,cue,identity,plan_time,place,starter,bundle,unit,start_amount,maintain_amount,goal_id,times_per_week,stop_at_goal)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(subject) DO UPDATE SET mode=excluded.mode,rate=excluded.rate,target=excluded.target,
    cue=excluded.cue,identity=excluded.identity,plan_time=excluded.plan_time,place=excluded.place,starter=excluded.starter,bundle=excluded.bundle,unit=excluded.unit,
    start_amount=excluded.start_amount,maintain_amount=excluded.maintain_amount,goal_id=excluded.goal_id,times_per_week=excluded.times_per_week,stop_at_goal=excluded.stop_at_goal`);
  // Reversing an earning reduces earned points. Reversing a redemption does not.
  const earnedEntry = `kind IN ('earn','edit') OR (kind='reverse' AND EXISTS (
    SELECT 1 FROM personal_entries original WHERE original.id=p.reference AND original.kind='earn'))`;
  const dailyPoints = db.prepare(`SELECT day, SUM(amount) AS points FROM personal_entries p
    WHERE day BETWEEN ? AND ? AND (${earnedEntry})
    GROUP BY day`);
  const rewardById = db.prepare(rewardsQuery + ' WHERE r.id=?');
  const allRewards = db.prepare(rewardsQuery + ' ORDER BY r.title,r.id');
  const entryById = db.prepare('SELECT ' + entryColumns + ' FROM personal_entries WHERE id=?');
  const entryAdjustments = db.prepare('SELECT ' + entryColumns + ' FROM personal_entries WHERE reference=? ORDER BY rowid');
  const recentEntries = db.prepare('SELECT ' + entryColumns + ' FROM personal_entries ORDER BY logged_at DESC, rowid DESC LIMIT 150');
  const completionCredit = db.prepare(`SELECT ${entryColumns} FROM personal_entries e
    WHERE e.subject=? AND e.kind='earn' AND e.minutes=0 AND e.bonus IS NULL
      AND NOT EXISTS (SELECT 1 FROM personal_entries x WHERE x.reference=e.id AND x.kind='reverse')
    ORDER BY e.rowid DESC LIMIT 1`);
  const weekMinutes = db.prepare(`SELECT COALESCE(t.recurrence_id,p.subject) AS habit, p.day, SUM(p.minutes) AS minutes
    FROM personal_entries p JOIN tasks t ON t.id=p.subject
    WHERE p.day BETWEEN ? AND ? AND p.minutes<>0
    GROUP BY habit,p.day HAVING SUM(p.minutes)>0`);
  const dayTotals = db.prepare(`SELECT COALESCE(SUM(amount),0) AS balance,
    COALESCE(SUM(CASE WHEN day=? AND (${earnedEntry}) THEN amount ELSE 0 END),0) AS earned
    FROM personal_entries p`);
  const subjectMinutes = db.prepare(`SELECT COALESCE(SUM(minutes),0) AS total FROM personal_entries
    WHERE subject=? AND kind IN ('earn','edit','reverse')`);
  const openProgress = db.prepare(`SELECT subject,SUM(minutes) AS minutes FROM personal_entries
    WHERE subject IN (SELECT id FROM visible_tasks WHERE status='pending')
      AND kind IN ('earn','edit','reverse') AND minutes<>0
    GROUP BY subject HAVING SUM(minutes)>0`);
  // Only missed or still-open occurrences need their logs to decide the outcome.
  // The subject index finds their entries, including corrections and undos.
  const occurrenceMinutes = `(SELECT SUM(p.minutes) FROM personal_entries p
    WHERE p.subject=t.id AND p.kind IN ('earn','edit','reverse'))`;
  const recentOccurrences = db.prepare(`SELECT t.recurrence_id AS habit, t.planned_date AS day, t.status,
      CASE WHEN t.status='missed' THEN COALESCE(${occurrenceMinutes},0) ELSE 0 END AS minutes
    FROM visible_tasks t WHERE t.recurrence_id IS NOT NULL AND t.status IN ('completed','cancelled','missed')
      AND t.planned_date BETWEEN ? AND ?`);
  const currentHabits = db.prepare("SELECT id FROM recurrence_rules WHERE category='habit' AND removed=0 AND stopped_at IS NULL");
  const pastOutcomes = db.prepare(`SELECT t.planned_date AS day, t.status, CASE WHEN t.status='missed' THEN COALESCE(${occurrenceMinutes},0) ELSE 0 END AS minutes
    FROM visible_tasks t WHERE t.recurrence_id=? AND t.status IN ('completed','cancelled','missed') AND t.planned_date<? ORDER BY t.planned_date DESC`);
  // Visit only occurrences of rules with an identity. CROSS JOIN keeps this index
  // lookup inside the rule loop even on a database without planner statistics.
  const identityVotes = db.prepare(`SELECT s.identity, COUNT(*) AS votes
    FROM personal_scoring s CROSS JOIN visible_tasks t ON (t.recurrence_id=s.subject OR (t.id=s.subject AND t.recurrence_id IS NULL))
    WHERE s.identity<>'' AND (t.status='completed' OR (t.status IN ('pending','missed') AND ${occurrenceMinutes}>0))
    GROUP BY s.identity`);
  const identityList = db.prepare("SELECT DISTINCT identity FROM personal_scoring WHERE identity<>'' ORDER BY identity COLLATE NOCASE, identity");
  const storedPreferences = db.prepare("SELECT value FROM personal_preferences WHERE key='settings'");
  const versionColumns = ['mode', 'unit', 'target', 'start_amount', 'maintain_amount', 'times_per_week', 'plan_time', 'rate', 'stop_at_goal'] as const;
  const latestVersion = db.prepare(`SELECT ${versionColumns.join(',')} FROM personal_plan_versions WHERE subject=? ORDER BY day DESC,saved_at DESC,id DESC LIMIT 1`);
  const insertVersion = db.prepare(`INSERT INTO personal_plan_versions(subject,saved_at,day,${versionColumns.join(',')},source) VALUES (?,?,?,${versionColumns.map(() => '?').join(',')},'saved')`);
  // One habit's outcomes before a day, newest first: at least the latest seven, and back to where
  // its chain ended at two misses in a row.
  function habitOutcomes(habit: string, day: string): { day: string; outcome: Outcome }[] {
    const outcomes: { day: string; outcome: Outcome }[] = [];
    let misses = 0;
    for (const row of pastOutcomes.iterate(habit, day)) {
      const outcome = outcomeOf(String(row.status) as TaskStatus, Number(row.minutes))!;
      outcomes.push({ day: String(row.day), outcome });
      if (outcome !== 'rest') misses = outcome === 'missed' ? misses + 1 : 0;
      if (misses >= 2 && outcomes.length >= 7) break;
    }
    return outcomes;
  }
  // SQLite keeps the switch as 0 or 1.
  const scoring = (row: Record<string, unknown> | undefined) => row && { ...row, stopAtGoal: row.stopAtGoal === 1 } as unknown as ScoringRule;
  function reward(row: Record<string, unknown>): Reward {
    return { id: String(row.id), title: String(row.title), cost: Number(row.cost), note: String(row.note),
      onceOnly: !!row.onceOnly, archived: !!row.archived, used: !!row.used };
  }
  return {
    rule(subject: string) {
      return scoring(ruleBySubject.get(subject));
    },
    identities() {
      const names = new Map<string, string>();
      for (const row of identityList.all()) {
        const name = String(row.identity), key = identityKey(name);
        if (key && !names.has(key)) names.set(key, name);
      }
      return [...names.values()];
    },
    rules() { return currentRules.all().map(row => scoring(row)!); },
    // The plan as saved now, and as a version of its own when the amounts or the time changed.
    saveRule(rule: ScoringRule, now: Date) {
      const version = [rule.mode, rule.unit ?? 'minutes', rule.target, rule.start ?? null, rule.maintain ?? null, rule.timesPerWeek ?? null, rule.time, rule.rate, Number(!!rule.stopAtGoal)];
      const last = latestVersion.get(rule.subject);
      if (!last || versionColumns.some((column, index) => last[column] !== version[index])) {
        insertVersion.run(rule.subject, now.toISOString(), localDay(now), ...version);
      }
      upsertRule.run(rule.subject, rule.mode, rule.rate, rule.target, rule.cue, rule.identity, rule.time, rule.place,
        rule.starter, rule.bundle, rule.unit ?? 'minutes', rule.start ?? null, rule.maintain ?? null, rule.goalId ?? null, rule.timesPerWeek ?? null, Number(!!rule.stopAtGoal));
    },
    reward(id: string) {
      const row = rewardById.get(id);
      return row ? reward(row) : undefined;
    },
    rewards() { return allRewards.all().map(reward); },
    saveReward(value: Omit<Reward, 'used'>) {
      db.prepare(`INSERT INTO personal_rewards VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
        title=excluded.title,cost=excluded.cost,note=excluded.note,once_only=excluded.once_only,archived=excluded.archived`)
        .run(value.id, value.title, value.cost, value.note, Number(value.onceOnly), Number(value.archived));
    },
    entry(id: string) {
      return entryById.get(id) as ActivityEntry | undefined;
    },
    adjustments(id: string) {
      return entryAdjustments.all(id) as unknown as ActivityEntry[];
    },
    entries() {
      return recentEntries.all() as unknown as ActivityEntry[];
    },
    historyPage({ from, to, after, id }: HistoryRange) {
      return db.prepare(`SELECT ${entryColumns},
        EXISTS(SELECT 1 FROM personal_entries a WHERE a.reference=e.id AND a.kind='reverse') AS reversed,
        COALESCE((SELECT SUM(a.minutes) FROM personal_entries a WHERE a.reference=e.id),0) AS correction
        FROM personal_entries e WHERE e.day BETWEEN ? AND ? AND (e.day,e.id)<(?,?)
        ORDER BY e.day DESC,e.id DESC LIMIT ?`).all(from, to, after, id, HISTORY_PAGE + 1) as unknown as HistoryPoint[];
    },
    // The latest completion credit for a task that has not been undone.
    activeCompletion(subject: string) {
      return completionCredit.get(subject) as ActivityEntry | undefined;
    },
    goalCredits(subject: string, day: string | null) {
      return db.prepare(`SELECT ${entryColumns} FROM personal_entries e
        WHERE e.subject=? AND e.kind='earn' AND e.bonus='goal'
          AND (? IS NULL OR e.day=?)
          AND NOT EXISTS (SELECT 1 FROM personal_entries x WHERE x.reference=e.id AND x.kind='reverse')`)
        .all(subject, day, day) as unknown as ActivityEntry[];
    },
    // Round credits still standing for an occurrence, on one day or on any, newest first. The same
    // for the chain credits of earlier versions.
    bonusCredits(subject: string, day: string | null, bonus: Exclude<Bonus, 'goal'>) {
      return db.prepare(`SELECT ${entryColumns} FROM personal_entries e
        WHERE e.subject=? AND e.kind='earn' AND e.bonus=? AND (? IS NULL OR e.day=?)
          AND NOT EXISTS (SELECT 1 FROM personal_entries x WHERE x.reference=e.id AND x.kind='reverse')
        ORDER BY e.rowid DESC`).all(subject, bonus, day, day) as unknown as ActivityEntry[];
    },
    // What an occurrence earned on a day apart from an old chain bonus, corrections and undos included.
    pointsOn(subject: string, day: string) {
      return Number(db.prepare(`SELECT COALESCE(SUM(amount),0) AS points FROM personal_entries
        WHERE subject=? AND day=? AND kind IN ('earn','edit','reverse') AND COALESCE(bonus,'')<>'chain'`).get(subject, day)?.points ?? 0);
    },
    ruleAt(subject: string, day: string, at: string) {
      return db.prepare(`SELECT mode, unit, rate, target, times_per_week AS timesPerWeek, start_amount AS start,
        maintain_amount AS maintain FROM personal_plan_versions WHERE subject=? AND day<=? AND saved_at<=? ORDER BY day DESC,saved_at DESC,id DESC LIMIT 1`)
        .get(subject, day, at) as Pick<ScoringRule, 'mode' | 'unit' | 'target' | 'timesPerWeek' | 'start' | 'maintain'> & { rate: number | null } | undefined;
    },
    durationPlan(subject: string, day: string) {
      const row = db.prepare(`SELECT mode, target, start_amount AS start, maintain_amount AS maintain, times_per_week AS timesPerWeek, stop_at_goal AS stopAtGoal FROM personal_plan_versions
        WHERE subject=? AND day<=? ORDER BY day DESC, saved_at DESC, id DESC LIMIT 1`).get(subject, day);
      return scoring(row) as Pick<ScoringRule, 'mode' | 'target' | 'start' | 'maintain' | 'timesPerWeek' | 'stopAtGoal'> | undefined;
    },
    insert(entry: ActivityEntry, now: Date) {
      db.prepare('INSERT INTO personal_entries(id,kind,subject,title,day,logged_at,time_zone,offset_minutes,minutes,rate,amount,reference,unit,started_at,ended_at,bonus) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(entry.id, entry.kind, entry.subject, entry.title, entry.day, entry.loggedAt,
          calendarTimeZone(now), calendarOffset(now), entry.minutes, entry.rate, entry.amount, entry.reference, entry.unit ?? 'minutes', entry.startedAt ?? null, entry.endedAt ?? null, entry.bonus ?? null);
    },
    moveActivity(entry: ActivityEntry, day: string, subject: string, operation: string) {
      db.prepare('UPDATE personal_entries SET day=?,subject=? WHERE id=? OR reference=?').run(day, subject, entry.id, entry.id);
      db.prepare('INSERT INTO personal_date_corrections VALUES (?,?,?)').run(operation, entry.day, entry.subject);
    },
    week(start: string, end: string) {
      const result: Record<string, Record<string, number>> = {};
      for (const row of weekMinutes.all(start, end)) (result[String(row.habit)] ??= {})[String(row.day)] = Number(row.minutes);
      return result;
    },
    // Habit -> day -> outcome for resolved occurrences planned between the two dates.
    recent(start: string, end: string) {
      const result: Record<string, Record<string, Outcome>> = {};
      for (const row of recentOccurrences.all(start, end)) {
        const outcome = outcomeOf(String(row.status) as TaskStatus, Number(row.minutes));
        if (outcome) (result[String(row.habit)] ??= {})[String(row.day)] = outcome;
      }
      return result;
    },
    // Each current habit's outcomes before a day, newest first, back to where its chain ended.
    outcomesBefore(day: string): { habit: string; outcomes: { day: string; outcome: Outcome }[] }[] {
      return currentHabits.all().map(({ id }) => ({ habit: String(id), outcomes: habitOutcomes(String(id), day) }));
    },
    votes() {
      const result: Record<string, number> = Object.create(null);
      for (const row of identityVotes.all()) {
        const key = identityKey(String(row.identity));
        result[key] = (result[key] ?? 0) + Number(row.votes);
      }
      return result;
    },
    weekPoints(start: string, end: string) {
      return Object.fromEntries(dailyPoints.all(start, end).map(row => [String(row.day), Number(row.points)]));
    },
    totals(day: string) {
      const row = dayTotals.get(day)!;
      return { balance: Number(row.balance), earned: Number(row.earned) };
    },
    hasActivity(subject: string) {
      return !!db.prepare('SELECT 1 FROM personal_entries WHERE subject=? LIMIT 1').get(subject);
    },
    minutes(subject: string) {
      return Number(subjectMinutes.get(subject)?.total);
    },
    // Days whose logged amount reaches the minimum, for a flexible weekly habit.
    sessions(subject: string, minimum: number) {
      return Number(db.prepare("SELECT COUNT(*) AS days FROM (SELECT day FROM personal_entries WHERE subject=? AND kind IN ('earn','edit','reverse') GROUP BY day HAVING SUM(minutes)>=?)").get(subject, minimum)?.days ?? 0);
    },
    minutesOn(subject: string, day: string) {
      return Number(db.prepare("SELECT COALESCE(SUM(minutes),0) AS total FROM personal_entries WHERE subject=? AND day=? AND kind IN ('earn','edit','reverse')").get(subject, day)?.total ?? 0);
    },
    // Minutes logged against open occurrences. Resolved occurrences keep their entries in History.
    progress() {
      return Object.fromEntries(openProgress.all().map(row => [String(row.subject), Number(row.minutes)]));
    },
    preferences() {
      return storedPreferences.get()?.value;
    },
    // Amount logged per habit schedule and day, and each occurrence's status, from a day on.
    dailyAmounts(from: string) {
      return db.prepare("SELECT t.recurrence_id AS habit, p.day, SUM(p.minutes) AS amount FROM personal_entries p JOIN tasks t ON t.id=p.subject WHERE t.recurrence_id IS NOT NULL AND p.day>=? AND p.kind IN ('earn','edit','reverse') GROUP BY habit, p.day")
        .all(from).map(row => ({ habit: String(row.habit), day: String(row.day), amount: Number(row.amount) }));
    },
    occurrenceStatuses(from: string) {
      return db.prepare('SELECT recurrence_id AS habit, planned_date AS day, status FROM visible_tasks WHERE recurrence_id IS NOT NULL AND planned_date>=?')
        .all(from).map(row => ({ habit: String(row.habit), day: String(row.day), status: String(row.status) }));
    },
    // Each plan as it was: versions of the amounts, oldest first.
    planVersions() {
      return db.prepare('SELECT subject,day,mode,unit,target,start_amount AS start,maintain_amount AS maintain,times_per_week AS timesPerWeek,plan_time AS time FROM personal_plan_versions ORDER BY subject,day,saved_at,id')
        .all() as unknown as PlanVersion[];
    },
    // Habit schedules that are not deleted, stopped ones included, with their scoring.
    habitSchedules() {
      return db.prepare("SELECT r.id, r.title, r.stopped_at AS stoppedAt, s.mode, s.target, s.unit, s.start_amount AS start, s.maintain_amount AS maintain FROM recurrence_rules r LEFT JOIN personal_scoring s ON s.subject=r.id WHERE r.category='habit' AND r.removed=0 ORDER BY r.stopped_at IS NOT NULL, r.created_at")
        .all().map(row => ({ id: String(row.id), title: String(row.title), stoppedAt: row.stoppedAt === null ? null : String(row.stoppedAt),
          mode: row.mode === 'minutes' ? 'minutes' as const : 'complete' as const, target: Number(row.target ?? 0), unit: row.unit === 'count' ? 'count' as const : 'minutes' as const,
          start: row.start === null ? null : Number(row.start), maintain: row.maintain === null ? null : Number(row.maintain) }));
    },
    // Paused stretches, as local start and end days.
    pauses() {
      return db.prepare('SELECT id,start_date AS start,end_date AS end,created_at AS createdAt FROM habit_pauses ORDER BY start_date').all()
        .map(row => ({ id: String(row.id), start: String(row.start), end: String(row.end), createdAt: String(row.createdAt) }));
    },
    insertPause(pause: { id: string; start: string; end: string; createdAt: string }) {
      db.prepare('INSERT INTO habit_pauses(id,start_date,end_date,created_at) VALUES(?,?,?,?)').run(pause.id, pause.start, pause.end, pause.createdAt);
    },
    // Ends every pause from this day on: earlier days stay paused, later ones are removed.
    endPausesFrom(day: string, yesterday: string) {
      db.prepare('DELETE FROM habit_pauses WHERE start_date>=?').run(day);
      db.prepare('UPDATE habit_pauses SET end_date=? WHERE end_date>=?').run(yesterday, day);
    },
    activeGoal(id: string) { return !!db.prepare("SELECT 1 FROM personal_goals WHERE id=? AND status='active'").get(id); },
    savePreferences(json: string) {
      db.prepare("INSERT INTO personal_preferences VALUES ('settings',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(json);
    },
  };
}

export type PersonalRepository = ReturnType<typeof createPersonalRepository>;
