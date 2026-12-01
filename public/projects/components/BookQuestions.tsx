import { t } from '../../workspace/locale.ts';
import { useEffect, useRef, useState } from 'react';
import { emptyAnswers, missingAnswers } from '../../../src/shared/book.ts';
import type { Answers } from '../../../src/shared/book.ts';
import { addDays } from '../../../src/shared/calendar.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { answerLines, BOOK_QUESTIONS, questionText } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { HabitPick } from './HabitPick.tsx';
import { GuardList } from './GuardList.tsx';
import { NewHabit } from './NewHabit.tsx';
import { Questions } from './Questions.tsx';
import { Scale } from './Scale.tsx';
import { WayList } from './WayList.tsx';

const SAVE_AFTER = 900;

// Five questions before a project starts, one at a time. What is written saves itself as a draft; the
// last button locks it.
export function BookQuestions({ view, state, today, onClose }: { view: ProjectView; state: ProjectController; today: string; onClose?: (() => void) | undefined }) {
  const projectId = view.selectedProjectId!, goal = view.projects.find(item => item.id === projectId)?.description ?? '';
  const [value, setValue] = useState<Answers>(() => view.book?.answers ?? { ...emptyAnswers, want: goal });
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
  const field = (label: string, text: string, placeholder: string, max: number, change: (text: string) => void) => <label className="question-field"><span>{label}</span>
    <input maxLength={max} value={text} placeholder={placeholder} onChange={event => change(event.target.value)} /></label>;
  const failing = !missingAnswers(value).includes('guards');
  const bodies: Record<BookQuestion, React.ReactNode> = {
    want: <>
      <textarea rows={2} maxLength={2000} value={value.want} aria-label={t(questionText.want.title)} placeholder={t('One thing, with a number if you can')} onChange={event => set({ want: event.target.value })} />
      {field(t('What do you want it for? (optional)'), value.reason, t('You will need this on the day you would rather stop'), 2000, reason => set({ reason }))}
    </>,
    ways: <WayList ways={value.ways} onChange={ways => set({ ways })} />,
    bet: <>
      <div className="question-field"><span>{t('By this day')}</span><div className="chip-row">{[14, 30, 60, 90].map(days => <button key={days} type="button" className={'chip ' + (value.until === addDays(today, days) ? 'selected' : '')} aria-pressed={value.until === addDays(today, days)} onClick={() => set({ until: addDays(today, days) })}>{t('In {0} days', days)}</button>)}
        <input type="date" min={today} value={value.until ?? ''} aria-label={t('By this day')} onChange={event => set({ until: event.target.value || null })} /></div></div>
      {field(t('Besides the thing itself, I expect (optional)'), value.expect, t('In numbers: 20 people come, 5 of them ask something'), 2000, expect => set({ expect }))}
      <div className="question-field"><span>{t('How sure are you that it will be so on that day? {0}', (value.confidence ?? 50) + '%')}</span><Scale label={t('How sure are you?')} value={value.confidence ?? 50} onChange={confidence => set({ confidence })} /></div>
      {field(t('If I lose, it costs at most'), value.lose, t('If you cannot afford this, make it smaller first'), 2000, lose => set({ lose }))}
    </>,
    direction: <>
      <GuardList guards={value.direction} causeLabel={t('It failed because')} causeExample={t('For example: it is all facts and no story')}
        ruleLabel={t('So while I work I hold on to')} ruleExample={t('For example: every part begins with a story')}
        testLabel={cause => cause ? t('Before it is finished, how can I test whether it fails because of this: {0} (optional)', cause) : t('Before it is finished, how can I test whether it fails like this? (optional)')} testExample={t('For example: tell one part to a friend and see whether they stay with it')} onChange={direction => set({ direction })} />
    </>,
    effort: <>
      <GuardList guards={value.effort} causeLabel={t('It stopped because')} causeExample={t('For example: I keep reading and never write')}
        ruleLabel={t('So I hold on to')} ruleExample={t('When, where, how much: at 9 in the evening, 100 words before I read')} onChange={effort => set({ effort })} />
      <div className="question-field"><span>{t('Hours a week')}</span><div className="chip-row">{[1, 2, 3, 5, 10].map(hours => <button key={hours} type="button" className={'chip ' + (value.hours === hours ? 'selected' : '')} aria-pressed={value.hours === hours} onClick={() => set({ hours: value.hours === hours ? null : hours })}>{t('{0} h', hours)}</button>)}
        <input type="number" min={0.5} max={100} step={0.5} value={value.hours ?? ''} aria-label={t('Hours a week')} placeholder={t('Other')} onChange={event => { const hours = Number(event.target.value); set({ hours: hours >= 0.1 && hours <= 100 ? hours : null }); }} /></div></div>
      <HabitPick view={view} value={value.habitIds} onChange={habitIds => set({ habitIds })} />
      <NewHabit state={state} today={today} hours={value.hours} title={value.effort.find(guard => guard.rule)?.rule ?? ''} onMade={id => set({ habitIds: [...draft.current.habitIds, id] })} />
      {!failing && <p className="review-note">{t('Write at least one way it may fail, here or one question back.')}</p>}
    </>,
  };
  return <Questions label={t('Before the start')} busy={state.busy} error={state.error} finish={t('Lock it and start')} onFinish={() => void lock()} onMove={save} {...(onClose ? { onClose } : {})}
    items={BOOK_QUESTIONS.map(key => ({
      key, title: t(questionText[key].title), hint: t(questionText[key].hint), blank: !answerLines(key, value).length,
      ready: key === 'want' ? !!value.want.trim() : key === 'effort' ? failing : true,
      tools: <AiHelpButton view={view} state={state} help={{ key, title: t(questionText[key].title), written: answerLines(key, value).join('\n'), answers: value }} />,
      body: <>{bodies[key]}<Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.data.question === key)} state={state} /></>,
    }))} />;
}
