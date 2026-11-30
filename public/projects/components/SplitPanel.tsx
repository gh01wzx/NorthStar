import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { applyNote, closeNote, openNote, prepareNote, readNote } from '../../../src/client/notes.ts';
import type { NoteKind } from '../../../src/client/notes.ts';
import { projectSettings } from '../../../src/client/project-settings.ts';
import { readAnswer } from '../../../src/shared/notes.ts';
import type { AiApp, Answer, SuggestedTicket } from '../../../src/shared/notes.ts';
import type { ProjectSettings } from '../../../src/shared/project-settings.ts';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { splitNote } from '../note-text.ts';
import { ProjectDialog } from './ProjectDialog.tsx';

const LOOK_EVERY = 2500;

// Cuts a project or a ticket into small tickets with the owner's AI app. The answer comes back by
// itself when the app can write files, or is pasted. Only the chosen tickets are added.
export function SplitPanel({ view, ticket, milestoneId, disabled, onOpenChange, onApplied }: {
  view: ProjectView; ticket: ProjectTicket | null; milestoneId: string; disabled: boolean;
  onOpenChange(open: boolean): void; onApplied(view: ProjectView): void;
}) {
  const [open, setOpen] = useState(false);
  const kind: NoteKind = ticket ? 'ticket' : 'project', subject = ticket?.id ?? view.selectedProjectId ?? '';
  const button = 'split-' + subject;
  const show = (next: boolean) => { setOpen(next); onOpenChange(next); };
  return <>
    <button id={button} type="button" className={!ticket && !view.tickets.length ? 'primary' : 'secondary-button'} disabled={disabled} onClick={() => show(true)}>{t("Split into small tickets")}</button>
    {open && <ProjectDialog title={t("Split: {0}", ticket?.title ?? view.projects.find(item => item.id === subject)?.title ?? '')} locked={false} returnFocusId={button} onClose={() => show(false)}>
      <SplitBody kind={kind} subject={subject} view={view} ticket={ticket} milestoneId={milestoneId} onApplied={next => { show(false); onApplied(next); }} />
    </ProjectDialog>}
  </>;
}

function SplitBody({ kind, subject, view, ticket, milestoneId, onApplied }: {
  kind: NoteKind; subject: string; view: ProjectView; ticket: ProjectTicket | null; milestoneId: string; onApplied(view: ProjectView): void;
}) {
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  const [wish, setWish] = useState('');
  const [pasted, setPasted] = useState('');
  const [unread, setUnread] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  // The answer already shown, so looking again never resets what the owner is choosing.
  const shown = useRef('');
  const note = splitNote(view, settings, ticket, wish);
  async function look() {
    try {
      const state = await readNote(kind, subject);
      setWaiting(!!state.note && !state.answer?.tickets.length);
      const key = JSON.stringify(state.answer);
      if (state.answer && key !== shown.current) { shown.current = key; setAnswer(state.answer); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not read this note.'); }
  }
  useEffect(() => {
    let active = true;
    void projectSettings(view.selectedProjectId ?? '').then(value => { if (active) setSettings(value); }, () => {});
    void look();
    const focus = () => { void look(); };
    window.addEventListener('focus', focus);
    return () => { active = false; window.removeEventListener('focus', focus); };
  }, [kind, subject]);
  useEffect(() => {
    if (!waiting || answer?.tickets.length) return;
    const timer = setInterval(() => { void look(); }, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [waiting, answer]);
  async function launch(app: AiApp) {
    await prepareNote(kind, subject, note);
    shown.current = ''; setWaiting(true); setError('');
    return openNote(kind, subject, app, t('Read NOTE.md in this folder and do what it says.'));
  }
  async function again() {
    setAnswer(null); setPasted(''); setError('');
    try { await closeNote(kind, subject); setWaiting(false); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not finish this action.'); }
  }
  if (answer?.tickets.length) return <Choose key={JSON.stringify(answer)} answer={answer} view={view} ticket={ticket} milestoneId={milestoneId} onAgain={() => void again()}
    onApply={async choice => { onApplied(await applyNote(kind, subject, choice)); }} />;
  return <div className="split">
    <label className="field">{t("What do you want to get done? (optional)")}
      <textarea rows={3} maxLength={4000} value={wish} placeholder={t("What matters, what is fixed, what worries you")} onChange={event => setWish(event.target.value)} /></label>
    <AiAppChoice text={note} disabled={false} label={app => t('Open {0}', app)} onOpen={launch} />
    {waiting && <p role="status" className="split-waiting">{t("Waiting for the answer. It shows here by itself, even if you close this window and come back.")}</p>}
    <label className="field">{t("Or paste the answer here")}
      <textarea rows={4} value={pasted} onChange={event => { setPasted(event.target.value); setUnread(false); }} /></label>
    {pasted.trim() && <div className="care-actions"><button type="button" className="secondary-button" onClick={() => {
      const read = readAnswer(pasted);
      if (read.tickets.length) setAnswer(read); else setUnread(true);
    }}>{t("Read this answer")}</button></div>}
    {unread && <p role="status" className="review-note">{t("No ticket was found in this text. A list with one ticket per line works too.")}</p>}
    {answer && !answer.tickets.length && answer.rest && <div className="note-preview"><p className="review-note">{t("The answer has no ticket that can be used:")}</p><pre>{answer.rest}</pre></div>}
    {error && <p role="alert" className="error">{t(error)}</p>}
  </div>;
}

function Choose({ answer, view, ticket, milestoneId, onAgain, onApply }: {
  answer: Answer; view: ProjectView; ticket: ProjectTicket | null; milestoneId: string; onAgain(): void;
  onApply(choice: { tickets: SuggestedTicket[]; milestoneId?: string; milestone?: string }): Promise<void>;
}) {
  const [items, setItems] = useState(() => answer.tickets.map(item => ({ ...item, on: true })));
  const [milestone, setMilestone] = useState(milestoneId || view.milestones[0]?.id || '');
  const [name, setName] = useState(() => t('First steps'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chosen = items.filter(item => item.on);
  // A ticket waits only for tickets that are added too.
  const after = (item: SuggestedTicket) => item.after.filter(number => items[number - 1]?.on);
  const change = (index: number, value: Partial<typeof items[number]>) => setItems(current => current.map((item, place) => place === index ? { ...item, ...value } : item));
  async function apply() {
    // The numbers of the links count the chosen tickets only.
    const place = new Map<number, number>();
    items.forEach((item, index) => { if (item.on) place.set(index + 1, place.size + 1); });
    setBusy(true); setError('');
    try {
      await onApply({ tickets: chosen.map(({ on: _on, ...item }) => ({ ...item, title: item.title.trim(), after: item.after.flatMap(number => place.get(number) ?? []) })),
        ...(ticket ? {} : milestone ? { milestoneId: milestone } : { milestone: name }) });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not add these tickets.'); setBusy(false); }
  }
  return <form className="split" onSubmit={event => { event.preventDefault(); void apply(); }}>
    <p className="review-note">{t("Nothing is added until you choose. Change a title if you like.")}</p>
    <ol className="split-list">{items.map((item, index) => <li key={index} data-on={item.on}>
      <label><input type="checkbox" checked={item.on} disabled={busy} aria-label={t("Add ticket {0}", index + 1)} onChange={event => change(index, { on: event.target.checked })} /><span aria-hidden="true">{index + 1}</span></label>
      <div>
        <input className="split-title" value={item.title} maxLength={200} disabled={busy || !item.on} aria-label={t("Title of ticket {0}", index + 1)} onChange={event => change(index, { title: event.target.value })} />
        {(item.note || item.done || item.coding || after(item).length > 0) && <p className="review-note">{[item.coding ? t('Code') : '', after(item).length ? t('After {0}', after(item).join(', ')) : '', item.note, item.done ? t('Done when: {0}', item.done) : ''].filter(Boolean).join(' · ')}</p>}
      </div>
    </li>)}</ol>
    {answer.rest && <details className="note-preview"><summary>{t("Left out")}</summary><pre>{answer.rest}</pre></details>}
    {!ticket && (view.milestones.length > 0 ? <label className="field">{t("Add to milestone")}
      <select value={milestone} disabled={busy} onChange={event => setMilestone(event.target.value)}>
        {view.milestones.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select></label>
      : <label className="field">{t("Add to a new milestone")}<input value={name} maxLength={300} required disabled={busy} onChange={event => setName(event.target.value)} /></label>)}
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="care-actions">
      <button className="primary" disabled={busy || !chosen.length || chosen.some(item => !item.title.trim())}>{t(chosen.length === 1 ? "Add {0} ticket" : "Add {0} tickets", chosen.length)}</button>
      <button type="button" className="text-button" disabled={busy} onClick={onAgain}>{t("Discard and ask again")}</button>
    </div>
  </form>;
}
