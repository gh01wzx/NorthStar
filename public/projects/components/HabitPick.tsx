import { t } from '../../workspace/locale.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';

// The timed habits of Personal. Those that are chosen give their minutes to the project.
export function HabitPick({ view, value, disabled = false, onChange }: { view: ProjectView; value: string[]; disabled?: boolean; onChange(ids: string[]): void }) {
  const habits = (view.habitChoices ?? []).filter(item => item.unit === 'minutes');
  return <div className="question-field"><span>{t('Counted by these habits (optional)')}</span>
    {habits.length ? <div className="chip-row" role="group" aria-label={t('Counted by these habits (optional)')}>{habits.map(item => <button key={item.id} type="button" className={'chip ' + (value.includes(item.id) ? 'selected' : '')}
      aria-pressed={value.includes(item.id)} disabled={disabled} onClick={() => onChange(value.includes(item.id) ? value.filter(id => id !== item.id) : [...value, item.id])}>{item.title}</button>)}</div>
      : <p className="review-note">{t('There is no habit in Personal yet that is recorded in minutes.')}</p>}
  </div>;
}
