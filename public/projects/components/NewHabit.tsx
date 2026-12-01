import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { createTaskClient } from '../../../src/client/tasks.ts';
import { emptyPlan } from '../../../src/shared/personal.ts';
import { PlusIcon } from '../../today/components/Icons.tsx';
import type { ProjectController } from '../useProject.ts';

const client = createTaskClient();

// Effort lives in Personal, so a project can make its daily habit there without leaving the page.
export function NewHabit({ state, today, hours, title, onMade }: { state: ProjectController; today: string; hours: number | null; title: string; onMade(id: string): void }) {
  const [draft, setDraft] = useState<{ title: string; minutes: string; time: string; starter: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!draft) return <button type="button" className="add-row" onClick={() => setDraft({ title: title.slice(0, 120), minutes: String(Math.max(5, Math.round((hours ?? 3.5) * 60 / 7 / 5) * 5)), time: '', starter: '' })}><PlusIcon />{t('Make a new daily habit for it')}</button>;
  const minutes = Math.round(Number(draft.minutes)), ready = !!draft.title.trim() && !!draft.starter.trim() && minutes >= 1 && minutes <= 1440;
  const set = (part: Partial<typeof draft>) => setDraft({ ...draft, ...part });
  async function make() {
    if (!draft || !ready) return;
    setBusy(true); setError('');
    try {
      const known = new Set((await client.read()).recurrences.map(rule => rule.id));
      const made = (await client.add({ category: 'habit', title: draft.title.trim(), plannedDate: today, frequency: 'daily', mode: 'minutes', unit: 'minutes',
        plan: { ...emptyPlan, time: draft.time, starter: draft.starter.trim(), rate: 100, target: minutes } })).recurrences.find(rule => !known.has(rule.id));
      await state.refresh();
      if (made) onMade(made.id);
      setDraft(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save. Please try again.'); } finally { setBusy(false); }
  }
  return <section className="guard-item" aria-label={t('Make a new daily habit for it')}>
    <label className="question-field"><span>{t('Habit')}</span><input maxLength={300} value={draft.title} disabled={busy} placeholder={t('For example: read every evening')} onChange={event => set({ title: event.target.value })} /></label>
    <label className="question-field"><span>{t('Minutes a day')}</span><input type="number" min={1} max={1440} value={draft.minutes} disabled={busy} onChange={event => set({ minutes: event.target.value })} /></label>
    <label className="question-field"><span>{t('At what time (optional)')}</span><input type="time" value={draft.time} disabled={busy} onChange={event => set({ time: event.target.value })} /></label>
    <label className="question-field"><span>{t('On a bad day, only two minutes of it')}</span><input maxLength={180} value={draft.starter} disabled={busy} placeholder={t('For example: open the book and read one page')} onChange={event => set({ starter: event.target.value })} /></label>
    {error && <p role="alert" className="error">{t(error)}</p>}
    <div className="actions"><button type="button" className="secondary-button" disabled={busy} onClick={() => setDraft(null)}>{t('Cancel')}</button>
      <button type="button" className="secondary-button" disabled={busy || !ready} onClick={() => void make()}>{t('Make the habit')}</button></div>
  </section>;
}
