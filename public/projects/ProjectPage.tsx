import { t } from '../workspace/locale.ts';
import { useContext, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { createGitHubClient } from '../../src/client/github.ts';
import { defaultInterface } from '../../src/shared/interface.ts';
import type { GitHubRepository } from '../../src/shared/github.ts';
import { placeOf } from '../../src/shared/path.ts';
import type { ProjectTicket, ProjectView } from '../../src/shared/projects.ts';
import { InterfaceContext } from '../workspace/interface-context.ts';
import { CutPanel } from './components/CutPanel.tsx';
import { IdeaWindow } from './components/IdeaWindow.tsx';
import { AddLine, MapWindow } from './components/MapWindow.tsx';
import { NowCard } from './components/NowCard.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { ProjectSettingsWindow } from './components/ProjectSettingsWindow.tsx';
import { StepWindow } from './components/StepWindow.tsx';
import { projectClient as client } from './useProject.ts';
import type { ProjectController } from './useProject.ts';
import type { Cut } from './note-text.ts';

type Open = { window: 'settings' | 'map' | 'idea' | 'add' } | { window: 'step' | 'cut'; id: string } | null;

// One project: the stage being worked on, and one small step in front. Everything else is a click away.
export function ProjectPage({ view, state, initialStep, onToday, onHome, onLock }: {
  view: ProjectView; state: ProjectController; initialStep: string | undefined; onToday(): void; onHome(): void; onLock(locked: boolean): void;
}) {
  const project = view.projects.find(item => item.id === view.selectedProjectId)!;
  const settings = useContext(InterfaceContext)?.settings ?? defaultInterface;
  const [wanted, setOpen] = useState<Open>(initialStep ? { window: 'step', id: initialStep } : null);
  const [repository, setRepository] = useState<GitHubRepository | null>(null);
  // The step finished last, so one click takes it back.
  const [undo, setUndo] = useState<ProjectTicket | null>(null);
  const place = placeOf(view), { stage, steps, now, next } = place;
  // A step deleted meanwhile has no window.
  const step = wanted && 'id' in wanted ? view.tickets.find(item => item.id === wanted.id) : undefined;
  const open = wanted && 'id' in wanted && !step ? null : wanted;
  useEffect(() => { onLock(open !== null); return () => onLock(false); }, [open !== null]);
  useEffect(() => {
    if (!project.coding) { setRepository(null); return; }
    let active = true;
    void createGitHubClient().read(project.id).then(value => { if (active) setRepository(value.repository); }, () => {});
    return () => { active = false; };
  }, [project.id, project.coding]);
  // What was saved in a window is said after it closed.
  const close = () => { state.clearError(); setOpen(null); };
  const show = (next: Open) => { state.clear(); setOpen(next); };
  const applied = (message: string) => (next: ProjectView) => { setOpen(null); void state.run(async () => next, message); };
  async function finish(ticket: ProjectTicket) {
    const saved = await state.run(() => client.setStatus(ticket.id, 'done'), 'One step further.');
    if (saved) setUndo(ticket);
    return saved;
  }
  const cutOf = (kind: Cut['kind'], id: string, ticket: ProjectTicket | null = null): Cut => ({ kind, id, stage: kind === 'project' ? null : stage, ticket });
  const addSteps = <AddLine label={t("Add a step and press Enter")} busy={state.busy} onAdd={title => state.run(() => client.addTicket({ title, description: '', acceptanceCriteria: '', milestoneId: stage!.id }), 'Step added.')} />;
  const ideas = view.ideas.filter(idea => stage && idea.milestoneId === stage.id);
  const after = view.milestones.slice(place.number).find(item => !item.finishedAt);
  return <MotionConfig reducedMotion={settings.reducedMotion ? 'always' : 'user'}><main className="project-main">
    <header className="page-header project-header">
      <div><h1>{project.title}</h1>{project.description && <p className="project-goal">{t('Goal: {0}', project.description)}</p>}</div>
      <div className="header-actions">
        {view.milestones.length > 0 && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'map' })}>{t("The whole path")}</button>}
        <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'settings' })}>{t("Settings")}</button>
      </div>
    </header>
    {state.error && !open && <div className="error" role="alert">{t(state.error)}<button disabled={state.busy} onClick={() => void state.refresh()}>{t("Retry")}</button></div>}
    {stage && <section className="stage-bar" aria-label={t("The stage you are in")}>
      <p><strong>{t("Stage {0} · {1}", place.number, stage.title)}</strong>{steps.length > 0 && <span>{place.done} / {steps.length}</span>}</p>
      {steps.length > 0 && <div className="stage-dots" aria-hidden="true">{steps.map(item => <i key={item.id} data-done={item.status === 'done'} />)}</div>}
    </section>}
    <div className="feedback-row">
      <p className="feedback" role="status" aria-live="polite">{!open && t(state.message)}</p>
      {undo && !open && state.message === 'One step further.' && <button type="button" className="text-button" disabled={state.busy} aria-label={t("Undo {0}", undo.title)}
        onClick={() => void state.run(() => client.setStatus(undo.id, 'backlog')).then(() => setUndo(null))}>{t("Undo")}</button>}
    </div>
    {!view.milestones.length ? <section className="start-card glass">
        <h2>{t("First the big picture: which stages lead from today to the finish?")}</h2>
        <CutPanel view={view} cut={cutOf('project', project.id)} onApplied={applied('Stages added.')}>
          <div><button type="button" className="text-button" disabled={state.busy} onClick={() => void state.run(() => client.addMilestone(project.id, { title: t('Step by step'), description: '' }))}>{t("It is small. Go straight to the steps.")}</button></div>
        </CutPanel>
      </section>
      : !stage ? <section className="start-card glass"><h2>{t("This project is done.")}</h2>
        <p className="review-note">{t("{0} stages, {1} steps.", view.milestones.length, view.tickets.filter(ticket => !view.parts[ticket.id]).length)}</p>
        <div className="care-actions"><button type="button" className="secondary-button" onClick={() => show({ window: 'map' })}>{t("The whole path")}</button></div></section>
      : !steps.length ? <section className="start-card glass">
        <h2>{t("Now only this stage: which small steps can you start with?")}</h2>
        {stage.description && <p className="review-note">{t('Done when: {0}', stage.description)}</p>}
        <CutPanel view={view} cut={cutOf('stage', stage.id)} onApplied={applied('Steps added.')} />
      </section>
      : now ? <NowCard step={now} next={next} view={view} state={state} coding={project.coding} onDone={() => void finish(now)}
        onCut={() => show({ window: 'cut', id: now.id })} onEdit={() => show({ window: 'step', id: now.id })} onToday={onToday} />
      : place.waiting.length ? <section className="start-card glass"><h2>{t("Everything left here is waiting.")}</h2>
        <ul className="waiting-list">{place.waiting.map(item => <li key={item.id}><button type="button" className="text-button" onClick={() => show({ window: 'step', id: item.id })}>{item.title}</button>
          <span>{item.blockReason || t(item.status === 'review' ? 'In review' : 'Waiting for another step')}</span></li>)}</ul>{addSteps}</section>
      : <section className="start-card glass passed"><h2>{t("Stage {0} is done.", place.number)}</h2>
        <p className="review-note">{t("You took {0} steps.", steps.length)}{stage.description ? ' ' + t('Done when: {0}', stage.description) : ''}</p>
        <div className="care-actions"><button type="button" className="primary" disabled={state.busy} onClick={() => void state.run(() => client.finishMilestone(stage.id, true))}>{after ? t("On to: {0}", after.title) : t("Finish the project")}</button>
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'add' })}>{t("One more step here")}</button></div></section>}
    {now && next && <p className="next-line">{t("Next: {0}", next.title)}</p>}
    {now && place.waiting.length > 0 && <p className="next-line">{t(place.waiting.length === 1 ? "{0} step is waiting." : "{0} steps are waiting.", place.waiting.length)}</p>}
    {ideas.length > 0 && <section className="stage-ideas" aria-label={t("Ideas noted for it earlier")}><p>{t("Ideas noted for it earlier")}</p>
      <ul>{ideas.map(idea => <li key={idea.id}><span>{idea.text}</span>
        <button type="button" className="text-button" disabled={state.busy} onClick={() => void state.run(() => client.useIdea(idea.id), 'Step added.')}>{t("Make it a step")}</button>
        <button type="button" className="text-button" disabled={state.busy} onClick={() => void state.run(() => client.removeIdea(idea.id))}>{t("Delete")}</button></li>)}</ul></section>}
    {stage && steps.length > 0 && <div className="project-foot">
      {now && <button type="button" className="text-button" disabled={state.busy} onClick={() => show({ window: 'add' })}>{t("Add steps")}</button>}
      <button type="button" className="text-button" disabled={state.busy} onClick={() => show({ window: 'idea' })}>{t("Note an idea for later")}</button>
    </div>}

    {open?.window === 'settings' && <ProjectSettingsWindow project={project} state={state} onRepository={setRepository} onDeleted={onHome} onClose={close} />}
    {open?.window === 'map' && <MapWindow view={view} state={state} coding={project.coding} onStep={item => show({ window: 'step', id: item.id })} onClose={close} />}
    {open?.window === 'idea' && <IdeaWindow view={view} state={state} onClose={close} />}
    {open?.window === 'add' && stage && <ProjectDialog title={t("Add steps")} locked={state.busy} onClose={close}><CutPanel view={view} cut={cutOf('stage', stage.id)} onApplied={applied('Steps added.')} /></ProjectDialog>}
    {open?.window === 'cut' && step && <ProjectDialog title={t("Make it smaller: {0}", step.title)} locked={state.busy} onClose={close}>
      <CutPanel view={view} cut={cutOf('ticket', step.id, step)} onApplied={applied('Cut. It is done with its last part.')} /></ProjectDialog>}
    {open?.window === 'step' && step && <StepWindow key={step.id} view={view} step={step} state={state} coding={project.coding} repository={repository} onDone={() => finish(step)} onVisit={item => show({ window: 'step', id: item.id })} onClose={close} />}
  </main></MotionConfig>;
}
