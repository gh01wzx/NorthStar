import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { addTitles } from '../../../src/client/notes.ts';
import type { Milestone, ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { ListEditor, written } from './ListEditor.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { Questions } from './Questions.tsx';

const join = (rows: string[], more: string[]) => [...rows.filter(row => row.trim()), ...more].slice(0, 12);

// The way there, found backwards from the end, which is always the last stage.
export function RouteQuestions({ view, state }: { view: ProjectView; state: ProjectController }) {
  const projectId = view.selectedProjectId!, want = view.book?.answers.want || view.projects.find(item => item.id === projectId)?.description || '';
  const [rows, setRows] = useState(['']);
  const title = t('From today to the end: what do you need to get, one after the other?');
  return <Questions label={t('The way there')} busy={state.busy} error={state.error} finish={t('This is the path')} onFinish={() => void state.run(async () => {
    const made = await addTitles('project', projectId, [...written(rows), t('Finish it')]), last = made.milestones.at(-1)!;
    return client.editMilestone(last.id, { title: last.title, description: want });
  })} items={[{ key: 'route', title, hint: t('Think from the end: to have this, what must be there before? One thing per row, and only a few. Something small needs none.'),
    tools: <AiHelpButton view={view} state={state} help={{ key: 'route', title, written: written(rows).join('\n') }} onRows={more => setRows(join(rows, more))} />,
    body: <>
      <ListEditor rows={rows} onChange={setRows} label={t('Stage')} add={t('Add a stage')} placeholder={t('For example: an outline on one page')} disabled={state.busy} limit={11} end={want || t('Finish it')} />
      <Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.data.question === 'route')} state={state} /></> }]} />;
}

// When a stage begins: only the first few small steps.
export function StageQuestions({ view, stage, state }: { view: ProjectView; stage: Milestone; state: ProjectController }) {
  const [steps, setSteps] = useState(['']);
  // Ideas noted for this stage before it came. One that became a step is no idea any more.
  const ideas = view.ideas.filter(idea => idea.milestoneId === stage.id);
  const asStep = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300), taken = written(steps);
  const waiting = ideas.filter(idea => !taken.includes(asStep(idea.text)));
  // The early test goes where the owner puts it, once there is something to test.
  const test = asStep(view.book?.answers.test ?? ''), open = test && !taken.includes(test) && !view.tickets.some(ticket => ticket.title === test);
  async function finish() {
    if (!await state.run(() => addTitles('stage', stage.id, taken), 'Steps added.')) return;
    for (const idea of ideas) if (!waiting.includes(idea)) await state.run(() => client.removeIdea(idea.id), 'Steps added.');
  }
  const title = t('Which small steps do you begin with?');
  const offer = (label: string, texts: string[]) => <div className="question-recall"><span>{label}</span><p>{texts.join(' · ')}</p>
    <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setSteps(join(steps, texts.map(asStep)))}>{t('Add it')}</button></div>;
  return <Questions label={t('Begin this stage')} busy={state.busy} error={state.error} finish={t('Begin')} onFinish={() => void finish()} items={[
    { key: 'steps', title, hint: t('Only the first few, the easiest first. Each one fits into half an hour. What is still missing is a small step too.'), ready: taken.length > 0,
      tools: <AiHelpButton view={view} state={state} help={{ key: 'steps', title, written: taken.join('\n'), stage }} onRows={more => setSteps(join(steps, more))} />,
      body: <><ListEditor rows={steps} onChange={setSteps} label={t('Step')} add={t('Add a step')} placeholder={t('A verb and a result: write down five titles')} disabled={state.busy} />
        {open && offer(t('Find out early'), [test])}
        {waiting.length > 0 && offer(t('Ideas noted for it earlier'), waiting.map(idea => idea.text))}
        <Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.milestoneId === stage.id)} state={state} /></> },
  ]} />;
}

// More steps for a stage, or smaller ones for a step that is still too big.
export function StepsWindow({ view, stage, step, state, onClose }: { view: ProjectView; stage: Milestone; step: ProjectTicket | null; state: ProjectController; onClose(): void }) {
  const [rows, setRows] = useState(step ? ['', ''] : ['']);
  const title = step ? t('Make it smaller: {0}', step.title) : t('Add steps');
  return <ProjectDialog title={title} locked={state.busy} onClose={onClose}>
    <div className="cut">
      <div className="card-tools"><AiHelpButton view={view} state={state} help={{ key: step ? 'parts' : 'steps', title: step ? title : t('Which small steps do you begin with?'), written: written(rows).join('\n'), stage, step }} onRows={more => setRows(join(rows, more))} /></div>
      <form className="cut" onSubmit={event => {
        event.preventDefault();
        void state.run(() => addTitles(step ? 'ticket' : 'stage', step?.id ?? stage.id, written(rows)), step ? 'Cut. It is done with its last part.' : 'Steps added.').then(saved => { if (saved) onClose(); });
      }}>
        <ListEditor rows={rows} onChange={setRows} label={step ? t('Smaller step') : t('Step')} add={step ? t('Add a smaller step') : t('Add a step')} placeholder={t('The easiest first')} disabled={state.busy} />
        {state.error && <p role="alert" className="error">{t(state.error)}</p>}
        <div className="actions"><button className="primary" disabled={state.busy || !written(rows).length}>{step ? t('Cut it like this') : t('Add these steps')}</button></div>
      </form>
    </div>
  </ProjectDialog>;
}
