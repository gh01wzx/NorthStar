import { t } from '../../workspace/locale.ts';
import { useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { LIST_LIMIT } from '../../../src/shared/book.ts';
import type { PlanStage } from '../../../src/shared/book.ts';
import { ArrowUpIcon, CloseIcon, PlusIcon } from '../../today/components/Icons.tsx';

const stageRow = (title = ''): PlanStage => ({ id: crypto.randomUUID(), title, steps: [] });
// The end, with its name, and one empty stage before it that waits for its first step.
export const firstPath = (want: string): PlanStage[] => [{ ...stageRow(), steps: [{ id: crypto.randomUUID(), title: '' }] }, stageRow(want.replace(/\s+/g, ' ').trim().slice(0, 300))];

// The way there, written from the end down to what can begin today. `stages` is in the order it is done
// in, so the list shows it the other way round. Enter goes on: from a stage to its steps, and from an empty
// step to the stage before.
export function PathEditor({ stages, disabled = false, onChange }: { stages: PlanStage[]; disabled?: boolean; onChange(stages: PlanStage[]): void }) {
  const list = useRef<HTMLDivElement>(null);
  const focus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focus.current) return;
    list.current?.querySelector<HTMLInputElement>(`[data-row="${focus.current}"]`)?.focus();
    focus.current = null;
  });
  const put = (next: PlanStage[], row?: string) => { focus.current = row ?? null; onChange(next); };
  const change = (at: number, part: Partial<PlanStage>) => stages.map((stage, place) => place === at ? { ...stage, ...part } : stage);
  // A stage that has to be there before all others.
  const before = () => { const stage = stageRow(); if (stages.length < LIST_LIMIT) put([stage, ...stages], stage.id); };
  function addStep(at: number, after: number) {
    const { steps } = stages[at]!;
    if (steps.length >= LIST_LIMIT) return;
    const step = { id: crypto.randomUUID(), title: '' };
    put(change(at, { steps: [...steps.slice(0, after), step, ...steps.slice(after)] }), step.id);
  }
  const removeStage = (at: number) => put(stages.filter((_, place) => place !== at), stages[at + 1]?.id ?? stages[at - 1]?.id);
  const leave = (event: KeyboardEvent<HTMLInputElement>) => event.currentTarget.form?.querySelector<HTMLElement>('.actions .primary')?.focus();
  // On to the stage that is done before this one.
  function earlier(at: number, kept: PlanStage[], event: KeyboardEvent<HTMLInputElement>) {
    if (at > 0) put(kept, kept[at - 1]!.id);
    else if (kept[at]!.title.trim() && kept.length < LIST_LIMIT) { const stage = stageRow(); put([stage, ...kept], stage.id); }
    else { onChange(kept); leave(event); }
  }
  function inStage(event: KeyboardEvent<HTMLInputElement>, at: number) {
    if (event.nativeEvent.isComposing) return;
    const stage = stages[at]!;
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!stage.title.trim()) leave(event);
      else if (stage.steps[0]) put([...stages], stage.steps[0].id);
      else addStep(at, 0);
    }
    if (event.key === 'Backspace' && !stage.title && stages.length > 1 && !stage.steps.some(step => step.title.trim())) { event.preventDefault(); removeStage(at); }
  }
  function inStep(event: KeyboardEvent<HTMLInputElement>, at: number, place: number) {
    if (event.nativeEvent.isComposing) return;
    const stage = stages[at]!, step = stage.steps[place]!, next = stage.steps[place + 1], without = stage.steps.filter(item => item !== step);
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!step.title.trim()) earlier(at, change(at, { steps: without }), event);
      else if (next && !next.title.trim()) put([...stages], next.id);
      else addStep(at, place + 1);
    }
    if (event.key === 'Backspace' && !step.title) { event.preventDefault(); put(change(at, { steps: without }), stage.steps[place - 1]?.id ?? stage.id); }
  }
  const shown = stages.map((stage, at) => ({ stage, at })).reverse(), named = stages.filter(stage => stage.title.trim());
  return <div className="path-editor" role="group" aria-label={t('The path')} ref={list}>
    {shown.map(({ stage, at }) => <section key={stage.id} className="path-stage" aria-label={t('Stage {0}', at + 1)}>
      <div className="row"><span className="row-number stage-number" aria-hidden="true">{t("Stage {0}", at + 1)}</span>
        <input value={stage.title} maxLength={300} disabled={disabled} data-row={stage.id} aria-label={t('Stage {0}', at + 1)}
          placeholder={at === stages.length - 1 ? t('What there will be in the end') : t('To have “{0}”, what must be there first?', stages[at + 1]!.title)}
          onChange={event => onChange(change(at, { title: event.target.value }))} onKeyDown={event => inStage(event, at)} />
        <button type="button" className="icon-button" disabled={disabled || at === stages.length - 1} aria-label={t('Move up {0}', stage.title || at + 1)} title={t('Move up')} onClick={() => onChange(stages.map((item, place) => place === at ? stages[at + 1]! : place === at + 1 ? stage : item))}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" disabled={disabled || stages.length < 2} aria-label={t('Delete {0}', stage.title || at + 1)} title={t('Delete')} onClick={() => removeStage(at)}><CloseIcon /></button></div>
      {stage.steps.map((step, place) => <div className="row path-step" key={step.id}><span className="row-number" aria-hidden="true">{at + 1}.{place + 1}</span>
        <input value={step.title} maxLength={300} disabled={disabled} data-row={step.id} aria-label={t('Step {0}', `${at + 1}.${place + 1}`)} placeholder={at || place ? '' : t('A verb, a number and a result: write down five titles')}
          onChange={event => onChange(change(at, { steps: stage.steps.map(item => item === step ? { ...item, title: event.target.value } : item) }))} onKeyDown={event => inStep(event, at, place)} />
        <button type="button" className="icon-button" disabled={disabled} aria-label={t('Delete {0}', step.title || `${at + 1}.${place + 1}`)} title={t('Delete')} onClick={() => put(change(at, { steps: stage.steps.filter(item => item !== step) }), stage.id)}><CloseIcon /></button></div>)}
      {stage.steps.length < LIST_LIMIT && <button type="button" className="add-row path-add" disabled={disabled} aria-label={t('Add a step to stage {0}', at + 1)} onClick={() => addStep(at, stage.steps.length)}><PlusIcon />{t('A small step')}</button>}
    </section>)}
    {stages.length < LIST_LIMIT && <button type="button" className="add-row" disabled={disabled} onClick={before}><PlusIcon />{t('And before that')}</button>}
    {named.length > 1 && <p className="question-recall"><span>{t('You will do it in this order')}</span>{named.map(stage => stage.title.trim()).join(' → ')}</p>}
  </div>;
}
