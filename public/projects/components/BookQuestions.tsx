import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { DEATHS, emptyAnswers } from '../../../src/shared/book.ts';
import type { Answers, Death } from '../../../src/shared/book.ts';
import { addDays } from '../../../src/shared/calendar.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { ArrowUpIcon, CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';
import { answerLines, BOOK_QUESTIONS, deathText, QUICK, questionText } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { ListEditor } from './ListEditor.tsx';
import { Pick, Questions } from './Questions.tsx';

const SAVE_AFTER = 900, DEATH_LIMIT = 4;
const newDeath = (kind: Death['kind']): Death => ({ kind, cause: '', signal: '', response: '' });

// The questions before a project starts, one at a time. What is written saves itself as a draft; the
// last button locks it.
export function BookQuestions({ view, state, today, onClose }: { view: ProjectView; state: ProjectController; today: string; onClose?: (() => void) | undefined }) {
  const projectId = view.selectedProjectId!, goal = view.projects.find(item => item.id === projectId)?.description ?? '';
  const [value, setValue] = useState<Answers>(() => view.book?.answers ?? { ...emptyAnswers, minimum: goal });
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
  async function lock() {
    clearTimeout(timer.current); timer.current = undefined;
    if (await state.run(() => client.saveBook(projectId, draft.current, true), 'Locked. You can always add to it, but never change it.')) onClose?.();
  }
  const text = (key: 'want' | 'minimum' | 'expect' | 'why' | 'lose' | 'back' | 'left' | 'probe' | 'sign', label: string, rows = 3, placeholder = '') =>
    <textarea rows={rows} maxLength={2000} value={value[key]} aria-label={label} placeholder={placeholder} onChange={event => set({ [key]: event.target.value })} />;
  const deaths = value.deaths.length ? value.deaths : [newDeath('stall')];
  const setDeath = (index: number, part: Partial<Death>) => set({ deaths: deaths.map((death, place) => place === index ? { ...death, ...part } : death) });
  const weakest = value.weakest === null ? '' : value.truths[value.weakest]?.trim() ?? '';
  const habits = (view.habitChoices ?? []).filter(item => item.unit === 'minutes');
  const bodies: Record<BookQuestion, React.ReactNode> = {
    want: <>
      {text('want', t(questionText.want.title))}
      <div className="question-field"><span>{t('How big is it?')}</span><Pick label={t('How big is it?')} value={value.quick ? 'quick' : 'full'} onChange={size => set({ quick: size === 'quick' })}
        options={[['full', t('Big: 10 questions')], ['quick', t('Small: 4 questions')]]} /></div>
    </>,
    minimum: text('minimum', t(questionText.minimum.title)),
    expect: <>
      {text('expect', t(questionText.expect.title))}
      <div className="question-field"><span>{t('How sure are you?')}</span><div className="range-row"><input type="range" min={0} max={100} step={5} value={value.confidence ?? 50} aria-label={t('How sure are you?')} onChange={event => set({ confidence: Number(event.target.value) })} />
        <output>{value.confidence === null ? '–' : value.confidence + '%'}</output></div></div>
    </>,
    others: <>
      <ListEditor rows={value.others.length ? value.others : ['', '']} label={t('Another way')} add={t('Add a way')} max={500} placeholder={t('A way that is really different')} onChange={others => set({ others })} />
      <label className="question-field"><span>{t('Why is this one better?')}</span>{text('why', t('Why is this one better?'), 2)}</label>
    </>,
    truths: <ListEditor rows={value.truths.length ? value.truths : ['']} label={t('It has to be true that')} add={t('Add one')} max={500} placeholder={t('For example: there are people who want to hear about this')}
      onChange={truths => set({ truths, weakest: value.weakest === null ? null : weakestAfter(value.truths, truths, value.weakest) })}
      mark={index => value.truths[index]?.trim() ? <button type="button" className={'chip ' + (value.weakest === index ? 'selected' : '')} aria-pressed={value.weakest === index} onClick={() => set({ weakest: value.weakest === index ? null : index })}>{t('Least sure')}</button> : null} />,
    deaths: <div className="deaths">{deaths.map((death, index) => <section key={index} className="death" aria-label={index ? t('Another one') : t('The most likely one')}>
      <div className="death-top"><strong>{index ? t('Another one') : t('The most likely one')}</strong>
        <button type="button" className="icon-button" disabled={!index} aria-label={t('Move up {0}', death.cause || index + 1)} title={t('Move up')} onClick={() => set({ deaths: deaths.map((item, place) => place === index - 1 ? death : place === index ? deaths[index - 1]! : item) })}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" disabled={deaths.length < 2} aria-label={t('Delete {0}', death.cause || index + 1)} title={t('Delete')} onClick={() => set({ deaths: deaths.filter((_, place) => place !== index) })}><CloseIcon /></button></div>
      <Pick label={t('How it died')} value={death.kind} onChange={kind => setDeath(index, { kind })} options={DEATHS.map(kind => [kind, t(deathText[kind])] as const)} />
      <label className="question-field"><span>{t('Why')}</span><input maxLength={500} value={death.cause} placeholder={t('For example: I keep collecting material and never write')} onChange={event => setDeath(index, { cause: event.target.value })} /></label>
      <label className="question-field"><span>{t('What shows first')}</span><input maxLength={500} value={death.signal} placeholder={t('For example: three days without a line')} onChange={event => setDeath(index, { signal: event.target.value })} /></label>
      <label className="question-field"><span>{t('When I see it, I will')}</span><input maxLength={300} value={death.response} placeholder={t('For example: write 200 bad words at once')} onChange={event => setDeath(index, { response: event.target.value })} /></label>
    </section>)}
      {deaths.length < DEATH_LIMIT && <button type="button" className="add-row" onClick={() => set({ deaths: [...deaths, newDeath(DEATHS.find(kind => !deaths.some(death => death.kind === kind)) ?? 'wrong')] })}><PlusIcon />{t('Add another death')}</button>}
    </div>,
    lose: <>
      <label className="question-field"><span>{t('At worst I lose')}</span>{text('lose', t('At worst I lose'), 2)}</label>
      <label className="question-field"><span>{t('Can I turn back, and how?')}</span>{text('back', t('Can I turn back, and how?'), 2)}</label>
      <label className="question-field"><span>{t('What is left even then')}</span>{text('left', t('What is left even then'), 2, t('A skill, a draft, a person I met'))}</label>
    </>,
    probe: <>{weakest && <p className="question-recall"><span>{t('Least sure')}</span>{weakest}</p>}{text('probe', t(questionText.probe.title), 3, t('For example: tell it to one friend in three minutes and watch their face'))}</>,
    hours: <>
      <div className="question-field"><span>{t('Hours a week')}</span><div className="chip-row">{[1, 2, 3, 5, 10].map(hours => <button key={hours} type="button" className={'chip ' + (value.hours === hours ? 'selected' : '')} aria-pressed={value.hours === hours} onClick={() => set({ hours: value.hours === hours ? null : hours })}>{t('{0} h', hours)}</button>)}
        <input type="number" min={0.5} max={100} step={0.5} value={value.hours ?? ''} aria-label={t('Hours a week')} onChange={event => { const hours = Number(event.target.value); set({ hours: hours >= 0.1 && hours <= 100 ? hours : null }); }} /></div></div>
      {habits.length ? <label className="question-field"><span>{t('Which habit gives it? (optional)')}</span><select value={value.habitId ?? ''} onChange={event => set({ habitId: event.target.value || null })}>
        <option value="">{t('None. I note the minutes with each step.')}</option>{habits.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        : <p className="review-note">{t('You have no timed habit in Personal yet. You can choose one later in Settings.')}</p>}
    </>,
    until: <>
      <div className="question-field"><span>{t('On this day I decide')}</span><div className="chip-row">{[14, 30, 60, 90].map(days => <button key={days} type="button" className={'chip ' + (value.until === addDays(today, days) ? 'selected' : '')} aria-pressed={value.until === addDays(today, days)} onClick={() => set({ until: addDays(today, days) })}>{t('In {0} days', days)}</button>)}
        <input type="date" min={today} value={value.until ?? ''} aria-label={t('On this day I decide')} onChange={event => set({ until: event.target.value || null })} /></div></div>
      <label className="question-field"><span>{t('I go on if I see')}</span>{text('sign', t('I go on if I see'), 2, t('For example: three people read it to the end'))}</label>
    </>,
  };
  const keys = value.quick ? BOOK_QUESTIONS.filter(key => QUICK.includes(key)) : BOOK_QUESTIONS;
  return <Questions label={t('Before the start')} busy={state.busy} error={state.error} finish={t('Lock it and start')} onFinish={() => void lock()} onMove={save} {...(onClose ? { onClose } : {})}
    items={keys.map(key => {
      const rows = key === 'others' ? (more: string[]) => set({ others: [...value.others.filter(item => item.trim()), ...more].slice(0, 12) })
        : key === 'truths' ? (more: string[]) => set({ truths: [...value.truths.filter(item => item.trim()), ...more].slice(0, 12), weakest: value.weakest }) : undefined;
      return {
        key, title: t(questionText[key].title), hint: t(questionText[key].hint),
        ready: key === 'want' ? !!value.want.trim() : key === 'deaths' ? deaths.some(death => death.cause.trim()) : true,
        tools: <AiHelpButton view={view} state={state} help={{ key, title: t(questionText[key].title), written: answerLines(key, value).join('\n'), answers: value }} onRows={rows} />,
        body: <>{bodies[key]}<Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.data.question === key)} state={state} /></>,
      };
    })} />;
}
// The mark stays with its row when rows move or go.
function weakestAfter(before: string[], after: string[], weakest: number): number | null {
  const at = before.findIndex((row, index) => row !== after[index]);
  if (at < 0) return weakest;
  if (after.length > before.length) return weakest >= at ? weakest + 1 : weakest;
  if (after.length < before.length) return weakest === at ? null : weakest > at ? weakest - 1 : weakest;
  const swapped = before[at] === after[at + 1] && before[at + 1] === after[at];
  return !swapped ? weakest : weakest === at ? at + 1 : weakest === at + 1 ? at : weakest;
}
