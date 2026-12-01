import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { DECISIONS, effortAgainstPlan, guardsOf, TRIED } from '../../../src/shared/book.ts';
import type { Cause, Decision, Gate, Kept, Review } from '../../../src/shared/book.ts';
import type { Milestone, ProjectView } from '../../../src/shared/projects.ts';
import { answerLines, causeText, decisionText, effortLine, guardLine, keptText } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { Pick, Questions } from './Questions.tsx';

const recall = (label: string, text: string) => text ? <p className="question-recall"><span>{label}</span>{text}</p> : null;
// Below this share the direction has not been tested, so a bad result says nothing about it yet.
const tooLittle = (view: ProjectView, today: string) => (effortAgainstPlan(view.book, view.effort, today)?.share ?? 1) < TRIED;

// The crossing at the end of a stage, or on the day of the bet: what happened, then a decision.
export function GateQuestions({ view, stage, today, state, onDecided, onClose }: {
  view: ProjectView; stage: Milestone | null; today: string; state: ProjectController; onDecided(decision: Decision): void; onClose(): void;
}) {
  const answers = view.book?.lockedAt ? view.book.answers : null, rules = answers ? [...new Set(guardsOf(answers, view.log).map(guardLine))] : [];
  const [gate, setGate] = useState<Omit<Gate, 'decision'> & { decision: Decision | null }>({ happened: '', guards: [], decision: null, why: '' });
  const hold = (text: string, kept: Kept) => set({ guards: [...gate.guards.filter(guard => guard.text !== text), { text, kept }] });
  const set = (part: Partial<typeof gate>) => setGate({ ...gate, ...part });
  const area = (key: 'happened' | 'why', label: string, rows: number) => <textarea rows={rows} maxLength={2000} value={gate[key]} disabled={state.busy} aria-label={label} onChange={event => set({ [key]: event.target.value })} />;
  async function finish() {
    if (!gate.decision) return;
    const decision = gate.decision;
    if (await state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'gate', data: { ...gate, decision } }, stage ? { milestoneId: stage.id } : {}))) onDecided(decision);
  }
  const titles = { happened: t('How did it really go?'), decision: t('Go on, change direction, make it smaller, or stop?') };
  return <Questions label={t('Crossing')} busy={state.busy} error={state.error} finish={gate.decision ? t(decisionText[gate.decision]) : t('Decide')} onFinish={() => void finish()} onClose={onClose} items={[
    { key: 'happened', title: titles.happened, body: <>{area('happened', titles.happened, 3)}
      {rules.map(text => <div className="question-field held" key={text}><span>{text}</span>
        <Pick label={text} value={gate.guards.find(guard => guard.text === text)?.kept ?? null} onChange={kept => hold(text, kept)} options={(['kept', 'lost'] as const).map(key => [key, t(keptText[key])] as const)} /></div>)}
      {recall(t('Effort'), effortLine(view, today))}</> },
    { key: 'decision', title: titles.decision, hint: t('What is spent is spent. Would you begin it today?'), ready: !!gate.decision, body: <>{recall(t('You bet'), answers ? answerLines('bet', answers).join(' · ') : '')}
      {gate.decision && gate.decision !== 'go' && tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. The direction has hardly been tried.')}</p>}
      <Pick label={t('Decision')} value={gate.decision} onChange={decision => set({ decision })} options={DECISIONS.map(key => [key, t(decisionText[key])] as const)} />
      <label className="question-field"><span>{t('Why')}</span>{area('why', t('Why'), 2)}</label></> },
  ]} />;
}

// The review at the end, with the bet beside it.
export function ReviewQuestions({ view, today, state, onClose }: { view: ProjectView; today: string; state: ProjectController; onClose(): void }) {
  const answers = view.book?.lockedAt ? view.book.answers : null;
  const [review, setReview] = useState<Review>({ happened: '', cause: null, next: '', feeling: '' });
  const set = (part: Partial<Review>) => setReview({ ...review, ...part });
  const area = (key: 'happened' | 'next' | 'feeling', label: string, rows: number) => <textarea rows={rows} maxLength={4000} value={review[key]} disabled={state.busy} aria-label={label} onChange={event => set({ [key]: event.target.value })} />;
  const titles = { happened: t('Did it come out as you bet?'), cause: t('What decided it?'), next: t('What will you keep, and what will you change next time?'), feeling: t('How does it feel, and what does it leave you?') };
  return <Questions label={t('Looking back')} busy={state.busy} error={state.error} finish={t('Close the book')} onClose={onClose}
    onFinish={() => void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'review', data: review }), 'The book is closed.').then(saved => { if (saved) onClose(); })} items={[
      { key: 'happened', title: titles.happened, body: <>{recall(t('You bet'), answers ? answerLines('bet', answers).join(' · ') : '')}{area('happened', titles.happened, 3)}</> },
      { key: 'cause', title: titles.cause, body: <>{recall(t('Effort'), effortLine(view, today))}{answers && recall(t('You held on to'), guardsOf(answers, view.log).map(guardLine).join('\n'))}
        {tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. Do not judge the direction yet.')}</p>}
        <Pick label={titles.cause} value={review.cause} onChange={(cause: Cause) => set({ cause })} options={(['direction', 'effort', 'luck', 'unclear'] as const).map(key => [key, t(causeText[key])] as const)} /></> },
      { key: 'next', title: titles.next, hint: t('Judge the decision by what you knew then, not by how it came out.'), body: area('next', titles.next, 3) },
      { key: 'feeling', title: titles.feeling, hint: t('For you alone. A few honest lines are worth more than a report.'), body: area('feeling', titles.feeling, 5) },
    ]} />;
}
