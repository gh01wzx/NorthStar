import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { placeOf, stepsOf } from '../../../src/shared/path.ts';
import { ownersFor, parentOf, partsOf } from '../../../src/shared/stages.ts';
import { isTicketBlocked } from '../../../src/shared/dependencies.ts';
import { TICKET_STATUS_LABELS } from '../../../src/shared/projects.ts';
import type { Milestone, ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { ArrowDownIcon, ArrowUpIcon, CheckIcon, CloseIcon, PencilIcon } from '../../today/components/Icons.tsx';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AddRow } from './ListEditor.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';

// The whole path, for the moments when the owner wants to see it: each stage with what it is made of inside
// it. The project page shows one stage.
export function MapWindow({ view, state, coding, onStep, onClose }: {
  view: ProjectView; state: ProjectController; coding: boolean; onStep(step: ProjectTicket): void; onClose(): void;
}) {
  const place = placeOf(view), projectId = view.selectedProjectId!;
  const [open, setOpen] = useState<string | null>(place.stage?.id ?? null);
  const [renaming, setRenaming] = useState<{ id: string; title: string; done: string; parent: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const loose = view.ideas.filter(idea => !view.milestones.some(stage => stage.id === idea.milestoneId));
  const ideaRow = (idea: typeof view.ideas[number]) => <li key={idea.id}><span>{idea.text}</span>
    <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Delete {0}", idea.text)} title={t("Delete")} onClick={() => void state.run(() => client.removeIdea(idea.id))}><CloseIcon /></button></li>;
  function stageBody(stage: Milestone) {
    const steps = stepsOf(view, stage.id), ideas = view.ideas.filter(idea => idea.milestoneId === stage.id), current = place.stage?.id === stage.id;
    if (renaming?.id === stage.id) return <form className="map-body step-form" onSubmit={event => {
      event.preventDefault();
      void state.run(() => client.editMilestone(stage.id, { title: renaming.title, description: renaming.done, parent: renaming.parent || null })).then(saved => { if (saved) setRenaming(null); });
    }}>
      <label className="field">{t("Name of the stage")}<input value={renaming.title} maxLength={300} required autoFocus disabled={state.busy} onChange={event => setRenaming({ ...renaming, title: event.target.value })} /></label>
      <label className="field">{t("Done when")}<input value={renaming.done} maxLength={2000} disabled={state.busy} onChange={event => setRenaming({ ...renaming, done: event.target.value })} /></label>
      {view.milestones.length > 1 && <label className="field">{t('Belongs to')}<select value={renaming.parent} disabled={state.busy} onChange={event => setRenaming({ ...renaming, parent: event.target.value })}>
        <option value="">{t('The project itself')}</option>{ownersFor(view.milestones, stage.id).map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>}
      <div className="actions"><button type="button" className="secondary-button" onClick={() => setRenaming(null)}>{t("Cancel")}</button><button className="primary" disabled={state.busy || !renaming.title.trim()}>{t("Save")}</button></div>
    </form>;
    return <div className="map-body">
      {stage.description && <p className="review-note">{t('Done when: {0}', stage.description)}</p>}
      {steps.length > 0 && <ul className="map-steps">{steps.map(step => <li key={step.id} data-done={step.status === 'done'}>
        <span className="map-mark" aria-hidden="true">{step.status === 'done' && <CheckIcon />}</span>
        <button type="button" className="map-step" onClick={() => onStep(step)}>{step.title}</button>
        <span className="map-state">{step.blockReason ? t('Waiting: {0}', step.blockReason) : coding && step.executionMode === 'codex' && step.status !== 'done' ? t(TICKET_STATUS_LABELS[step.status]) : ''}</span>
        {current && step.status !== 'done' && step.id !== place.now?.id && !isTicketBlocked(step, view.tickets, view.dependencies) && step.status !== 'review'
          && <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Do this first: {0}", step.title)} title={t("Do this first")} onClick={() => void state.run(() => client.doFirst(step.id))}><ArrowUpIcon /></button>}
      </li>)}</ul>}
      {ideas.length > 0 && <><p className="map-heading">{t("Ideas noted for it earlier")}</p><ul className="map-ideas">{ideas.map(ideaRow)}</ul></>}
      {!stage.finishedAt && steps.some(step => step.status !== 'done' && step.status !== 'review' && !view.planned?.[step.id] && !view.later?.includes(step.id))
        && <div className="actions"><button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.putIntoLater(stage.id), 'In Later. Give each one a day there.')}>{t('Put the stage into Personal')}</button></div>}
      {!stage.finishedAt && <AddRow label={t("Add a step")} busy={state.busy} onAdd={title => state.run(() => client.addTicket({ title, description: '', acceptanceCriteria: '', milestoneId: stage.id }), 'Step added.')} />}
      {!stage.finishedAt && <AddRow label={t('Add a stage that belongs to it')} busy={state.busy} onAdd={title => state.run(() => client.addMilestone(projectId, { title, description: '', parent: stage.id }), 'Stage added.')} />}
      {deleting === stage.id ? <div className="confirm-actions" role="group" aria-label={t("Delete {0}?", stage.title)}><span>{t("Delete this stage with its steps?")}</span>
        <button type="button" className="secondary-button" onClick={() => setDeleting(null)}>{t("Keep")}</button>
        <button type="button" className="danger-button" disabled={state.busy} onClick={() => void state.run(() => client.removeMilestone(stage.id), 'Stage deleted.').then(saved => { if (saved) setDeleting(null); })}>{t("Delete")}</button></div>
        : <div className="actions">
          <button type="button" className="secondary-button delete" disabled={state.busy} onClick={() => setDeleting(stage.id)}>{t("Delete")}</button>
          {stage.finishedAt ? <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.finishMilestone(stage.id, false))}>{t("Back to this stage")}</button>
            : <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.finishMilestone(stage.id, true))}>{t("Count it as finished")}</button>}
        </div>}
    </div>;
  }
  function stageRow(stage: Milestone): ReactNode {
    const steps = stepsOf(view, stage.id), done = steps.filter(step => step.status === 'done').length, index = view.milestones.indexOf(stage);
    const parts = partsOf(view.milestones, stage.id), beside = partsOf(view.milestones, parentOf(view.milestones, stage)?.id ?? null);
    return <li key={stage.id} data-state={stage.finishedAt ? 'done' : place.stage?.id === stage.id ? 'now' : 'later'}>
      <div className="map-row"><button type="button" className="map-stage" aria-expanded={open === stage.id} onClick={() => { setOpen(open === stage.id ? null : stage.id); setRenaming(null); setDeleting(null); }}>
        <span className="map-number" aria-hidden="true">{stage.finishedAt ? <CheckIcon /> : index + 1}</span><strong>{stage.title}</strong>
        {steps.length > 0 && <span className="count">{done + '/' + steps.length}</span>}</button>
        <button type="button" className="icon-button" disabled={state.busy || beside[0] === stage} aria-label={t("Move up {0}", stage.title)} title={t("Move up")} onClick={() => void state.run(() => client.moveMilestone(stage.id, -1))}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" disabled={state.busy || beside.at(-1) === stage} aria-label={t("Move down {0}", stage.title)} title={t("Move down")} onClick={() => void state.run(() => client.moveMilestone(stage.id, 1))}><ArrowDownIcon /></button>
        <button type="button" className="icon-button" disabled={state.busy} aria-label={t("Edit {0}", stage.title)} title={t("Edit")} onClick={() => { setOpen(stage.id); setDeleting(null); setRenaming({ id: stage.id, title: stage.title, done: stage.description, parent: parentOf(view.milestones, stage)?.id ?? '' }); }}><PencilIcon /></button></div>
      {renaming?.id === stage.id && stageBody(stage)}
      {parts.length > 0 && <ol className="map-list map-parts">{parts.map(stageRow)}</ol>}
      {open === stage.id && renaming?.id !== stage.id && stageBody(stage)}
    </li>;
  }
  return <ProjectDialog title={t("The whole path")} locked={state.busy} onClose={onClose}>
    {state.error && <p role="alert" className="error">{t(state.error)}</p>}
    <ol className="map-list">{partsOf(view.milestones, null).map(stageRow)}</ol>
    <AddRow label={t("Add a stage")} busy={state.busy} onAdd={title => state.run(() => client.addMilestone(projectId, { title, description: '' }), 'Stage added.')} />
    {loose.length > 0 && <><p className="map-heading">{t("Ideas without a stage")}</p><ul className="map-ideas">{loose.map(ideaRow)}</ul></>}
  </ProjectDialog>;
}
