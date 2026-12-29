import { t } from '../workspace/locale.ts';
import { Loading } from '../workspace/Loading.tsx';
import { useLayoutEffect, useState } from 'react';
import { turnPage } from '../workspace/turn-page.ts';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { Destination, WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { DialogPlace } from '../today/components/ModalSheet.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';
import { ProjectHome } from './ProjectHome.tsx';
import { ProjectPage } from './ProjectPage.tsx';
import { SelfPages } from './SelfPages.tsx';
import type { SelfPage } from './SelfPages.tsx';
import { projectClient, useProject } from './useProject.ts';

// `start` opens one project or step, as from a task in Personal.
export function ProjectsApp({ start, ...props }: WorkspaceProps & { start?: Destination | undefined }) {
  const [destination, setDestination] = useState<Destination | null>(start ?? null);
  const [page, setPage] = useState<SelfPage | null>(null);
  const [creating, setCreating] = useState(false);
  // As in Personal, each page opens at its top.
  useLayoutEffect(() => { window.scrollTo(0, 0); }, [page, destination?.projectId]);
  const go = (page: SelfPage | null, destination: Destination | null) => turnPage(() => { setPage(page); setDestination(destination); });
  const open = (projectId: string) => go(null, { projectId }), home = () => go(null, null);
  const self = (page: SelfPage) => turnPage(() => setPage(page));
  return <>
    {page ? <SelfPages key={page} {...props} page={page} onHome={home} onPage={self} onProject={open} onNewProject={() => setCreating(true)} />
      : destination ? <OneProject key={destination.projectId} {...props} destination={destination} onProject={open} onHome={home} onPage={self} onNewProject={() => setCreating(true)} />
      : <ProjectHome {...props} onPage={self} onProject={open} onNewProject={() => setCreating(true)} />}
    <DialogPlace>{creating && <NewProject onClose={() => setCreating(false)} onMade={id => { setCreating(false); open(id); }} />}</DialogPlace>
  </>;
}

function OneProject({ destination, onWorkspaceChange, onProject, onHome, onPage, onNewProject }: WorkspaceProps & {
  destination: Destination; onProject(id: string): void; onHome(): void; onPage(page: SelfPage): void; onNewProject(): void;
}) {
  const state = useProject(destination.projectId);
  const [locked, setLocked] = useState(false);
  const busy = state.busy || locked;
  return <WorkspaceShell workspace="projects" busy={busy} saving={state.busy} onWorkspaceChange={onWorkspaceChange} navigation={
    <ProjectNavigation projects={state.view?.projects ?? (state.error ? [] : undefined)} selectedId={destination.projectId} busy={busy} onOverview={onHome} onPage={onPage} onProject={onProject} onNewProject={onNewProject} />
  }>
    {state.view?.selectedProjectId === destination.projectId
      ? <ProjectPage view={state.view} state={state} initialStep={destination.ticketId} onToday={() => onWorkspaceChange('personal')} onHome={onHome} onPersonas={() => onPage('personas')} onLock={setLocked} />
      : <main className="project-main">{state.error ? <div className="error" role="alert">{t(state.error)}<button onClick={() => void state.refresh()}>{t("Retry")}</button></div>
        : <Loading label={t("Loading projects.")} />}</main>}
  </WorkspaceShell>;
}

function NewProject({ onClose, onMade }: { onClose(): void; onMade(id: string): void }) {
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <div data-saving={busy || undefined}><ProjectDialog title={t("New project")} locked={busy} onClose={onClose}>
    <form className="step-form" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { onMade((await projectClient.addProject({ title, description: '' })).selectedProjectId!); }
      catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); setBusy(false); }
    }}>
      <label className="field">{t("What do you want to get done?")}<input value={title} maxLength={300} required autoFocus disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
      <p className="review-note">{t("Then a few questions, one at a time, so that you know what you want, and how it may fail, before you begin.")}</p>
      {error && <p role="alert" className="error">{t(error)}</p>}
      <div className="actions"><button className="primary" disabled={busy || !title.trim()}>{t("Think it through")}</button></div>
    </form>
  </ProjectDialog></div>;
}
