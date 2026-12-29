import { remoteWorkspace } from '../../workspace/device-connection.ts';
import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { closeNote, openChat, openNote, prepareNote, readClipboard, readNote } from '../../../src/client/notes.ts';
import { projectSettings } from '../../../src/client/project-settings.ts';
import { readAnswer } from '../../../src/shared/notes.ts';
import type { AiApp, Answer, Suggestion } from '../../../src/shared/notes.ts';
import type { ProjectSettings } from '../../../src/shared/project-settings.ts';
import type { LogEntry } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { CloseIcon, SearchIcon } from '../../today/components/Icons.tsx';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { helpNote } from '../note-text.ts';
import type { Help, HelpMode } from '../note-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { ProjectDialog } from './ProjectDialog.tsx';
import { DialogPlace } from '../../today/components/ModalSheet.tsx';

const LOOK_EVERY = 2500;

// The one door to AI beside a question: it opens only after the owner wrote something. AI looks things up
// or points at gaps; it never writes the answer.
export function AiHelpButton({ view, state, help, onRows }: { view: ProjectView; state: ProjectController; help: Help; onRows?: ((rows: string[]) => void) | undefined }) {
  const [open, setOpen] = useState(false);
  if (remoteWorkspace() || !help.written.trim()) return null;
  return <>
    <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setOpen(true)}><SearchIcon />{t('Look up, fill gaps')}</button>
    <DialogPlace>{open && <AiHelpWindow view={view} state={state} help={help} onRows={onRows} onClose={() => setOpen(false)} />}</DialogPlace>
  </>;
}

function AiHelpWindow({ view, state, help, onRows, onClose }: { view: ProjectView; state: ProjectController; help: Help; onRows?: ((rows: string[]) => void) | undefined; onClose(): void }) {
  const projectId = view.selectedProjectId!, coding = !!view.projects.find(item => item.id === projectId)?.coding;
  const [mode, setMode] = useState<HelpMode>('look');
  // An ordinary conversation leaves nothing to clean up; a folder can read the code of a project.
  const [inFolder, setInFolder] = useState(false);
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  const [pasted, setPasted] = useState('');
  const [unread, setUnread] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const shown = useRef('');
  const note = helpNote(view, settings, help, mode, inFolder);
  const failed = (failure: unknown) => setError(failure instanceof Error ? failure.message : 'Could not read this note.');
  useEffect(() => {
    let active = true;
    void projectSettings(projectId).then(value => { if (active) setSettings(value); }, () => {});
    return () => { active = false; };
  }, [projectId]);
  async function look() {
    try {
      const found = await readNote('project', projectId), key = JSON.stringify(found.answer);
      if (found.answer && key !== shown.current) { shown.current = key; setAnswer(found.answer); setWaiting(!found.answer.items.length); }
    } catch (failure) { failed(failure); }
  }
  // Only while this window waits: what an app writes beside the note shows here by itself.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { void look(); }, LOOK_EVERY), focus = () => { void look(); };
    window.addEventListener('focus', focus);
    return () => { clearInterval(timer); window.removeEventListener('focus', focus); };
  }, [waiting]);
  async function launch(app: AiApp) {
    setError(''); setUnread('');
    if (!inFolder) return openChat(app, note);
    await prepareNote('project', projectId, note);
    shown.current = ''; setWaiting(true);
    return await openNote('project', projectId, app, t('Read NOTE.md in this folder and do what it says.')) ? 'filled' as const : 'no' as const;
  }
  function read(text: string) {
    const found = readAnswer(text);
    if (found.items.length) { setUnread(''); setAnswer(found); } else setUnread(text.trim() ? 'Nothing usable was found in this text. A list with one per line works too.' : 'The clipboard is empty. Copy the answer first.');
  }
  async function fromClipboard() {
    setError('');
    try {
      const text = await readClipboard() || await navigator.clipboard.readText().catch(() => '');
      setPasted(text.slice(0, 20_000)); read(text);
    } catch (failure) { failed(failure); }
  }
  async function again() {
    setAnswer(null); setPasted(''); setWaiting(false);
    try { await closeNote('project', projectId); } catch (failure) { failed(failure); }
  }
  // A gap in a list becomes a row the owner can change. Everything else is kept beside the question.
  async function keep(chosen: Suggestion[]) {
    if (mode === 'gaps' && onRows) onRows(chosen.map(item => item.title));
    else for (const item of chosen) {
      if (!await state.run(() => client.addEntry(projectId, { kind: 'fact', data: { text: item.title, note: item.note, question: help.stage ? null : help.key } }, help.stage ? { milestoneId: help.stage.id } : {}))) return;
    }
    await closeNote('project', projectId).catch(() => {});
    onClose();
  }
  return <ProjectDialog title={help.title} locked={state.busy} onClose={onClose}>
    {answer?.items.length ? <Choose key={JSON.stringify(answer)} answer={answer} busy={state.busy} onAgain={() => void again()} onChoose={keep} />
      : <div className="cut">
        <div className="segments" role="group" aria-label={t('What AI should do')}>
          <button type="button" aria-pressed={mode === 'look'} onClick={() => setMode('look')}>{t('Look up')}</button>
          <button type="button" aria-pressed={mode === 'gaps'} onClick={() => setMode('gaps')}>{t('Fill gaps')}</button>
        </div>
        <p className="review-note">{t(mode === 'look' ? 'It looks for facts about what you wrote, each with its source. You choose what to keep beside the question.'
          : 'It names at most three things that are missing or do not fit. It never rewrites your words.')}</p>
        <AiAppChoice text={note} disabled={state.busy} onOpen={launch} label={(app, id) => inFolder ? t('Open {0} in a folder', app) : id === 'claude' ? t('Open a conversation in {0}', app) : t('Copy for {0}', app)}>
          {coding && <div className="segments" role="group" aria-label={t('Where')}>
            <button type="button" aria-pressed={!inFolder} onClick={() => setInFolder(false)}>{t('Conversation')}</button>
            <button type="button" aria-pressed={inFolder} onClick={() => setInFolder(true)}>{t('Folder')}</button>
          </div>}
        </AiAppChoice>
        {waiting && <p role="status" className="cut-waiting">{t('Waiting for the answer. It shows here by itself while this window is open.')}</p>}
        <PasteBox label={t('Read the clipboard')} pasted={pasted} onPasted={text => {
          // A pasted answer is read at once; a list typed by hand waits for the button.
          if (text.length - pasted.length > 20 && readAnswer(text).items.length) read(text);
          setPasted(text); setUnread('');
        }} onClipboard={() => void fromClipboard()} onRead={() => read(pasted)} />
        {unread && <p role="status" className="review-note">{t(unread)}</p>}
        {answer && !answer.items.length && answer.rest && <pre className="note-preview">{answer.rest}</pre>}
        {(error || state.error) && <p role="alert" className="error">{t(error || state.error)}</p>}
      </div>}
  </ProjectDialog>;
}

// Where an answer comes back: from the clipboard with one click, or pasted.
export function PasteBox({ label, pasted, onPasted, onClipboard, onRead }: { label: string; pasted: string; onPasted(text: string): void; onClipboard(): void; onRead(): void }) {
  return <div className="cut-answer">
    <p className="review-note">{t('When AI has answered, copy its answer and come back.')}</p>
    <textarea rows={3} value={pasted} aria-label={t('Or paste the answer here')} placeholder={t('Or paste the answer here')} onChange={event => onPasted(event.target.value)} />
    <div className="actions">
      {pasted.trim() && <button type="button" className="secondary-button" onClick={onRead}>{t('Read this answer')}</button>}
      <button type="button" className="secondary-button" onClick={onClipboard}>{label}</button>
    </div>
  </div>;
}

function Choose({ answer, busy, onAgain, onChoose }: { answer: Answer; busy: boolean; onAgain(): void; onChoose(items: Suggestion[]): Promise<void> }) {
  const [on, setOn] = useState<boolean[]>(() => answer.items.map(() => false));
  const chosen = answer.items.filter((_, index) => on[index]);
  return <form className="cut" onSubmit={event => { event.preventDefault(); void onChoose(chosen); }}>
    <p className="review-note">{t('Tick what you want to keep. Nothing else is added.')}</p>
    <ol className="cut-list">{answer.items.map((item, index) => <li key={index} data-on={on[index]}>
      <label><input type="checkbox" checked={on[index]} disabled={busy} onChange={event => setOn(on.map((value, place) => place === index ? event.target.checked : value))} />
        <span>{item.title}{item.note && <small>{item.note}</small>}</span></label>
    </li>)}</ol>
    {answer.rest && <pre className="note-preview">{answer.rest}</pre>}
    <div className="actions">
      <button type="button" className="secondary-button" disabled={busy} onClick={onAgain}>{t('Ask again')}</button>
      <button className="primary" disabled={busy || !chosen.length}>{t('Keep {0}', chosen.length)}</button>
    </div>
  </form>;
}

// What was found for a question, and kept.
export function Facts({ facts, state }: { facts: LogEntry[]; state: ProjectController }) {
  return facts.length ? <ul className="facts" aria-label={t('Found')}>{facts.map(entry => entry.kind === 'fact' && <li key={entry.id}>
    <span>{entry.data.text}{entry.data.note && <small>{entry.data.note}</small>}</span>
    <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Delete {0}', entry.data.text)} title={t('Delete')} onClick={() => void state.run(() => client.removeEntry(entry.id))}><CloseIcon /></button>
  </li>)}</ul> : null;
}
