import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { guardsOf } from '../../../src/shared/book.ts';
import type { Side } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { ChevronIcon, PlusIcon, ShieldIcon } from '../../today/components/Icons.tsx';
import { guardLine } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { Pick } from './Questions.tsx';

const SHOWN = 3;

// The rules against failing, in sight the whole time, so that the work does not drift. Under each one is
// what happens without it.
export function Guards({ view, state, working, onAsk, onStep }: { view: ProjectView; state: ProjectController; working: boolean; onAsk(): void; onStep(): void }) {
  const [all, setAll] = useState(false);
  const [drifting, setDrifting] = useState<string | null>(null);
  const [step, setStep] = useState('');
  const [more, setMore] = useState<{ side: Side; cause: string; rule: string } | null>(null);
  const projectId = view.selectedProjectId!, guards = view.book?.lockedAt ? guardsOf(view.book.answers, view.log) : [];
  if (!view.book?.lockedAt) return <section className="guards glass" aria-label={t('What to hold on to')}>
    <div className="guard"><ShieldIcon /><p><strong>{t('Nobody asked yet how this may fail.')}</strong></p>
      <button type="button" className="secondary-button" disabled={state.busy} onClick={onAsk}>{t('Answer the questions')}</button></div>
  </section>;
  const shown = all ? guards : guards.slice(0, SHOWN);
  return <section className="guards glass" aria-label={t('What to hold on to')}>
    {shown.map((guard, index) => {
      const line = guardLine(guard), drifted = view.log.filter(entry => entry.kind === 'signal' && entry.data.text === line).length;
      return <div className="guard" key={index}><ShieldIcon />
        <p><strong>{line}</strong><span>{[guard.rule ? guard.cause && t('Or else: {0}', guard.cause) : t(guard.side === 'direction' ? 'It would fail like this' : 'It would stop like this'), drifted ? t(drifted === 1 ? 'drifted once' : 'drifted {0} times', drifted) : ''].filter(Boolean).join(' · ')}</span></p>
        {working && drifting !== line && <button type="button" className="secondary-button" disabled={state.busy} aria-label={t('I drifted: {0}', line)} onClick={() => { setDrifting(line); setStep(''); }}>{t('I drifted')}</button>}
        {working && drifting === line && <form className="guard-form" aria-label={t('Put it right')} onSubmit={event => {
          event.preventDefault();
          void state.run(() => client.addEntry(projectId, { kind: 'signal', data: { text: line, response: step.trim() } }), step.trim() ? 'Written down. First put it right.' : 'Written down.').then(saved => { if (saved) { setDrifting(null); if (step.trim()) onStep(); } });
        }}>
          <label className="question-field"><span>{t('Which small step puts it right, now?')}</span><input autoFocus maxLength={300} value={step} disabled={state.busy} placeholder={t('One thing you can do today, with a number: read ten pages')} onChange={event => setStep(event.target.value)} /></label>
          <div className="actions"><button type="button" className="secondary-button" onClick={() => setDrifting(null)}>{t('Cancel')}</button>
            <button className="secondary-button" disabled={state.busy}>{t(step.trim() ? 'Do this first' : 'Only write it down')}</button></div>
        </form>}
      </div>;
    })}
    {guards.length > SHOWN && <button type="button" className="more-toggle guard-more" aria-expanded={all} onClick={() => setAll(!all)}><span>{all ? t('Show fewer') : t('{0} more', guards.length - SHOWN)}</span><ChevronIcon /></button>}
    {more ? <form className="guard-form" aria-label={t('Another way it may fail')} onSubmit={event => {
      event.preventDefault();
      void state.run(() => client.addEntry(projectId, { kind: 'addition', data: { question: more.side, text: more.cause.trim(), rule: more.rule.trim() } }), 'Added.').then(saved => { if (saved) { setMore(null); setAll(true); } });
    }}>
      <Pick label={t('Another way it may fail')} value={more.side} onChange={side => setMore({ ...more, side })} options={[['direction', t('Finished, and it failed')], ['effort', t('Never finished')]]} />
      <label className="question-field"><span>{t('Because')}</span><input autoFocus maxLength={500} value={more.cause} disabled={state.busy} onChange={event => setMore({ ...more, cause: event.target.value })} /></label>
      <label className="question-field"><span>{t('So I hold on to')}</span><input maxLength={250} value={more.rule} disabled={state.busy} onChange={event => setMore({ ...more, rule: event.target.value })} /></label>
      <div className="actions"><button type="button" className="secondary-button" onClick={() => setMore(null)}>{t('Cancel')}</button><button className="secondary-button" disabled={state.busy || !more.cause.trim()}>{t('Add')}</button></div>
    </form> : (all || guards.length <= SHOWN) && <button type="button" className="add-row" disabled={state.busy} onClick={() => setMore({ side: 'direction', cause: '', rule: '' })}><PlusIcon />{t('Another way it may fail')}</button>}
  </section>;
}
