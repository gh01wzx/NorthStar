import { WorkspaceConflict } from '../../../src/client/request.ts';
import { remoteWorkspace } from '../../workspace/device-connection.ts';
import { NoteConflict } from '../../workspace/NoteConflict.tsx';
import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { STEP_MINUTES } from '../../../src/shared/path.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { CheckIcon, PencilIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { habitAmount } from '../../today/view-options.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { TicketTodayButton } from './TicketTodayButton.tsx';

// The steps of a stage as numbers: one click shows another one, the last adds some.
export function StepStrip({ steps, now, shown, busy, onPick, onAdd }: { steps: ProjectTicket[]; now: ProjectTicket | null; shown: ProjectTicket | null; busy: boolean; onPick(step: ProjectTicket): void; onAdd(): void }) {
  return <div className="step-strip" role="group" aria-label={t('Steps of this stage')}>
    {steps.map((step, index) => <button key={step.id} type="button" className="step-node" data-state={step.status === 'done' ? 'done' : step.id === now?.id ? 'now' : 'open'} data-prepared={!!(step.firstStep || step.acceptanceCriteria)} aria-pressed={step.id === shown?.id}
      aria-label={t('Step {0}: {1}', index + 1, step.title)} title={step.title} onClick={() => onPick(step)}>{step.status === 'done' ? <CheckIcon /> : index + 1}</button>)}
    <button type="button" className="step-node add" disabled={busy} aria-label={t('Add steps')} title={t('Add steps')} onClick={onAdd}><PlusIcon /></button>
  </div>;
}

// What makes a step concrete, and what came out of it. Each line saves itself when it is left, and Enter
// goes to the next one, so that a whole stage can be filled in without the mouse.
function Details({ step, view, state, typing, onNext }: { step: ProjectTicket; view: ProjectView; state: ProjectController; typing: boolean; onNext: (() => void) | null }) {
  const form = useRef<HTMLFormElement>(null);
  // Enter came here from the step before: the first empty line takes the cursor.
  useEffect(() => {
    if (!typing) return;
    const lines = [...form.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not(:disabled), textarea') ?? []];
    (lines.find(line => !line.value) ?? lines[0])?.focus({ preventScroll: true });
  }, []);
  const [first, setFirst] = useState(step.firstStep);
  const [done, setDone] = useState(step.acceptanceCriteria);
  const [result, setResult] = useState(step.result);
  const [latestResult, setLatestResult] = useState<string>();
  const resultBase = useRef(step.result), waitingResult = useRef<string | null>(null);
  const saved = useRef({ first: step.firstStep, done: step.acceptanceCriteria, result: step.result });
  // Changed elsewhere, in the window of the step or in Today: the lines follow.
  useEffect(() => {
    const now = { first: step.firstStep, done: step.acceptanceCriteria, result: step.result };
    const before = saved.current;
    if (now.first !== before.first) setFirst(value => value.trim() === before.first ? now.first : value);
    if (now.done !== before.done) setDone(value => value.trim() === before.done ? now.done : value);
    if (now.result !== before.result && result.trim() === resultBase.current && waitingResult.current === null) {
      setResult(now.result);
      resultBase.current = now.result;
    }
    saved.current = now;
  }, [step.firstStep, step.acceptanceCriteria, step.result]);
  const fixed = !!step.coding?.issueNumber || step.status === 'done', habit = view.habits?.[step.id];
  function saveText() {
    if (first.trim() === saved.current.first && done.trim() === saved.current.done) return;
    void state.keep(async () => {
      const next = await client.editTicket(step.id, { title: step.title, description: step.description, acceptanceCriteria: done.trim(), firstStep: first.trim(), minutes: step.minutes });
      saved.current = { ...saved.current, first: first.trim(), done: done.trim() };
      return next;
    });
  }
  // Like the two lines above it: a save that fails stays a draft, and Retry or the next action tries it again.
  function saveResult() {
    const text = result.trim();
    if (text === (waitingResult.current ?? resultBase.current) || latestResult !== undefined) return;
    waitingResult.current = text;
    void state.keep(async () => {
      const settled = () => { if (waitingResult.current === text) waitingResult.current = null; };
      try {
        const next = await client.setResult(step.id, text, resultBase.current);
        resultBase.current = text; settled();
        return next;
      } catch (failure) {
        if (!(failure instanceof WorkspaceConflict && typeof failure.current === 'string')) throw failure;
        // Written somewhere else meanwhile: the owner chooses, so nothing waits for another try.
        setLatestResult(failure.current); settled();
        return await client.read(step.projectId);
      }
    });
  }
  const choices = view.habitChoices ?? [];
  return <form ref={form} className="step-details" aria-label={t('About this step')} onSubmit={event => { event.preventDefault(); saveText(); saveResult(); onNext?.(); }} onKeyDown={event => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.shiftKey || !(event.target instanceof HTMLElement)) return;
    const fields = [...event.currentTarget.querySelectorAll<HTMLElement>('input, textarea')], at = fields.indexOf(event.target);
    if (at < 0 || event.target instanceof HTMLTextAreaElement && at === fields.length - 1 && result.trim()) return;
    event.preventDefault();
    if (fields[at + 1] && !(fields[at + 1] instanceof HTMLTextAreaElement)) fields[at + 1]!.focus(); else { event.target.blur(); onNext?.(); }
  }}>
    <label><span>{t('Start with')}</span><input maxLength={500} value={first} disabled={fixed} placeholder={t('The first move of the hand: open the page and search')} onChange={event => setFirst(event.target.value)} onBlur={saveText} /></label>
    <label><span>{t('Done when')}</span><input maxLength={2000} value={done} disabled={fixed} placeholder={t('What you can see then: five titles in the note')} onChange={event => setDone(event.target.value)} onBlur={saveText} /></label>
    <label><span>{t('Result')}</span><textarea rows={result.includes('\n') ? 3 : 1} maxLength={4000} value={result} placeholder={t('What came out of it goes here: text, a link, a number')} onChange={event => setResult(event.target.value)} onBlur={saveResult} /></label>
    {latestResult !== undefined && <NoteConflict latest={latestResult} onMerge={() => { resultBase.current = latestResult; setLatestResult(undefined); state.clearError(); }} />}
    {!fixed && choices.length > 0 && <label><span>{t('By a habit')}</span><select value={habit?.id ?? ''} onChange={event => void state.run(() => client.setHabit(step.id, event.target.value || null, event.target.value === habit?.id ? habit.target : null))}>
      <option value="">{t('None')}</option>{choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
  </form>;
}

// One step of the stage. The one in front is to be done; the others can be read and prepared.
export function StepCard({ step, number, current, view, state, coding, typing, onDone, onFirst, onCut, onEdit, onToday, onNext }: {
  step: ProjectTicket; number: number; current: boolean; view: ProjectView; state: ProjectController; coding: boolean; typing: boolean;
  onDone(): void; onFirst(): void; onCut(): void; onEdit(): void; onToday(): void; onNext: (() => void) | null;
}) {
  const habit = view.habits?.[step.id], done = step.status === 'done', solves = (view.book?.answers.lacks ?? []).filter(lack => lack.stepId === step.id).map(lack => lack.text);
  const published = !!step.coding?.issueNumber, code = coding && step.executionMode === 'codex' && !done;
  return <motion.article key={step.id} className="now-step glass" aria-label={current ? t("The step in front of you") : t('Step {0}', number)}
      initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.16 }}>
      <div className="card-top">
        <p className="now-heading">{current ? t("Only this one now") : done ? t('Step {0}, done', number) : t('Step {0}', number)}</p>
        <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Edit {0}", step.title)} title={t("Edit")} onClick={onEdit}><PencilIcon /></button>
      </div>
      <h2>{step.title}</h2>
      <Details key={step.id} step={step} view={view} state={state} typing={typing} onNext={onNext} />
      {!!step.minutes && step.minutes > STEP_MINUTES && !done && <p className="review-note">{t("More than {0} minutes. A smaller piece is easier to begin.", STEP_MINUTES)}</p>}
      {step.blockReason && !done && <p className="review-note">{t('Waiting: {0}', step.blockReason)}</p>}
      {solves.length > 0 && <p className="review-note">{t('It solves what is missing: {0}', solves.join(t(', ')))}</p>}
      {habit && <p className="step-habit"><button type="button" className="task-project" onClick={onToday} title={t("Open Today")}>{habit.title}</button>
        <span>{habitAmount(habit)}</span>
        {habit.target !== null && <i aria-hidden="true"><b style={{ width: Math.min(100, habit.amount / habit.target * 100) + '%' }} /></i>}</p>}
      {published && !done && <p className="review-note">{t("On GitHub. It is done when its pull request merges.")}</p>}
      {done ? !published && !view.parts[step.id] && <div className="actions"><button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.setStatus(step.id, 'backlog'))}>{t('Open it again')}</button></div>
        : <div className="actions">
          {!published && !remoteWorkspace() && <button type="button" className="secondary-button" disabled={state.busy} onClick={onCut}>{t("Still too big")}</button>}
          {current && <TicketTodayButton step={step} view={view} state={state} />}
          {code && !remoteWorkspace() && <button type="button" className="secondary-button" disabled={state.busy} onClick={onEdit}>{t("Let AI do it")}</button>}
          {!current && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.doFirst(step.id)).then(saved => { if (saved) onFirst(); })}>{t("Do this first")}</button>}
          {!published && <button type="button" className="primary" disabled={state.busy} onClick={onDone}>{t("Done")}</button>}
        </div>}
    </motion.article>;
}
