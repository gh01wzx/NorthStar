import { t } from '../../workspace/locale.ts';
import { useEffect, useState } from 'react';
import { workOnTicket } from '../../../src/client/notes.ts';
import { chooseProjectFolder, projectSettings } from '../../../src/client/project-settings.ts';
import type { GitHubRepository } from '../../../src/shared/github.ts';
import type { ProjectSettings } from '../../../src/shared/project-settings.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { workNote } from '../note-text.ts';

// One door to the owner's AI app: it opens in the project folder with the ticket filled in. What the
// app does, how, and with which model stays there.
export function WorkPanel({ view, ticket, repository, disabled, onChanged }: {
  view: ProjectView; ticket: ProjectTicket; repository: GitHubRepository | null; disabled: boolean; onChanged(): void;
}) {
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  useEffect(() => {
    let active = true;
    void projectSettings(ticket.projectId).then(value => { if (active) setSettings(value); }, () => {});
    return () => { active = false; };
  }, [ticket.projectId]);
  const [error, setError] = useState('');
  async function choose() {
    setError('');
    try { setSettings(await chooseProjectFolder(ticket.projectId)); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save project settings.'); }
  }
  if (!settings) return null;
  return <section className="work-panel" aria-label={t("Let AI do it")}>
    {settings.sourcePath ? <AiAppChoice text={workNote(view, settings, ticket, repository)} disabled={disabled} label={app => t('Let {0} do it', app)}
      onOpen={async app => {
        const { opened } = await workOnTicket(ticket.id, app, workNote(view, settings, ticket, repository), t('Read {path} and do what it says.'));
        if (opened) onChanged();
        return opened ? 'filled' : 'no';
      }} /> : <div className="ai-app">
        <p className="review-note">{t("To let an AI app do this step, choose the folder of the project's code once.")}</p>
        <div className="care-actions"><button type="button" className="secondary-button" disabled={disabled} onClick={() => void choose()}>{t("Choose the project folder")}</button></div>
      </div>}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </section>;
}
