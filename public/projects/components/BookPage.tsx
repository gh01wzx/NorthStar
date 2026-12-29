import { remoteWorkspace } from '../../workspace/device-connection.ts';
import { t } from '../../workspace/locale.ts';
import { useEffect, useState } from 'react';
import { copyText, openChat, readClipboard } from '../../../src/client/notes.ts';
import type { LogEntry } from '../../../src/shared/book.ts';
import type { ProjectView, TrailEntry } from '../../../src/shared/projects.ts';
import { CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { dayText } from '../../today/review-text.ts';
import { AiAppChoice } from '../../workspace/AiAppChoice.tsx';
import { answerLines, BOOK_QUESTIONS, bookText, dayOf, earlierLines, trailLines, effortLine, entryLines, hoursText, isStory, questionOf, questionText, stageTitle } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';
import { analysisNote } from '../note-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { Facts, PasteBox } from './AiHelp.tsx';
import { AnswerView } from './AnswerView.tsx';
import { PersonaTags } from './PersonaTags.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { DialogPlace } from '../../today/components/ModalSheet.tsx';

// The whole book on one page: the questions as they were locked, what happened, the effort, the review.
export function BookPage({ view, today, state, onPersonas, onClose }: { view: ProjectView; today: string; state: ProjectController; onPersonas(): void; onClose(): void }) {
  const project = view.projects.find(item => item.id === view.selectedProjectId)!, answers = view.book?.answers;
  const [adding, setAdding] = useState<BookQuestion | null>(null);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState('');
  const [asking, setAsking] = useState(false);
  // How the path changed. The book reads without it while it loads.
  const [trail, setTrail] = useState<TrailEntry[]>([]);
  useEffect(() => { let active = true; void client.trail(project.id).then(value => { if (active) setTrail(value); }, () => {}); return () => { active = false; }; }, [project.id, view]);
  const changes = trailLines(view, trail);
  const of = (kind: LogEntry['kind']) => view.log.filter(entry => entry.kind === kind);
  const removable = (entry: LogEntry) => <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Delete {0}', entryLines(view, entry)[0] ?? '')} title={t('Delete')} onClick={() => void state.run(() => client.removeEntry(entry.id))}><CloseIcon /></button>;
  async function copy() {
    const whole = bookText(view, today, trail);
    setCopied((!remoteWorkspace() && await copyText(whole).catch(() => false)) || await navigator.clipboard.writeText(whole).then(() => true, () => false) ? 'Copied.' : 'Could not copy it.');
  }
  const most = Math.max(1, ...view.effort.weeks.map(week => week.minutes));
  const stageEntries = view.log.filter(entry => entry.kind === 'fact' && entry.milestoneId);
  return <main className="project-main book">
    <header className="page-header project-header"><div><h1>{project.title}</h1>{project.description && <p className="project-goal">{t('Goal: {0}', project.description)}</p>}<PersonaTags view={view} onPersonas={onPersonas} /></div>
      <div className="header-actions">
        <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void copy()}>{t('Copy it all')}</button>
        {!remoteWorkspace() && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setAsking(true)}>{t('Let AI read it')}</button>}
        <button type="button" className="secondary-button" disabled={state.busy} onClick={onClose}>{t('Back to the work')}</button>
      </div></header>
    <p className="feedback" role="status" aria-live="polite">{t(copied || state.message)}</p>
    {state.error && <p role="alert" className="error">{t(state.error)}</p>}
    {answers && <section className="book-part glass" aria-label={t('Before the start')}>
      <h2>{t('Before the start')}<span>{view.book?.lockedAt ? t('Locked on {0}.', dayOf(view.book.lockedAt)) : t('Not locked yet.')}</span></h2>
      {BOOK_QUESTIONS.map(key => {
        const lines = answerLines(key, answers, view), more = of('addition').filter(entry => entry.kind === 'addition' && questionOf(entry.data.question) === key);
        const facts = of('fact').filter(entry => entry.kind === 'fact' && !entry.milestoneId && questionOf(entry.data.question) === key);
        // A book of an earlier form shows only what it has.
        if (answers.earlier && !lines.length && !more.length && !facts.length) return null;
        return <article key={key} className="answer" data-question={key}>
          <h3>{t(questionText[key].title)}</h3>{view.book?.lockedAt && <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Add to: {0}', t(questionText[key].title))} title={t('Add to it')} onClick={() => { setAdding(adding === key ? null : key); setText(''); }}><PlusIcon /></button>}
          {lines.length ? <AnswerView question={key} answers={answers} view={view} /> : <p className="answer-empty">{t('Left open.')}</p>}
          {more.map(entry => <p key={entry.id} className="book-more"><span>{t('Added on {0}', dayOf(entry.at))}</span>{entryLines(view, entry).join(' ')}</p>)}
          <Facts facts={facts} state={state} />
          {adding === key && <form className="step-form" onSubmit={event => {
            event.preventDefault();
            void state.run(() => client.addEntry(project.id, { kind: 'addition', data: { question: key, text: text.trim() } }), 'Written down.').then(saved => { if (saved) setAdding(null); });
          }}>
            <textarea rows={2} maxLength={2000} autoFocus value={text} disabled={state.busy} aria-label={t('Add to it')} placeholder={t('The answer above stays as it was.')} onChange={event => setText(event.target.value)} />
            <div className="actions"><button type="button" className="secondary-button" onClick={() => setAdding(null)}>{t('Cancel')}</button><button className="primary" disabled={state.busy || !text.trim()}>{t('Write it down')}</button></div>
          </form>}
        </article>;
      })}
      {earlierLines(answers).length > 0 && <article className="answer"><h3>{t('Asked by an earlier form')}</h3>{earlierLines(answers).map((line, index) => <p key={index}>{line}</p>)}</article>}
    </section>}
    {view.tickets.some(step => step.result) && <section className="book-part glass" aria-label={t('Results')}><h2>{t('Results')}</h2>
      <ul className="book-log">{view.tickets.filter(step => step.result).map(step => <li key={step.id}><time>{step.title}</time><div><p>{step.result}</p></div></li>)}</ul></section>}
    {stageEntries.length > 0 && <section className="book-part glass" aria-label={t('Found on the way')}><h2>{t('Found on the way')}</h2>
      <ul className="book-log">{stageEntries.map(entry => <li key={entry.id}><time>{stageTitle(view, entry)}</time><div>{entryLines(view, entry).map((line, index) => <p key={index}>{line}</p>)}</div>{removable(entry)}</li>)}</ul></section>}
    <section className="book-part glass" aria-label={t('What happened')}><h2>{t('What happened')}</h2>
      {view.log.some(isStory) ? <ul className="book-log">{view.log.filter(isStory).map(entry => <li key={entry.id} data-kind={entry.kind}><time dateTime={entry.at}>{dayOf(entry.at)}</time>
        <div>{entryLines(view, entry).map((line, index) => <p key={index}>{line}</p>)}</div>{entry.kind === 'feeling' && removable(entry)}</li>)}</ul>
        : <p className="review-note">{t('Nothing yet. A line after a step, a sign that showed and every crossing end up here.')}</p>}</section>
    {changes.length > 0 && <section className="book-part glass" aria-label={t('How the path changed')}><h2>{t('How the path changed')}</h2>
      <ul className="book-log">{changes.map((line, index) => <li key={index}><time dateTime={line.at}>{dayOf(line.at)}</time><div><p>{line.text}</p></div></li>)}</ul></section>}
    <section className="book-part glass" aria-label={t('Effort')}><h2>{t('Effort')}</h2>
      <p>{effortLine(view, today)}</p>
      {view.effort.weeks.length > 0 && <ul className="book-weeks">{view.effort.weeks.map(week => <li key={week.week}><span>{t('Week of {0}', dayText(week.week))}</span><i aria-hidden="true"><b style={{ width: week.minutes / most * 100 + '%' }} /></i><span>{hoursText(week.minutes)}</span></li>)}</ul>}</section>
    {of('review').map(entry => <section key={entry.id} className="book-part glass" aria-label={t('Looking back')}><h2>{t('Looking back')}<span>{dayOf(entry.at)}</span></h2>
      {entryLines(view, entry).map((line, index) => <p key={index}>{line}</p>)}</section>)}
    {of('analysis').map(entry => <section key={entry.id} className="book-part glass" aria-label={t('What AI made of it')}><h2>{t('What AI made of it')}<span>{dayOf(entry.at)}</span>{removable(entry)}</h2>
      <pre className="analysis">{entryLines(view, entry).join('')}</pre></section>)}
    <DialogPlace>{asking && <AnalysisWindow view={view} today={today} trail={trail} state={state} onClose={() => setAsking(false)} />}</DialogPlace>
  </main>;
}

// Hands the whole book to an AI app and keeps what it wrote, as text.
function AnalysisWindow({ view, today, trail, state, onClose }: { view: ProjectView; today: string; trail: TrailEntry[]; state: ProjectController; onClose(): void }) {
  const [pasted, setPasted] = useState('');
  const [error, setError] = useState('');
  const note = analysisNote(view, today, trail);
  const keep = (answer: string) => answer.trim() ? void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'analysis', data: { text: answer.trim().slice(0, 60_000) } }), 'Kept.').then(saved => { if (saved) onClose(); })
    : setError('The clipboard is empty. Copy the answer first.');
  return <ProjectDialog title={t('Let AI read it')} locked={state.busy} onClose={onClose}><div className="cut">
    <p className="review-note">{t('It reads the whole book and the hours this project got. Your other habits are not in it.')}</p>
    <AiAppChoice text={note} disabled={state.busy} onOpen={app => openChat(app, note)} label={(app, id) => id === 'claude' ? t('Open a conversation in {0}', app) : t('Copy for {0}', app)} />
    <PasteBox label={t('Keep what is on the clipboard')} pasted={pasted} onPasted={text => { setPasted(text); setError(''); }} onRead={() => keep(pasted)}
      onClipboard={() => { setError(''); void readClipboard().then(text => text || navigator.clipboard.readText().catch(() => '')).then(keep, () => setError('The clipboard is empty. Copy the answer first.')); }} />
    {(error || state.error) && <p role="alert" className="error">{t(error || state.error)}</p>}
  </div></ProjectDialog>;
}
