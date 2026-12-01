import { t } from '../../workspace/locale.ts';
import { guardsOf } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { ShieldIcon } from '../../today/components/Icons.tsx';
import { guardLine } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';

// The rules against failing, in sight the whole time, so that the work does not drift. Under each one is
// what happens without it.
export function Guards({ view, state, working, onAsk }: { view: ProjectView; state: ProjectController; working: boolean; onAsk(): void }) {
  const guards = view.book?.lockedAt ? guardsOf(view.book.answers) : [];
  if (!guards.length) return <section className="guards glass" aria-label={t('What to hold on to')}>
    <div className="guard"><ShieldIcon /><p><strong>{t('Nobody asked yet how this may fail.')}</strong></p>
      <button type="button" className="secondary-button" disabled={state.busy} onClick={onAsk}>{t('Answer the questions')}</button></div>
  </section>;
  return <section className="guards glass" aria-label={t('What to hold on to')}>{guards.map(guard => {
    const line = guardLine(guard), drifted = view.log.filter(entry => entry.kind === 'signal' && entry.data.text === line).length;
    return <div className="guard" key={guard.side}><ShieldIcon />
      <p><strong>{line}</strong><span>{[guard.rule ? guard.cause && t('Or else: {0}', guard.cause) : t(guard.side === 'direction' ? 'It would fail like this' : 'It would stop like this'), drifted ? t(drifted === 1 ? 'drifted once' : 'drifted {0} times', drifted) : ''].filter(Boolean).join(' · ')}</span></p>
      {working && <button type="button" className="secondary-button" disabled={state.busy} aria-label={t('I drifted: {0}', line)} title={t('Writes it down and makes putting it right the step in front')}
        onClick={() => void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'signal', data: { text: line, response: guard.rule ? t('Put it right: {0}', guard.rule) : t('Get away from it: {0}', guard.cause) } }), 'Written down. First put it right.')}>{t('I drifted')}</button>}
    </div>;
  })}</section>;
}
