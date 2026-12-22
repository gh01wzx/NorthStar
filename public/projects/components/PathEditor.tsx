import { t } from '../../workspace/locale.ts';
import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { LIST_LIMIT } from '../../../src/shared/book.ts';
import type { PlanStage } from '../../../src/shared/book.ts';
import { inOrder, moved, ownersFor, parentOf, partsOf, without } from '../../../src/shared/stages.ts';
import { ArrowUpIcon, CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

const stepRow = () => ({ id: crypto.randomUUID(), title: '' });
const stageRow = (title = '', parent: string | null = null): PlanStage => ({ id: crypto.randomUUID(), title: title.replace(/\s+/g, ' ').trim().slice(0, 300), steps: [], parent });
// One stage that waits for its name and its first step.
export const firstPath = (): PlanStage[] => [{ ...stageRow(), steps: [stepRow()] }];
// A goal that nobody took apart is one stage.
export const wholePath = (goal: string): PlanStage[] => goal.trim() ? [stageRow(goal)] : [];

// The goal taken apart: stages, the stages those are made of, and the small steps that make each. `stages`
// is in the order it is done in, so what a stage is made of stands inside it, above its own steps. Enter
// goes on: from a stage to its steps, and from an empty step to the next stage.
export function PathEditor({ goal, stages: written, disabled = false, onChange }: { goal: string; stages: PlanStage[]; disabled?: boolean; onChange(stages: PlanStage[]): void }) {
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focus.current) return;
    list.current?.querySelector<HTMLInputElement>(`[data-row="${focus.current}"]`)?.focus();
    focus.current = null;
  });
  const stages = inOrder(written), full = stages.length >= LIST_LIMIT, named = stages.filter(stage => stage.title.trim());
  const put = (next: PlanStage[], row?: string) => { focus.current = row ?? null; onChange(next); };
  const change = (id: string, part: Partial<PlanStage>, all = stages) => all.map(stage => stage.id === id ? { ...stage, ...part } : stage);
  function addStage(parent: string | null, all = stages) {
    const stage = stageRow('', parent);
    if (!full) put(inOrder([...all, stage]), stage.id);
  }
  function addStep({ id, steps }: PlanStage, after: number, all = stages) {
    const step = stepRow();
    if (steps.length < LIST_LIMIT) put(change(id, { steps: [...steps.slice(0, after), step, ...steps.slice(after)] }, all), step.id);
  }
  function removeStage(stage: PlanStage) {
    const at = stages.indexOf(stage);
    put(without(stages, stage.id), (stages[at + 1] ?? stages[at - 1])?.id);
  }
  const leave = (event: KeyboardEvent<HTMLInputElement>) => event.currentTarget.form?.querySelector<HTMLElement>('.actions .primary')?.focus();
  // On to what is done after this stage: the stage it belongs to, the next one, or a new one.
  function onward(stage: PlanStage, kept: PlanStage[], event: KeyboardEvent<HTMLInputElement>) {
    const next = kept[stages.indexOf(stage) + 1];
    if (next && next.title.trim() && next.id === stage.parent && !next.steps.length) addStep(next, 0, kept);
    else if (next) put(kept, next.id);
    else if (stage.title.trim() && !full) addStage(null, kept);
    else { onChange(kept); leave(event); }
  }
  function inStage(event: KeyboardEvent<HTMLInputElement>, stage: PlanStage) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!stage.title.trim()) leave(event);
      else if (stage.steps[0]) put([...stages], stage.steps[0].id);
      else addStep(stage, 0);
    }
    if (event.key === 'Backspace' && !stage.title && stages.length > 1 && !stage.steps.some(step => step.title.trim())) { event.preventDefault(); removeStage(stage); }
  }
  function inStep(event: KeyboardEvent<HTMLInputElement>, stage: PlanStage, place: number) {
    if (event.nativeEvent.isComposing) return;
    const step = stage.steps[place]!, next = stage.steps[place + 1], rest = stage.steps.filter(item => item !== step);
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!step.title.trim()) onward(stage, change(stage.id, { steps: rest }), event);
      else if (next && !next.title.trim()) put([...stages], next.id);
      else addStep(stage, place + 1);
    }
    if (event.key === 'Backspace' && !step.title) { event.preventDefault(); put(change(stage.id, { steps: rest }), stage.steps[place - 1]?.id ?? stage.id); }
  }
  const swap = (stage: PlanStage, place: number) => stage.steps.map((step, index) => index === place ? stage.steps[place - 1]! : index === place - 1 ? stage.steps[place]! : step);
  function card(stage: PlanStage): ReactNode {
    const number = stages.indexOf(stage) + 1, owner = parentOf(stages, stage), parts = partsOf(stages, stage.id), beside = partsOf(stages, owner?.id ?? null);
    const name = stage.title.trim() || String(number), owners = ownersFor(stages, stage.id).filter(item => item.title.trim());
    return <section key={stage.id} className="path-stage" aria-label={t('Stage {0}', number)}>
      <div className="row"><span className="map-number" aria-hidden="true">{number}</span>
        <input value={stage.title} maxLength={300} disabled={disabled} data-row={stage.id} aria-label={t('Stage {0}', number)}
          placeholder={owner?.title.trim() ? t('What “{0}” is made of, so it comes first', owner.title.trim()) : t('One thing it is made of, that you can point at: the sound')}
          onChange={event => onChange(change(stage.id, { title: event.target.value }))} onKeyDown={event => inStage(event, stage)} />
        <button type="button" className="icon-button" disabled={disabled || beside[0] === stage} aria-label={t('Move up {0}', name)} title={t('Move up')} onClick={() => onChange(moved(stages, stage.id, -1))}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" disabled={disabled || stages.length < 2} aria-label={t('Delete {0}', name)} title={t('Delete')} onClick={() => removeStage(stage)}><CloseIcon /></button></div>
      {parts.length > 0 && <div className="path-parts">{parts.map(card)}</div>}
      {parts.length > 0 && stage.steps.length > 0 && <p className="path-then">{t('With that there, these small steps:')}</p>}
      {stage.steps.map((step, place) => <div className="row path-step" key={step.id}><span className="row-number" aria-hidden="true">{place + 1}</span>
        <input value={step.title} maxLength={300} disabled={disabled} data-row={step.id} aria-label={t('Step {0}', `${number}.${place + 1}`)} placeholder={number > 1 || place ? '' : t('A verb, a number and a result: write down five titles')}
          onChange={event => onChange(change(stage.id, { steps: stage.steps.map(item => item === step ? { ...item, title: event.target.value } : item) }))} onKeyDown={event => inStep(event, stage, place)} />
        <button type="button" className="icon-button" disabled={disabled || !place} aria-label={t('Move up {0}', step.title || `${number}.${place + 1}`)} title={t('Move up')} onClick={() => onChange(change(stage.id, { steps: swap(stage, place) }))}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" disabled={disabled} aria-label={t('Delete {0}', step.title || `${number}.${place + 1}`)} title={t('Delete')} onClick={() => put(change(stage.id, { steps: stage.steps.filter(item => item !== step) }), stage.id)}><CloseIcon /></button></div>)}
      <div className="path-foot">
        {stage.steps.length < LIST_LIMIT && <button type="button" className="add-row" disabled={disabled} aria-label={t('Add a step to stage {0}', number)} onClick={() => addStep(stage, stage.steps.length)}><PlusIcon />{t('A small step')}</button>}
        {!full && <button type="button" className="add-row" disabled={disabled} aria-label={t('Add a stage that belongs to stage {0}', number)} onClick={() => addStage(stage.id)}><PlusIcon />{t('A stage inside it')}</button>}
        {owners.length > 0 && <label className="path-owner"><span>{t('Belongs to')}</span><select value={owner?.id ?? ''} disabled={disabled} onChange={event => put(inOrder(change(stage.id, { parent: event.target.value || null })), stage.id)}>
          <option value="">{t('The project itself')}</option>{owners.map(item => <option key={item.id} value={item.id}>{item.title.trim()}</option>)}</select></label>}
      </div>
    </section>;
  }
  return <div className="path-editor" role="group" aria-label={t('The path')} ref={list}>
    {goal.trim() && <p className="path-goal"><strong>{goal.trim()}</strong><span>{t('It is made of these stages. Together they are 100% of it.')}</span></p>}
    {partsOf(stages, null).map(card)}
    {!full && <button type="button" className="add-row" disabled={disabled} onClick={() => addStage(null)}><PlusIcon />{t('Another stage')}</button>}
    {named.length > 0 && <p className="path-check">{t('With all of these there, is the goal reached? What is left out most is the end: putting it together and handing it over.')}</p>}
    {named.length > 1 && <p className="question-recall"><span>{t('You will do it in this order')}</span>{named.map((stage, index) => `${index + 1} ${stage.title.trim()}`).join(' → ')}</p>}
  </div>;
}
