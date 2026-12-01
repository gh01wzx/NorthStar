import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { DECISIONS, effortAgainstPlan, TRIED } from '../../../src/shared/book.ts';
import type { Cause, Decision, Gate, Review } from '../../../src/shared/book.ts';
import type { Milestone, ProjectView } from '../../../src/shared/projects.ts';
import { causeText, deathLine, decisionText, effortLine, effortText, signalText } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { Pick, Questions } from './Questions.tsx';

const recall = (label: string, text: string) => text ? <p className="question-recall"><span>{label}</span>{text}</p> : null;
// Below this share the direction has not been tested, so a bad result says nothing about it yet.
const tooLittle = (view: ProjectView, today: string) => (effortAgainstPlan(view.book, view.effort, today)?.share ?? 1) < TRIED;

// The crossing at the end of a stage, or on the day written down before: four questions, then a decision.
export function GateQuestions({ view, stage, today, state, onDecided, onClose }: {
  view: ProjectView; stage: Milestone | null; today: string; state: ProjectController; onDecided(decision: Decision): void; onClose(): void;
}) {
  const answers = view.book?.lockedAt ? view.book.answers : null, death = answers?.deaths[0];
  const [gate, setGate] = useState<Omit<Gate, 'decision'> & { decision: Decision | null }>({ happened: '', effort: null, signal: null, assumption: '', decision: null, why: '' });
  const set = (part: Partial<typeof gate>) => setGate({ ...gate, ...part });
  const area = (key: 'happened' | 'assumption' | 'why', label: string, rows = 3) => <textarea rows={rows} maxLength={2000} value={gate[key]} disabled={state.busy} aria-label={label} onChange={event => set({ [key]: event.target.value })} />;
  async function finish() {
    if (!gate.decision) return;
    const decision = gate.decision;
    if (await state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'gate', data: { ...gate, decision } }, stage ? { milestoneId: stage.id } : {}))) onDecided(decision);
  }
  const titles = { happened: t('What did you think would happen, and what really happened?'), effort: t('Was the effort enough?'), signal: t('Did the sign of its death show? Which belief changed?'), decision: t('Go on, change direction, make it smaller, or stop?') };
  return <Questions label={t('Crossing')} busy={state.busy} error={state.error} finish={gate.decision ? t(decisionText[gate.decision]) : t('Decide')} onFinish={() => void finish()} onClose={onClose} items={[
    { key: 'happened', title: titles.happened, body: <>{recall(t('You thought'), stage?.description ?? answers?.expect ?? '')}{area('happened', titles.happened)}</> },
    { key: 'effort', title: titles.effort, hint: t('Too little effort says nothing about the direction yet.'), body: <>{recall(t('Counted'), effortLine(view, today))}
      <Pick label={titles.effort} value={gate.effort} onChange={effort => set({ effort })} options={(['enough', 'short'] as const).map(key => [key, t(effortText[key])] as const)} /></> },
    { key: 'signal', title: titles.signal, body: <>{death && recall(t('Most likely it dies of'), deathLine(death))}
      <Pick label={t('The sign')} value={gate.signal} onChange={signal => set({ signal })} options={(['no', 'some', 'yes'] as const).map(key => [key, t(signalText[key])] as const)} />
      {answers && answers.truths.length > 0 && recall(t('It had to be true that'), answers.truths.join(' · '))}{area('assumption', t('Which belief changed?'), 2)}</> },
    { key: 'decision', title: titles.decision, hint: t('What is spent is spent. Would you begin it today?'), ready: !!gate.decision, body: <>{recall(t('I go on if I see'), answers?.sign ?? '')}
      {gate.decision && gate.decision !== 'go' && tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. The direction has hardly been tried.')}</p>}
      <Pick label={t('Decision')} value={gate.decision} onChange={decision => set({ decision })} options={DECISIONS.map(key => [key, t(decisionText[key])] as const)} />
      <label className="question-field"><span>{t('Why')}</span>{area('why', t('Why'), 2)}</label></> },
  ]} />;
}

// The review at the end, with what was expected beside it.
export function ReviewQuestions({ view, today, state, onClose }: { view: ProjectView; today: string; state: ProjectController; onClose(): void }) {
  const answers = view.book?.lockedAt ? view.book.answers : null;
  const [review, setReview] = useState<Review>({ happened: '', cause: null, keep: '', change: '', feeling: '', left: '' });
  const set = (part: Partial<Review>) => setReview({ ...review, ...part });
  const area = (key: 'happened' | 'keep' | 'change' | 'feeling' | 'left', label: string, rows = 3) => <textarea rows={rows} maxLength={4000} value={review[key]} disabled={state.busy} aria-label={label} onChange={event => set({ [key]: event.target.value })} />;
  const expected = answers ? [answers.expect, answers.confidence === null ? '' : t('How sure: {0}', answers.confidence + '%')].filter(Boolean).join(' · ') : '';
  const titles = { expected: t('This is what you expected. What really happened?'), cause: t('What decided it?'), again: t('What would you do again, and what differently?'), feeling: t('How does it feel?'), left: t('What does it leave behind?') };
  return <Questions label={t('Looking back')} busy={state.busy} error={state.error} finish={t('Close the book')} onClose={onClose}
    onFinish={() => void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'review', data: review }), 'The book is closed.').then(saved => { if (saved) onClose(); })} items={[
      { key: 'happened', title: titles.expected, body: <>{recall(t('You wanted'), answers?.want ?? '')}{recall(t('You expected'), expected)}{area('happened', titles.expected)}</> },
      { key: 'cause', title: titles.cause, body: <>{recall(t('Counted'), effortLine(view, today))}
        {tooLittle(view, today) && <p className="question-warning">{t('It got less than 60% of the planned time. Do not judge the direction yet.')}</p>}
        <Pick label={titles.cause} value={review.cause} onChange={(cause: Cause) => set({ cause })} options={(['direction', 'effort', 'luck', 'unclear'] as const).map(key => [key, t(causeText[key])] as const)} /></> },
      { key: 'again', title: titles.again, hint: t('Judge the decision by what you knew then, not by how it came out.'), body: <><label className="question-field"><span>{t('What I would do again')}</span>{area('keep', t('What I would do again'), 2)}</label>
        <label className="question-field"><span>{t('What I would do differently')}</span>{area('change', t('What I would do differently'), 2)}</label></> },
      { key: 'feeling', title: titles.feeling, hint: t('For you alone. A few honest lines are worth more than a report.'), body: area('feeling', titles.feeling, 5) },
      { key: 'left', title: titles.left, hint: t('A skill, a draft, a habit, a person, a method for the next time.'), body: area('left', titles.left) },
    ]} />;
}
