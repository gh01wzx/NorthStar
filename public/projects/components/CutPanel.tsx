import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { applyNote, closeNote, openChat, openNote, prepareNote, readClipboard, readNote } from '../../../src/client/notes.ts';
import type { NewItem } from '../../../src/client/notes.ts';
import { projectSettings } from '../../../src/client/project-settings.ts';
import { readAnswer, SPLIT_LIMIT } from '../../../src/shared/notes.ts';
import type { AiApp, Answer, Suggestion } from '../../../src/shared/notes.ts';
import type { ProjectSettings } from '../../../src/shared/project-settings.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { cutNote } from '../note-text.ts';
import type { Cut } from '../note-text.ts';

const LOOK_EVERY = 2500;
const texts = {
  project: { hint: 'One stage per line, in order. For example: read, write the script, record, edit, publish.', add: 'Add these stages', ask: 'Let AI help me think' },
  stage: { hint: 'One small step per line, the easiest first. Each should fit in half an hour.', add: 'Add these steps', ask: 'Let AI cut it' },
  ticket: { hint: 'One smaller step per line, the easiest first.', add: 'Cut it like this', ask: 'Let AI cut it' },
} as const;

// Cuts a project into stages, a stage into steps, or a step into smaller ones: written by hand, or with
// the owner's AI app, whose answer only suggests.
export function CutPanel({ view, cut, onApplied, children }: { view: ProjectView; cut: Cut; onApplied(view: ProjectView): void; children?: React.ReactNode }) {
  const [lines, setLines] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const text = texts[cut.kind];
  const items: NewItem[] = lines.split('\n').map(line => line.trim()).filter(Boolean).map(title => ({ title: title.slice(0, 300) }));
  async function apply(chosen: NewItem[]) {
    setBusy(true); setError('');
    try {
      let next: ProjectView | null = null;
      for (let from = 0; from < chosen.length; from += SPLIT_LIMIT) next = await applyNote(cut.kind, cut.id, chosen.slice(from, from + SPLIT_LIMIT));
      if (next) onApplied(next);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); setBusy(false); }
  }
  if (asking) return <div className="cut">
    <Ask view={view} cut={cut} onChoose={apply} busy={busy} />
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div><button type="button" className="text-button" disabled={busy} onClick={() => setAsking(false)}>{t("Write them myself")}</button></div>
  </div>;
  return <form className="cut" onSubmit={event => { event.preventDefault(); if (items.length) void apply(items); }}>
    <textarea className="cut-lines" rows={cut.kind === 'project' ? 5 : 4} value={lines} maxLength={4000} disabled={busy} aria-label={t(text.hint)} placeholder={t(text.hint)}
      onChange={event => setLines(event.target.value)} />
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="care-actions">
      <button className="primary" disabled={busy || !items.length}>{t(text.add)}</button>
      <button type="button" className="secondary-button" disabled={busy} onClick={() => setAsking(true)}>{t(text.ask)}</button>
    </div>
    {children}
  </form>;
}

function Ask({ view, cut, onChoose, busy }: { view: ProjectView; cut: Cut; onChoose(items: NewItem[]): Promise<void>; busy: boolean }) {
  const coding = !!view.projects.find(item => item.id === view.selectedProjectId)?.coding;
  // An ordinary conversation leaves nothing to clean up; a project about code is easier in a folder.
  const [inFolder, setInFolder] = useState(coding);
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  const [wish, setWish] = useState('');
  const [pasted, setPasted] = useState('');
  const [unread, setUnread] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [handed, setHanded] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  // The answer already shown, so looking again never resets what the owner is choosing.
  const shown = useRef('');
  const note = cutNote(view, settings, cut, wish, inFolder);
  const failed = (failure: unknown) => setError(failure instanceof Error ? failure.message : 'Could not read this note.');
  async function look() {
    try {
      const state = await readNote(cut.kind, cut.id), key = JSON.stringify(state.answer);
      setWaiting(!!state.note && !state.answer?.items.length);
      if (state.answer && key !== shown.current) { shown.current = key; setAnswer(state.answer); }
    } catch (failure) { failed(failure); }
  }
  useEffect(() => {
    let active = true;
    void projectSettings(view.selectedProjectId ?? '').then(value => { if (active) setSettings(value); }, () => {});
    void look();
    const focus = () => { void look(); };
    window.addEventListener('focus', focus);
    return () => { active = false; window.removeEventListener('focus', focus); };
  }, [cut.kind, cut.id]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { void look(); }, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [waiting]);
  async function launch(app: AiApp) {
    setError(''); setUnread('');
    if (!inFolder) { const result = await openChat(app, note); setHanded(true); return result; }
    await prepareNote(cut.kind, cut.id, note);
    shown.current = ''; setWaiting(true);
    return await openNote(cut.kind, cut.id, app, t('Read NOTE.md in this folder and do what it says.')) ? 'filled' as const : 'no' as const;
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
    setAnswer(null); setPasted(''); setError(''); setHanded(false);
    try { await closeNote(cut.kind, cut.id); setWaiting(false); } catch (failure) { failed(failure); }
  }
  if (answer?.items.length) return <Choose key={JSON.stringify(answer)} stages={cut.kind === 'project'} answer={answer} busy={busy} onAgain={() => void again()} onChoose={onChoose} />;
  return <>
    <label className="field">{t("What matters to you here? (optional)")}
      <textarea rows={2} maxLength={4000} value={wish} placeholder={t("What is fixed, what worries you, how much time you have")} onChange={event => setWish(event.target.value)} /></label>
    <AiAppChoice text={note} disabled={busy} onOpen={launch}
      label={(app, id) => inFolder ? t('Open {0} in a folder', app) : id === 'claude' ? t('Open a conversation in {0}', app) : t('Copy for {0}', app)}>
      <div className="segments" role="group" aria-label={t("Where")}>
        <button type="button" aria-pressed={!inFolder} onClick={() => setInFolder(false)}>{t("Conversation")}</button>
        <button type="button" aria-pressed={inFolder} onClick={() => setInFolder(true)}>{t("Folder")}</button>
      </div>
    </AiAppChoice>
    {waiting && <p role="status" className="cut-waiting">{t("Waiting for the answer. It shows here by itself, even if you close this window and come back.")}</p>}
    <div className="cut-answer" data-ready={handed}>
      <p className="review-note">{t(inFolder ? "If nothing arrives, copy the answer and read it here." : "When AI has answered, copy its answer and come back.")}</p>
      <div className="care-actions"><button type="button" className={handed ? 'primary' : 'secondary-button'} onClick={() => void fromClipboard()}>{t("Read the clipboard")}</button></div>
      <textarea rows={3} value={pasted} aria-label={t("Or paste the answer here")} placeholder={t("Or paste the answer here")} onChange={event => {
        setPasted(event.target.value); setUnread('');
        // A pasted answer is read at once; a list typed by hand waits for the button.
        if (event.target.value.length - pasted.length > 20 && readAnswer(event.target.value).items.length) read(event.target.value);
      }} />
      {pasted.trim() && <div className="care-actions"><button type="button" className="secondary-button" onClick={() => read(pasted)}>{t("Read this answer")}</button></div>}
    </div>
    {unread && <p role="status" className="review-note">{t(unread)}</p>}
    {answer && !answer.items.length && answer.rest && <pre className="note-preview">{answer.rest}</pre>}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </>;
}

function Choose({ stages, answer, busy, onAgain, onChoose }: { stages: boolean; answer: Answer; busy: boolean; onAgain(): void; onChoose(items: Suggestion[]): Promise<void> }) {
  const [items, setItems] = useState(() => answer.items.map(item => ({ ...item, on: true })));
  const [rest, setRest] = useState(false);
  const chosen = items.filter(item => item.on);
  const change = (index: number, value: Partial<typeof items[number]>) => setItems(current => current.map((item, place) => place === index ? { ...item, ...value } : item));
  return <form className="cut" onSubmit={event => { event.preventDefault(); void onChoose(chosen.map(({ on: _on, ...item }) => ({ ...item, title: item.title.trim() }))); }}>
    <p className="review-note">{t("Nothing is added until you choose. Change a title if you like.")}</p>
    <ol className="cut-list">{items.map((item, index) => <li key={index} data-on={item.on}>
      <label><input type="checkbox" checked={item.on} disabled={busy} aria-label={t("Add {0}", item.title)} onChange={event => change(index, { on: event.target.checked })} /><span aria-hidden="true">{index + 1}</span></label>
      <div>
        <input className="cut-title" value={item.title} maxLength={200} disabled={busy || !item.on} aria-label={t("Title {0}", index + 1)} onChange={event => change(index, { title: event.target.value })} />
        <p className="review-note">{[item.coding ? t('Code') : '', item.first ? t('Start: {0}', item.first) : '', item.done || item.note ? t('Done when: {0}', item.done || item.note) : '', item.minutes ? t('{0} min', item.minutes) : ''].filter(Boolean).join(' · ')}</p>
      </div>
    </li>)}</ol>
    {answer.rest && <div><button type="button" className="text-button" aria-expanded={rest} onClick={() => setRest(!rest)}>{t("Left out")}</button>{rest && <pre className="note-preview">{answer.rest}</pre>}</div>}
    <div className="care-actions">
      <button className="primary" disabled={busy || !chosen.length || chosen.some(item => !item.title.trim())}>{t(stages ? "Add {0} stages" : "Add {0} steps", chosen.length)}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onAgain}>{t("Discard and ask again")}</button>
    </div>
  </form>;
}
