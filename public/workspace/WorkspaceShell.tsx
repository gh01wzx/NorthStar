import { t } from './locale.ts';
import type { ReactNode } from 'react';
import { SettingsPanel } from './SettingsPanel.tsx';

export type Workspace = 'personal' | 'projects';
export interface Destination { projectId: string; ticketId?: string }
export interface WorkspaceProps {
  onWorkspaceChange(value: Workspace, destination?: Destination): void;
}

// The eight facets of the star in the app icon, each a triangle from the center at 512,500, lit from the top left.
const STAR_FACETS = [['512,182 454,442', '#8d8bfd'], ['512,182 570,442', '#7573f1'], ['762,500 570,442', '#6866e6'],
  ['762,500 570,558', '#4642bd'], ['512,805 570,558', '#3a35a9'], ['512,805 454,558', '#514dcb'],
  ['262,500 454,558', '#6260de'], ['262,500 454,442', '#8d8bfd']] as const;

interface ShellProps extends WorkspaceProps {
  workspace: Workspace;
  busy: boolean;
  // Something on the page is being saved, by default whenever the shell waits for it.
  saving?: boolean;
  navigation: ReactNode;
  children: ReactNode;
}

export function WorkspaceShell({ workspace, busy, saving = busy, navigation, children, onWorkspaceChange }: ShellProps) {
  return (
    <div className="shell" data-saving={saving || undefined}>
      <aside className="sidebar">
        <button type="button" className="brand" aria-label={t("NorthStar home")} disabled={busy}
          onClick={() => onWorkspaceChange('personal')}>
          {/* The star from the app icon, on the same grid as its tile. */}
          <span className="brand-mark" aria-hidden="true"><svg viewBox="100 100 824 824">
            {STAR_FACETS.map(([points, fill]) => <polygon key={points} points={'512,500 ' + points} fill={fill} />)}</svg></span>NorthStar
        </button>
        <nav className="workspace-nav" aria-label={t("Workspaces")}>
          <button aria-current={workspace === 'personal' ? 'page' : undefined}
            disabled={busy} onClick={() => onWorkspaceChange('personal')}>{t("Personal")}</button>
          <button aria-current={workspace === 'projects' ? 'page' : undefined}
            disabled={busy} onClick={() => onWorkspaceChange('projects')}>{t("Projects")}</button>
        </nav>
        {navigation}
        <div className="workspace-settings">
          <SettingsPanel disabled={busy} />
        </div>
      </aside>
      {children}
    </div>
  );
}
