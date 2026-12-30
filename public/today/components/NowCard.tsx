import { isHabit } from '../../../src/shared/tasks.ts';
import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent, PointerEvent, ReactNode } from 'react';
import { motion } from 'motion/react';
import type { ScoringRule } from '../../../src/shared/personal.ts';
import type { Task } from '../../../src/shared/tasks.ts';
import { habitFace, hasRounds, nextAim, nextTier, tiersOf } from '../../../src/shared/habits.ts';
import { startText, whenText } from '../view-options.ts';
import { PlayIcon } from './Icons.tsx';
import { DialogPlace, useDialogPlace } from './ModalSheet.tsx';
import { WayIn } from './DayCard.tsx';
import { amountText } from '../review-text.ts';
import type { WorkspaceTimer } from '../../../src/shared/devices.ts';
import { workspaceClock } from '../../workspace/device-connection.ts';

const START_SECONDS = 120;
const clock = (seconds: number) => Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');

interface NowProps {
  // Today's timed habits, ordered by planned time. Habits past their goal come last, for another round.
  items: Task[];
  due: Task[];
  rules: Map<string, ScoringRule>;
  progress: Record<string, number>;
  busy: boolean;
  timer: WorkspaceTimer | null;
  onStart(taskId: string): Promise<boolean>;
  onStop(minutes?: number): Promise<boolean>;
  onCancel(): Promise<boolean>;
  // What a session of this habit usually takes, to notice a timer that was forgotten.
  usual(task: Task): { minutes: number; longest: number };
}

// What a timer card says after "Next": nothing before the first log, so the way in stands alone;
// then the amount toward the goal; past the goal, the rounds done and how far the next one has come.
function progressText(task: Task, rule: ScoringRule, logged: number): string {
  const face = habitFace(logged, rule.target, hasRounds(task, rule));
  if (face.face === 'way-in') return '';
  if (face.face === 'steps') return ' · ' + t('{0} / {1} min', logged, rule.target);
  return ' · ' + t('{0} rounds done', face.rounds)
    + (face.part > 0 ? ' · ' + t('Round {0}: {1} / {2} min', face.rounds + 1, face.part, rule.target) : '');
}

// A row of today's timed habits to swipe through. Each opens on its way in: start, keep going
// as long as you like without interruption, and Stop adds the time to that habit.
export function NowCard(props: NowProps) {
  const { items, due, timer, onCancel, busy } = props;
  // A timer can also start from Close the day, on a habit that is not timed.
  const timed = timer && (due.find(task => task.id === timer.taskId) ?? (timer.task?.status !== 'cancelled' ? timer.task : undefined));
  if (timed) return <RunningCard key={timer!.id} {...props} task={timed} timer={timer!} />;
  if (timer) return <section className="now-card glass">
    <p>{t('The timed task is no longer available today.')}</p>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void onCancel()}>{t('Cancel timer')}</button>
  </section>;
  if (!items.length) return null;
  return <TimerCarousel {...props} />;
}

function TimerCarousel({ items, rules, progress, busy, onStart }: NowProps) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const [index, setIndex] = useState(0);
  const current = Math.min(index, items.length - 1);
  const minute = workspaceClock();

  const go = (target: number) => {
    const element = track.current;
    if (!element) return;
    const next = Math.max(0, Math.min(items.length - 1, target));
    element.scrollTo({ left: next * element.clientWidth });
  };
  // Mouse users drag the row; touch screens and trackpads swipe it natively.
  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || (event.target as HTMLElement).closest('button')) return;
    drag.current = { x: event.clientX, left: track.current!.scrollLeft };
    track.current!.classList.add('dragging');
    track.current!.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    if (drag.current) track.current!.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
  }
  function up() {
    const state = drag.current, element = track.current;
    if (!state || !element) return;
    drag.current = null;
    element.classList.remove('dragging');
    const width = element.clientWidth;
    const travelled = (element.scrollLeft - state.left) / width;
    // A short flick is enough to move one card.
    const start = Math.round(state.left / width);
    go(Math.abs(travelled) > 0.15 ? start + Math.sign(travelled) : start);
  }

  return <section className="now-carousel glass" aria-label={t('Habit timers')} aria-roledescription="carousel">
    <div className="now-track" ref={track} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onScroll={event => setIndex(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))}>
      {items.map((task, position) => {
        const rule = rules.get(task.recurrenceId ?? task.id);
        const start = startText(rule), where = rule?.place ?? '';
        const later = rule?.time && rule.time > minute;
        const focusable = position === current ? 0 : -1;
        return <article key={task.id} className="now-slide" aria-roledescription="slide"
          aria-label={t('{0} of {1}: {2}', position + 1, items.length, task.title)} aria-hidden={position !== current || undefined}>
          <p className="now-heading">{t("Ways in")}</p>
          <p className="eyebrow">{later ? t('Next at ') + rule!.time : t('Next')}{rule ? progressText(task, rule, progress[task.id] ?? 0) : ''}</p>
          <h2 className="now-title"><span className="sr-only">{t("Next:")} </span>{task.title}</h2>
          {start && <p className="cue"><WayIn text={start} /></p>}
          {where && <p className="starter">{where}</p>}
          <button type="button" className="primary" disabled={busy} tabIndex={focusable}
            aria-label={t("Start {0}", task.title)} onClick={() => void onStart(task.id)}>
            <PlayIcon />{t("Start")}</button>
        </article>;
      })}
    </div>
    {items.length > 1 && <div className="now-nav">
      <button type="button" className="icon-button" aria-label={t('Previous habit')} disabled={current === 0} onClick={() => go(current - 1)}>
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg></button>
      <span className="now-dots" aria-hidden="true">{items.map((task, position) =>
        <i key={task.id} className={position === current ? 'on' : ''} onClick={() => go(position)} />)}</span>
      <button type="button" className="icon-button" aria-label={t('Next habit')} disabled={current === items.length - 1} onClick={() => go(current + 1)}>
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></button>
    </div>}
  </section>;
}

function RunningCard({ task, timer, rules, progress, busy, onCancel, onStop, usual }: NowProps & { task: Task; timer: WorkspaceTimer }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { setNow(Date.now()); }, [timer.startedAt]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const rule = rules.get(task.recurrenceId ?? task.id);
  const elapsed = Math.max(0, Math.floor((now - timer.startedAt) / 1000));
  const counted = rule?.mode === 'minutes' && rule.unit === 'count';
  const minutesHabit = rule?.mode === 'minutes' && !counted;
  // The ring fills over two minutes, or up to a habit's next tier or round (the target for a task).
  // Time keeps counting after that. The ring moves in one step each second: an animation would start
  // again every second and draw the window without a pause, which uses over 10 times the power.
  const logged = progress[task.id] ?? 0;
  const step = minutesHabit && isHabit(task) ? nextTier(logged, tiersOf(rule)) : null;
  const goal = minutesHabit ? Math.max(START_SECONDS, (step ? step.remaining : Math.max(0, nextAim(logged, rule.target, hasRounds(task, rule)) - logged)) * 60) : START_SECONDS;
  const loggedMinutes = Math.min(1440, Math.max(1, Math.round(elapsed / 60)));
  const start = startText(rule), where = whenText(rule);
  const cancel = () => { void onCancel(); };
  const startClock = workspaceClock(new Date(timer.startedAt));
  const [confirm, setConfirm] = useState<{ minutes: string; ran: number; forgotten: boolean } | null>(null);
  // Stop records the session: one count for a counted habit, or done. A timed habit first asks how
  // long it was, because the timer is easily forgotten. Its start stays true either way.
  async function stop() {
    if (minutesHabit) {
      const normal = usual(task), forgotten = loggedMinutes > normal.longest;
      setConfirm({ minutes: String(forgotten ? normal.minutes : loggedMinutes), ran: Math.round(elapsed / 60), forgotten });
      return;
    }
    await onStop();
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    const minutes = Number(confirm?.minutes);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return;
    if (await onStop(minutes)) setConfirm(null);
  }
  return <section className="now-card glass" aria-label={t("Next")}>
    <p className="eyebrow">{t('In progress')} · {t('started at {0}', startClock)}</p>
    <h2 className="now-title"><span className="sr-only">{t("Next:")} </span>{task.title}</h2>
    {start && <p className="cue"><WayIn text={start} /></p>}
    {where && <p className="starter">{where}</p>}
    <div className="now-timer" role="timer" aria-label={t("Elapsed {0}", clock(elapsed))}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="track" cx="50" cy="50" r="42" />
        <motion.circle className="fill" cx="50" cy="50" r="42" initial={false}
          animate={{ pathLength: Math.min(1, elapsed / goal) }} transition={{ duration: 0 }} />
      </svg>
      <strong>{clock(elapsed)}</strong>
    </div>
    <p className="now-hint">{elapsed < START_SECONDS ? t('Just two minutes') : t('You showed up. Keep going as long as you like.')}</p>
    <div className="actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={cancel}>{t("Cancel timer")}</button>
      <button type="button" className="primary" disabled={busy} aria-label={t("Stop and record {0}", task.title)} onClick={() => void stop()}>
        {counted ? t('Stop · log 1 count') : minutesHabit ? t("Stop")
          : t(isHabit(task) ? 'Stop · check in' : 'Stop · done')}</button>
    </div>
    <DialogPlace>{confirm && <StopDialog onClose={() => setConfirm(null)} title={task.title}>
      <form onSubmit={event => void save(event)}>
        <p className="group-note">{t('Started at {0}.', startClock)}{confirm.forgotten ? ' ' + t('The timer ran for {0}; you usually do about {1}. Change it if needed.', amountText('minutes', confirm.ran), amountText('minutes', usual(task).minutes)) : ''}</p>
        <label className="stop-amount">{t('How many minutes did you do?')}
          <input type="number" min="1" max="1440" step="1" required autoFocus value={confirm.minutes} disabled={busy} onFocus={event => event.target.select()}
            onChange={event => setConfirm({ ...confirm, minutes: event.target.value })} /></label>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => setConfirm(null)}>{t('Keep timing')}</button>
          <button className="primary" disabled={busy}>{t('Confirm')}</button>
        </div>
      </form>
    </StopDialog>}</DialogPlace>
  </section>;
}

// A small window to confirm how long a timed session was. Esc goes back to timing.
function StopDialog({ title, onClose, children }: { title: string; onClose(): void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const present = useDialogPlace(dialog);
  useEffect(() => {
    if (!present) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [present]);
  return <dialog ref={dialog} className="sheet stop-dialog" aria-labelledby="stop-title" aria-hidden={!present || undefined} inert={!present} onCancel={event => { event.preventDefault(); onClose(); }}>
    <h2 id="stop-title">{title}</h2>
    {children}
  </dialog>;
}
