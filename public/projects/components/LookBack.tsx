import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { DECISIONS, effortAgainstPlan, MET, TRIED } from '../../../src/shared/book.ts';
import type { Cause, Decision, Gate, Kept, Review } from '../../../src/shared/book.ts';
import type { Milestone, ProjectView } from '../../../src/shared/projects.ts';
import { answerLines, causeText, decisionText, effortLine, guardLines, keptText, metText, resultLines } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { Pick, Questions } from './Questions.tsx';

const recall = (label: string, text: string) => text ? <p className="question-recall"><span>{label}</span>{text}</p> : null;
// Below this share the direction has not been tested, so a bad result says nothing about it yet.
const tooLittle = (view: ProjectView, today: string) => (effortAgainstPlan(view.book, view.effort, today)?.share ?? 1) < TRIED;

// The crossing at the end of a stage, or on the day of the bet: what there is now, then a decision.
export function GateQuestions({ view, stage, today, state, onDecided, onClose }: {
  view: ProjectView; stage: Milestone | null; today: string; state: ProjectController; onDecided(decision: Decision): void; onClose(): void;
}) {
  const answers = view.book?.lockedAt ? view.book.answers : null, rules = guardLines(view), results = stage ? resultLines(view, stage.id).join('\n') : '';
  const [gate, setGate] = useState<Omit<Gate, 'decision' | 'guards'> & { decision: Decision | null; held: Record<string, Kept | 'later'> }>({ happened: results, surprise: '', held: {}, decision: null, why: '' });
  const set = (part: Partial<typeof gate>) => setGate(old => ({ ...old, ...part }));
  const drifts = (text: string) => view.log.filter(entry => entry.kind === 'signal' && entry.data.text === text).length;
  const area = (key: 'happened' | 'surprise' | 'why', label: string, placeholder: string, rows = 2) => <textarea rows={rows} maxLength={2000} value={gate[key]} disabled={state.busy} aria-label={label} placeholder={placeholder} onChange={event => set({ [key]: event.target.value })} />;
  async function finish() {
    const { decision, held, ...rest } = gate;
    if (!decision) return;
    // The results stay with their steps, so only what was written besides them is kept here. A rule whose
    // time has not come is left out.
    const guards = rules.flatMap(text => held[text] === 'kept' || held[text] === 'lost' ? [{ text, kept: held[text] }] : []);
    const data: Gate = { ...rest, happened: rest.happened.trim() === results ? '' : rest.happened, guards, decision };
    if (await state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'gate', data }, stage ? { milestoneId: stage.id } : {}))) onDecided(decision);
  }
  const titles = { happened: stage ? t('{0}: what exactly do you have now?', stage.title) : t('What exactly do you have now?'), decision: t('Go on, change direction, make it smaller, or stop?') };
  return <Questions label={t('Crossing')} busy={state.busy} error={state.error} finish={gate.decision ? t(decisionText[gate.decision]) : t('Decide')} onFinish={() => void finish()} onClose={onClose} items={[
    { key: 'happened', title: titles.happened, hint: t(results ? 'These are the results you wrote down. Add what is missing.' : 'Things and numbers, no judgement.'), body: <>
      {area('happened', titles.happened, t('For example: three books read, 42 notes'), Math.min(8, results.split('\n').length + 1))}
      <label className="question-field"><span>{t('What came out differently than you thought?')}</span>{area('surprise', t('What came out differently than you thought?'), t('For example: two books told the same stories, the third was the good one'))}</label>
      {rules.length > 0 && <div className="question-field"><span>{t('Did you hold on to it?')}</span>{rules.map(text => <div className="held" key={text}><p>{text}{drifts(text) > 0 && <small>{t(drifts(text) === 1 ? 'drifted once' : 'drifted {0} times', drifts(text))}</small>}</p>
        <Pick label={text} value={gate.held[text] ?? null} onChange={kept => set({ held: { ...gate.held, [text]: kept } })} options={[['kept', t(keptText.kept)], ['lost', t(keptText.lost)], ['later', t('Its time has not come')]]} /></div>)}</div>}
      {recall(t('Effort'), effortLine(view, today))}</> },
    { key: 'decision', title: titles.decision, hint: t('What is spent is spent. Would you begin it today?'), ready: !!gate.decision, body: <>{recall(t('You bet'), answers ? answerLines('bet', answers).join(' · ') : '')}
      {recall(t('You want it for'), answers?.reason ?? '')}
      {gate.decision && gate.decision !== 'go' && tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. The direction has hardly been tried.')}</p>}
      <Pick label={t('Decision')} value={gate.decision} onChange={decision => set({ decision })} options={DECISIONS.map(key => [key, t(decisionText[key])] as const)} />
      <label className="question-field"><span>{t('Which fact speaks for it?')}</span>{area('why', t('Which fact speaks for it?'), t('A fact, not a feeling: two of three friends listened to the end'))}</label></> },
  ]} />;
}

// The review at the end, with the bet beside it.
export function ReviewQuestions({ view, today, state, onClose }: { view: ProjectView; today: string; state: ProjectController; onClose(): void }) {
  const answers = view.book?.lockedAt ? view.book.answers : null;
  const [review, setReview] = useState<Review>({ happened: '', met: null, cause: null, next: '', feeling: '' });
  const set = (part: Partial<Review>) => setReview(old => ({ ...old, ...part }));
  const area = (key: 'happened' | 'next' | 'feeling', label: string, rows: number, placeholder = '') => <textarea rows={rows} maxLength={4000} value={review[key]} disabled={state.busy} aria-label={label} placeholder={placeholder} onChange={event => set({ [key]: event.target.value })} />;
  const titles = { happened: t('Did it come out as you bet?'), cause: t('What decided it?'), next: t('What will you keep, and what will you change next time?'), feeling: t('How does it feel, and what does it leave you?') };
  return <Questions label={t('Looking back')} busy={state.busy} error={state.error} finish={t('Close the book')} onClose={onClose}
    onFinish={() => void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'review', data: review }), 'The book is closed.').then(saved => { if (saved) onClose(); })} items={[
      { key: 'happened', title: titles.happened, body: <>{recall(t('You bet'), answers ? [answers.want, ...answerLines('bet', answers)].join(' · ') : '')}
        <Pick label={titles.happened} value={review.met} onChange={met => set({ met })} options={MET.map(key => [key, t(metText[key])] as const)} />
        {area('happened', titles.happened, 3, t('What there is now, in things and numbers'))}</> },
      { key: 'cause', title: titles.cause, body: <>{recall(t('Effort'), effortLine(view, today))}{recall(t('You wanted to hold on to'), guardLines(view).join('\n'))}
        {tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. Do not judge the direction yet.')}</p>}
        <Pick label={titles.cause} value={review.cause} onChange={(cause: Cause) => set({ cause })} options={(['direction', 'effort', 'luck', 'unclear'] as const).map(key => [key, t(causeText[key])] as const)} /></> },
      { key: 'next', title: titles.next, hint: t('Judge the decision by what you knew then, not by how it came out.'), body: area('next', titles.next, 3, t('For example: keep the early test; write the first page in the first week')) },
      { key: 'feeling', title: titles.feeling, hint: t('For you alone. A few honest lines are worth more than a report.'), body: area('feeling', titles.feeling, 5) },
    ]} />;
}
