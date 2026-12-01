import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { addTitles } from '../../../src/client/notes.ts';
import { cleanPath } from '../../../src/shared/book.ts';
import type { Milestone, ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { questionText } from '../book-text.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { ListEditor, written } from './ListEditor.tsx';
import { firstPath, PathEditor } from './PathEditor.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { Questions } from './Questions.tsx';

const join = (rows: string[], more: string[]) => [...rows.filter(row => row.trim()), ...more].slice(0, 12);

// The way there, for a project that was started without one.
export function RouteQuestions({ view, state }: { view: ProjectView; state: ProjectController }) {
  const projectId = view.selectedProjectId!, [stages, setStages] = useState(() => firstPath(view.book?.answers.want || view.projects.find(item => item.id === projectId)?.description || ''));
  return <Questions label={t('The way there')} busy={state.busy} error={state.error} finish={t('This is the path')} onFinish={() => void state.run(() => client.savePath(projectId, stages))} items={[
    { key: 'path', title: t(questionText.path.title), hint: t(questionText.path.hint), ready: cleanPath(stages).length > 0, body: <PathEditor stages={stages} disabled={state.busy} onChange={setStages} /> },
  ]} />;
}

// When a stage begins: only the first few small steps.
export function StageQuestions({ view, stage, state }: { view: ProjectView; stage: Milestone; state: ProjectController }) {
  const [steps, setSteps] = useState(['']);
  // Ideas noted for this stage before it came. One that became a step is no idea any more.
  const ideas = view.ideas.filter(idea => idea.milestoneId === stage.id);
  const asStep = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300), taken = written(steps);
  const waiting = ideas.filter(idea => !taken.includes(asStep(idea.text)));
  async function finish() {
    if (!await state.run(() => addTitles('stage', stage.id, taken), 'Steps added.')) return;
    for (const idea of ideas) if (!waiting.includes(idea)) await state.run(() => client.removeIdea(idea.id), 'Steps added.');
  }
  const title = t('Which small steps do you begin with?');
  return <Questions label={t('Begin this stage')} busy={state.busy} error={state.error} finish={t('Begin')} onFinish={() => void finish()} items={[
    { key: 'steps', title, hint: t('Only the first few, the easiest first. Each one fits into half an hour. What is still missing is a small step too.'), ready: taken.length > 0,
      tools: <AiHelpButton view={view} state={state} help={{ key: 'steps', title, written: taken.join('\n'), stage }} onRows={more => setSteps(join(steps, more))} />,
      body: <><ListEditor ordered rows={steps} onChange={setSteps} label={t('Step')} add={t('Add a step')} placeholder={index => index ? '' : t('A verb, a number and a result: write down five titles')} disabled={state.busy} />
        {waiting.map(idea => <div key={idea.id} className="question-recall"><span>{t('Noted earlier')}</span><p>{idea.text}</p>
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setSteps(join(steps, [asStep(idea.text)]))}>{t('Add it')}</button></div>)}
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
        <ListEditor ordered rows={rows} onChange={setRows} label={step ? t('Smaller step') : t('Step')} add={step ? t('Add a smaller step') : t('Add a step')} placeholder={index => index ? '' : t('The easiest first')} disabled={state.busy} />
        {state.error && <p role="alert" className="error">{t(state.error)}</p>}
        <div className="actions"><button className="primary" disabled={state.busy || !written(rows).length}>{step ? t('Cut it like this') : t('Add these steps')}</button></div>
      </form>
    </div>
  </ProjectDialog>;
}
