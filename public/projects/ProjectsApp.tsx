import { t } from '../workspace/locale.ts';
import { useState } from 'react';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { Destination, WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';
import { ProjectHome } from './ProjectHome.tsx';
import { ProjectPage } from './ProjectPage.tsx';
import { projectClient, useProject } from './useProject.ts';

// `start` opens one project or step, as from a task in Personal.
export function ProjectsApp({ start, ...props }: WorkspaceProps & { start?: Destination | undefined }) {
  const [destination, setDestination] = useState<Destination | null>(start ?? null);
  const [creating, setCreating] = useState(false);
  const open = (projectId: string) => setDestination({ projectId });
  return <>
    {destination ? <OneProject key={destination.projectId} {...props} destination={destination} onProject={open} onHome={() => setDestination(null)} onNewProject={() => setCreating(true)} />
      : <ProjectHome {...props} onProject={open} onNewProject={() => setCreating(true)} />}
    {creating && <NewProject onClose={() => setCreating(false)} onMade={id => { setCreating(false); open(id); }} />}
  </>;
}

function OneProject({ destination, onWorkspaceChange, onProject, onHome, onNewProject }: WorkspaceProps & {
  destination: Destination; onProject(id: string): void; onHome(): void; onNewProject(): void;
}) {
  const state = useProject(destination.projectId);
  const [locked, setLocked] = useState(false);
  const busy = state.busy || locked;
  return <WorkspaceShell workspace="projects" busy={busy} onWorkspaceChange={onWorkspaceChange} navigation={
    <ProjectNavigation projects={state.view?.projects ?? []} selectedId={destination.projectId} busy={busy} onOverview={onHome} onProject={onProject} onNewProject={onNewProject} />
  }>
    {state.view?.selectedProjectId === destination.projectId
      ? <ProjectPage view={state.view} state={state} initialStep={destination.ticketId} onToday={() => onWorkspaceChange('personal')} onHome={onHome} onLock={setLocked} />
      : <main className="project-main">{state.error ? <div className="error" role="alert">{t(state.error)}<button onClick={() => void state.refresh()}>{t("Retry")}</button></div>
        : <p className="feedback" role="status">{t("Loading projects.")}</p>}</main>}
  </WorkspaceShell>;
}

function NewProject({ onClose, onMade }: { onClose(): void; onMade(id: string): void }) {
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <ProjectDialog title={t("New project")} locked={busy} onClose={onClose}>
    <form className="step-form" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { onMade((await projectClient.addProject({ title, description: goal })).selectedProjectId!); }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); setBusy(false); }
    }}>
      <label className="field">{t("What do you want to get done?")}<input value={title} maxLength={300} required autoFocus disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
      <label className="field">{t("What does it look like when it is done? (optional)")}<textarea rows={2} value={goal} maxLength={2000} disabled={busy} placeholder={t("One line you can picture")} onChange={event => setGoal(event.target.value)} /></label>
      {error && <p role="alert" className="error">{t(error)}</p>}
      <div className="care-actions"><button className="primary" disabled={busy || !title.trim()}>{t("Start")}</button></div>
    </form>
  </ProjectDialog>;
}
