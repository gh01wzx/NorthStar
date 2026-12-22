import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { points } from '../../../src/shared/personal.ts';
import type { ScoringRule } from '../../../src/shared/personal.ts';
import type { HabitStep, Task } from '../../../src/shared/tasks.ts';
import { chainMultiplier, habitFace, hasRounds, identityKey, nextAim, nextTier, quickAmounts, roundsOf, tierLevel, tiersOf } from '../../../src/shared/habits.ts';
import type { HabitInsight, Mark, TierLevel } from '../../../src/shared/habits.ts';
import type { PersonalController } from '../usePersonal.ts';
import { afterCue, cueText, habitAmount } from '../view-options.ts';
import { spring } from './Animated.tsx';
import { CheckIcon, MoonIcon, PencilIcon } from './Icons.tsx';

const markText: Record<Mark, string> = { done: 'done', started: 'showed up', missed: 'missed', rest: 'rest day', open: 'not yet' };

// A habit tracker row. Consistency and the chain forgive one miss; two misses in a row end the chain.
export function HabitTrack({ insight, nudge = true }: { insight: HabitInsight; nudge?: boolean }) {
  const { shown, total } = insight.consistency;
  return <div className="habit-track">
    <span className="dots" role="img" aria-label={t('Recent: ') + insight.marks.map(mark => t(markText[mark])).join(', ')}>
      {insight.marks.map((mark, index) => <i key={index} data-mark={mark} />)}
    </span>
    {total > 0 && <span className="consistency" title={t("Shown up among the latest scheduled days, not counting rest days")}>{shown}/{total}</span>}
    {insight.chain > 1 && <span className="streak" title={t("One miss is forgiven. Two misses in a row end the chain.")}>{t("Chain")} {insight.chain}</span>}
    {nudge && insight.missedLast && <span className="nudge">{t("Missed last time. Never miss twice; two minutes counts.")}</span>}
  </div>;
}

// "· 23 votes" after an identity: every day done or started so far, across habits with that identity.
export function VoteCount({ votes }: { votes: number }) {
  return votes > 0 ? <span className="votes">{' · ' + t(votes === 1 ? '{0} vote' : '{0} votes', votes)}</span> : null;
}

// The short line shown when a step is finished, before the next step appears.
const cheers: Record<1 | 2 | 3, string> = { 1: 'Checked in. Showing up is what counts.', 2: 'Maintained. The habit stays alive.', 3: 'Goal reached. Well done.' };
const CHEER_MS = 1600;

// The chain badge: how long the chain is and what it multiplies today's points by. Before anything
// is logged today, it shows what the next log would earn. A habit without points shows the chain alone.
function ChainBadge({ insight, started, points }: { insight: HabitInsight; started: boolean; points: boolean }) {
  const today = started ? insight.chain : insight.chain + 1;
  if (!points) return <span className="streak">{t("Chain {0}", insight.chain)}</span>;
  return <span className="streak" title={t("Each day in the chain adds a tenth to that day's points, up to ×1.5. One miss is forgiven; two in a row start again.")}>
    {t('Chain {0} · ×{1}', insight.chain, chainMultiplier(today).toFixed(1))}</span>;
}

// The current step as a ring: it fills toward this step only and closes with a check when the step is done.
function StepRing({ fill, label, done, title }: { fill: number; label: string; done: boolean; title: string }) {
  return <span className={`step-ring ${done ? 'done' : ''}`} role="img" aria-label={title}>
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle className="track" cx="24" cy="24" r="20" />
      <motion.circle className="fill" cx="24" cy="24" r="20" initial={false}
        animate={{ pathLength: done ? 1 : Math.max(0, Math.min(1, fill)) }} transition={spring} />
    </svg>
    <AnimatePresence initial={false} mode="popLayout">
      {done ? <motion.span key="check" className="ring-check" aria-hidden="true" initial={{ scale: 0 }} animate={{ scale: 1 }}
          exit={{ scale: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 16 }}><CheckIcon /></motion.span>
        : <motion.span key="label" className="ring-label" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{label}</motion.span>}
    </AnimatePresence>
  </span>;
}

// A timed or counted habit opens each day on its way in alone: no amounts, steps or chain, so starting
// takes no decision. Once something is logged it shows one step at a time: check in, then maintain,
// then the goal. Each step closes its ring with a short note before the next one appears. A finished
// round brings the way in back, with the rounds done so far and no target for how many. A counted
// task has its target as its only step. Details stay folded under the habit until it is clicked.
export function HabitCard({ task, rule, insight, state, logged, week, step, onEdit, onRest, onLogged }: {
  task: Task; rule: ScoringRule; insight: HabitInsight; state: PersonalController;
  // The amount toward today's steps; a flexible weekly habit also shows its days this week.
  logged: number; week?: { done: number; times: number } | undefined;
  // The step of a project this habit carries.
  step?: { of: HabitStep; open(): void } | undefined;
  // first: this log is the first today, so it also casts a vote.
  onEdit(task: Task): void; onRest(task: Task): void; onLogged(task: Task, minutes: number, first: boolean): void;
}) {
  const [draft, setDraft] = useState<{ id: string; day: string; amount: string }>();
  const [details, setDetails] = useState(false);
  const total = logged;
  const votes = rule.identity ? state.data?.votes[identityKey(rule.identity)] ?? 0 : 0;
  const counted = rule.unit === 'count';
  const habit = task.category !== 'task';
  const amount = (value: number) => t(!counted ? '{0} min' : value === 1 ? '{0} count' : '{0} counts', value);
  const tiers = tiersOf(rule);
  const level: TierLevel = habit ? tierLevel(total, tiers) : total >= rule.target ? 3 : 0;
  const weekDone = !!week && week.done >= week.times;
  // Past the goal, each further goal amount is one more round. A flexible habit whose week is done
  // shows the week instead.
  const rounds = hasRounds(task, rule) && !weekDone;
  const round = roundsOf(total, tiers.goal);
  const face = habitFace(total, tiers.goal, rounds), roundsDone = face.rounds;

  // A step finished by a log here gets its moment; opening the app or undoing never does.
  const [cheer, setCheer] = useState<1 | 2 | 3 | null>(null);
  const shownLevel = useRef(level);
  useEffect(() => {
    const before = shownLevel.current;
    shownLevel.current = level;
    if (level <= before) { setCheer(null); return; }
    setCheer(level as 1 | 2 | 3);
    const id = setTimeout(() => setCheer(null), CHEER_MS);
    return () => clearTimeout(id);
  }, [level]);
  // Finishing a round past the goal gets its own short note, after the goal's.
  const [roundCheer, setRoundCheer] = useState<number | null>(null);
  const shownRounds = useRef(roundsDone);
  useEffect(() => {
    const before = shownRounds.current;
    shownRounds.current = roundsDone;
    if (roundsDone <= before || before < 1) { setRoundCheer(null); return; }
    setRoundCheer(roundsDone);
    const id = setTimeout(() => setRoundCheer(null), CHEER_MS);
    return () => clearTimeout(id);
  }, [roundsDone]);

  const stepGoal = !habit ? rule.target : level === 0 ? tiers.start : level === 1 ? tiers.maintain : tiers.goal;
  const stepFrom = !habit || level === 0 ? 0 : level === 1 ? tiers.start : tiers.maintain;
  const finished = level === 3 || cheer !== null;
  const next = habit ? nextTier(total, tiers) : total < rule.target ? { remaining: rule.target - total } : null;
  const startLine = [rule.cue && afterCue(rule.cue), rule.starter || t('Start with {0}', amount(tiers.start))].filter(Boolean).join(' → ');
  // Nothing logged today: the way in alone. A round done: the way in again, once its note has passed.
  const entry = habit && face.face === 'way-in';
  const again = face.face === 'again' && cheer === null && roundCheer === null;
  const plain = entry || again;
  // How far the round in progress has come, shown under the way in.
  const roundPart = again ? face.part : 0;
  // A flexible habit whose week is done shows the goal as met, so its note is about the week.
  const stepLine = cheer ? t(!habit ? 'Target reached.' : cheer === 3 && weekDone ? 'This week is done.' : cheers[cheer])
    : roundCheer ? t('Round {0} done. Bonus earned.', roundCheer)
    : plain ? startLine
    : level === 3 ? (weekDone ? t("This week is done. Extra days still earn points.") : t('Done today · {0}', amount(total)))
    : !habit ? t('Goal: {0}', amount(rule.target))
    : level === 0 ? startLine : level === 1 ? t('Keep going to {0}', amount(tiers.maintain)) : t('Go for the goal: {0}', amount(tiers.goal));

  function open() {
    if (state.data) setDraft({ id: crypto.randomUUID(), day: state.data.day, amount: String(next?.remaining ?? (rounds ? round.remaining : counted ? 1 : tiers.start)) });
  }
  async function log(value: number) {
    if (!state.data || !draft || !(value >= 1 && value <= 1440)) return;
    const first = total === 0;
    const saved = await state.mutate('log', { id: draft.id, day: draft.day, unit: rule.unit ?? 'minutes', subject: task.id, minutes: value }, rule.target);
    if (saved) { setDraft(undefined); onLogged(task, value, first); }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void log(Number(draft?.amount));
  }
  // After the goal, the amounts lead to the end of the next round.
  const aim = nextAim(total, rule.target, rounds), suggested = next?.remaining ?? (rounds && level === 3 ? round.remaining : undefined);
  const quick = quickAmounts(total, aim, suggested, counted);
  // The way in stands alone: the chain and the week's count wait in the details, except a week already done.
  const badge = week ? (!plain || weekDone) && <span className="consistency">{t("{0} of {1} days this week", Math.min(week.done, week.times), week.times)}</span>
    : !plain && habit && insight.chain > (rule.rate > 0 ? 0 : 1) ? <ChainBadge insight={insight} started={total > 0} points={rule.rate > 0} /> : null;
  const where = cueText(rule);
  const busy = state.busy || !state.data;

  return <article className={`habit-card ${level === 3 ? 'met' : ''} ${habit ? '' : 'task-counter'}`} aria-label={task.title}>
    <div className="habit-top">
      <StepRing fill={entry ? 0 : (total - stepFrom) / Math.max(1, stepGoal - stepFrom)} done={finished}
        label={entry ? '' : total + '/' + stepGoal} title={entry ? t('Not started today') : t(counted ? '{0} / {1} counts' : '{0} / {1} min', total, stepGoal)} />
      <button type="button" className="habit-summary" aria-expanded={details} onClick={() => setDetails(!details)}>
        <span className="habit-title-row">
          <strong className="task-title">{task.title}</strong>
          {habit && !plain && <span className="step-pips" aria-hidden="true">{[0, 1, 2].map(index =>
            <i key={index} className={level > index || (cheer !== null && cheer > index) ? 'done' : level === index ? 'current' : ''} />)}</span>}
          {roundsDone > 0 && <span className="rounds" title={t("Each goal amount is one round and earns the goal bonus.")}>
            {t(roundsDone === 1 ? '{0} round done' : '{0} rounds done', roundsDone)}</span>}
          {badge}
        </span>
        {rule.identity && !plain && <span className="identity">{rule.identity}</span>}
        <AnimatePresence initial={false} mode="wait">
          <motion.span key={cheer ? 'cheer' + cheer : roundCheer ? 'round' + roundCheer : plain ? 'way-in' : 'step' + level}
            className={`step-line ${cheer || roundCheer ? 'cheer' : ''}`}
            initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.22 }}>
            {stepLine}</motion.span>
        </AnimatePresence>
        {roundPart > 0 && <span className="round-part">
          {t(counted ? 'Round {0}: {1} / {2} counts' : 'Round {0}: {1} / {2} min', roundsDone + 1, roundPart, tiers.goal)}</span>}
      </button>
      <button type="button" className="secondary-button" disabled={busy || !!draft}
        aria-label={t("Record {0}", task.title)} onClick={open}>{t("Record")}</button>
    </div>
    {step && <p className="step-habit"><button type="button" className="task-project" onClick={step.open} title={t("Open in Projects")}>{step.of.step}</button><span>{habitAmount(step.of)}</span></p>}
    {/* Quick amounts save at once; another amount saves with Enter, and Esc closes. */}
    {draft && <form className="log-panel" onSubmit={save}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); setDraft(undefined); } }}>
      <div className="chip-row" role="group" aria-label={t("Record {0}", task.title)}>
        {quick.map(value => <button key={value} type="button" className={`chip ${value === suggested ? 'selected' : ''}`}
          disabled={busy || draft.day !== state.data?.day} onClick={() => void log(value)}>+{amount(value)}</button>)}
      </div>
      <div className="log-fields">
        <label>{t("Other amount")} <input type="number" min="1" max="1440" step="1" value={draft.amount} required autoFocus
          onChange={event => setDraft({ ...draft, amount: event.target.value })} /></label>
        <div className="actions">
          <button type="button" className="secondary-button" onClick={() => setDraft(undefined)}>{t("Cancel")}</button>
          <button className="primary" disabled={busy || draft.day !== state.data?.day}>{t("Save")}</button>
        </div>
      </div>
      {draft.day !== state.data?.day && <p role="alert">{t("The date changed. Reopen this activity before saving.")}</p>}
    </form>}
    <AnimatePresence initial={false}>
      {details && <motion.div key="details" className="habit-details" initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1, transitionEnd: { height: 'auto' } }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: 0.24, ease: [0.32, 0.72, 0, 1] }}>
        {where && <p className="cue">{where}</p>}
        {rule.bundle && <p className="bundle">{t("Only while doing this:")} {rule.bundle}</p>}
        <p className="tier-line">{[habit ? t('Check in {0} · Maintain {1} · Goal {2}', amount(tiers.start), amount(tiers.maintain), amount(tiers.goal)) : '',
          points(rule.rate) + t(counted ? ' pt/count' : ' pt/min')].filter(Boolean).join(' · ')}<VoteCount votes={votes} /></p>
        {habit && <HabitTrack insight={insight} />}
        <div className="actions">
          {!total && !week && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => onRest(task)}>
            <MoonIcon />{t(habit ? 'Rest today' : 'Cancel')}</button>}
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => onEdit(task)}><PencilIcon />{t("Edit plan")}</button>
        </div>
      </motion.div>}
    </AnimatePresence>
  </article>;
}
