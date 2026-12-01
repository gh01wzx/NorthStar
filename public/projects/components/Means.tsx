import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import type { Answers, Lack } from '../../../src/shared/book.ts';
import { addDays } from '../../../src/shared/calendar.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { stepNumbers } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { HabitPick } from './HabitPick.tsx';
import { ListEditor, RowList } from './ListEditor.tsx';
import { NewHabit } from './NewHabit.tsx';

const blank = (): Lack => ({ id: crypto.randomUUID(), text: '', stepId: null });

// What the project can use, and what it still needs. What is missing is solved by a step of the path, one
// that is there or one that is added here.
export function Means({ view, state, today, answers, onChange }: { view: ProjectView; state: ProjectController; today: string; answers: Answers; onChange(part: Partial<Answers>): void }) {
  const [first] = useState(blank);
  // A step that was added for what is missing can still get its own words here.
  const [made, setMade] = useState<string[]>([]);
  const existing = view.milestones.length > 0, lacks = answers.lacks.length ? answers.lacks : [first];
  const stages = existing ? view.milestones.filter(stage => !stage.finishedAt).map(({ id, title }) => ({ id, title })) : answers.path.filter(stage => stage.title.trim() || stage.steps.some(step => step.title.trim()));
  const steps = existing ? view.tickets.filter(step => step.status !== 'done' && !view.parts[step.id]).map(step => ({ id: step.id, label: step.title })) : stepNumbers(answers.path).filter(step => /\s\S/.test(step.label));
  const set = (lack: Lack, stepId: string | null, more: Partial<Answers> = {}) => onChange({ lacks: lacks.map(item => item.id === lack.id ? { ...item, stepId } : item), ...more });
  async function solve(lack: Lack, choice: string) {
    const stageId = choice.startsWith('new:') ? choice.slice(4) : '';
    if (!stageId) return set(lack, choice || null);
    const title = t('Get it: {0}', lack.text.trim()).slice(0, 300);
    if (existing) {
      const before = new Set(view.tickets.map(step => step.id));
      let added: string | undefined;
      await state.run(async () => { const next = await client.addTicket({ title, description: '', acceptanceCriteria: '', milestoneId: stageId }); added = next.tickets.find(step => !before.has(step.id))?.id; return next; });
      if (added) set(lack, added);
      return;
    }
    const id = crypto.randomUUID();
    setMade([...made, id]);
    set(lack, id, { path: answers.path.map(stage => stage.id === stageId ? { ...stage, steps: [...stage.steps.filter(step => step.title.trim()), { id, title }] } : stage) });
  }
  const own = (id: string) => answers.path.flatMap(stage => stage.steps).find(step => step.id === id && made.includes(id));
  return <>
    <div className="question-field"><span>{t('By this day')}</span><div className="chip-row">{[14, 30, 60, 90].map(days => <button key={days} type="button" className={'chip ' + (answers.until === addDays(today, days) ? 'selected' : '')} aria-pressed={answers.until === addDays(today, days)} onClick={() => onChange({ until: answers.until === addDays(today, days) ? null : addDays(today, days) })}>{t('In {0} days', days)}</button>)}
      <input type="date" min={today} value={answers.until ?? ''} aria-label={t('By this day')} onChange={event => onChange({ until: event.target.value || null })} /></div></div>
    <div className="question-field"><span>{t(answers.life === 'no' ? 'At most so many hours a week' : 'Hours a week')}</span><div className="chip-row">{[1, 2, 3, 5, 10].map(hours => <button key={hours} type="button" className={'chip ' + (answers.hours === hours ? 'selected' : '')} aria-pressed={answers.hours === hours} onClick={() => onChange({ hours: answers.hours === hours ? null : hours })}>{t('{0} h', hours)}</button>)}
      <input type="number" min={0.5} max={100} step={0.5} value={answers.hours ?? ''} aria-label={t('Hours a week')} placeholder={t('Other')} onChange={event => { const hours = Number(event.target.value); onChange({ hours: hours >= 0.1 && hours <= 100 ? hours : null }); }} /></div></div>
    <HabitPick view={view} value={answers.habitIds} onChange={habitIds => onChange({ habitIds })} />
    <NewHabit state={state} today={today} hours={answers.hours} title={answers.holds.find(hold => hold.text.trim())?.text ?? ''} onMade={id => onChange({ habitIds: [...answers.habitIds, id] })} />
    <div className="question-field"><span>{t('I have')}</span><ListEditor rows={answers.have.length ? answers.have : ['']} label={t('I have')} add={t('One more')} placeholder={index => index ? '' : t('For example: a computer, two free evenings, a friend who edits')} onChange={have => onChange({ have })} /></div>
    <div className="question-field"><span>{t('Still missing')}</span><RowList items={lacks} make={blank} label={t('Still missing')} add={t('One more')} placeholder={index => index ? '' : t('For example: a microphone')} onChange={next => onChange({ lacks: next })}
      beside={lack => lack.text.trim() && stages.length > 0 ? <div className="lack-step"><label><span>{t('I solve it in')}</span>
        <select value={lack.stepId && steps.some(step => step.id === lack.stepId) ? lack.stepId : ''} disabled={state.busy} aria-label={t('The step that gets it: {0}', lack.text)} onChange={event => void solve(lack, event.target.value)}>
          <option value="">{t('Choose a step')}</option>
          {steps.map(step => <option key={step.id} value={step.id}>{step.label}</option>)}
          {stages.map((stage, index) => <option key={stage.id} value={'new:' + stage.id}>{t('+ A new step in: {0}', existing ? stage.title : `${index + 1} ${stage.title}`)}</option>)}
        </select></label>
        {lack.stepId && own(lack.stepId) && <input value={own(lack.stepId)!.title} maxLength={300} aria-label={t('Name of the new step')} onChange={event => onChange({ path: answers.path.map(stage => ({ ...stage, steps: stage.steps.map(step => step.id === lack.stepId ? { ...step, title: event.target.value } : step) })) })} />}
      </div> : null} /></div>
  </>;
}
