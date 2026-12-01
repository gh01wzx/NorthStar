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

// The way there, written backwards from the end down to what can begin today, and saved in the order it
// is done in. An early test belongs to one way of failing and waits at the stage after which it can run.
export function RouteQuestions({ view, state }: { view: ProjectView; state: ProjectController }) {
  const projectId = view.selectedProjectId!, want = view.book?.answers.want || view.projects.find(item => item.id === projectId)?.description || '';
  const [rows, setRows] = useState([want.replace(/\s+/g, ' ').trim().slice(0, 300), '']);
  const tests = (view.book?.answers.direction ?? []).filter(guard => guard.test);
  // The stage each test belongs to. Halfway there is usually something to try with, and time to turn.
  const [places, setPlaces] = useState<Record<number, number>>({});
  const title = t('Walk backwards: to have this, what must be there first?'), order = written(rows).reverse();
  const placeOf = (index: number) => places[index] ?? Math.floor((order.length - 1) / 2);
  async function finish() {
    const titles = order.length ? order : [t('Finish it')];
    await state.run(async () => {
      let next = await addTitles('project', projectId, titles);
      const made = next.milestones.slice(-titles.length);
      for (const [index, guard] of tests.entries()) {
        const stage = made[Math.min(placeOf(index), made.length - 1)];
        if (stage && placeOf(index) >= 0) next = await client.addIdea(projectId, t('Test early: {0}. Does it fail because of this: {1}?', guard.test, guard.cause).slice(0, 1000), stage.id);
      }
      return next;
    });
  }
  return <Questions label={t('The way there')} busy={state.busy} error={state.error} finish={t('This is the path')} onFinish={() => void finish()} items={[
    { key: 'route', title, hint: t('The end is at the top; shorten it as you like. Below each row, write what it needs, one thing you can point at, down to what you can begin today.'),
      tools: <AiHelpButton view={view} state={state} help={{ key: 'route', title, written: order.join('\n') }} onRows={more => setRows(join(rows, more))} />,
      body: <>
        <ListEditor rows={rows} onChange={setRows} label={t('Stage')} add={t('And before that')} backwards disabled={state.busy}
          placeholder={index => index ? t('To have “{0}”, what must be there first?', rows[index - 1] ?? '') : t('What there will be in the end')} />
        {order.length > 1 && <p className="question-recall"><span>{t('You will do it in this order')}</span>{order.join(' → ')}</p>}
        <Facts facts={view.log.filter(entry => entry.kind === 'fact' && entry.data.question === 'route')} state={state} /></> },
    ...(tests.length && order.length > 1 ? [{ key: 'tests', title: t('In which stage can you test it early?'), hint: t('As soon as there is something to try with. It shows up when that stage comes.'),
      body: <>{tests.map((guard, index) => <div className="question-field" key={index}><span>{t('{0} (does it fail because of this: {1}?)', guard.test, guard.cause)}</span>
        <div className="chip-row" role="group" aria-label={guard.test}>{order.map((stage, at) => <button key={at} type="button" className={'chip ' + (placeOf(index) === at ? 'selected' : '')} aria-pressed={placeOf(index) === at} onClick={() => setPlaces({ ...places, [index]: at })}>{at + 1} · {stage}</button>)}
          <button type="button" className={'chip ' + (placeOf(index) < 0 ? 'selected' : '')} aria-pressed={placeOf(index) < 0} onClick={() => setPlaces({ ...places, [index]: -1 })}>{t('Nowhere')}</button></div></div>)}</> }] : []),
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
      body: <><ListEditor rows={steps} onChange={setSteps} label={t('Step')} add={t('Add a step')} placeholder={index => index ? '' : t('A verb, a number and a result: write down five titles')} disabled={state.busy} />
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
        <ListEditor rows={rows} onChange={setRows} label={step ? t('Smaller step') : t('Step')} add={step ? t('Add a smaller step') : t('Add a step')} placeholder={index => index ? '' : t('The easiest first')} disabled={state.busy} />
        {state.error && <p role="alert" className="error">{t(state.error)}</p>}
        <div className="actions"><button className="primary" disabled={state.busy || !written(rows).length}>{step ? t('Cut it like this') : t('Add these steps')}</button></div>
      </form>
    </div>
  </ProjectDialog>;
}
