import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import type { ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { CloseIcon } from '../../today/components/Icons.tsx';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';

// One line after a step, if the owner wants to. A step no habit counts may say how long it took.
export function FeelingLine({ view, step, state, onUndo, onClose }: { view: ProjectView; step: ProjectTicket; state: ProjectController; onUndo(): void; onClose(): void }) {
  const [text, setText] = useState('');
  const [minutes, setMinutes] = useState('');
  const spent = Number(minutes) >= 1 && Number(minutes) <= 1440 ? Math.round(Number(minutes)) : null;
  return <form className="feeling-line" aria-label={t('How was it?')} onSubmit={event => {
    event.preventDefault();
    void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'feeling', data: { text: text.trim(), minutes: spent } }, { ticketId: step.id }), 'Written down.').then(saved => { if (saved) onClose(); });
  }}>
    <p><strong>{t('Done: {0}', step.title)}</strong>
      <button type="button" className="icon-button" aria-label={t('Close')} title={t('Close')} disabled={state.busy} onClick={onClose}><CloseIcon /></button></p>
    <input value={text} maxLength={2000} disabled={state.busy} aria-label={t('How was it?')} placeholder={t('How was it? One line, or nothing')} onChange={event => setText(event.target.value)} />
    <div className="actions">
      {!view.habits?.[step.id] && <label className="feeling-minutes"><input type="number" min={1} max={1440} value={minutes} disabled={state.busy} aria-label={t('Minutes it took')} onChange={event => setMinutes(event.target.value)} />{t('min')}</label>}
      <button type="button" className="secondary-button" disabled={state.busy} aria-label={t('Undo {0}', step.title)} onClick={onUndo}>{t('Undo')}</button>
      <button className="secondary-button" disabled={state.busy || !text.trim() && !spent}>{t('Write it down')}</button>
    </div>
  </form>;
}
