import { deviceRefresh, remoteWorkspace } from '../workspace/device-connection.ts';
import { t } from '../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { createActionClient } from '../../src/client/actions.ts';
import { endOf } from '../../src/shared/book.ts';
import { placeOf } from '../../src/shared/path.ts';
import type { ProjectView } from '../../src/shared/projects.ts';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { ChevronIcon } from '../today/components/Icons.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';
import type { SelfPage } from './SelfPages.tsx';

const client = createActionClient();

// Every project on one page, each with the one step in front.
export function ProjectHome({ onWorkspaceChange, onPage, onProject, onNewProject }: WorkspaceProps & { onPage(page: SelfPage): void; onProject(id: string): void; onNewProject(): void }) {
  const [views, setViews] = useState<ProjectView[] | null>(null);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);
  const mounted = useRef(true);
  const loading = useRef(false);
  async function refresh() {
    if (loading.current) return;
    loading.current = true;
    try {
      const next = await client.read();
      if (mounted.current) { setViews(next); setError(''); }
      // Asks GitHub about the pull requests of steps there. Without a connection nothing changes.
      if (remoteWorkspace() || !next.some(view => view.tickets.some(ticket => ticket.status !== 'done' && ticket.coding?.issueNumber))) return;
      const checked = await client.check().catch(() => null);
      if (mounted.current && checked) setViews(checked);
    } catch { if (mounted.current) setError('Could not load projects.'); }
    finally { loading.current = false; }
  }
  useEffect(() => {
    mounted.current = true;
    const visible = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(visible, 30_000);
    void refresh();
    window.addEventListener('focus', visible);
    window.addEventListener(deviceRefresh, visible);
    return () => { mounted.current = false; clearInterval(timer); window.removeEventListener('focus', visible); window.removeEventListener(deviceRefresh, visible); };
  }, []);
  const rows = (views ?? []).map(view => ({ view, project: view.projects[0]!, place: placeOf(view), end: endOf(view) }));
  const archived = rows.filter(row => row.project.archivedAt), kept = rows.filter(row => !row.project.archivedAt);
  const done = kept.filter(row => row.end === 'closed'), open = kept.filter(row => row.end !== 'closed');
  const [shelf, setShelf] = useState(false);
  const line = ({ view, place, end }: typeof rows[number]) => end === 'review' ? t('Time to look back.') : place.now ? place.now.title : !place.stage ? t(view.book?.lockedAt ? 'Which way leads there?' : 'Think it through first.') : !place.steps.length ? t('Which small steps do you begin with?')
    : place.waiting.length ? t('Everything left here is waiting.') : t('Is it there now: {0}?', place.stage.title);
  return <WorkspaceShell workspace="projects" busy={false} onWorkspaceChange={onWorkspaceChange}
    navigation={<ProjectNavigation projects={kept.map(row => row.project)} page="overview" busy={false} onOverview={() => {}} onPage={onPage} onProject={onProject} onNewProject={onNewProject} />}>
    <main className="project-main">
      <header className="page-header"><h1>{t("All projects")}</h1>
        <div className="header-actions"><button type="button" className="primary" onClick={onNewProject}>{t("New project")}</button></div></header>
      {error && <div role="alert" className="error">{t(error)}<button onClick={() => void refresh()}>{t("Retry")}</button></div>}
      {!views && !error && <p role="status" className="feedback">{t("Loading projects.")}</p>}
      {views && !rows.length && <section className="start-card glass"><h2>{t("What do you want to get done?")}</h2>
        <p className="review-note">{t("Personal is for effort, a project is for direction. A few questions find it; then you see one small step at a time.")}</p>
        </section>}
      <ul className="home-list">{open.map(row => <li key={row.project.id}><button type="button" className="home-card glass" aria-label={t("Open {0}", row.project.title)} onClick={() => onProject(row.project.id)}>
        <span className="home-name">{row.project.title}</span><strong>{line(row)}</strong>
        {row.place.stages > 1 && row.place.stage && <span className="home-stage">{t("Stage {0} · {1}", row.place.number, row.place.stage.title)}{row.place.steps.length > 0 && ` · ${row.place.done}/${row.place.steps.length}`}</span>}
      </button></li>)}</ul>
      {done.length > 0 && <><h2 className="home-done"><button type="button" className="more-toggle" aria-expanded={finished} onClick={() => setFinished(!finished)}><span>{t("Finished projects ({0})", done.length)}</span><ChevronIcon /></button></h2>
        {finished && <ul className="home-list">{done.map(row => <li key={row.project.id}><button type="button" className="home-card glass" aria-label={t("Open {0}", row.project.title)} onClick={() => onProject(row.project.id)}><span className="home-name">{row.project.title}</span></button></li>)}</ul>}</>}
      {archived.length > 0 && <><h2 className="home-done"><button type="button" className="more-toggle" aria-expanded={shelf} onClick={() => setShelf(!shelf)}><span>{t("Archived ({0})", archived.length)}</span><ChevronIcon /></button></h2>
        {shelf && <ul className="home-list">{archived.map(row => <li key={row.project.id}><button type="button" className="home-card glass" aria-label={t("Open {0}", row.project.title)} onClick={() => onProject(row.project.id)}><span className="home-name">{row.project.title}</span></button></li>)}</ul>}</>}
    </main>
  </WorkspaceShell>;
}
