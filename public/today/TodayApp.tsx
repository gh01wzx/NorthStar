import { remoteWorkspace, workspaceClock } from '../workspace/device-connection.ts';
import { useWorkspaceTimer } from './useWorkspaceTimer.ts';
import { InterfaceContext } from '../workspace/interface-context.ts';
import { defaultInterface } from '../../src/shared/interface.ts';
import { t } from '../workspace/locale.ts';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { usePersonal } from './usePersonal.ts';
import { ActivityHistory, RewardShop } from './components/PersonalRewards.tsx';
import { HistoryBrowser } from './components/HistoryBrowser.tsx';
import type { ScoringRule } from '../../src/shared/personal.ts';
import { isHabit, FOCUS_LIMIT, rearranged, subjectOf } from '../../src/shared/tasks.ts';
import type { RecurrenceRule, Task, TaskResolution } from '../../src/shared/tasks.ts';
import { doneToday, habitInsight, identityKey, nextUp, reviewHabits, tiersOf, todayProgress, weekSessions } from '../../src/shared/habits.ts';
import type { HabitReview } from '../../src/shared/habits.ts';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { useTodayController } from './useTodayController.ts';
import { canReopen, dateText, habitAmount, labels, tabText } from './view-options.ts';
import type { TaskStep } from './view-options.ts';
import { TaskRow } from './components/TaskRow.tsx';
import { SortableList } from './components/SortableList.tsx';
import { HabitCard } from './components/HabitCard.tsx';
import { CheckCard } from './components/CheckCard.tsx';
import { TaskSheet } from './components/TaskSheet.tsx';
import type { SheetRequest } from './components/TaskSheet.tsx';
import { DayEnd, DaySummary } from './components/DaySummary.tsx';
import { NowCard } from './components/NowCard.tsx';
import { QuickAdd } from './components/QuickAdd.tsx';
import { CloseDaySheet, EVENING, EveningPrompt } from './components/CloseDaySheet.tsx';
import { PAGE, ShowMore } from './components/ShowMore.tsx';
import { Celebration } from './components/Celebration.tsx';
import type { Moment } from './components/Celebration.tsx';
import { WeeklyReview, WeekPrompt, weekOf } from './components/WeeklyReview.tsx';
import { ListItem } from './components/Animated.tsx';
import { CalendarIcon, ChartIcon, CheckIcon, FlagIcon, GiftIcon, PlusIcon, RepeatIcon, SunIcon } from './components/Icons.tsx';
import { FoldCard } from './components/FoldCard.tsx';
import { PauseBanner } from './components/PauseControl.tsx';
import { SomedayAdd, SomedayList, useSomeday } from './components/SomedayList.tsx';
import { GoalsView, useGoals } from './components/GoalsView.tsx';
import { useDayReview } from './components/Achievements.tsx';
import { MonthPrompt, ReviewsView } from './components/ReviewsView.tsx';
import { useAiFolder } from './useAiFolder.ts';
import { median } from '../../src/shared/stats.ts';
import { monthStart, shiftMonth } from '../../src/shared/insights.ts';
import { readClosed, readFolded, readReviewed, readReviewedMonth, writeClosed, writeFolded, writeReviewed, writeReviewedMonth } from './local-state.ts';
import { reportInterfaceReady } from '../../src/client/build.ts';

export function TodayApp({ onWorkspaceChange }: WorkspaceProps) {
  const state = useTodayController();
  const { view, tab, setTab, busy, error, message, undo, refresh } = state;
  const settings = useContext(InterfaceContext)?.settings ?? defaultInterface;
  const personal = usePersonal(view, refresh, settings);
  const goals = useGoals();
  const someday = useSomeday((title, date) => { state.announce(t('Planned “{0}” for {1}.', title, dateText(date))); void refresh(); });
  // Rewards and Goals replace the task views while open.
  const [panel, setPanel] = useState<'rewards' | 'goals' | null>(null);
  // The month Reviews opens with, if any, and the last month whose prompt was answered.
  const [reviewMonth, setReviewMonth] = useState('');
  const [reviewedMonth, setReviewedMonth] = useState(readReviewedMonth);
  // The window keeps its scroll position when its content changes. Each view opens at its top.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [tab, panel]);
  const rewards = panel === 'rewards';
  // Tasks and points load together. When both fail for the same reason, the bar of the tasks speaks for both.
  const sameError = !panel && !!error && personal.error === error;
  const setRewards = (open: boolean) => setPanel(open ? 'rewards' : null);
  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const timing = useWorkspaceTimer(!!view, async () => { await Promise.all([refresh(), personal.refresh()]); state.announce('Activity saved.'); });
  const [closing, setClosing] = useState(false);
  const [closedDay, setClosedDay] = useState(readClosed);
  const [reviewing, setReviewing] = useState(false);
  const [reviewedWeek, setReviewedWeek] = useState(readReviewed);
  // Cards folded or opened with a click, by view and card.
  const [folded, setFolded] = useState(readFolded);
  const isFolded = (key: string, initially = false) => folded[key] ?? initially;
  function toggleCard(key: string, initially = false) {
    const next = { ...folded, [key]: !isFolded(key, initially) };
    setFolded(next); writeFolded(next);
  }
  const reduced = settings.reducedMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Later and past tasks show a page at first; Today always shows everything.
  const [limits, setLimits] = useState<Record<string, number>>({});
  // A minute clock keeps the timer cards in step with planned times.
  const [minute, setMinute] = useState(() => workspaceClock());
  const saving = busy || personal.busy;
  const data = personal.data;
  // The first screen waits for points as well as tasks, so habit cards and the timer card never
  // slide the lists into place after the window opens. Slow or failed points hold back usable
  // tasks for two seconds at most.
  const [pointsLate, setPointsLate] = useState(false);
  const pointsReady = !!data || !!personal.error || pointsLate;
  useEffect(() => {
    if (!view || pointsReady) return;
    const timer = setTimeout(() => setPointsLate(true), 2000);
    return () => clearTimeout(timer);
  }, [!!view, pointsReady]);
  // The desktop window opens once this first screen is complete.
  const readyReported = useRef(false);
  useEffect(() => {
    if ((remoteWorkspace() && document.documentElement.dataset.windowsClient !== 'true') || !view || !pointsReady || readyReported.current) return;
    readyReported.current = true;
    void reportInterfaceReady().catch(() => { readyReported.current = false; });
  }, [view, pointsReady]);
  const today = view?.today ?? '';
  const rules = useMemo(() => new Map<string, ScoringRule>(data?.rules.map(rule => [rule.subject, rule])), [data]);
  const ruleFor = (task: Task) => rules.get(task.recurrenceId ?? task.id);
  // What today achieved changes with every task view and every saved log.
  const revision = useMemo(() => view && data ? { view, data } : null, [view, data]);
  const day = useDayReview(revision);
  useAiFolder(view?.today);
  const completedToday = useMemo(() => view?.history.filter(task => doneToday(task, view.today, view.recurrences)) ?? [], [view]);
  // Amounts toward today's tiers. A flexible weekly habit counts today alone, and shows its goal as met
  // once the week has enough days; others count their whole occurrence.
  const flexible = useMemo(() => {
    const result = new Map<string, { done: number; times: number }>();
    for (const task of view?.due ?? []) {
      const rule = task.recurrenceId ? rules.get(task.recurrenceId) : undefined;
      if (!rule?.timesPerWeek || !data) continue;
      result.set(task.id, { done: weekSessions(data.week.minutes[task.recurrenceId!] ?? {}, task.plannedDate, tiersOf(rule).start), times: rule.timesPerWeek });
    }
    return result;
  }, [view, data, rules]);
  const amounts = useMemo(() => {
    const result = { ...data?.progress };
    for (const [id, week] of flexible) {
      const task = view?.due.find(item => item.id === id), rule = task?.recurrenceId ? rules.get(task.recurrenceId) : undefined;
      const today = data?.week.minutes[task?.recurrenceId ?? '']?.[data.day] ?? 0;
      result[id] = week.done >= week.times && rule ? Math.max(today, rule.target) : today;
    }
    return result;
  }, [data, flexible, view, rules]);
  const progress = view ? todayProgress(view, rules, amounts, completedToday) : null;
  // Each habit finished today gets a quiet moment that grows as the day fills. Only increases
  // after the page has loaded count, so opening the app or undoing never celebrates.
  const [moment, setMoment] = useState<Moment | null>(null);
  const seen = useRef<{ day: string; done: number } | null>(null);
  const habitsDone = data && progress ? progress.habits.done : null;
  useEffect(() => {
    if (habitsDone === null || !view || !data || !progress) return;
    const last = seen.current;
    seen.current = { day: view.today, done: habitsDone };
    if (!last || last.day !== view.today || habitsDone <= last.done || !progress.habits.total) return;
    setMoment({ id: Date.now(), done: habitsDone, total: progress.habits.total, streak: data.fullDays });
  }, [habitsDone, view?.today]);
  const pinned = data?.rewards.find(item => item.id === data.preferences.pinnedReward);
  const rows = view?.[tab] ?? [];
  const due = view?.due ?? [];
  const focusIds = view?.focus.today ?? [];
  const focusOpen = focusIds.flatMap(id => due.filter(task => task.id === id && !isHabit(task)));
  // A task with an amount stays open for the day after it reached its target.
  const reached = (task: Task) => { const rule = ruleFor(task); return rule?.mode === 'minutes' && (amounts[task.id] ?? 0) >= rule.target; };
  const focusDone = completedToday.filter(task => focusIds.includes(task.id)).length + focusOpen.filter(reached).length;
  // Focus places held by tasks still open or done today. A dropped or moved task frees its place.
  const liveFocus = focusIds.filter(id => focusOpen.some(task => task.id === id) || completedToday.some(task => task.id === id));
  const groups = tab === 'upcoming' ? [{ key: 'planned', title: 'With a date', items: rows }] : tab === 'history' ? [] : [
    { key: 'focus', title: 'Focus', items: focusOpen },
    { key: 'habits', title: 'Habits', items: rows.filter(isHabit) },
    { key: 'tasks', title: focusOpen.length ? 'Other tasks' : 'Tasks', items: rows.filter(task => !isHabit(task) && !focusOpen.includes(task)) },
  ];
  // The swipeable timer cards: today's timed habits, with those past their goal last for another round.
  const timers = (view && data ? nextUp(view.due, rules, amounts, minute) : []).filter(task => { const rule = ruleFor(task); return rule?.mode === 'minutes' && rule.unit !== 'count'; });
  const anchors = useMemo(() => [...new Set((data?.rules ?? []).map(rule => rule.cue).filter(Boolean))], [data]);
  const reviews = useMemo(() => view && data ? reviewHabits(view.today, view.recurrences, rules, data.recent, data.week.minutes) : [], [view, data, rules]);
  const week = today ? weekOf(today) : '';
  // The weekly prompt waits until at least one habit has enough days to say something useful.
  const reviewDue = reviewedWeek !== week && reviews.some(review => review.suggestion.kind !== 'new');
  // In the first week of a month, the month that ended, if anything was recorded in it.
  const lastMonth = today ? shiftMonth(today.slice(0, 7), -1) : '';
  const monthDue = !!today && Number(today.slice(8)) <= 7 && reviewedMonth !== lastMonth
    && !!view?.recurrences.some(rule => rule.startDate < monthStart(today.slice(0, 7)));
  function openReviews(month: string) {
    setReviewMonth(month); setPanel(null); setTab('history');
    if (month === lastMonth) answerMonth();
  }
  function answerMonth() { setReviewedMonth(lastMonth); writeReviewedMonth(lastMonth); }
  // The usual length of a session: the middle of the last week's days, or the target without any.
  // A timer counts as forgotten only well beyond the target too, so a long good session is kept.
  function usual(task: Task) {
    const days = Object.values(data?.week.minutes[task.recurrenceId ?? ''] ?? {}).filter(value => value > 0);
    const target = ruleFor(task)?.target ?? 2, minutes = Math.max(1, Math.round(days.length ? median(days) : target));
    return { minutes, longest: Math.max(minutes, target) * 2 + 30 };
  }

  useEffect(() => {
    const id = setInterval(() => setMinute(workspaceClock()), 60_000);
    return () => clearInterval(id);
  }, []);

  function openEditor(task: Task | undefined, series: RecurrenceRule | undefined) {
    const subject = series?.id ?? task?.recurrenceId ?? task?.id;
    if (!subject) return;
    const pending = series && [...(view?.due ?? []), ...(view?.upcoming ?? [])].find(item => item.recurrenceId === series.id);
    const date = pending?.plannedDate ?? series?.nextDate ?? task?.plannedDate ?? today;
    setSheet({ mode: 'edit', id: crypto.randomUUID(), task, series, effective: series && date < today ? today : date, rule: rules.get(subject) });
  }
  const edit = (task: Task) => openEditor(task, view?.recurrences.find(series => series.id === task.recurrenceId));
  const editSeries = (series: RecurrenceRule) => openEditor(undefined, series);
  const votesFor = (rule: ScoringRule | undefined) => rule?.identity ? data?.votes[identityKey(rule.identity)] ?? 0 : 0;
  // Doing or starting a habit is a vote for the identity it supports. More minutes on the same day
  // add to the log, not to the votes. The count comes from before the save, plus this vote.
  const vote = (task: Task, counted = true) => {
    const rule = ruleFor(task);
    if (!rule?.identity || !counted) return '';
    const count = votesFor(rule) + 1;
    return count === 1 ? t(" Your first vote for “{0}”.", rule.identity) : t(" That makes {0} votes for “{1}”.", count, rule.identity);
  };
  async function complete(task: Task) {
    const saved = await personal.resolve(task, 'completed', state.resolve);
    if (saved && vote(task)) state.announce(t(isHabit(task) ? 'Habit completed.' : 'Task completed.') + vote(task));
    return saved;
  }
  function logged(task: Task, minutes: number, first: boolean) {
    const unit = ruleFor(task)?.unit !== 'count' ? 'Logged {0} min for {1}.' : minutes === 1 ? 'Logged {0} count for {1}.' : 'Logged {0} counts for {1}.';
    state.announce(t(unit, minutes, task.title) + vote(task, first));
  }
  function rest(task: Task) { void personal.resolve(task, 'cancelled', state.resolve); }
  function toggleFocus(task: Task) {
    const next = liveFocus.includes(task.id) ? liveFocus.filter(id => id !== task.id) : [...liveFocus, task.id];
    if (next.length > FOCUS_LIMIT) return;
    void state.setFocus(today, next);
  }
  // From Close the day: start the two-minute timer at the top of Today.
  function startNow(task: Task) {
    setClosing(false); setRewards(false); setTab('due');
    void timing.start(task.id);
  }
  function closeDay(finished: boolean) {
    setClosing(false); setClosedDay(today); writeClosed(today);
    const open = view ? [...view.due, ...view.upcoming] : [];
    const chosen = view?.focus.tomorrow.some(id => open.some(task => task.id === id));
    if (finished) state.announce(chosen ? 'Day closed. Tomorrow starts with your focus.' : 'Day closed. Rest well.');
  }

  function finishReview(finished: boolean) {
    setReviewing(false); setReviewedWeek(week); writeReviewed(week);
    if (finished) state.announce('Week reviewed. Have a good week.');
  }
  // A new daily target from the weekly review keeps the rest of the plan.
  function setTarget(review: HabitReview, target: number) {
    const rule = rules.get(review.id);
    if (!rule) return Promise.resolve('Open the habit plan to change its target.');
    return personal.savePlan(review.id, { mode: rule.mode, unit: rule.unit ?? 'minutes', rate: rule.rate, target, cue: rule.cue, identity: rule.identity,
      time: rule.time, place: rule.place, starter: rule.starter, bundle: rule.bundle });
  }
  function editPlan(review: HabitReview) {
    setReviewing(false);
    const series = view?.recurrences.find(item => item.id === review.id);
    if (series) editSeries(series);
  }
  // Habit stacking: the new habit starts right after this one, so its title becomes the cue.
  function stack(review: HabitReview) {
    setReviewing(false);
    const cue = /^[A-Z][a-z]/.test(review.title) ? review.title.charAt(0).toLowerCase() + review.title.slice(1) : review.title;
    setSheet({ mode: 'create', id: crypto.randomUUID(), guided: true, cue });
  }

  const ticketOf = (task: Task) => {
    const of = view?.tickets[task.id];
    return of ? { of, open: () => onWorkspaceChange('projects', { projectId: of.projectId, ticketId: of.id }) } : undefined;
  };
  // A card of Today names the project it came from, or the step it carries with how far that is.
  const linkOf = (task: Task): TaskStep | undefined => {
    const step = task.recurrenceId ? view?.steps[task.recurrenceId] : undefined, ticket = ticketOf(task);
    return step ? { name: step.step, amount: habitAmount(step), open: () => onWorkspaceChange('projects', { projectId: step.projectId, ticketId: step.id }) }
      : ticket && { name: ticket.of.project, open: ticket.open };
  };
  function insight(task: Task) {
    const rule = ruleFor(task), minutes = amounts[task.id] ?? 0;
    return habitInsight(data?.tracks[task.recurrenceId ?? ''], { done: rule?.mode === 'minutes' ? minutes >= rule.target : false, started: minutes > 0 });
  }
  // A card of Today: what is counted or timed records its amounts, the rest is done with one click.
  function card(task: Task) {
    const rule = ruleFor(task);
    const shared = { task, link: linkOf(task), star: isHabit(task) ? undefined : { on: liveFocus.includes(task.id), full: liveFocus.length >= FOCUS_LIMIT, toggle: toggleFocus } };
    return { id: task.id, content: rule?.mode === 'minutes'
      ? <HabitCard {...shared} rule={rule} insight={insight(task)} state={personal} logged={amounts[task.id] ?? 0} week={flexible.get(task.id)}
        onEdit={edit} onRest={rest} onLogged={logged} />
      : <CheckCard {...shared} rule={rule} today={today} busy={saving || !!task.recurrenceId && !data} votes={votesFor(rule)} note={view!.notes[task.id]}
        insight={isHabit(task) ? insight(task) : undefined} onEdit={data ? edit : undefined} onResolve={status => resolve(task, status)} /> };
  }
  const resolve = (task: Task, status: TaskResolution) => status === 'completed' ? complete(task) : personal.resolve(task, status, state.resolve);
  // A row of a list to look through.
  function row(task: Task) {
    const rule = ruleFor(task);
    return <ListItem key={task.id}><TaskRow task={task} today={view!.today} busy={saving || !!task.recurrenceId && !data}
      completable={rule?.mode !== 'minutes'} rule={rule} votes={votesFor(rule)} ticket={ticketOf(task)} note={view!.notes[task.id]}
      {...(data ? { onEdit: edit } : {})}
      {...(tab === 'history' && canReopen(task, view!) ? { onReopen: () => void state.reopen(task.id) } : {})}
      onResolve={status => resolve(task, status)} /></ListItem>;
  }
  // The focus keeps its own order. A habit or repeating task keeps its place from day to day.
  function arrange(ids: string[], focus: boolean) {
    if (focus) return state.arrangeFocus(today, rearranged(liveFocus, ids));
    return state.arrange([...new Set(ids.flatMap(id => due.filter(task => task.id === id).map(subjectOf)))]);
  }

  return (
    <MotionConfig reducedMotion={settings.reducedMotion ? 'always' : 'user'}>
    <WorkspaceShell workspace="personal" busy={saving} onWorkspaceChange={onWorkspaceChange} navigation={
        <nav aria-label={t("Personal views")}>
          {(['due', 'upcoming', 'history'] as const).map(key => (
            <button
              key={key}
              className={`nav-item ${!panel && tab === key ? 'active' : ''}`}
              aria-current={!panel && tab === key ? 'page' : undefined}
              disabled={saving || key === 'history' && !view}
              onClick={() => { if (key === 'history') openReviews(''); else { setPanel(null); setTab(key); } }}
            >
              <span className="nav-symbol" aria-hidden="true">{key === 'due' ? <SunIcon /> : key === 'history' ? <ChartIcon /> : <CalendarIcon />}</span>
              {t(labels[key])}
              {key !== 'history' && <span className="count">{view ? view[key].length + (key === 'upcoming' ? someday.items.length : 0) : '-'}</span>}
            </button>
          ))}
          <button className={`nav-item ${panel === 'goals' ? 'active' : ''}`} aria-current={panel === 'goals' ? 'page' : undefined}
            disabled={saving} onClick={() => { setPanel('goals'); void goals.reload(); }}>
            <span className="nav-symbol" aria-hidden="true"><FlagIcon /></span>{t("Goals")}
            {goals.review.length > 0 && <span className="count due">{goals.review.length}</span>}
          </button>
          <button className={`nav-item ${rewards ? 'active' : ''}`} aria-current={rewards ? 'page' : undefined}
            disabled={saving} onClick={() => setRewards(true)}>
            <span className="nav-symbol" aria-hidden="true"><GiftIcon /></span>{t("Rewards")}
          </button>
        </nav>
    }>
      <main>
        <header className="page-header">
          <div>
            <p className="eyebrow">
              {view ? new Intl.DateTimeFormat(document.documentElement.lang, {
                weekday: 'long', month: 'long', day: 'numeric',
              }).format(new Date(view.today + 'T12:00:00')) : t('Personal tasks')}
            </p>
            <h1>{rewards ? t('Rewards') : panel === 'goals' ? t('Goals') : t(labels[tab])}</h1>
          </div>
          {!panel && tab !== 'history' && <div className="header-actions">
            <button className="secondary-button new-button" disabled={!view || saving}
              onClick={() => setSheet({ mode: 'create', id: crypto.randomUUID() })}><PlusIcon />{t("New task")}</button>
            <button type="button" className="secondary-button new-button" disabled={!view || saving}
              onClick={() => setSheet({ mode: 'create', id: crypto.randomUUID(), guided: true })}><RepeatIcon />{t("New habit")}</button>
          </div>}
        </header>
        {personal.error && !sameError && <div className="error" role="alert">{t(personal.error)}
          <button disabled={saving} onClick={() => void personal.refresh()}>{t("Refresh points")}</button>
        </div>}
        {rewards ? <RewardShop state={personal} /> : panel === 'goals' ? <GoalsView state={goals} disabled={saving} />
          : <div className={tab === 'due' ? 'today-page' : ''}>
          {error && (
            <div className="error" role="alert">
              {t(error)}
              <button onClick={() => { void refresh(); if (sameError) void personal.refresh(); }} disabled={busy}>{t("Retry")}</button>
            </div>
          )}
          {tab === 'due' && <PauseBanner state={personal} />}
          {tab === 'due' && goals.review.length > 0 && <div className="pause-banner glass" role="status">
            <p><strong>{t("A new quarter has begun.")}</strong> {t("{0} goals from last quarter wait for review.", goals.review.length)}</p>
            <button type="button" className="secondary-button" onClick={() => setPanel('goals')}>{t("Review goals")}</button>
          </div>}
          {tab === 'due' && view && <QuickAdd disabled={saving}
            onAdd={title => state.add({ title, plannedDate: view.today, frequency: 'none' })}
            onMore={title => setSheet({ mode: 'create', id: crypto.randomUUID(), title })} />}
          {tab === 'upcoming' && <SomedayAdd state={someday} disabled={saving} />}
          {tab === 'due' && view && monthDue && <MonthPrompt month={lastMonth} busy={saving} onOpen={() => openReviews(lastMonth)} onDismiss={answerMonth} />}
          {tab === 'due' && view && !monthDue && reviewDue && <WeekPrompt busy={saving}
            onOpen={() => setReviewing(true)} onDismiss={() => finishReview(false)} />}
          {/* One prompt at a time: the month, then the week, then closing the day. */}
          {tab === 'due' && view && !monthDue && !reviewDue && minute >= EVENING && closedDay !== today && <EveningPrompt busy={saving}
            onOpen={() => setClosing(true)} onDismiss={() => closeDay(false)} />}
          {/* Side by side: the day so far, and the next way in. */}
          {tab === 'due' && view && progress && <div className="day-top">
            <DaySummary state={personal} habits={progress.habits} tasks={progress.tasks} />
            {data && <NowCard items={timers} due={view.due} rules={rules} progress={amounts} busy={saving || timing.busy}
              timer={timing.timer} onStart={timing.start} onStop={timing.stop} onCancel={timing.cancel} usual={usual} />}
          </div>}
          {timing.error && <div className="error" role="alert">{t(timing.error)}</div>}
          <div className="feedback-row">
            <p className="feedback" role="status" aria-live="polite">
              {t(message) || (!view && !error ? t('Loading your tasks.') : '')}
            </p>
            {undo && view?.history.some(task => task.id === undo.id && canReopen(task, view)) && <button type="button" className="secondary-button" disabled={saving} onClick={() => void state.reopen(undo.id)}
              aria-label={t(undo.status === 'completed' ? "Undo completing {0}" : "Undo resting or cancelling {0}", undo.title)}>{t("Undo")}</button>}
            {undo?.status === 'completed' && view?.history.some(task => task.id === undo.id) && <button type="button" className="secondary-button" disabled={saving}
              aria-label={t("Note for {0}", undo.title)} onClick={() => openEditor(view.history.find(task => task.id === undo.id), undefined)}>{t("Write the result")}</button>}
          </div>
          {tab === 'history' && view && pointsReady && <ReviewsView key={reviewMonth} today={today} initial={reviewMonth} revision={revision} busy={saving}
            folds={{ isOpen: key => !isFolded('reviews:' + key, true), toggle: key => toggleCard('reviews:' + key, true) }} onResume={state.resume}
            ledger={<HistoryBrowser kind="points" today={today} revision={revision} render={records => <ActivityHistory state={personal} page={records} />} />}
            past={<HistoryBrowser kind="tasks" today={today} revision={revision} render={records => records.length
              ? <ul className="task-list">{records.map(row)}</ul> : <p className="list-note">{t('No tasks in this date range.')}</p>} />} />}
          {/* Groups move as one when the content above them changes, so their rows never slide on their own. */}
          {view && pointsReady && groups.map(group => {
            const focus = group.key === 'focus', others = tab === 'due' && group.key === 'tasks';
            if (focus ? liveFocus.length === 0 : group.items.length === 0) return null;
            const late = group.items.filter(task => !task.frequency && task.plannedDate < view.today).length;
            const key = tab + ':' + group.key;
            const limit = tab === 'due' ? group.items.length : limits[key] ?? PAGE;
            // Keyed by view as well, so a card folded in one view never animates open after switching views.
            return <FoldCard key={key} title={t(group.title)} count={focus ? undefined : group.items.length}
              separate={tab === 'due'} className={focus ? 'focus-group' : ''} folded={isFolded(key)} reduced={reduced} busy={saving} onToggle={() => toggleCard(key)}
              badges={<>
                {focus && <span className="focus-progress">{t("{0} of {1} done", focusDone, liveFocus.length)}</span>}
                {late > 0 && <span className="overdue-count">{t("{0} overdue", late)}</span>}
              </>}>
              {focus && focusDone >= liveFocus.length && <p className="group-note focus-done"><CheckIcon />{t("Focus done. Anything else today is a bonus.")}</p>}
              {others && liveFocus.length === 0 && group.items.length > 1 && <p className="group-note">
                {t("Star up to {0} that matter most today, beside the button. They move to the top.", FOCUS_LIMIT)}</p>}
              {group.items.length > 0 && (tab === 'due' ? <SortableList entries={group.items.map(card)} onOrder={ids => arrange(ids, focus)} />
                : <ul className="task-list">
                  <AnimatePresence initial={false} mode="popLayout">{group.items.slice(0, limit).map(row)}</AnimatePresence>
                </ul>)}
              <ShowMore hidden={group.items.length - limit} onMore={() => setLimits(current => ({ ...current, [key]: limit + PAGE }))} />
            </FoldCard>;
          })}
          {tab === 'upcoming' && view && someday.items.length > 0 && <FoldCard key="upcoming:someday" title={t("No date yet")} count={someday.items.length}
            folded={isFolded('upcoming:someday')} reduced={reduced} busy={saving} onToggle={() => toggleCard('upcoming:someday')}>
            <SomedayList state={someday} today={today} disabled={saving} onProject={(projectId, ticketId) => onWorkspaceChange('projects', { projectId, ...(ticketId ? { ticketId } : {}) })} />
          </FoldCard>}
          {view && tab !== 'history' && rows.length === 0 && (tab === 'due' || someday.items.length === 0) && (
            <div className="empty glass">
              <span className="empty-icon"><CheckIcon /></span>
              <h3>{t(tabText[tab].emptyTitle)}</h3>
              <p>{t(tabText[tab].emptyDescription)}</p>
              {tab === 'due' && view.upcoming.length > 0 && (
                <button type="button" className="secondary-button" onClick={() => setTab('upcoming')}>
                  {t("View what is planned")}
                </button>
              )}
            </div>
          )}
          {/* What was finished today starts folded, below the open work. */}
          {view && pointsReady && tab === 'due' && (['habit', 'task'] as const).map(category => {
            const completed = completedToday.filter(task => isHabit(task) === (category === 'habit'));
            const key = 'due:done-' + category;
            return completed.length > 0 && <FoldCard key={key} title={t(category === 'habit' ? "Habits completed today" : "Tasks completed today")}
              count={completed.length} folded={isFolded(key, true)} reduced={reduced} onToggle={() => toggleCard(key, true)}>
              <ul className="task-list">{completed.map(task => <li key={task.id}>
                <TaskRow task={task} today={view.today} busy={saving} ticket={ticketOf(task)} note={view.notes[task.id]} onResolve={async () => false} {...(data ? { onEdit: edit } : {})}
                  {...(canReopen(task, view) ? { onReopen: () => void state.reopen(task.id) } : {})} />
              </li>)}</ul>
            </FoldCard>;
          })}
          {tab === 'due' && <DayEnd state={personal} day={day} onOpenRewards={() => setRewards(true)}
            onCloseDay={() => setClosing(true)} onReview={() => setReviewing(true)} />}
        </div>}
        {/* Before the task window, so the review closes before a window it opens takes focus. */}
        {view && data && <WeeklyReview open={reviewing} today={view.today} reviews={reviews} votes={data.votes} busy={saving}
          onTarget={setTarget} onGraduate={review => state.graduate(review.id, review.title)} onEditPlan={editPlan} onStack={stack}
          someday={someday.items.length} onOpenLater={() => { setReviewing(false); setPanel(null); setTab('upcoming'); }}
          onFinish={() => finishReview(true)} onClose={() => setReviewing(false)} />}
        <TaskSheet request={sheet} today={today} busy={saving} goals={goals.linkable} anchors={anchors} identities={data?.identities ?? []} habits={view?.recurrences.filter(isHabit).length ?? 0}
          reward={pinned && data ? { title: pinned.title, remaining: pinned.cost - data.balance } : null}
          onCreate={state.add}
          onSavePlan={(id, update) => personal.savePlan(id, { ...update })} onRemove={personal.remove} onNote={state.note} notes={view?.notes ?? {}}
          onClose={() => setSheet(null)} />
        <Celebration moment={moment} sound={{ on: settings.sound, volume: settings.volume }} onEnd={() => setMoment(null)}
          reduced={reduced} />
        {view && <CloseDaySheet open={closing} view={view} rules={rules} minutes={amounts} busy={saving} insightFor={insight} day={day}
          onCancel={task => state.settle(task.id, 'cancelled', true)}
          onMove={(task, date) => state.reschedule(task.id, date, true)}
          onFocus={(day, ids) => state.setFocus(day, ids, true)}
          onStartTwoMinutes={startNow} onFinish={() => closeDay(true)} onClose={() => setClosing(false)} />}
      </main>
    </WorkspaceShell>
    </MotionConfig>
  );
}
