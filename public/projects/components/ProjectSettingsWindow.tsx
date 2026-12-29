import { remoteWorkspace, workspaceToday } from '../../workspace/device-connection.ts';
import { WorkspaceConflict } from '../../../src/client/request.ts';
import { NoteConflict } from '../../workspace/NoteConflict.tsx';
import { t } from '../../workspace/locale.ts';
import { useEffect, useState } from 'react';
import { chooseProjectFolder, projectSettings, repositoryContext } from '../../../src/client/project-settings.ts';
import { localDay } from '../../../src/shared/calendar.ts';
import type { GitHubRepository } from '../../../src/shared/github.ts';
import type { ProjectSettings, RepositoryContext } from '../../../src/shared/project-settings.ts';
import type { Project, ProjectView } from '../../../src/shared/projects.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { GitHubConnection } from './GitHubConnection.tsx';
import { HabitPick } from './HabitPick.tsx';
import { NewHabit } from './NewHabit.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';

type Tab = 'basics' | 'context' | 'code';
const tabText: Record<Tab, string> = { basics: 'Basics', context: 'Background', code: 'Code and GitHub' };

// The question stands at the end of the window, so its buttons are brought into view.
const reveal = (form: HTMLFormElement | null) => form?.scrollIntoView({ block: 'end' });

// Settings of one project, in a window. Code and GitHub have their own section, only when they matter.
export function ProjectSettingsWindow({ project, view, state, onRepository, onDeleted, onClose }: {
  project: Project; view: ProjectView; state: ProjectController; onRepository(value: GitHubRepository | null): void; onDeleted(): void; onClose(): void;
}) {
  const [tab, setTab] = useState<Tab>('basics');
  const tabs: Tab[] = project.coding && !remoteWorkspace() ? ['basics', 'context', 'code'] : ['basics', 'context'];
  return <ProjectDialog kind="settings" title={t("Project settings")} locked={state.busy} onClose={onClose}>
    <div className="settings-layout">
      <div className="settings-tabs" role="tablist" aria-label={t("Project settings")}>
        {tabs.map(item => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)}>{t(tabText[item])}</button>)}
      </div>
      <div className="settings-pane" role="tabpanel" aria-label={t(tabText[tab])}>
        {tab === 'basics' ? <Basics project={project} view={view} state={state} onDeleted={onDeleted} /> : <Details key={tab} project={project} part={tab} onRepository={onRepository} />}
      </div>
    </div>
  </ProjectDialog>;
}

function Basics({ project, view, state, onDeleted }: { project: Project; view: ProjectView; state: ProjectController; onDeleted(): void }) {
  const [title, setTitle] = useState(project.title);
  const [goal, setGoal] = useState(project.description);
  const [deleting, setDeleting] = useState(false);
  const [name, setName] = useState('');
  const sure = name.trim().toLowerCase() === t('delete');
  return <>
    <form className="settings-section" onSubmit={event => { event.preventDefault(); void state.run(() => client.editProject(project.id, { title, description: goal }), 'Saved.'); }}>
      <label>{t("Name of the project")}<input value={title} maxLength={300} required disabled={state.busy} onChange={event => setTitle(event.target.value)} /></label>
      <label>{t("What it looks like when it is done")}<textarea rows={2} value={goal} maxLength={2000} disabled={state.busy} onChange={event => setGoal(event.target.value)} /></label>
      <div className="actions"><button className="primary" disabled={state.busy || !title.trim() || title === project.title && goal === project.description}>{t("Save")}</button></div>
    </form>
    {view.book?.lockedAt && <section className="settings-section">
      <HabitPick view={view} value={view.book.answers.habitIds} disabled={state.busy} onChange={ids => void state.run(() => client.linkHabits(project.id, ids), 'Saved.')} />
      <p className="group-note">{t("Its minutes since the start count as the effort of this project.")}</p>
      <NewHabit state={state} today={workspaceToday() ?? localDay(new Date())} hours={view.book.answers.hours} title={view.book.answers.holds[0]?.text ?? ''}
        onMade={id => void state.run(() => client.linkHabits(project.id, [...view.book!.answers.habitIds, id]), 'Saved.')} />
    </section>}
    <section className="settings-section">
      <label className="toggle-row"><input type="checkbox" checked={project.coding} disabled={state.busy}
        onChange={event => { const coding = event.target.checked; void state.run(() => client.editProject(project.id, { title: project.title, description: project.description, coding })); }} />{t("This project is about code")}</label>
      <p className="group-note">{t("Shows the project folder, GitHub and code steps. Everything else stays the same.")}</p>
    </section>
    {state.message && <p role="status" className="care-message">{t(state.message)}</p>}
    {state.error && <p role="alert" className="error">{t(state.error)}</p>}
    <section className="settings-section">
      <div className="setting-line"><p>{t(project.archivedAt ? 'This project is archived.' : 'Archiving takes it out of the lists. Its whole record stays, and it can come back at any time.')}</p>
        {project.archivedAt ? <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.archiveProject(project.id, false), 'It is back.')}>{t('Bring it back')}</button>
          : <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.archiveProject(project.id, true), 'Archived. Its record stays.')}>{t('Archive the project')}</button>}</div>
      {!deleting ? <div className="setting-line"><p>{t('Deleting is for an experiment: nothing of it stays.')}</p>
        <button type="button" className="secondary-button delete" disabled={state.busy} onClick={() => setDeleting(true)}>{t("Delete project")}</button></div>
      : <form ref={reveal} className="step-form" onSubmit={event => { event.preventDefault(); if (sure) void state.run(() => client.deleteProject(project.id)).then(saved => { if (saved) onDeleted(); }); }}>
        <p>{t("This deletes the project with its whole record: the questions, stages, steps, what happened and how it changed. It cannot come back. The lines of your personas stay. Issues and pull requests on GitHub stay.")}</p>
        <label>{t('Type "{0}" to confirm', t("delete"))}<input value={name} autoFocus disabled={state.busy} onChange={event => setName(event.target.value)} /></label>
        <div className="actions"><button type="button" className="secondary-button" onClick={() => { setDeleting(false); setName(''); }}>{t("Keep")}</button><button className="danger-button" disabled={state.busy || !sure}>{t("Delete project permanently")}</button></div>
      </form>}
    </section>
  </>;
}

function Details({ project, part, onRepository }: { project: Project; part: 'context' | 'code'; onRepository(value: GitHubRepository | null): void }) {
  const [draft, setDraft] = useState<ProjectSettings>();
  const [latest, setLatest] = useState<ProjectSettings>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [sources, setSources] = useState<RepositoryContext>();
  const [chosen, setChosen] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const source = sources?.files.find(file => file.path === chosen);
  useEffect(() => {
    let current = true;
    void projectSettings(project.id).then(value => { if (current) setDraft(value); }, error => { if (current) setStatus(error.message); });
    return () => { current = false; };
  }, [project.id]);
  async function run(work: () => Promise<string>) {
    setBusy(true); setStatus('');
    try { setStatus(await work()); } catch (failure) {
      if (failure instanceof WorkspaceConflict && failure.current && typeof failure.current === 'object' && 'revision' in failure.current) setLatest(failure.current as ProjectSettings);
      setStatus(failure instanceof Error ? failure.message : 'Could not save project settings.');
    } finally { setBusy(false); }
  }
  const save = () => run(async () => { setDraft(await projectSettings(project.id, draft!)); return 'Saved.'; });
  if (!draft) return status ? <p role="alert" className="error">{t(status)}</p> : null;
  return <>
    {latest && <NoteConflict latest={part === 'context' ? [latest.requirements, latest.decisions].join('\n\n') : latest.references}
      onMerge={() => { setDraft({ ...draft, revision: latest.revision }); setLatest(undefined); setStatus(''); }} />}
    {part === 'context' ? <form className="settings-section" data-saving={busy || undefined} onSubmit={event => { event.preventDefault(); void save(); }}>
      <p className="group-note">{t("Every note to your AI app includes this, so write it once here. Your habits are never part of a note.")}</p>
      <label>{t("What matters in this project")}<textarea rows={5} value={draft.requirements} maxLength={12000} disabled={busy} onChange={event => setDraft({ ...draft, requirements: event.target.value })} /></label>
      <label>{t("What is already decided")}<textarea rows={4} value={draft.decisions} maxLength={6000} disabled={busy} onChange={event => setDraft({ ...draft, decisions: event.target.value })} /></label>
      <div className="actions"><button className="primary" disabled={busy || !!latest}>{t("Save")}</button></div>
    </form> : <>
      <form className="settings-section" data-saving={busy || undefined} onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>{t("Project folder")}<input value={draft.sourcePath} maxLength={2000} disabled={busy} onChange={event => setDraft({ ...draft, sourcePath: event.target.value })} /></label>
        <label>{t("Relevant files and commands")}<textarea rows={3} value={draft.references} maxLength={2000} disabled={busy} onChange={event => setDraft({ ...draft, references: event.target.value })} /></label>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(async () => {
            const saved = await chooseProjectFolder(project.id);
            setDraft({ ...draft, sourcePath: saved.sourcePath, revision: saved.revision });
            return '';
          })}>{t("Choose the project folder")}</button>
          <button type="button" className="secondary-button" disabled={busy || !draft.sourcePath} onClick={() => void run(async () => {
            setSources(undefined); setChosen('');
            const found = await repositoryContext(project.id);
            setSources(found);
            return found.files.length ? '' : 'No supported project documents were found in the saved repository revision.';
          })}>{t("Read repository references")}</button>
          <button className="primary" disabled={busy || !!latest}>{t("Save")}</button>
        </div>
        {!!sources?.files.length && <label>{t("Repository document at")} {sources.revision.slice(0, 12)}<select value={chosen} onChange={event => {
          setChosen(event.target.value); setExcerpt(sources.files.find(file => file.path === event.target.value)?.excerpt ?? '');
        }}><option value="">{t("Choose a document")}</option>{sources.files.map(file => <option key={file.path} value={file.path}>{file.path}</option>)}</select></label>}
        {source && <>
          <label>{t(source.truncated ? "Edit this excerpt before adding it" : "Edit this text before adding it")}<textarea rows={4} value={excerpt} maxLength={1500} onChange={event => setExcerpt(event.target.value)} /></label>
          <div className="actions"><button type="button" className="secondary-button" disabled={busy || !excerpt.trim()} onClick={() => {
            const next = [draft.references, source.path + ' @ ' + sources!.revision.slice(0, 12) + '\n' + excerpt.trim()].filter(Boolean).join('\n\n');
            if (next.length > 2000) { setStatus('Shorten the excerpt or existing references to fit 2,000 characters.'); return; }
            setDraft({ ...draft, references: next }); setChosen(''); setStatus('Reference added to the draft. Save settings to keep it.');
          }}>{t("Add to references")}</button></div>
        </>}
      </form>
      <GitHubConnection projectId={project.id} onRepository={onRepository} />
    </>}
    {status && <p role="status" className="care-message">{t(status)}</p>}
  </>;
}
