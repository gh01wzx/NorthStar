import { remoteWorkspace, workspaceToday } from '../workspace/device-connection.ts';
import { t } from '../workspace/locale.ts';
import { useContext, useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { createGitHubClient } from '../../src/client/github.ts';
import { dueOf, effortAgainstPlan, endOf, QUIET_DAYS } from '../../src/shared/book.ts';
import { localDay } from '../../src/shared/calendar.ts';
import { defaultInterface } from '../../src/shared/interface.ts';
import type { Decision } from '../../src/shared/book.ts';
import type { GitHubRepository } from '../../src/shared/github.ts';
import { placeOf } from '../../src/shared/path.ts';
import type { ProjectTicket, ProjectView } from '../../src/shared/projects.ts';
import { dayText } from '../today/review-text.ts';
import { CalendarIcon, CheckIcon, CloseIcon, PencilIcon, PlusIcon } from '../today/components/Icons.tsx';
import { InterfaceContext } from '../workspace/interface-context.ts';
import { BookPage } from './components/BookPage.tsx';
import { BookQuestions } from './components/BookQuestions.tsx';
import { FeelingLine } from './components/FeelingLine.tsx';
import { Guards } from './components/Guards.tsx';
import { IdeaWindow } from './components/IdeaWindow.tsx';
import { AddRow } from './components/ListEditor.tsx';
import { GateQuestions, ReviewQuestions } from './components/LookBack.tsx';
import { MapWindow } from './components/MapWindow.tsx';
import { RouteQuestions, StageQuestions, StepsWindow } from './components/PathQuestions.tsx';
import { ProjectSettingsWindow } from './components/ProjectSettingsWindow.tsx';
import { StepCard, StepStrip } from './components/StepCard.tsx';
import { StepWindow } from './components/StepWindow.tsx';
import { decisionText, hoursText, resultLines } from './book-text.ts';
import { PersonaTags } from './components/PersonaTags.tsx';
import { ProjectDialog } from './components/ProjectDialog.tsx';
import { DialogPlace } from '../today/components/ModalSheet.tsx';
import { Quiet } from './components/Quiet.tsx';
import { projectClient as client } from './useProject.ts';
import type { ProjectController } from './useProject.ts';

type Open = { window: 'settings' | 'map' | 'idea' | 'add' } | { window: 'step' | 'cut'; id: string } | null;
// What takes the place of the step for a while.
type Asking = 'book' | 'gate' | 'review' | null;

// One project: the stage being worked on, how it may die, and one small step in front. Everything else is
// a click away.
export function ProjectPage({ view, state, initialStep, onToday, onHome, onPersonas, onLock }: {
  view: ProjectView; state: ProjectController; initialStep: string | undefined; onToday(): void; onHome(): void; onPersonas(): void; onLock(locked: boolean): void;
}) {
  const project = view.projects.find(item => item.id === view.selectedProjectId)!;
  const settings = useContext(InterfaceContext)?.settings ?? defaultInterface;
  const [wanted, setOpen] = useState<Open>(initialStep ? { window: 'step', id: initialStep } : null);
  const [asking, setAsking] = useState<Asking>(null);
  // Just locked: a reminder that all of it is still a guess about how things are.
  const [guessed, setGuessed] = useState(false);
  const [reading, setReading] = useState(false);
  const [repository, setRepository] = useState<GitHubRepository | null>(null);
  // The step finished last: one click takes it back, and one line says how it was.
  const [last, setLast] = useState<ProjectTicket | null>(null);
  // A step the owner looks at instead of the one in front.
  const [picked, setPicked] = useState<string | null>(null);
  // Enter in its last line led to the next step, so the hands stay on the keyboard.
  const [typing, setTyping] = useState(false);
  const today = workspaceToday() ?? localDay(new Date());
  const place = placeOf(view), { stage, steps, now, next } = place, end = endOf(view);
  const locked = !!view.book?.lockedAt, staged = place.stages > 1;
  const shown = steps.find(item => item.id === picked) ?? now;
  // A step deleted meanwhile has no window.
  const step = wanted && 'id' in wanted ? view.tickets.find(item => item.id === wanted.id) : undefined;
  const open = wanted && 'id' in wanted && !step ? null : wanted;
  useEffect(() => { onLock(open !== null); return () => onLock(false); }, [open !== null]);
  useEffect(() => {
    if (!project.coding || remoteWorkspace()) { setRepository(null); return; }
    let active = true;
    void createGitHubClient().read(project.id).then(value => { if (active) setRepository(value.repository); }, () => {});
    return () => { active = false; };
  }, [project.id, project.coding]);
  // What was saved in a window is said after it closed.
  const close = () => { state.clearError(); setOpen(null); };
  const show = (target: Open) => { state.clear(); setOpen(target); };
  const ask = (target: Asking) => { state.clearError(); setLast(null); setAsking(target); };
  const read = (value: boolean) => { state.clear(); setReading(value); };
  async function finish(ticket: ProjectTicket, edit = () => client.setStatus(ticket.id, 'done')) {
    const saved = await state.run(edit, 'One step further.');
    if (saved) { setLast(ticket); setPicked(null); setTyping(false); }
    return saved;
  }
  const after = view.milestones.slice(place.number).find(item => !item.finishedAt);
  // The last stage ends in the review, which asks everything a crossing asks.
  const leave = () => void state.run(() => client.finishMilestone(stage!.id, true)).then(saved => { if (saved) ask('review'); });
  const decided = (decision: Decision) => { ask(decision === 'stop' ? 'review' : null); if (decision === 'turn' || decision === 'shrink') setOpen({ window: 'map' }); };
  // The steps are done, and another stage follows: the crossing takes the place of the step.
  const crossing = asking === 'gate' || !asking && !!stage && steps.length > 0 && !now && !place.waiting.length && !!after;
  const ideas = view.ideas.filter(idea => stage && idea.milestoneId === stage.id);
  const gate = view.log.filter(entry => entry.kind === 'gate').at(-1);
  const plan = effortAgainstPlan(view.book, view.effort, today), hours = locked ? view.book!.answers.hours : null;
  const days = (from: string, to: string) => Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000);
  const until = locked ? view.book!.answers.until : null, left = until ? Math.round((Date.parse(until + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86_400_000) : null;
  // Something that does not help towards the life one wants should not take more than was meant for it.
  const over = !!hours && view.book?.answers.life === 'no' && view.effort.week > hours * 60;
  const free = steps.filter(item => item.status !== 'done' && item.status !== 'review' && !view.planned?.[item.id] && !view.later?.includes(item.id));
  const questions = asking === 'book' || !locked && !view.milestones.length;
  // Nothing happened for a while: one question, whether it still goes on.
  const quietFor = view.activeOn ? days(view.activeOn, today) : 0, quiet = locked && end === 'open' && !project.archivedAt && !asking && !questions && view.milestones.length > 0 && quietFor >= QUIET_DAYS ? quietFor : null;

  if (reading) return <MotionConfig reducedMotion={settings.reducedMotion ? 'always' : 'user'}><BookPage view={view} today={today} state={state} onPersonas={onPersonas} onClose={() => read(false)} /></MotionConfig>;
  return <MotionConfig reducedMotion={settings.reducedMotion ? 'always' : 'user'}><main className="project-main">
    <header className="page-header project-header">
      <div><h1>{project.title}</h1>{project.description && <p className="project-goal">{t('Goal: {0}', project.description)}</p>}<PersonaTags view={view} onPersonas={onPersonas} /></div>
      <div className="header-actions">
        {(locked || view.log.length > 0) && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => read(true)}>{t('The book')}</button>}
        {view.milestones.length > 0 && <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'map' })}>{t('The whole path')}</button>}
        <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'settings' })}>{t('Settings')}</button>
      </div>
    </header>
    {state.error && !open && !asking && !questions && <div className="error" role="alert">{t(state.error)}<button disabled={state.busy} onClick={() => void state.refresh()}>{t('Retry')}</button></div>}
    {project.archivedAt && <section className="guards due glass" aria-label={t('Archived')}><div className="guard"><CalendarIcon />
      <p><strong>{t('This project is archived.')}</strong><span>{t('Its record stays. Bring it back to work on it.')}</span></p>
      <button type="button" className="secondary-button" disabled={state.busy} onClick={() => void state.run(() => client.archiveProject(project.id, false), 'It is back.')}>{t('Bring it back')}</button></div></section>}
    {quiet !== null && <Quiet days={quiet} view={view} state={state} onStopped={() => decided('stop')} />}
    {!questions && !crossing && end === 'open' && !!view.milestones.length && <Guards view={view} state={state} working={!asking && steps.length > 0} onAsk={() => ask('book')} onStep={() => setPicked(null)} />}
    {!questions && !asking && end === 'open' && dueOf(view.book, view.log, today) && <section className="guards due glass" aria-label={t('The day to decide')}><div className="guard"><CalendarIcon />
      <p><strong>{t('The day you chose is here: {0}', dayText(view.book!.answers.until!))}</strong><span>{view.book!.answers.want}</span></p>
      <button type="button" className="secondary-button" disabled={state.busy} onClick={() => ask('gate')}>{t('Decide')}</button></div></section>}
    {!questions && stage && end === 'open' && <section className="stage-bar" aria-label={t('The stage you are in')}>
      <p><strong>{staged ? t('Stage {0} · {1}', place.number, stage.title) : stage.title}{place.owner && <small>{t('belongs to {0}', place.owner.title)}</small>}</strong>{steps.length > 0 && <span>{place.done} / {steps.length}</span>}
        {free.length > 0 && <button type="button" className="secondary-button" disabled={state.busy || asking !== null} onClick={() => void state.run(() => client.putIntoLater(stage.id), 'In Later. Give each one a day there.')}>{t('Put the stage into Personal')}</button>}</p>
      {steps.length > 0 && <StepStrip steps={steps} now={now} shown={asking ? null : shown} busy={state.busy || asking !== null} onPick={item => { setTyping(false); setPicked(item.id === now?.id || item.id === picked ? null : item.id); }} onAdd={() => show({ window: 'add' })} />}
      {(locked || view.effort.total > 0) && <p className="readout">
        {gate?.kind === 'gate' && <span>{t('Direction')} <b>{t(decisionText[gate.data.decision])}</b></span>}
        {left !== null && <span>{left > 0 ? t(left === 1 ? '{0} day left' : '{0} days left', left) : left === 0 ? t('Today is the day') : t(left === -1 ? '{0} day over' : '{0} days over', -left)}</span>}
        <span data-over={over}>{t('Effort this week')} <b>{hours ? t('{0} of {1}', hoursText(view.effort.week), hoursText(Math.round(hours * 60))) : hoursText(view.effort.week)}</b>{over && ' ' + t('More than you wanted to give it.')}</span>
        {plan && hours && plan.planned > hours * 60 && <span>{t('Since the start')} <b>{Math.round(plan.share * 100)}%</b></span>}
      </p>}
    </section>}
    <div className="feedback-row"><p className="feedback" role="status" aria-live="polite">{!open && t(state.message)}</p></div>
    {last && !open && !asking && <FeelingLine key={last.id} view={view} step={last} state={state} onClose={() => setLast(null)} onUndo={() => void state.run(() => client.setStatus(last.id, 'backlog')).then(saved => { if (saved) setLast(null); })} />}
    <DialogPlace>{guessed && <ProjectDialog title={t('All of this is a guess')} onClose={() => setGuessed(false)}><div className="guess-reminder">
      <p className="guess-truth">{t('Only doing it will tell.')}</p>
      <p>{t('What you wrote is your guess and your idea of how things are. How it will really go, you do not know yet.')}</p>
      <button type="button" className="primary" onClick={() => setGuessed(false)}>{t('Begin')}</button>
    </div></ProjectDialog>}</DialogPlace>
    {questions ? <BookQuestions key={project.id} view={view} state={state} today={today} onClose={view.milestones.length ? () => ask(null) : undefined} onLocked={() => setGuessed(true)} />
      : !view.milestones.length ? <RouteQuestions view={view} state={state} />
      : asking === 'gate' ? <GateQuestions view={view} stage={now || place.waiting.length || !steps.length ? null : stage} today={today} state={state} onClose={() => ask(null)} onDecided={decided} />
      : end !== 'open' && asking === 'review' ? <ReviewQuestions view={view} today={today} state={state} onClose={() => ask(null)} />
      : end === 'review' ? <section className="start-card glass passed"><h2>{stage ? t('You decided to stop here.') : t('Every stage is done.')}</h2>
        <p className="review-note">{t('One last thing: put what you expected beside what happened.')}</p>
        <div className="actions">
          {stage ? <button type="button" className="secondary-button" disabled={state.busy} onClick={() => ask('gate')}>{t('Decide again')}</button>
            : <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'map' })}>{t('It is not over yet')}</button>}
          <button type="button" className="primary" disabled={state.busy} onClick={() => ask('review')}>{t('Look back')}</button></div></section>
      : end === 'closed' ? <section className="start-card glass passed"><h2>{t('This project is over. Its book stays.')}</h2>
        <p className="review-note">{t('{0} stages, {1} steps.', view.milestones.length, view.tickets.filter(ticket => !view.parts[ticket.id]).length)}</p>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'map' })}>{t('It is not over yet')}</button>
          {view.log.some(entry => entry.kind === 'review') ? <button type="button" className="primary" onClick={() => read(true)}>{t('Read the book')}</button>
            : <button type="button" className="primary" onClick={() => ask('review')}>{t('Look back')}</button>}</div></section>
      : !stage ? null
      : !steps.length ? <StageQuestions key={stage.id} view={view} stage={stage} state={state} onWhole={() => after ? void state.run(() => client.finishMilestone(stage.id, true), 'One stage further.') : leave()} />
      : shown ? <StepCard step={shown} number={steps.indexOf(shown) + 1} current={shown.id === now?.id} view={view} state={state} coding={project.coding} typing={typing} onDone={() => void finish(shown)} onFirst={() => setPicked(null)}
        onCut={() => show({ window: 'cut', id: shown.id })} onEdit={() => show({ window: 'step', id: shown.id })} onToday={onToday}
        onNext={steps[steps.indexOf(shown) + 1] ? () => { setTyping(true); setPicked(steps[steps.indexOf(shown) + 1]!.id); } : null} />
      : place.waiting.length ? <section className="start-card glass"><h2>{t('Everything left here is waiting.')}</h2>
        <ul className="waiting-list">{place.waiting.map(item => <li key={item.id}><span>{item.title}</span><small>{item.blockReason || t(item.status === 'review' ? 'In review' : 'Waiting for another step')}</small>
          <button type="button" className="icon-button" aria-label={t('Edit {0}', item.title)} title={t('Edit')} onClick={() => show({ window: 'step', id: item.id })}><PencilIcon /></button></li>)}</ul>
        <AddRow label={t('Add a step')} busy={state.busy} onAdd={title => state.run(() => client.addTicket({ title, description: '', acceptanceCriteria: '', milestoneId: stage.id }), 'Step added.')} /></section>
      : after ? <GateQuestions key={stage.id} view={view} stage={stage} today={today} state={state} onClose={() => show({ window: 'add' })} onDecided={decided} />
      : <section className="start-card glass"><h2>{t('These steps are done. Is it there now: {0}?', stage.title)}</h2>
        {resultLines(view, stage.id).length > 0 && <ul className="result-list">{resultLines(view, stage.id).map((line, index) => <li key={index}>{line}</li>)}</ul>}
        <p className="review-note">{t('A stage is over when you have what it is named after, not when its steps run out.')}</p>
        <div className="actions">
          <button type="button" className="secondary-button" disabled={state.busy} onClick={() => show({ window: 'add' })}>{t('Not yet, more steps')}</button>
          <button type="button" className="primary" disabled={state.busy} onClick={leave}>{t('Yes, it is there')}</button></div></section>}
    {!questions && !asking && end === 'open' && stage && steps.length > 0 && <>
      {now && next && shown?.id === now.id && <p className="next-line">{t('Next: {0}', next.title)}</p>}
      {now && place.waiting.length > 0 && <p className="next-line">{t(place.waiting.length === 1 ? '{0} step is waiting.' : '{0} steps are waiting.', place.waiting.length)}</p>}
      {ideas.length > 0 && <section className="stage-ideas" aria-label={t('Ideas noted for it earlier')}><p>{t('Ideas noted for it earlier')}</p>
        <ul>{ideas.map(idea => <li key={idea.id}><span>{idea.text}</span>
          <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Make it a step: {0}', idea.text)} title={t('Make it a step')} onClick={() => void state.run(() => client.useIdea(idea.id), 'Step added.')}><CheckIcon /></button>
          <button type="button" className="icon-button" disabled={state.busy} aria-label={t('Delete {0}', idea.text)} title={t('Delete')} onClick={() => void state.run(() => client.removeIdea(idea.id))}><CloseIcon /></button></li>)}</ul></section>}
      <div className="project-foot">
        <button type="button" className="add-row" disabled={state.busy} onClick={() => show({ window: 'idea' })}><PlusIcon />{t('Note an idea for later')}</button>
      </div>
    </>}

    <DialogPlace>
    {open?.window === 'settings' && <ProjectSettingsWindow key="settings" project={project} view={view} state={state} onRepository={setRepository} onDeleted={onHome} onClose={close} />}
    {open?.window === 'map' && <MapWindow key="map" view={view} state={state} coding={project.coding} onStep={item => show({ window: 'step', id: item.id })} onClose={close} />}
    {open?.window === 'idea' && <IdeaWindow key="idea" view={view} state={state} onClose={close} />}
    {open?.window === 'add' && stage && <StepsWindow key="add" view={view} stage={stage} step={null} state={state} onClose={close} />}
    {open?.window === 'cut' && step && <StepsWindow key="cut" view={view} stage={view.milestones.find(item => item.id === step.milestoneId)!} step={step} state={state} onClose={close} />}
    {open?.window === 'step' && step && <StepWindow key={step.id} view={view} step={step} state={state} coding={project.coding} repository={repository} onDone={edit => finish(step, edit)} onVisit={item => show({ window: 'step', id: item.id })} onClose={close} />}
    </DialogPlace>
  </main></MotionConfig>;
}
