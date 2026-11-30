import { t } from '../workspace/locale.ts';
import { useEffect, useState } from 'react';
import { ProjectSettingsPanel } from './components/ProjectSettingsPanel.tsx';
import { GitHubConnection } from './components/GitHubConnection.tsx';
import { ActionCenter } from './ActionCenter.tsx';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { Destination, WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { useProjectsController } from './useProjectsController.ts';
import { EntityComposer } from './components/EntityComposer.tsx';
import { TicketComposer } from './components/TicketComposer.tsx';
import { ProjectTicketCard } from './components/ProjectTicketCard.tsx';
import type { GitHubRepository } from '../../src/shared/github.ts';
import { ProjectBoard } from './components/ProjectBoard.tsx';
import { SplitPanel } from './components/SplitPanel.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { DetailsEditor } from './components/DetailsEditor.tsx';
import type { EntityDraft, ProjectTicket } from '../../src/shared/projects.ts';
import type { EditKind } from './components/DetailsEditor.tsx';

// `start` opens one project or ticket, as from a task in Personal.
export function ProjectsApp({ start, ...props }: WorkspaceProps & { start?: Destination | undefined }) {
  const [destination, setDestination] = useState<{ projectId?: string; ticketId?: string } | null>(start ?? null);
  return destination ? <ProjectHierarchy {...props} initialProjectId={destination.projectId} initialTicketId={destination.ticketId} onBack={() => setDestination(null)} />
    : <ActionCenter {...props} onProject={projectId => setDestination({ projectId })}
        onTicket={(projectId, ticketId) => setDestination({ projectId, ticketId })} onNewProject={() => setDestination({})} />;
}
function ProjectHierarchy({ onWorkspaceChange, onBack, initialProjectId, initialTicketId }: WorkspaceProps & { onBack(): void; initialProjectId: string | undefined; initialTicketId: string | undefined }) {
  const state = useProjectsController(initialProjectId, initialTicketId);
  const [composing, setComposing] = useState<'project' | 'milestone' | 'ticket' | null>(initialProjectId === undefined ? 'project' : null);
  const [openTicketId, setOpenTicketId] = useState<string | null>(null);
  const [openingTicket, setOpeningTicket] = useState<string | null>(initialTicketId ?? null);
  const [editingPrerequisites, setEditingPrerequisites] = useState(false);
  const [layout, setLayout] = useState<'milestones' | 'board'>('milestones');
  const [splitting, setSplitting] = useState(false);
  const [deletion, setDeletion] = useState<{ id: string; title: string } | null>(null);
  const [deletionName, setDeletionName] = useState('');
  const [repository, setRepository] = useState<{ projectId: string; value: GitHubRepository | null } | null>(null);
  const { view, busy, milestoneId, error, message } = state;
  const locked = busy || splitting || editingPrerequisites || !!state.editing || openTicketId !== null || !!deletion
    || (composing !== null && view !== null);
  const project = view?.projects.find(item => item.id === view.selectedProjectId);
  const milestone = view?.milestones.find(item => item.id === milestoneId);
  const tickets = view?.tickets.filter(item => item.milestoneId === milestoneId) ?? [];
  useEffect(() => {
    if (!view || !openingTicket) return;
    if (view.tickets.some(ticket => ticket.id === openingTicket)) setOpenTicketId(openingTicket);
    setOpeningTicket(null);
  }, [view, openingTicket]);
  function editor(kind: EditKind, id: string, initial: EntityDraft, acceptanceCriteria = '') {
    const ticket = kind === 'ticket' ? view?.tickets.find(item => item.id === id) : undefined;
    return state.editing?.kind === kind && state.editing.id === id
      ? <DetailsEditor key={kind + id} kind={kind} initial={initial} acceptanceCriteria={acceptanceCriteria}
          {...(ticket ? { executionMode: ticket.executionMode, executionLocked: ticket.status !== 'backlog' || !!ticket.coding?.issueNumber } : {})}
          busy={busy} error={error} onSave={state.saveEdit} onCancel={state.cancelEdit} /> : null;
  }
  function closeComposer() { setComposing(null); state.clearError(); }
  function renderTicket(ticket: ProjectTicket) {
    return view && <ProjectTicketCard key={ticket.id} ticket={ticket} view={view}
      repository={repository?.projectId === ticket.projectId ? repository.value : null}
      context={layout === 'board' ? view.milestones.find(item => item.id === ticket.milestoneId)?.title : undefined}
      editingPrerequisites={editingPrerequisites} onEditingChange={setEditingPrerequisites}
      onPrerequisites={state.setPrerequisites} onBlocker={state.setBlocker} onVisit={item => {
        state.clearFeedback(); state.selectMilestone(item.milestoneId); setOpenTicketId(item.id);
      }} open={openTicketId === ticket.id}
      busy={busy || (!!state.editing && state.editing.id !== ticket.id) || !!composing || (openTicketId !== null && openTicketId !== ticket.id)}
      error={error} message={message} onStatus={state.setStatus}
      onOpen={() => { state.clearFeedback(); setOpenTicketId(ticket.id); }}
      onClose={() => { setOpenTicketId(null); state.clearFeedback(); }} onEdit={() => state.beginEdit('ticket', ticket.id)}
      onToday={next => state.adopt(next, 'In Today. Finishing it there finishes the ticket.')}
      onSplit={next => { setOpenTicketId(null); state.adopt(next, 'Tickets added. The split ticket waits for them.'); }}
      editor={editor('ticket', ticket.id, ticket, ticket.acceptanceCriteria)} onChanged={() => { void state.refresh(); }} />;
  }
  function openComposer(kind: 'project' | 'milestone' | 'ticket') { state.clearError(); setComposing(kind); }
  return (
    <WorkspaceShell workspace="projects" busy={locked} onWorkspaceChange={onWorkspaceChange} navigation={
      <ProjectNavigation projects={view?.projects ?? []} selectedId={project?.id} busy={locked}
        onOverview={onBack} onProject={id => { void state.selectProject(id); }}
        onNewProject={() => openComposer('project')} />
    }>
      <main className="project-main">
        <header className="page-header">
          <div>
            {project && <div className="breadcrumb">{t("Projects")}</div>}
            <h1>{project?.title ?? t('Projects')}</h1>
          </div>
        </header>
        {error && !state.editing && !openTicketId && !deletion && (!composing || !view) && <div className="error" role="alert">{t(error)}
          <button disabled={busy} onClick={() => void state.refresh()}>{t("Retry")}</button></div>}
        {!openTicketId && <p className="feedback" role="status" aria-live="polite">{t(message) || (!view && !error ? t('Loading projects.') : '')}</p>}
        {state.editing && state.editing.kind !== 'ticket' && <p className="editing-note">{t("Save or cancel your changes before switching views.")}</p>}
        {view && <>
          {deletion && <ProjectDialog title={t("Delete project")} locked={busy} onClose={() => { setDeletion(null); state.clearError(); }}>
            <p>{t("Delete")} <strong>{deletion.title}</strong> {t("and its local milestones, tickets, drafts and history? GitHub Issues, pull requests and worktree files are kept.")}</p>
            <form className="project-form" onSubmit={async event => {
              event.preventDefault();
              if (deletionName === deletion.title && await state.deleteProject(deletion.id, deletionName)) setDeletion(null);
            }}>
              <label htmlFor="delete-project-name">{t("Type the project name to confirm")}</label>
              <input id="delete-project-name" value={deletionName} onChange={event => setDeletionName(event.target.value)} disabled={busy} />
              {error && <p role="alert" className="error">{t(error)}</p>}
              <button className="secondary-button" disabled={busy || deletionName !== deletion.title}>{t("Delete project permanently")}</button>
            </form>
          </ProjectDialog>}
          {composing && <ProjectDialog title={t('New ') + t(composing)} locked={busy} onClose={closeComposer}>
            {composing === 'ticket' && milestone
              ? <TicketComposer milestoneId={milestone.id} busy={busy} error={error} onAdd={state.addTicket} onCancel={closeComposer} />
              : composing !== 'ticket' && <EntityComposer kind={composing} busy={busy} error={error}
                  onAdd={composing === 'project' ? state.addProject : state.addMilestone} onCancel={closeComposer} />}
          </ProjectDialog>}
          {project ? (
            <section className="project-detail" aria-label={t("Selected project")} aria-busy={busy}>
              <div className="detail-heading">
                <div className="project-tools">
                  <SplitPanel key={project.id} view={view} ticket={null} milestoneId={milestoneId} disabled={locked} onOpenChange={setSplitting}
                    onApplied={next => state.adopt(next, 'Tickets added.')} />
                  <button className="text-button" disabled={locked} onClick={() => state.beginEdit('project', project.id)}>{t("Edit project")}</button>
                  <button className="text-button" disabled={locked} onClick={() => {
                    state.clearFeedback(); setDeletionName(''); setDeletion({ id: project.id, title: project.title });
                  }}>{t("Delete project")}</button>
                  <button className="secondary-button" disabled={locked} onClick={() => openComposer('milestone')}>{t("New milestone")}</button>
                </div>
              </div>
              {editor('project', project.id, project)}
              {project.description && <p className="project-description">{project.description}</p>}
              {/* Sibling keys must differ. A shared key made React keep a stale copy of the settings panel. */}
              <ProjectSettingsPanel key={'settings-' + project.id} projectId={project.id} />
              <GitHubConnection key={'github-' + project.id} projectId={project.id}
                onRepository={value => setRepository(current => current?.projectId === project.id && JSON.stringify(current.value) === JSON.stringify(value)
                  ? current : { projectId: project.id, value })} />
              <div className="project-ticket-toolbar">
                <div className="project-layout-buttons" role="group" aria-label={t("Project layout")}>
                  <button type="button" aria-pressed={layout === 'milestones'} disabled={locked} onClick={() => setLayout('milestones')}>{t("Milestones")}</button>
                  <button type="button" aria-pressed={layout === 'board'} disabled={locked} onClick={() => setLayout('board')}>{t("Status board")}</button>
                </div>
                {milestone && <div className="milestone-picker">
                  <label htmlFor="selected-milestone">{t("Milestone")}</label>
                  <select id="selected-milestone" value={milestoneId} disabled={locked}
                    onChange={event => state.selectMilestone(event.target.value)}>
                    {view.milestones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                  </select>
                  <button className="primary" disabled={locked} onClick={() => openComposer('ticket')}>{t("New ticket")}</button>
                </div>}
              </div>
              {layout === 'board' ? <ProjectBoard view={view} renderTicket={renderTicket} /> : milestone ? (
                <>
                  <button className="text-button" disabled={locked} onClick={() => state.beginEdit('milestone', milestone.id)}>{t("Edit milestone")}</button>
                  {editor('milestone', milestone.id, milestone)}
                  {milestone.description && <p className="project-description">{milestone.description}</p>}
                  <div className="section-heading ticket-list-heading">
                    <h2>{t("Tickets")}<span>{tickets.length}</span></h2>
                  </div>
                  {tickets.length > 0 ? (
                    <ul className="task-list project-ticket-list">
                      {tickets.map(renderTicket)}
                    </ul>
                  ) : <p className="project-empty">{t("No tickets yet. Use New ticket to add the first step.")}</p>}
                </>
              ) : <p className="project-empty">{t("Split this project into small tickets with your AI app, or use New milestone to do it by hand.")}</p>}
            </section>
          ) : <div className="empty"><h3>{t("Your first project starts here")}</h3><p>{t("Use New project in the sidebar to organize your work.")}</p></div>}
        </>}
      </main>
    </WorkspaceShell>
  );
}
