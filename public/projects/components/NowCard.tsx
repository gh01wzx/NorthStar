import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { STEP_MINUTES } from '../../../src/shared/path.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { PencilIcon } from '../../today/components/Icons.tsx';
import { habitAmount } from '../../today/view-options.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { TicketTodayButton } from './TicketTodayButton.tsx';

// Two lines that make a step concrete, written where it is done.
function StepDetails({ step, state }: { step: ProjectTicket; state: ProjectController }) {
  const [first, setFirst] = useState('');
  const [done, setDone] = useState('');
  return <form className="step-details" aria-label={t("Make it concrete")} onSubmit={event => {
    event.preventDefault();
    if (first.trim() || done.trim()) void state.run(() => client.editTicket(step.id, { title: step.title, description: step.description, acceptanceCriteria: done.trim(), firstStep: first.trim(), minutes: step.minutes }), 'Saved.');
  }}>
    <label><span>{t("Start with")}</span><input maxLength={500} value={first} disabled={state.busy} placeholder={t("The first move of the hand: open the page and search")} onChange={event => setFirst(event.target.value)} /></label>
    <label><span>{t("Done when")}</span><input maxLength={2000} value={done} disabled={state.busy} placeholder={t("What you can see then: five titles in the note")} onChange={event => setDone(event.target.value)} /></label>
    {(first.trim() || done.trim()) && <div className="actions"><button className="secondary-button" disabled={state.busy}>{t("Save")}</button></div>}
  </form>;
}

// The one step in front: what to do, how to begin, how to see that it is done.
export function NowCard({ step, next, view, state, coding, onDone, onCut, onEdit, onToday }: {
  step: ProjectTicket; next: ProjectTicket | null; view: ProjectView; state: ProjectController; coding: boolean;
  onDone(): void; onCut(): void; onEdit(): void; onToday(): void;
}) {
  const habit = view.habits?.[step.id];
  const published = !!step.coding?.issueNumber, code = coding && step.executionMode === 'codex';
  return <AnimatePresence mode="wait" initial={false}>
    <motion.article key={step.id} className="now-step glass" aria-label={t("The step in front of you")}
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.22 }}>
      <div className="card-top">
        <p className="now-heading">{t("Only this one now")}</p>
        <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Edit {0}", step.title)} title={t("Edit")} onClick={onEdit}><PencilIcon /></button>
      </div>
      <h2>{step.title}</h2>
      {(step.firstStep || step.acceptanceCriteria || step.minutes) ? <dl className="now-facts">
        {step.firstStep && <div><dt>{t("Start with")}</dt><dd>{step.firstStep}</dd></div>}
        {step.acceptanceCriteria && <div><dt>{t("Done when")}</dt><dd>{step.acceptanceCriteria}</dd></div>}
        {step.minutes && <div><dt>{t("About")}</dt><dd>{t("{0} min", step.minutes)}</dd></div>}
      </dl> : !published && <StepDetails step={step} state={state} />}
      {!!step.minutes && step.minutes > STEP_MINUTES && <p className="review-note">{t("More than {0} minutes. A smaller piece is easier to begin.", STEP_MINUTES)}</p>}
      {habit && <p className="step-habit"><button type="button" className="task-project" onClick={onToday} title={t("Open Today")}>{habit.title}</button>
        <span>{habitAmount(habit)}</span>
        {habit.target !== null && <i aria-hidden="true"><b style={{ width: Math.min(100, habit.amount / habit.target * 100) + '%' }} /></i>}</p>}
      {published && <p className="review-note">{t("On GitHub. It is done when its pull request merges.")}</p>}
      <div className="actions">
        {next && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.moveTicket(step.id, 'last'))}>{t("Another one first")}</button>}
        {!published && <button type="button" className="secondary-button" disabled={state.busy} onClick={onCut}>{t("Still too big")}</button>}
        <TicketTodayButton step={step} view={view} state={state} />
        {code && <button type="button" className="secondary-button" disabled={state.busy} onClick={onEdit}>{t("Let AI do it")}</button>}
        {!published && <button type="button" className="primary" disabled={state.busy} onClick={onDone}>{t("Done")}</button>}
      </div>
    </motion.article>
  </AnimatePresence>;
}
