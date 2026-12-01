import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { cleanPath, emptyAnswers, missingAnswers } from '../../../src/shared/book.ts';
import type { Answers, Death } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { answerLines, BOOK_QUESTIONS, questionOf, questionText } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { GuessList } from './GuessList.tsx';
import { HoldList } from './HoldList.tsx';
import { ListEditor, RowList } from './ListEditor.tsx';
import { Means } from './Means.tsx';
import { firstPath, PathEditor } from './PathEditor.tsx';
import { Pick, Questions } from './Questions.tsx';

const SAVE_AFTER = 900;
const blankDeath = (): Death => ({ id: crypto.randomUUID(), text: '' });

// Eight questions before a project starts, one at a time. What is written saves itself as a draft; the last
// button locks it and makes the stages and steps that were written.
export function BookQuestions({ view, state, today, onClose }: { view: ProjectView; state: ProjectController; today: string; onClose?: (() => void) | undefined }) {
  const projectId = view.selectedProjectId!, goal = view.projects.find(item => item.id === projectId)?.description ?? '', hasPath = view.milestones.length > 0;
  const [value, setValue] = useState<Answers>(() => view.book?.answers ?? { ...emptyAnswers, want: goal });
  const [firstDeath] = useState(blankDeath);
  // Until something is written there, the path is the end and one empty stage before it. The end follows the goal.
  const [emptyPath] = useState(() => firstPath(''));
  const path = value.path.length ? value.path : [emptyPath[0]!, { ...emptyPath[1]!, title: value.want.replace(/\s+/g, ' ').trim().slice(0, 300) }];
  const draft = useRef(value), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = () => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current); timer.current = undefined;
    void state.keep(() => client.saveBook(projectId, draft.current));
  };
  // Leaving the page keeps what was typed last.
  useEffect(() => save, []);
  const set = (part: Partial<Answers>) => {
    const next = { ...draft.current, ...part };
    draft.current = next; setValue(next);
    clearTimeout(timer.current); timer.current = setTimeout(save, SAVE_AFTER);
  };
  // Stages and steps that were left empty go when the question is left, so that the numbers are right everywhere.
  const move = () => {
    const kept = cleanPath(draft.current.path);
    if (JSON.stringify(kept) !== JSON.stringify(draft.current.path)) set({ path: kept });
    save();
  };
  async function lock() {
    clearTimeout(timer.current); timer.current = undefined;
    // The path may stand as it was suggested: the end alone is one stage.
    const final = hasPath || draft.current.path.length ? draft.current : { ...draft.current, path };
    if (await state.run(() => client.saveBook(projectId, final, true), 'Locked. You can always add to it, but never change it.')) onClose?.();
  }
  const missing = missingAnswers({ ...value, path }, hasPath), deaths = value.deaths.length ? value.deaths : [firstDeath];
  const bodies: Record<BookQuestion, React.ReactNode> = {
    want: <textarea rows={2} maxLength={2000} value={value.want} aria-label={t(questionText.want.title)} placeholder={t('For example: a video of ten minutes, online')} onChange={event => set({ want: event.target.value })} />,
    path: <PathEditor stages={path} disabled={state.busy} onChange={next => set({ path: next })} />,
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
    means: <><Means view={view} state={state} today={today} answers={{ ...value, path }} onChange={set} />
      {missing.length > 0 && <p className="review-note">{t(missing[0] === 'want' ? 'The goal is still missing.' : missing[0] === 'path' ? 'The path still needs at least one stage.' : 'At least one way it may fail is still missing.')}</p>}</>,
  };
  // A project that has stages already keeps them.
  const asked = BOOK_QUESTIONS.filter(key => key !== 'path' || !hasPath), shown = { ...value, path };
  return <Questions label={t('Before the start')} busy={state.busy} error={state.error} finish={t('Lock it and start')} onFinish={() => void lock()} onMove={move} {...(onClose ? { onClose } : {})}
    items={asked.map(key => ({
      key, title: t(questionText[key].title), hint: t(questionText[key].hint), blank: !answerLines(key, key === 'path' ? shown : value).length,
      ready: key === 'want' ? !missing.includes('want') : key === 'path' ? !missing.includes('path') : key === 'means' ? !missing.length : true,
      tools: <AiHelpButton view={view} state={state} help={{ key, title: t(questionText[key].title), written: answerLines(key, value).join('\n'), answers: value }}
        onRows={key === 'deaths' ? more => set({ deaths: [...value.deaths.filter(death => death.text.trim()), ...more.map(text => ({ id: crypto.randomUUID(), text }))].slice(0, 12) }) : undefined} />,
      body: <>{bodies[key]}<Facts facts={view.log.filter(entry => entry.kind === 'fact' && !entry.milestoneId && questionOf(entry.data.question) === key)} state={state} /></>,
    }))} />;
}
