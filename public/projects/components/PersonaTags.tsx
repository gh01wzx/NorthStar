import { t } from '../../workspace/locale.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';

// Who this project works like, on every page of it. A click shows what they do.
export function PersonaTags({ view, onPersonas }: { view: ProjectView; onPersonas(): void }) {
  const names = view.book?.lockedAt ? view.book.answers.personas : [];
  return names.length ? <div className="persona-tags" role="group" aria-label={t('Personas')}>{names.map(name => <button key={name} type="button" className="persona-tag" title={t('What {0} does', name)} onClick={onPersonas}>{name}</button>)}</div> : null;
}
