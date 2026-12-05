import { t } from './locale.ts';

export function NoteConflict({ latest, onMerge }: { latest: string; onMerge(): void }) {
  return <div className="note-conflict" role="status">
    <strong>{t('Latest saved text')}</strong>
    <p>{latest || t('Empty')}</p>
    <button type="button" className="secondary-button" onClick={onMerge}>{t('Use this version as the base for my draft')}</button>
  </div>;
}
