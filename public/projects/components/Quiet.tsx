import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { CalendarIcon } from '../../today/components/Icons.tsx';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';

// A project nothing happened in for a while asks once whether it still goes on. Stopping, with one line why,
// leads to the review, so that a project that fades out is recorded too.
export function Quiet({ days, view, state, onStopped }: { days: number; view: ProjectView; state: ProjectController; onStopped(): void }) {
  const [stopping, setStopping] = useState(false);
  const [why, setWhy] = useState('');
  const answer = (decision: 'go' | 'stop') => state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'gate', data: { happened: '', guards: [], decision, why: why.trim(), idle: true } }), decision === 'go' ? 'Good. It goes on.' : '');
  return <section className="guards due glass" aria-label={t('Still going?')}><div className="guard"><CalendarIcon />
    <p><strong>{t('Nothing happened for {0} days. Is it still going on?', days)}</strong><span>{t('Whatever the answer, it goes into the book.')}</span></p>
    {!stopping && <><button type="button" className="secondary-button" disabled={state.busy} onClick={() => setStopping(true)}>{t('Stop it')}</button>
      <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void answer('go')}>{t('Still going')}</button></>}
    {stopping && <form className="guard-form" aria-label={t('Stop it')} onSubmit={event => { event.preventDefault(); void answer('stop').then(saved => { if (saved) onStopped(); }); }}>
      <label className="question-field"><span>{t('Why does it stop? One line is enough.')}</span><input autoFocus maxLength={2000} value={why} disabled={state.busy} placeholder={t('For example: other work came first, and this lost its point')} onChange={event => setWhy(event.target.value)} /></label>
      <div className="actions"><button type="button" className="secondary-button" onClick={() => setStopping(false)}>{t('Cancel')}</button>
        <button className="secondary-button" disabled={state.busy || !why.trim()}>{t('Stop and look back')}</button></div>
    </form>}
  </div></section>;
}
