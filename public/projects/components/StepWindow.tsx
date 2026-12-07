import { remoteWorkspace } from '../../workspace/device-connection.ts';
import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { ticketEditBase, TICKET_STATUSES, TICKET_STATUS_LABELS } from '../../../src/shared/projects.ts';
import type { GitHubRepository } from '../../../src/shared/github.ts';
import type { ExecutionMode, ProjectTicket, ProjectView, TicketEdit, TicketStatus } from '../../../src/shared/projects.ts';
import { isTicketBlocked } from '../../../src/shared/dependencies.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { CodingNotice } from './CodingNotice.tsx';
import { LinkedWorkPanel } from './LinkedWorkPanel.tsx';
import { Prerequisites } from './Prerequisites.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { PublicationPanel } from './PublicationPanel.tsx';
import { WorkPanel } from './WorkPanel.tsx';

const SIZES = [5, 15, 30, 60];

// Everything about one step. Code and GitHub show only for a code step of a project about code.
export function StepWindow({ view, step, state, coding, repository, onDone, onVisit, onClose }: {
  view: ProjectView; step: ProjectTicket; state: ProjectController; coding: boolean; repository: GitHubRepository | null;
  onDone(save: () => Promise<ProjectView>): Promise<boolean>; onVisit(step: ProjectTicket): void; onClose(): void;
}) {
  const habit = view.habits?.[step.id];
  const [previous] = useState(() => ticketEditBase(step, habit));
  const [title, setTitle] = useState(step.title);
  const [first, setFirst] = useState(step.firstStep);
  const [done, setDone] = useState(step.acceptanceCriteria);
  const [minutes, setMinutes] = useState(step.minutes ? String(step.minutes) : '');
  const [note, setNote] = useState(step.description);
  const [reason, setReason] = useState(step.blockReason);
  const [mode, setMode] = useState<ExecutionMode>(step.executionMode);
  const [habitId, setHabitId] = useState(habit?.id ?? '');
  const [target, setTarget] = useState(habit?.target ? String(habit.target) : '');
  const [deleting, setDeleting] = useState(false);
  const [locked, setLocked] = useState(false);
  const [editingLinks, setEditingLinks] = useState(false);
  const [leaving, setLeaving] = useState<{ step?: ProjectTicket }>();
  const published = !!step.coding?.issueNumber, cut = !!view.parts[step.id], code = coding && step.executionMode === 'codex';
  const choices = [...(view.habitChoices ?? []), ...(habit && !view.habitChoices?.some(item => item.id === habit.id) ? [habit] : [])];
  const chosen = choices.find(item => item.id === habitId);
  const size = Number(minutes) >= 1 && Number(minutes) <= 600 ? Math.round(Number(minutes)) : null;
  const text = title.trim() !== previous.title || first.trim() !== previous.firstStep || done !== previous.acceptanceCriteria || size !== previous.minutes || note !== previous.description || mode !== previous.executionMode;
  const goal = Number(target) >= 1 ? Math.round(Number(target)) : null;
  const edits: TicketEdit = { previous,
    ...(text && !published ? { details: { title, description: note, acceptanceCriteria: done, firstStep: first, minutes: size, ...(coding ? { executionMode: mode } : {}) } } : {}),
    ...(reason.trim() !== previous.reason ? { blocker: { reason } } : {}),
    ...(habitId !== (previous.habitId ?? '') || habitId && goal !== previous.target ? { habit: { habitId: habitId || null, target: habitId ? goal : null } } : {}),
  };
  const dirty = !!(edits.details || edits.blocker || edits.habit);
  async function save(status?: TicketStatus, next?: ProjectTicket) {
    if (!status && !dirty) { onClose(); return; }
    const work = () => client.saveStep(step.id, { ...edits, ...(status ? { status } : {}) });
    const saved = status === 'done' ? await onDone(work) : await state.run(work, 'Saved.');
    if (saved) next ? onVisit(next) : onClose();
  }
  return <ProjectDialog title={t("Step")} locked={state.busy || locked || editingLinks} onClose={() => dirty ? setLeaving({}) : onClose()}>
    <form className="step-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="field">{t("What to do")}<input value={title} maxLength={300} required disabled={state.busy || published} onChange={event => setTitle(event.target.value)} /></label>
      <label className="field">{t("The very first move")}<input value={first} maxLength={500} disabled={state.busy || published} placeholder={t("So small that it needs no courage")} onChange={event => setFirst(event.target.value)} /></label>
      <label className="field">{t("Done when")}<textarea rows={2} value={done} maxLength={2000} disabled={state.busy || published} placeholder={t("What you can see when it is finished")} onChange={event => setDone(event.target.value)} /></label>
      <div className="field">{t("About how long")}
        <div className="chip-row">{SIZES.map(value => <button key={value} type="button" className={'chip ' + (size === value ? 'selected' : '')} aria-pressed={size === value} disabled={state.busy || published}
          onClick={() => setMinutes(size === value ? '' : String(value))}>{t("{0} min", value)}</button>)}
          <input type="number" min={1} max={600} value={minutes} aria-label={t("Minutes")} disabled={state.busy || published} onChange={event => setMinutes(event.target.value)} /></div></div>
      {choices.length > 0 && !cut && <div className="field-pair step-pair">
        <label className="field">{t("Carried by a habit")}<select value={habitId} disabled={state.busy} onChange={event => setHabitId(event.target.value)}>
          <option value="">{t("None")}</option>{choices.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        {chosen && <label className="field">{t(chosen.unit === 'count' ? "How many in all (optional)" : "How many minutes in all (optional)")}
          <input type="number" min={1} max={100000} value={target} disabled={state.busy} onChange={event => setTarget(event.target.value)} /></label>}
      </div>}
      {chosen && <p className="group-note">{t("What you log for this habit from now on counts here too. You still decide when the step is done.")}</p>}
      <label className="field">{t("Waiting for something?")}<input value={reason} maxLength={1000} disabled={state.busy} placeholder={t("Then the next step comes forward")} onChange={event => setReason(event.target.value)} /></label>
      <label className="field">{t("Notes")}<textarea rows={2} value={note} maxLength={2000} disabled={state.busy || published} onChange={event => setNote(event.target.value)} /></label>
      {coding && !cut && <label className="field">{t("Work type")}<select value={mode} disabled={state.busy || published || step.status !== 'backlog'} onChange={event => setMode(event.target.value as ExecutionMode)}>
        <option value="manual">{t("Anything")}</option><option value="codex">{t("Code")}</option></select></label>}
      {state.error && <p role="alert" className="error">{t(state.error)}</p>}
      {leaving && <div className="confirm-actions" role="group" aria-label={t('Unsaved step edits')}>
        <span>{t('This step has unsaved edits.')}</span>
        <button type="button" className="secondary-button" onClick={() => setLeaving(undefined)}>{t('Keep editing')}</button>
        {leaving.step && <button type="button" className="secondary-button" onClick={() => void save(undefined, leaving.step)}>{t('Save')}</button>}
        <button type="button" className="danger-button" onClick={() => leaving.step ? onVisit(leaving.step) : onClose()}>{t('Discard edits')}</button>
      </div>}
      <div className="actions">
        {!published && (deleting ? <span className="confirm-actions" role="group" aria-label={t("Delete {0}?", step.title)}>
          <button type="button" className="secondary-button" onClick={() => setDeleting(false)}>{t("Keep")}</button>
          <button type="button" className="danger-button" disabled={state.busy} onClick={() => void state.run(() => client.removeTicket(step.id), 'Step deleted.').then(saved => { if (saved) onClose(); })}>{t("Delete")}</button>
        </span> : <button type="button" className="secondary-button delete" disabled={state.busy} onClick={() => setDeleting(true)}>{t("Delete")}</button>)}
        {!cut && !published && (step.status === 'done'
          ? <button type="button" className="secondary-button" disabled={state.busy || !title.trim()} onClick={() => void save('backlog')}>{t("Open it again")}</button>
          : <button type="button" className="secondary-button" disabled={state.busy || !title.trim()} onClick={() => void save('done')}>{t("Done")}</button>)}
        <button className="primary" disabled={state.busy || !title.trim()}>{t("Save")}</button>
      </div>
    </form>
    {code && <section className="step-code" aria-label={t("Code")}>
      <CodingNotice ticket={step} />
      {!remoteWorkspace() && step.status !== 'done' && !isTicketBlocked(step, view.tickets, view.dependencies) && <WorkPanel view={view} ticket={step} repository={repository} disabled={state.busy || locked} onChanged={() => void state.refresh()} />}
      <div className="ticket-status-buttons" role="group" aria-label={t("Status")}>
        {TICKET_STATUSES.map(status => <button type="button" key={status} aria-pressed={step.status === status} disabled={state.busy || step.status === status}
          onClick={() => void save(status)}>{t(TICKET_STATUS_LABELS[status])}</button>)}
      </div>
      {!remoteWorkspace() && (!published && repository || locked) && step.status !== 'done' && <PublicationPanel projectId={step.projectId} ticketId={step.id} disabled={state.busy} onOpenChange={setLocked} onChanged={() => void state.refresh()} />}
      {!remoteWorkspace() && published && <LinkedWorkPanel ticketId={step.id} disabled={state.busy || editingLinks} onLock={setLocked} onChanged={() => void state.refresh()} />}
      <Prerequisites ticket={step} view={view} busy={state.busy || published} onEditingChange={setEditingLinks} onVisit={item => dirty ? setLeaving({ step: item }) : onVisit(item)}
        onSave={(id, ids) => state.run(() => client.setPrerequisites(id, ids), 'Prerequisites saved.')} />
    </section>}
  </ProjectDialog>;
}
