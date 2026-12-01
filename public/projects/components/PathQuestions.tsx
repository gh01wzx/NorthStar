import { t } from '../../workspace/locale.ts';
import { useState } from 'react';
import { addTitles } from '../../../src/client/notes.ts';
import type { LogEntry } from '../../../src/shared/book.ts';
import type { Milestone, ProjectTicket, ProjectView } from '../../../src/shared/projects.ts';
import { projectClient as client } from '../useProject.ts';
import type { ProjectController } from '../useProject.ts';
import { AiHelpButton, Facts } from './AiHelp.tsx';
import { ListEditor, written } from './ListEditor.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';
import { Questions } from './Questions.tsx';

const join = (rows: string[], more: string[]) => [...rows.filter(row => row.trim()), ...more].slice(0, 12);
const blank = (rows: string[]) => rows.length ? rows : [''];

// The way there, found backwards from the end. One row, or none, is a project without stages.
export function RouteQuestions({ view, state }: { view: ProjectView; state: ProjectController }) {
  const projectId = view.selectedProjectId!, minimum = view.book?.answers.minimum || view.projects.find(item => item.id === projectId)?.description || '';
  const [rows, setRows] = useState(['', '']);
  const title = t('Walk backwards: what must be there before it is done?');
  return <Questions label={t('The way there')} busy={state.busy} error={state.error} finish={t('This is the path')}
    onFinish={() => void state.run(() => addTitles('project', projectId, written(rows).length ? written(rows) : [t('Step by step')]))}
    items={[{ key: 'route', title, hint: t('The last thing before the end first in your mind, then what it needs. Write them in order: one thing you can point at per row. Something small needs none.'),
      tools: <AiHelpButton view={view} state={state} help={{ key: 'route', title, written: written(rows).join('\n') }} onRows={more => setRows(join(rows, more))} />,
      body: <>{minimum && <p className="question-recall"><span>{t('In the end')}</span>{minimum}</p>}
        <ListEditor rows={rows} onChange={setRows} label={t('Stage')} add={t('Add a stage')} placeholder={t('For example: five books read and summed up')} disabled={state.busy} />
        <Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.data.question === 'route')} state={state} /></> }]} />;
}

// Three questions when a stage begins: what will be there, what is missing, and which small steps.
export function StageQuestions({ view, stage, number, stages, state }: { view: ProjectView; stage: Milestone; number: number; stages: number; state: ProjectController }) {
  const needsBefore = view.log.filter((entry): entry is LogEntry & { kind: 'need' } => entry.kind === 'need' && entry.milestoneId === stage.id).map(entry => entry.data.text);
  const probe = number === 1 ? view.book?.answers.probe ?? '' : '';
  const [done, setDone] = useState(stage.description || (stages === 1 ? view.book?.answers.minimum || view.projects.find(item => item.id === stage.projectId)?.description || '' : ''));
  const [needs, setNeeds] = useState(() => blank(needsBefore));
  const [steps, setSteps] = useState(() => blank(probe ? [probe.replace(/\s+/g, ' ').slice(0, 300)] : []));
  const facts = <Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.milestoneId === stage.id)} state={state} />;
  // Ideas noted for this stage before it came. One that became a step is no idea any more.
  const ideas = view.ideas.filter(idea => idea.milestoneId === stage.id);
  const asStep = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300), taken = written(steps);
  const waiting = ideas.filter(idea => !taken.includes(asStep(idea.text)));
  async function finish() {
    if (done.trim() !== stage.description && !await state.run(() => client.editMilestone(stage.id, { title: stage.title, description: done.trim() }))) return;
    for (const text of written(needs)) if (!needsBefore.includes(text) && !await state.run(() => client.addEntry(stage.projectId, { kind: 'need', data: { text } }, { milestoneId: stage.id }))) return;
    if (!await state.run(() => addTitles('stage', stage.id, taken), 'Steps added.')) return;
    for (const idea of ideas) if (!waiting.includes(idea)) await state.run(() => client.removeIdea(idea.id), 'Steps added.');
  }
  // What is missing comes before everything else, so it is offered as the first steps.
  const missing = written(needs).filter(text => !taken.includes(text));
  const titles = { done: t('When this stage is over, what will you hold in your hands that you do not have now?'), needs: t('What is still missing before you can begin?'), steps: t('Which small steps do you begin with?') };
  const help = (key: string, title: string, text: string, onRows?: (rows: string[]) => void) => <AiHelpButton view={view} state={state} help={{ key, title, written: text, stage }} {...(onRows ? { onRows } : {})} />;
  return <Questions label={stages > 1 ? t('Begin this stage') : t('Begin')} busy={state.busy} error={state.error} finish={t('Begin')} onFinish={() => void finish()} items={[
    { key: 'done', title: titles.done, hint: t('Something you can point at, not something you do.'), tools: help('done', titles.done, done),
      body: <><textarea rows={3} maxLength={2000} value={done} disabled={state.busy} aria-label={titles.done} onChange={event => setDone(event.target.value)} />{facts}</> },
    { key: 'needs', title: titles.needs, hint: t('A thing, an answer, a person, a skill. Nothing is a fine answer too.'), tools: help('needs', titles.needs, written(needs).join('\n'), more => setNeeds(join(needs, more))),
      body: <><ListEditor rows={needs} onChange={setNeeds} label={t('Missing')} add={t('Add one')} max={300} disabled={state.busy} />{facts}</> },
    { key: 'steps', title: titles.steps, hint: t('Only the first few, the easiest first. Each one fits into half an hour.'), ready: taken.length > 0, tools: help('steps', titles.steps, taken.join('\n'), more => setSteps(join(steps, more))),
      body: <>{missing.length > 0 && <div className="question-recall"><span>{t('Still missing')}</span>{missing.join(' · ')}
        <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setSteps(join(missing, steps.filter(step => step.trim())))}>{t('Put first')}</button></div>}
      {waiting.length > 0 && <div className="question-recall"><span>{t('Ideas noted for it earlier')}</span>{waiting.map(idea => idea.text).join(' · ')}
        <button type="button" className="secondary-button" disabled={state.busy} onClick={() => setSteps(join(steps, waiting.map(idea => asStep(idea.text))))}>{t('Add them')}</button></div>}
      <ListEditor rows={steps} onChange={setSteps} label={t('Step')} add={t('Add a step')} placeholder={t('A verb and a result: write down five titles')} disabled={state.busy} />{facts}</> },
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
