import { t } from '../../workspace/locale.ts';
import { Loading } from '../../workspace/Loading.tsx';
import { PlusIcon } from '../../today/components/Icons.tsx';
import type { Project } from '../../../src/shared/projects.ts';

type SelfPage = 'personas' | 'life';

interface ProjectNavigationProps {
  // Nothing until they were read.
  projects: Project[] | undefined;
  selectedId?: string | undefined;
  page?: 'overview' | SelfPage | undefined;
  busy: boolean;
  onOverview(): void;
  onPage(page: SelfPage): void;
  onProject(id: string): void;
  onNewProject(): void;
}

export function ProjectNavigation({ projects, selectedId, page, busy, onOverview, onPage, onProject, onNewProject }: ProjectNavigationProps) {
  return <div>
    <nav aria-label={t("Project views")}>
      {([['overview', 'All projects', onOverview], ['personas', 'Personas', () => onPage('personas')], ['life', 'Ideal life', () => onPage('life')]] as const).map(([key, label, open]) =>
        <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} aria-current={page === key ? 'page' : undefined} disabled={busy} onClick={open}>{t(label)}</button>)}
    </nav>
    <p className="project-nav-label">{t("YOUR PROJECTS")}</p>
    <nav aria-label={t("Project list")}>
      {!projects ? <Loading /> : projects.filter(project => !project.archivedAt || project.id === selectedId).map(project => <button key={project.id}
        className={`nav-item ${selectedId === project.id ? 'active' : ''}`}
        aria-current={selectedId === project.id ? 'page' : undefined} disabled={busy}
        onClick={() => onProject(project.id)}>{project.title}</button>)}
    </nav>
    <button className="nav-item new-project-link" disabled={busy} onClick={onNewProject}>
      <PlusIcon />{t("New project")}
    </button>
  </div>;
}
