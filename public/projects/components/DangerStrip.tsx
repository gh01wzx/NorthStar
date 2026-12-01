import { t } from '../../workspace/locale.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';

// The most likely way this project dies, in sight the whole time, so that the work does not drift.
export function DangerStrip({ view, state, working, onAsk }: { view: ProjectView; state: ProjectController; working: boolean; onAsk(): void }) {
  const death = view.book?.lockedAt ? view.book.answers.deaths[0] : undefined;
  if (!death) return <section className="danger-strip" aria-label={t('How it may die')} data-empty>
    <div><strong>{t('Nobody asked yet how this may die.')}</strong></div>
    <button type="button" className="secondary-button" disabled={state.busy} onClick={onAsk}>{t('Answer the questions')}</button>
  </section>;
  const shown = view.log.filter(entry => entry.kind === 'signal').length;
  return <section className="danger-strip" aria-label={t('How it may die')}>
    <div>
      <strong>{t('Most likely it dies of: {0}', death.cause)}</strong>
      {(death.signal || death.response) && <span>{[death.signal && t('First sign: {0}', death.signal), death.response && t('Then: {0}', death.response), shown ? t(shown === 1 ? 'It showed once' : 'It showed {0} times', shown) : ''].filter(Boolean).join(' · ')}</span>}
    </div>
    {working && <button type="button" className="secondary-button" disabled={state.busy} title={t('Writes it into the book and puts your answer to it in front')}
      onClick={() => void state.run(() => client.addEntry(view.selectedProjectId!, { kind: 'signal', data: { text: death.signal || death.cause, response: death.response } }), death.response ? 'Written down. Your own answer is in front now.' : 'Written down.')}>{t('It showed')}</button>}
  </section>;
}
