import { t } from '../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { createActionClient } from '../../src/client/actions.ts';
import { placeOf } from '../../src/shared/path.ts';
import type { ProjectView } from '../../src/shared/projects.ts';
import { WorkspaceShell } from '../workspace/WorkspaceShell.tsx';
import type { WorkspaceProps } from '../workspace/WorkspaceShell.tsx';
import { ProjectNavigation } from './components/ProjectNavigation.tsx';

const client = createActionClient();

// Every project on one page, each with the one step in front.
export function ProjectHome({ onWorkspaceChange, onProject, onNewProject }: WorkspaceProps & { onProject(id: string): void; onNewProject(): void }) {
  const [views, setViews] = useState<ProjectView[] | null>(null);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(false);
  const mounted = useRef(true);
  async function refresh() {
    try {
      const next = await client.read();
      if (mounted.current) { setViews(next); setError(''); }
      // Asks GitHub about the pull requests of steps there. Without a connection nothing changes.
      const checked = await client.check().catch(() => null);
      if (mounted.current && checked) setViews(checked);
    } catch { if (mounted.current) setError('Could not load projects.'); }
  }
  useEffect(() => {
    mounted.current = true;
    const visible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    window.addEventListener('focus', visible);
    return () => { mounted.current = false; window.removeEventListener('focus', visible); };
  }, []);
  const rows = (views ?? []).map(view => ({ view, project: view.projects[0]!, place: placeOf(view) }));
  const done = rows.filter(row => row.place.stages > 0 && !row.place.stage), open = rows.filter(row => !done.includes(row));
  const line = ({ place }: typeof rows[number]) => place.now ? place.now.title : !place.stage ? t('Which stages lead there?') : !place.steps.length ? t('Cut this stage into small steps.')
    : place.waiting.length ? t('Everything left here is waiting.') : t('Stage {0} is done.', place.number);
  return <WorkspaceShell workspace="projects" busy={false} onWorkspaceChange={onWorkspaceChange}
    navigation={<ProjectNavigation projects={rows.map(row => row.project)} overview busy={false} onOverview={() => {}} onProject={onProject} onNewProject={onNewProject} />}>
    <main className="project-main">
      <header className="page-header"><h1>{t("All projects")}</h1>
        <div className="header-actions"><button type="button" className="primary" onClick={onNewProject}>{t("New project")}</button></div></header>
      {error && <div role="alert" className="error">{t(error)}<button onClick={() => void refresh()}>{t("Retry")}</button></div>}
      {!views && !error && <p role="status" className="feedback">{t("Loading projects.")}</p>}
      {views && !rows.length && <section className="start-card glass"><h2>{t("What do you want to get done?")}</h2>
        <p className="review-note">{t("A project is a path of stages. You only ever see the one you are in, and one small step of it.")}</p>
        <div className="care-actions"><button type="button" className="primary" onClick={onNewProject}>{t("New project")}</button></div></section>}
      <ul className="home-list">{open.map(row => <li key={row.project.id}><button type="button" className="home-card glass" aria-label={t("Open {0}", row.project.title)} onClick={() => onProject(row.project.id)}>
        <span className="home-name">{row.project.title}</span><strong>{line(row)}</strong>
        {row.place.stage && <span className="home-stage">{t("Stage {0} · {1}", row.place.number, row.place.stage.title)}{row.place.steps.length > 0 && ` · ${row.place.done}/${row.place.steps.length}`}</span>}
      </button></li>)}</ul>
      {done.length > 0 && <><button type="button" className="text-button" aria-expanded={finished} onClick={() => setFinished(!finished)}>{t("Finished projects ({0})", done.length)}</button>
        {finished && <ul className="home-list">{done.map(row => <li key={row.project.id}><button type="button" className="home-card glass" aria-label={t("Open {0}", row.project.title)} onClick={() => onProject(row.project.id)}><span className="home-name">{row.project.title}</span></button></li>)}</ul>}</>}
    </main>
  </WorkspaceShell>;
}
