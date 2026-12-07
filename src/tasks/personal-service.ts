import { editSchedule } from './edit-schedule.ts';
import { addDays, localDay, validDate } from '../shared/calendar.ts';
import { occurrenceEnd } from '../shared/weekdays.ts';
import { chainBonus, extraRounds, fullDaysBefore, goalBonus, runsOf, tierLevel, tiersOf } from '../shared/habits.ts';
import { HISTORY_WEEKS } from '../shared/history.ts';
import { planOn, versionsBySubject } from '../shared/insights.ts';
import type { DayMark, HabitHistoryView } from '../shared/history.ts';
import { PLAN_LIMITS, personalDefaults } from '../shared/personal.ts';
import { HABIT_FREQUENCIES } from '../shared/tasks.ts';
import type { Frequency } from '../shared/tasks.ts';
import type { ActivityEntry, HabitPlan, PersonalPreferences, PersonalView, ScoringRule } from '../shared/personal.ts';
import type { PersonalRepository } from './personal-repository.ts';
import type { TaskRepository } from './repository.ts';
import type { TaskTransaction } from './service.ts';
import { TaskInputError } from './validation.ts';

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TaskInputError('Enter valid activity details.');
  return value as Record<string, unknown>;
}
function string(value: unknown, limit: number, label: string) {
  if (typeof value !== 'string' || value.trim().length > limit) throw new TaskInputError(label);
  return value.trim();
}
function integer(value: unknown, min: number, max: number, label: string) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new TaskInputError(label);
  return value;
}
function operationId(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/i.test(value)) throw new TaskInputError('Open the action again.');
  return value;
}
const planLabels: Record<keyof HabitPlan, string> = {
  cue: 'Keep the cue within 180 characters.', identity: 'Keep the identity within 120 characters.',
  time: 'Choose a valid time.', place: 'Keep the place within 80 characters.',
  starter: 'Keep the two-minute version within 180 characters.', bundle: 'Keep the pairing within 180 characters.',
};
// Every plan field is optional text. A time uses the 24-hour HH:MM form.
function planInput(value: Record<string, unknown>): HabitPlan {
  const plan = {} as HabitPlan;
  for (const key of Object.keys(PLAN_LIMITS) as (keyof HabitPlan)[]) {
    plan[key] = value[key] === undefined ? '' : string(value[key], PLAN_LIMITS[key], planLabels[key]);
  }
  if (plan.time && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) throw new TaskInputError(planLabels.time);
  return plan;
}

// A habit's optional check-in and maintain amounts. Left out keeps the saved value; null or empty
// returns to the default. They climb toward the target, so each stays at or below the next.
function tierInput(value: Record<string, unknown>, saved: { start?: number | null; maintain?: number | null } | undefined,
  mode: unknown, target: number): { start: number | null; maintain: number | null } {
  if (mode !== 'minutes') return { start: null, maintain: null };
  const read = (input: unknown, kept: number | null | undefined) => input === undefined ? kept ?? null
    : input === null || input === '' ? null : integer(input, 1, 1440, 'Enter a whole amount from 1 to 1440.');
  const start = read(value.start, saved?.start), maintain = read(value.maintain, saved?.maintain);
  if ((start !== null && start > target) || (maintain !== null && maintain > target) || (start !== null && maintain !== null && start > maintain)) {
    throw new TaskInputError('Keep the check-in at or below maintain, and maintain at or below the goal.');
  }
  return { start, maintain };
}

// The goal a plan works toward. Left out keeps the saved goal; null or empty clears it.
function goalInput(value: unknown, saved: string | null | undefined, active: (id: string) => boolean): string | null {
  if (value === undefined) return saved ?? null;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !active(value)) throw new TaskInputError('Choose a current goal.');
  return value;
}

// A timed session: its start is known, and it ended after the confirmed minutes, but not later
// than now. A timer left running keeps its true start, so only the confirmed time counts.
function sessionTimes(value: unknown, minutes: number, now: Date, savedTimer = false): { startedAt?: string; endedAt?: string } {
  if (value === undefined || value === null) return {};
  const start = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(start) || start > now.getTime() || !savedTimer && start < now.getTime() - 48 * 3_600_000) throw new TaskInputError('Start the timer again.');
  return { startedAt: new Date(start).toISOString(), endedAt: new Date(Math.min(start + minutes * 60_000, now.getTime())).toISOString() };
}

// Whether a counted or timed habit ends at its goal. Left out keeps the saved choice. Other plans
// have no rounds past a goal, so the switch stays off for them.
function stopInput(value: unknown, saved: boolean | undefined, mode: unknown, category: unknown): boolean {
  if (mode !== 'minutes' || category !== 'habit') return false;
  if (value === undefined) return !!saved;
  if (typeof value !== 'boolean') throw new TaskInputError('Choose whether this habit stops at its goal.');
  return value;
}

// Days a week for a flexible weekly habit. Left out keeps the saved value; null clears it.
function timesInput(value: unknown, saved: number | null | undefined): number | null {
  if (value === undefined) return saved ?? null;
  if (value === null || value === '') return null;
  return integer(value, 1, 7, 'Choose 1 to 7 days a week.');
}

export function createPersonalService(repository: PersonalRepository, tasks: TaskRepository, transaction: TaskTransaction, nextId: () => string = () => crypto.randomUUID()) {
  const taskRule = (task: { id: string; recurrenceId: string | null }) => repository.rule(task.recurrenceId ?? task.id);
  const preferences = (): PersonalPreferences => {
    const stored = repository.preferences();
    if (typeof stored !== 'string') return { ...personalDefaults };
    // Damaged preferences fall back to the defaults instead of blocking the whole Personal page.
    try {
      const saved: unknown = JSON.parse(stored);
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? { ...personalDefaults, ...saved } : { ...personalDefaults };
    } catch { return { ...personalDefaults }; }
  };
  // The pause covering today or starting later, if any.
  const currentPause = (day: string) => {
    const pause = repository.pauses().find(item => item.end >= day);
    return pause ? { start: pause.start, end: pause.end } : null;
  };
  const view = (now: Date): PersonalView => {
    const day = localDay(now);
    const days = Array.from({ length: 7 }, (_, i) => addDays(day, i - 6));
    const past = repository.outcomesBefore(day);
    return { day, week: { days, minutes: repository.week(days[0]!, day), points: repository.weekPoints(days[0]!, day) },
      recent: repository.recent(addDays(day, -14), addDays(day, -1)), votes: repository.votes(),
      tracks: Object.fromEntries(past.map(({ habit, outcomes }) => [habit, { marks: outcomes.slice(0, 7).map(item => item.outcome).reverse(), chain: runsOf(outcomes.map(item => item.outcome).reverse()).now }])),
      fullDays: fullDaysBefore(day, past.map(item => item.outcomes)),
      ...repository.totals(day), rules: repository.rules(), identities: repository.identities(), entries: repository.entries(),
      rewards: repository.rewards().filter(item => !item.archived), preferences: preferences(), progress: repository.progress(),
      pause: currentPause(day) };
  };
  function record(now: Date, entry: Omit<ActivityEntry, 'day' | 'loggedAt'>, day = localDay(now)) {
    repository.insert({ ...entry, day, loggedAt: now.toISOString() }, now);
  }
  type SavedTask = NonNullable<ReturnType<TaskRepository['findTask']>>;
  function ruleForTime(task: SavedTask, date: Date) {
    const rule = taskRule(task);
    const plan = rule && repository.ruleAt(rule.subject, localDay(date), date.toISOString());
    return plan && rule ? { ...rule, ...plan, rate: plan.rate ?? rule.rate } : rule;
  }
  function complete(task: SavedTask, now: Date, rule = taskRule(task)) {
    if (rule?.mode === 'minutes') throw new TaskInputError('Use Log minutes to record this activity.');
    if (rule && rule.rate > 0) {
      record(now, { id: nextId(), kind: 'earn', subject: task.id, title: task.title,
        minutes: 0, rate: rule.rate, amount: rule.rate, reference: null });
      settleExtras(task.id, localDay(now), now);
    }
  }
  // Undoes a bonus credit on its own day.
  function undoCredit(credit: ActivityEntry, now: Date) {
    record(now, { ...credit, id: nextId(), kind: 'reverse', reference: credit.id, amount: -credit.amount }, credit.day);
  }
  // Rounds past the goal, then the chain bonus on all the habit earned that day. Both are worked
  // out again after every change to the day, and only the difference is recorded: a new credit
  // when more is due, and undos of the latest credits when less is. Returns the points added.
  function settleExtras(subject: string, day: string, now: Date, rate?: number): number {
    const task = tasks.findTask(subject), current = task && taskRule(task);
    if (!task?.recurrenceId || task.category !== 'habit' || !current) return 0;
    let added = 0;
    const plan = repository.durationPlan(current.subject, day);
    if ((plan?.mode ?? current.mode) === 'minutes') {
      const target = plan?.target ?? current.target, flexible = plan ? plan.timesPerWeek : current.timesPerWeek;
      const value = goalBonus({ target, rate: rate ?? current.rate });
      const amount = flexible ? repository.minutesOn(subject, day) : repository.minutes(subject);
      const rounds = (plan ? plan.stopAtGoal : current.stopAtGoal) || !value ? 0 : extraRounds(amount, target);
      const credits = repository.bonusCredits(subject, flexible ? day : null, 'round');
      for (const credit of credits.slice(0, Math.max(0, credits.length - rounds))) { undoCredit(credit, now); added -= credit.amount; }
      for (let round = credits.length; round < rounds; round++) {
        record(now, { id: nextId(), kind: 'earn', subject, title: task.title, minutes: 0, rate: 0, amount: value, reference: null, bonus: 'round' }, day);
        added += value;
      }
    }
    // Any amount on the day extends the chain that came before it.
    const earned = repository.pointsOn(subject, day);
    const chain = earned > 0 ? runsOf(repository.habitOutcomes(task.recurrenceId, task.plannedDate).map(item => item.outcome).reverse()).now + 1 : 0;
    const due = earned > 0 ? chainBonus(earned, chain) : 0;
    let standing = 0;
    for (const credit of repository.bonusCredits(subject, day, 'chain')) {
      if (standing + credit.amount <= due) standing += credit.amount;
      else { undoCredit(credit, now); added -= credit.amount; }
    }
    if (due > standing) {
      record(now, { id: nextId(), kind: 'earn', subject, title: task.title, minutes: 0, rate: 0, amount: due - standing, reference: null, bonus: 'chain' }, day);
      added += due - standing;
    }
    return added;
  }
  function correctionSubject(entry: ActivityEntry, newDay: string) {
    const original = tasks.findTask(entry.subject);
    const recurrence = original?.recurrenceId && tasks.findRule(original.recurrenceId);
    const target = recurrence && tasks.occurrenceAt(recurrence.id, newDay);
    if (!target || target.status === 'cancelled' || !recurrence) {
      throw new TaskInputError('Choose a date when this habit was scheduled.');
    }
    if ((taskRule(target)?.unit ?? 'minutes') !== (entry.unit ?? 'minutes')) throw new TaskInputError('Choose a date with the same recording unit.');
    const end = occurrenceEnd(target, recurrence);
    if (end !== null && newDay >= end) throw new TaskInputError('Choose a date when this habit was scheduled.');
    return target.id;
  }
  // A target is met by the amount logged, or for a flexible weekly habit by days with a check-in.
  const met = (subject: string, rule: ScoringRule) => rule.timesPerWeek
    ? repository.sessions(subject, tiersOf(rule).start) >= rule.timesPerWeek : repository.minutes(subject) >= rule.target;
  function adjustHistory(id: string) {
    const task = tasks.findTask(id), rule = task && taskRule(task);
    if (!task || !rule) return;
    const plan = repository.durationPlan(rule.subject, task.plannedDate);
    if ((plan?.mode ?? rule.mode) === 'minutes') tasks.adjustDurationHistory(id, met(id, { ...rule, ...plan }));
  }
  function bonusCheck(subject: string, day: string, rate: number) {
    const task = tasks.findTask(subject), rule = task && taskRule(task);
    if (!task || task.category !== 'habit' || !rule) return undefined;
    const plan = repository.durationPlan(rule.subject, day);
    if ((plan?.mode ?? rule.mode) !== 'minutes') return undefined;
    const target = plan?.target ?? rule.target, flexible = plan ? plan.timesPerWeek : rule.timesPerWeek;
    const amount = () => flexible ? repository.minutesOn(subject, day) : repository.minutes(subject);
    const before = amount();
    return { key: subject + (flexible ? ':' + day : ''), apply(now: Date) {
      const credits = repository.goalCredits(subject, flexible ? day : null);
      if (amount() < target) {
        for (const credit of credits) undoCredit(credit, now);
        return 0;
      }
      const bonus = goalBonus({ ...rule, target, rate });
      if (before >= target || credits.length || !bonus) return 0;
      record(now, { id: nextId(), kind: 'earn', subject, title: task.title, minutes: 0, rate: 0, amount: bonus, reference: null, bonus: 'goal' }, day);
      return bonus;
    } };
  }
  function addLog(now: Date, value: Record<string, unknown>, day: string, savedTimer = false, replay = false): number {
    const id = operationId(value.id);
    if (repository.entry(id)) return 0;
    const task = tasks.findTask(operationId(value.subject)), current = task && taskRule(task);
    const ruleTime = replay && typeof value.startedAt === 'string' ? value.startedAt : now.toISOString();
    const plan = replay && current ? repository.ruleAt(current.subject, day, ruleTime) : undefined;
    const rule = plan && current ? { ...current, ...plan, rate: plan.rate ?? current.rate } : current;
    if (replay && value.recordedRate !== undefined && rule?.rate !== value.recordedRate) {
      throw new TaskInputError('The points rule changed. Compare this activity before syncing it.');
    }
    const canLog = task?.status === 'pending' || savedTimer && (task?.status === 'missed' || task?.status === 'completed');
    if (!task || !canLog || task.plannedDate > day || rule?.mode !== 'minutes') {
      throw new TaskInputError('This habit is no longer available today.');
    }
    if ((value.unit ?? 'minutes') !== (rule.unit ?? 'minutes')) throw new TaskInputError('The recording unit changed. Reopen this activity.');
    const quantity = integer(value.minutes, 1, 1440, 'Enter a whole amount from 1 to 1440.');
    const bonus = bonusCheck(task.id, day, rule.rate);
    record(now, { id, kind: 'earn', subject: task.id, title: task.title, minutes: quantity,
      rate: rule.rate, unit: rule.unit ?? 'minutes', amount: quantity * rule.rate, reference: null,
      ...sessionTimes(value.startedAt, quantity, now, savedTimer) }, day);
    if (savedTimer && (task.status !== 'pending' || day !== localDay(now))) adjustHistory(task.id);
    const goal = bonus?.apply(now) ?? 0;
    return quantity * rule.rate + goal + settleExtras(task.id, day, now, rule.rate);
  }
  function mutate(action: string, input: unknown) {
    return transaction(now => {
      const value = fields(input), day = localDay(now);
      let award = 0;
      if (action === 'remove') {
        const id = operationId(value.subject);
        if (value.scope === 'occurrence') {
          const task = tasks.findTask(id);
          if (task) tasks.removeOccurrence(task.id);
        } else if (value.scope === 'plan') {
          const rule = tasks.findRule(id);
          if (rule) tasks.removePlan(id, now.toISOString());
        } else throw new TaskInputError('Choose what to delete.');
      } else if (action === 'rule') {
        const id = operationId(value.subject), task = tasks.findTask(id), recurrence = tasks.findRule(id);
        if (!task && !recurrence) throw new TaskInputError('Choose an existing task or habit.');
        const subject = task?.recurrenceId ?? id;
        const mode = value.mode;
        const unit = value.unit ?? 'minutes';
        if (unit !== 'minutes' && unit !== 'count') throw new TaskInputError('Choose counts or minutes.');
        if (mode !== 'minutes' && mode !== 'complete') throw new TaskInputError('Choose how to record this activity.');
        if (mode === 'minutes' && !recurrence && !task?.recurrenceId) throw new TaskInputError('Set a repeating schedule for a duration habit.');
        const schedule = recurrence ?? (task?.recurrenceId ? tasks.findRule(task.recurrenceId) : undefined);
        const category = value.category ?? (mode === 'minutes' ? 'habit' : schedule?.category ?? 'task');
        if (category !== 'task' && category !== 'habit' || category === 'habit' && !schedule) {
          throw new TaskInputError('Choose a valid activity category.');
        }
        // Habits repeat daily or weekly, including after a schedule change saved with this plan.
        const planned = value.schedule && typeof value.schedule === 'object' ? (value.schedule as Record<string, unknown>).frequency : schedule?.frequency;
        if (category === 'habit' && !HABIT_FREQUENCIES.includes(planned as Frequency)) throw new TaskInputError('Habits repeat daily or weekly.');
        const previous = repository.rule(subject);
        const times = timesInput(value.timesPerWeek, previous?.timesPerWeek);
        if (times !== null) {
          const change = value.schedule && typeof value.schedule === 'object' ? value.schedule as Record<string, unknown> : null;
          const anyDays = change ? change.frequency === 'weekly' && change.weekdays === null : schedule?.frequency === 'weekly' && schedule.weekdays === null;
          if (!anyDays || mode !== 'minutes' || category !== 'habit') throw new TaskInputError('A flexible habit repeats weekly on any days, 1 to 7 days a week.');
        }
        if (previous && (previous.mode !== mode || (previous.unit ?? 'minutes') !== unit) && ((task && repository.hasActivity(task.id))
          || tasks.listPendingOccurrences().some(item => item.recurrenceId === subject && repository.hasActivity(item.id)))) {
          throw new TaskInputError('Wait for the next scheduled occurrence before changing how this habit is logged.');
        }
        if (value.schedule !== undefined) {
          if (!schedule) throw new TaskInputError('Open an active plan to change its schedule.');
          editSchedule(tasks, schedule, value.schedule, now, nextId);
        }
        // After any schedule change, so a monthly task can become a daily habit in one save.
        if (schedule) tasks.setCategory(subject, category);
        if (value.title !== undefined) {
          const title = string(value.title, 300, 'Enter a task title with 1 to 300 characters.');
          if (!title) throw new TaskInputError('Enter a task title with 1 to 300 characters.');
          if (schedule) tasks.renamePlan(schedule.id, title); else if (task) tasks.renameTask(task.id, title);
        }
        const target = mode === 'minutes' ? integer(value.target, 1, 1440, 'Enter a target from 1 to 1440.') : 0;
        repository.saveRule({ subject, mode, unit, rate: integer(value.rate, 0, 100000, 'Enter a valid point value.'),
          target, ...tierInput(value, previous, mode, target), goalId: goalInput(value.goalId, previous?.goalId, repository.activeGoal), timesPerWeek: times,
          stopAtGoal: stopInput(value.stopAtGoal, previous?.stopAtGoal, mode, category), ...planInput(value) }, now);
      } else if (action === 'reward') {
        const id = operationId(value.id), previous = repository.reward(id);
        const title = string(value.title, 160, 'Keep the reward name within 160 characters.');
        if (!title) throw new TaskInputError('Name the reward.');
        repository.saveReward({ id, title, cost: integer(value.cost, 1, 100000000, 'Enter a positive price.'),
          note: string(value.note, 500, 'Keep the note within 500 characters.'), onceOnly: value.onceOnly === true,
          archived: value.archived === true && !!previous });
      } else if (action === 'pin') {
        // An empty value unpins. Only a reward still in the shop can be pinned.
        const pinned = string(value.pinnedReward, 36, 'Choose a reward.');
        const reward = pinned ? repository.reward(pinned) : undefined;
        if (pinned && (!reward || reward.archived)) throw new TaskInputError('This reward is unavailable.');
        repository.savePreferences(JSON.stringify({ ...preferences(), pinnedReward: pinned }));
      } else if (action === 'pause') {
        // Habits rest from today until the chosen day; a new pause replaces any current one.
        const until = value.until;
        if (!validDate(until) || until < day || until > addDays(day, 90)) throw new TaskInputError('Choose an end date within 90 days.');
        repository.endPausesFrom(day, addDays(day, -1));
        repository.insertPause({ id: nextId(), start: day, end: until, createdAt: now.toISOString() });
        // Today's habits rest at once, unless something is already logged for them.
        for (const task of tasks.listPendingOccurrences()) {
          if (task.category === 'habit' && task.plannedDate <= day && !repository.hasActivity(task.id)) tasks.resolveTask(task.id, 'cancelled', now.toISOString());
        }
      } else if (action === 'resume') {
        const active = repository.pauses().find(item => item.start <= day && item.end >= day);
        repository.endPausesFrom(day, addDays(day, -1));
        // Habits that rested today only because of the pause come back.
        if (active) for (const task of tasks.cancelledOccurrencesOn(day)) {
          if (task.category === 'habit' && task.resolvedAt && task.resolvedAt >= active.createdAt) tasks.reopenResolvedTask(task.id);
        }
      } else if (action === 'preferences') {
        if (typeof value.volume !== 'number' || !Number.isFinite(value.volume) || value.volume < 0 || value.volume > 1) {
          throw new TaskInputError('Choose a volume between zero and full.');
        }
        repository.savePreferences(JSON.stringify({ sound: value.sound === true, volume: value.volume,
          reducedMotion: value.reducedMotion === true, pinnedReward: string(value.pinnedReward, 36, 'Choose a reward.') }));
      } else {
        const id = operationId(value.id);
        if (repository.entry(id)) return { view: view(now), award };
        if (action === 'log') {
          if (value.day !== day) throw new TaskInputError('The local date changed. Reopen this activity before saving.');
          award = addLog(now, value, day);
        } else if (action === 'redeem') {
          const reward = repository.reward(operationId(value.subject));
          if (!reward || reward.archived || (reward.onceOnly && reward.used)) throw new TaskInputError('This reward is unavailable.');
          if (value.cost !== reward.cost) throw new TaskInputError('The price changed. Refresh this reward first.');
          const balance = repository.totals(day).balance;
          if (balance < reward.cost) throw new TaskInputError('You need more points for this reward.');
          record(now, { id, kind: 'redeem', subject: reward.id, title: reward.title, minutes: 0,
            rate: reward.cost, amount: -reward.cost, reference: null });
        } else if (action === 'reverse' || action === 'edit') {
          const entry = repository.entry(operationId(value.subject));
          if (!entry || (entry.kind !== 'earn' && entry.kind !== 'redeem')) throw new TaskInputError('Choose an activity or redemption.');
          // Rounds and the chain bonus are worked out from the activity, so they change with it.
          if (entry.bonus === 'round' || entry.bonus === 'chain') throw new TaskInputError('This bonus follows its activity. Correct or undo the activity instead.');
          const adjustments = repository.adjustments(entry.id);
          if (adjustments.some(item => item.kind === 'reverse')) throw new TaskInputError('This entry was already undone.');
          const currentQuantity = entry.minutes + adjustments.reduce((sum, item) => sum + item.minutes, 0);
          const currentPoints = entry.amount + adjustments.reduce((sum, item) => sum + item.amount, 0);
          if (action === 'edit' && entry.minutes <= 0) throw new TaskInputError('Choose a duration entry to edit.');
          const minutes = action === 'edit' ? integer(value.minutes, 1, 1440, 'Enter whole minutes from 1 to 1440.') : 0;
          const requestedDay = value.day ?? entry.day;
          if (action === 'edit' && (!validDate(requestedDay) || requestedDay > day)) {
            throw new TaskInputError('Choose today or an earlier activity date.');
          }
          const newDay = action === 'edit' && validDate(requestedDay) ? requestedDay : entry.day;
          const subject = newDay === entry.day ? entry.subject : correctionSubject(entry, newDay);
          const before = entry.minutes > 0 ? bonusCheck(entry.subject, entry.day, entry.rate) : undefined;
          const after = entry.minutes > 0 && newDay !== entry.day ? bonusCheck(subject, newDay, entry.rate) : undefined;
          record(now, { id, kind: action, subject: entry.subject, title: entry.title, rate: entry.rate, unit: entry.unit ?? 'minutes', reference: entry.id,
            minutes: minutes - currentQuantity, amount: (action === 'edit' ? minutes * entry.rate : 0) - currentPoints }, entry.day);
          if (newDay !== entry.day) repository.moveActivity(entry, newDay, subject, id);
          if (entry.kind === 'earn' && entry.minutes > 0) {
            before?.apply(now);
            if (after?.key !== before?.key) after?.apply(now);
            adjustHistory(entry.subject);
            if (subject !== entry.subject) adjustHistory(subject);
          }
          if (action === 'reverse' && entry.kind === 'earn' && entry.minutes === 0 && !entry.bonus) {
            const task = tasks.findTask(entry.subject);
            if (task && (!task.recurrenceId || (task.plannedDate === day && tasks.findRule(task.recurrenceId)))) tasks.reopenTask(task.id);
          }
          // Rounds and the chain bonus follow what the day now holds, on both days of a move. A log
          // keeps the rate it was saved with; other credits leave the rounds at the plan's rate.
          if (entry.kind === 'earn') {
            const rate = entry.minutes > 0 ? entry.rate : undefined;
            settleExtras(entry.subject, entry.day, now, rate);
            if (subject !== entry.subject || newDay !== entry.day) settleExtras(subject, newDay, now, rate);
          }
        } else throw new TaskInputError('Unknown Personal action.');
      }
      return { view: view(now), award };
    });
  }
  // Reopening a completed task returns its active completion credit, the same as Undo in Points history.
  function reopen(task: { id: string }, now: Date) {
    const credit = repository.activeCompletion(task.id);
    if (!credit) return;
    record(now, { id: nextId(), kind: 'reverse', subject: credit.subject, title: credit.title,
      minutes: 0, rate: credit.rate, amount: -credit.amount, reference: credit.id }, credit.day);
    settleExtras(credit.subject, credit.day, now);
  }
  // About half a year of marks per habit. A day takes its occurrence's outcome and then the tier its
  // logged amount reached; a day with a log below the check-in still shows that you started.
  function history(): HabitHistoryView {
    return transaction(now => {
      const to = localDay(now);
      const from = addDays(to, -(HISTORY_WEEKS * 7 - 1));
      const habits = repository.habitSchedules().map(schedule => ({ id: schedule.id, title: schedule.title, stoppedAt: schedule.stoppedAt,
        days: {} as Record<string, DayMark>, schedule }));
      const byId = new Map(habits.map(habit => [habit.id, habit]));
      const versions = versionsBySubject(repository.planVersions());
      for (const { habit, day, status } of repository.occurrenceStatuses(from)) {
        const entry = byId.get(habit);
        if (!entry || day > to) continue;
        if (status === 'cancelled') entry.days[day] = 'rest';
        else if (status === 'missed') entry.days[day] = 'missed';
        else if (status === 'completed' && (planOn(versions.get(habit), day) ?? entry.schedule).mode === 'complete') entry.days[day] = 'goal';
      }
      for (const { habit, day, amount } of repository.dailyAmounts(from)) {
        const entry = byId.get(habit);
        if (!entry || amount <= 0 || day > to) continue;
        // The plan of that day decides, so a later target does not change how the day went.
        const plan = planOn(versions.get(habit), day) ?? entry.schedule;
        const level = plan.mode === 'minutes' ? tierLevel(amount, tiersOf(plan)) : 3;
        entry.days[day] = (['low', 'check', 'maintain', 'goal'] as const)[level];
      }
      return { from, to, habits: habits.map(habit => ({ id: habit.id, title: habit.title, stoppedAt: habit.stoppedAt, days: habit.days })) };
    });
  }
  // Today's habits for reminders. A habit stays open until today's check-in, or for a flexible
  // weekly habit until its week is done.
  function reminders() {
    return transaction(now => {
      const day = localDay(now);
      const paused = repository.pauses().some(pause => pause.start <= day && day <= pause.end);
      const habits = tasks.listPendingOccurrences().filter(task => task.category === 'habit' && task.plannedDate <= day).map(task => {
        const rule = taskRule(task);
        let open = true;
        if (rule?.mode === 'minutes') {
          const start = tiersOf(rule).start;
          open = rule.timesPerWeek ? repository.sessions(task.id, start) < rule.timesPerWeek && repository.minutesOn(task.id, day) < start
            : repository.minutes(task.id) < start;
        }
        return { id: task.id, title: task.title, time: rule?.time ?? '', starter: rule?.starter ?? '', open };
      });
      return { today: day, paused, habits };
    });
  }
  return { preferences, view: () => transaction(view), history, reminders, mutate, complete, reopen, taskRule,
    logRate(subject: unknown) {
      const task = typeof subject === 'string' ? tasks.findTask(subject) : undefined;
      return task ? taskRule(task)?.rate : undefined;
    },
    completeTimer: complete, ruleForTime,
    recordTimer: (value: Record<string, unknown>, day: string) => transaction(now => addLog(now, value, day, true, true)),
    replayLog: (input: unknown) => transaction(now => {
      const value = fields(input), day = localDay(now);
      if (value.day !== day) throw new TaskInputError('The saved activity day does not match the Mac calendar.');
      const award = addLog(now, value, day, true, true);
      return { view: view(now), award };
    }),
    // Runs inside the task transaction, so an invalid plan also discards the new task.
    createRule(subject: string, repeating: boolean, input: unknown, now: Date) {
      const value = fields(input);
      const mode = value.mode ?? (value.habit === true ? 'minutes' : 'complete');
      if (mode !== 'minutes' && mode !== 'complete' || mode === 'minutes' && !repeating) {
        throw new TaskInputError('Choose a valid recording method.');
      }
      if (!repeating && value.category !== undefined && value.category !== 'task') throw new TaskInputError('Habits need a repeating schedule.');
      const unit = value.unit ?? 'minutes';
      if (unit !== 'minutes' && unit !== 'count') throw new TaskInputError('Choose counts or minutes.');
      const timed = mode === 'minutes';
      const plan = value.plan === undefined ? {} : fields(value.plan);
      const target = !timed ? 0 : plan.target === undefined ? 5 : integer(plan.target, 1, 1440, 'Enter a target from 1 to 1440.');
      repository.saveRule({ subject, mode, unit,
        rate: plan.rate === undefined ? (timed ? 100 : 500) : integer(plan.rate, 0, 100000, 'Enter a valid point value.'),
        target, ...tierInput(plan, undefined, mode, target), goalId: goalInput(plan.goalId, null, repository.activeGoal),
        timesPerWeek: plan.timesPerWeek === undefined || plan.timesPerWeek === null ? null : integer(plan.timesPerWeek, 1, 7, 'Choose 1 to 7 days a week.'),
        stopAtGoal: stopInput(plan.stopAtGoal, false, mode, repeating && (value.habit === true || value.category === 'habit') ? 'habit' : 'task'), ...planInput(plan) }, now);
    },
    reachedTarget(task: NonNullable<ReturnType<TaskRepository['findTask']>>) {
      const rule = taskRule(task);
      return rule?.mode === 'minutes' && met(task.id, rule);
    },
  };
}
