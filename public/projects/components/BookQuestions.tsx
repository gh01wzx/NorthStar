import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { cleanPath, emptyAnswers, isAnswers, mergeAnswers, missingAnswers } from '../../../src/shared/book.ts';
import { WorkspaceConflict } from '../../../src/client/request.ts';
import { deviceRefresh } from '../../workspace/device-connection.ts';
import type { Answers, Death } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { answerLines, BOOK_QUESTIONS, questionOf, questionText } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { AnswerView } from './AnswerView.tsx';
import { GuessList } from './GuessList.tsx';
import { HoldList } from './HoldList.tsx';
import { ListEditor, RowList } from './ListEditor.tsx';
import { Means } from './Means.tsx';
import { OthersList } from './OthersList.tsx';
import { PencilIcon } from '../../today/components/Icons.tsx';
import { firstPath, PathEditor, wholePath } from './PathEditor.tsx';
import { Pick, Questions } from './Questions.tsx';

const SAVE_AFTER = 900;
const blankDeath = (): Death => ({ id: crypto.randomUUID(), text: '' });

type SavedDraft = { answers: Answers; previous: Answers | null };
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
function draftKey(projectId: string) {
  const slot = 'focusflow.book-editor';
  try {
    const id = sessionStorage.getItem(slot) ?? crypto.randomUUID();
    sessionStorage.setItem(slot, id);
    return slot + '.' + projectId + '.' + id;
  } catch { return slot + '.' + projectId; }
}
function readDraft(key: string): SavedDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null') as SavedDraft | null;
    if (value && isAnswers(value.answers) && (value.previous === null || isAnswers(value.previous))) return value;
  } catch { /* The editor remains usable when local storage is unavailable. */ }
  return null;
}

// Nine questions before a project starts, one at a time, then all the answers on one page to look over.
// What is written saves itself as a draft; the last button locks it and makes the stages and steps that
// were written. `onLocked` follows a lock, so the page can say that all of it is still a guess.
export function BookQuestions({ view, state, today, onClose, onLocked }: { view: ProjectView; state: ProjectController; today: string; onClose?: (() => void) | undefined; onLocked?: () => void }) {
  const projectId = view.selectedProjectId!, goal = view.projects.find(item => item.id === projectId)?.description ?? '', hasPath = view.milestones.length > 0;
  const [key] = useState(() => draftKey(projectId));
  const [blank] = useState(() => ({ ...emptyAnswers, want: goal }));
  const [initial] = useState(() => readDraft(key));
  const [value, setValue] = useState<Answers>(() => initial?.answers ?? view.book?.answers ?? blank);
  const [comparison, setComparison] = useState<Answers | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [recoverable, setRecoverable] = useState(() => {
    try {
      return Object.keys(localStorage).filter(item => item !== key && item.startsWith('focusflow.book-editor.' + projectId + '.'))
        .flatMap(item => { const saved = readDraft(item); return saved ? [{ item, saved }] : []; });
    } catch { return []; }
  });
  const [firstDeath] = useState(blankDeath);
  const [emptyPath] = useState(firstPath);
  // A goal that is not taken apart is one stage, which follows its words.
  const [endId] = useState(() => crypto.randomUUID());
  const pathOf = (answers: Answers) => cleanPath(answers.path).length ? answers.path : wholePath(answers.want).map(stage => ({ ...stage, id: endId }));
  const path = pathOf(value);
  const draft = useRef(value), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const baseline = useRef<Answers | null>(initial ? initial.previous : view.book?.answers ?? null);
  const conflict = useRef<Answers | null>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const mounted = useRef(true);
  function persist() {
    try {
      if (same(draft.current, baseline.current ?? blank)) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify({ answers: draft.current, previous: baseline.current }));
      if (mounted.current) setStorageError(false);
    } catch { if (mounted.current) setStorageError(true); }
  }
  function clearSave() {
    clearTimeout(timer.current); timer.current = undefined;
  }
  function save(final?: Answers): Promise<boolean> {
    clearSave();
    if (saving.current) return saving.current;
    if (conflict.current || !final && same(draft.current, baseline.current ?? blank)) return Promise.resolve(false);
    const answers = final ?? draft.current, previous = baseline.current;
    const write = async () => {
      try {
        const next = await client.saveBook(projectId, answers, !!final, previous);
        const stored = next.book?.answers ?? answers;
        const pending = final ? { answers: stored, conflicts: [] } : mergeAnswers(answers, draft.current, stored);
        const base = { ...stored };
        const retain = <Key extends keyof Answers>(field: Key) => {
          pending.answers[field] = draft.current[field];
          base[field] = answers[field];
        };
        pending.conflicts.forEach(retain);
        draft.current = pending.answers;
        baseline.current = base;
        if (pending.conflicts.length) {
          conflict.current = stored;
          if (mounted.current) setComparison(stored);
        }
        if (mounted.current) setValue(draft.current);
        persist();
        return next;
      } catch (error) {
        if (error instanceof WorkspaceConflict && isAnswers(error.current)) {
          conflict.current = error.current;
          if (mounted.current) setComparison(error.current);
        }
        throw error;
      }
    };
    // A draft saves behind the writing. Only the lock stops everything else.
    const pending = (final ? state.run(write, 'Locked. You can always add to it, but never change it.') : state.background(write)).then(saved => {
      if (saved && mounted.current && !conflict.current && !same(draft.current, baseline.current ?? blank)) {
        clearSave(); timer.current = setTimeout(() => { void save(); }, SAVE_AFTER);
      }
      return saved;
    }).finally(() => { saving.current = null; });
    saving.current = pending;
    return pending;
  };
  useEffect(() => {
    mounted.current = true;
    const retry = () => { void save(); };
    window.addEventListener('online', retry);
    window.addEventListener(deviceRefresh, retry);
    return () => {
      mounted.current = false;
      clearSave();
      window.removeEventListener('online', retry);
      window.removeEventListener(deviceRefresh, retry);
    };
  }, []);
  const set = (part: Partial<Answers>) => {
    const next = { ...draft.current, ...part };
    draft.current = next; setValue(next);
    persist();
    clearSave(); timer.current = setTimeout(() => { void save(); }, SAVE_AFTER);
  };
  // Stages and steps that were left empty go when the question is left, so that the numbers are right everywhere.
  const move = () => {
    const kept = cleanPath(draft.current.path);
    if (JSON.stringify(kept) !== JSON.stringify(draft.current.path)) set({ path: kept });
    void save();
  };
  async function lock() {
    if (saving.current && !await saving.current) return;
    const final = hasPath ? draft.current : { ...draft.current, path: pathOf(draft.current) };
    if (await save(final)) { onLocked?.(); onClose?.(); }
  }
  function chooseComparison(keepMine: boolean) {
    const other = conflict.current;
    if (!other) return;
    const merged = mergeAnswers(baseline.current ?? blank, draft.current, other);
    const keep = <Key extends keyof Answers>(field: Key) => { merged.answers[field] = draft.current[field]; };
    if (keepMine) merged.conflicts.forEach(keep);
    baseline.current = other;
    conflict.current = null;
    setComparison(null);
    setValue(draft.current = merged.answers);
    state.clearError();
    persist();
    void save();
  }
  const missing = missingAnswers({ ...value, path }, hasPath), deaths = value.deaths.length ? value.deaths : [firstDeath];
  const bodies: Record<BookQuestion, React.ReactNode> = {
    want: <textarea rows={2} maxLength={2000} value={value.want} aria-label={t(questionText.want.title)} placeholder={t('For example: a video of ten minutes, online')} onChange={event => set({ want: event.target.value })} />,
    path: <PathEditor goal={value.want} stages={value.path.length ? value.path : emptyPath} onChange={next => set({ path: next })} />,
    guesses: <GuessList guesses={value.guesses} onChange={guesses => set({ guesses })} />,
    deaths: <RowList items={deaths} make={blankDeath} label={t('It may die here')} add={t('Another way it may fail')} placeholder={index => index ? '' : t('For example: it is all facts and no story; I keep reading and never write')} onChange={next => set({ deaths: next })} />,
    holds: <HoldList answers={value} personas={view.personas ?? []} onChange={set} />,
    life: <>
      {view.life?.trim() && <p className="question-recall"><span>{t('The life you want')}</span>{view.life.trim()}</p>}
      <Pick label={t(questionText.life.title)} value={value.life} onChange={life => set({ life: value.life === life ? null : life })} options={[['yes', t('It helps')], ['no', t('It does not help')]]} />
      {value.life === 'yes' && <><label className="question-field"><span>{t('Because when this is done, it brings me')}</span><input maxLength={2000} value={value.gain} onChange={event => set({ gain: event.target.value })} /></label>
        <label className="question-field"><span>{t('and that helps me')}</span><input maxLength={2000} value={value.helps} onChange={event => set({ helps: event.target.value })} /></label></>}
      {value.life === 'no' && <p className="review-note">{t('It does not, so I mind how much time and strength I give it.')}</p>}
    </>,
    losses: <ListEditor rows={value.losses.length ? value.losses : ['']} label={t('I lose')} add={t('One more')} placeholder={index => index ? '' : t('For example: two months of evenings')} onChange={losses => set({ losses })} />,
    means: <Means view={view} state={state} today={today} answers={{ ...value, path }} onChange={set} />,
    others: <OthersList others={value.others ?? []} onChange={others => set({ others })} />,
  };
  // A project that has stages already keeps them.
  const asked = BOOK_QUESTIONS.filter(key => key !== 'path' || !hasPath), shown = { ...value, path };
  // Every answer on one page before the lock, each with the way back to its question.
  const summary = (go: (key: string) => void) => <>
    <div className="answers">{asked.map(key => {
      const title = t(questionText[key].title);
      return <section key={key} className="answer" data-question={key}>
        <h3>{title}</h3>
        <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Edit {0}', title)} title={t('Edit')} onClick={() => go(key)}><PencilIcon /></button>
        {answerLines(key, shown, view).length ? <AnswerView question={key} answers={shown} view={view} /> : <p className="answer-empty">{t('Skipped')}</p>}
      </section>;
    })}</div>
    {missing.length > 0 && <p className="review-note">{t(missing[0] === 'want' ? 'The goal is still missing.' : missing[0] === 'path' ? 'The path still needs at least one stage.' : 'At least one way it may fail is still missing.')}</p>}
  </>;
  return <>
    {storageError && <p role="alert">{t('This device could not keep a local draft. Keep this editor open until the save completes.')}</p>}
    {recoverable.length > 0 && same(value, baseline.current ?? blank) && <details>
      <summary>{t('Other drafts saved on this device')}</summary>
      {recoverable.map(recovery => <p key={recovery.item}>
        <button type="button" className="secondary-button" onClick={() => {
          baseline.current = recovery.saved.previous;
          setValue(draft.current = recovery.saved.answers);
          persist();
          setRecoverable(current => current.filter(item => item !== recovery));
        }}>{t('Open draft')}</button> {recovery.saved.answers.want}
      </p>)}
    </details>}
    {comparison && <section className="settings-section" aria-label={t('Compare answers')}>
      {mergeAnswers(baseline.current ?? blank, value, comparison).conflicts.map(field => <details key={field}>
        <summary>{t('Answers changed in both drafts')}</summary>
        <p>{t('Your answer')}</p><pre className="analysis">{typeof value[field] === 'string' ? value[field] : JSON.stringify(value[field], null, 2)}</pre>
        <p>{t('Saved answer')}</p><pre className="analysis">{typeof comparison[field] === 'string' ? comparison[field] : JSON.stringify(comparison[field], null, 2)}</pre>
      </details>)}
      <div className="actions">
        <button type="button" className="secondary-button" onClick={() => chooseComparison(false)}>{t('Use saved answers for conflicts')}</button>
        <button type="button" className="secondary-button" onClick={() => chooseComparison(true)}>{t('Keep my answers for conflicts')}</button>
      </div>
    </section>}
    <Questions label={t('Before the start')} busy={state.busy || !!comparison} error={state.error} finish={t('Confirm and start')} onFinish={() => void lock()} onMove={move} {...(onClose ? { onClose } : {})}
    items={[...asked.map(key => ({
      key, title: t(questionText[key].title), hint: t(questionText[key].hint), blank: !answerLines(key, value).length,
      ready: key === 'want' ? !missing.includes('want') : key === 'path' ? !missing.includes('path') : true,
      tools: <AiHelpButton view={view} state={state} help={{ key, title: t(questionText[key].title), written: answerLines(key, value).join('\n'), answers: value }}
        onRows={key === 'deaths' ? more => set({ deaths: [...value.deaths.filter(death => death.text.trim()), ...more.map(text => ({ id: crypto.randomUUID(), text }))].slice(0, 12) }) : undefined} />,
      body: <>{bodies[key]}<Facts facts={view.log.filter(entry => entry.kind === 'fact' && !entry.milestoneId && questionOf(entry.data.question) === key)} state={state} /></>,
    })), { key: 'summary', title: t('Look it over before you start'), ready: !missing.length,
      hint: t('Change what is not right. Once you confirm, the answers are locked: you can add to them, never change them.'), body: summary }]} />
  </>;
}
