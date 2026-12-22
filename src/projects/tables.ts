import { endOf, verdictsOf } from '../shared/book.ts';
import { stepsOf } from '../shared/path.ts';
import { parentOf } from '../shared/stages.ts';
import type { Persona } from '../shared/personas.ts';
import type { ProjectView, TrailEntry } from '../shared/projects.ts';

type Table = [Record<string, unknown>[], string[]];

// Every project as tables for an AI tool the owner runs: what was expected, the path and how it changed, what
// happened, and the lines of the personas. With `hide`, words are left out and only codes, times and
// numbers stay.
export function projectTables(views: ProjectView[], trails: Record<string, TrailEntry[]>, personas: Persona[], hide: boolean): Record<string, Table> {
  const code = new Map(views.map((view, index) => [view.selectedProjectId!, 'P' + String(index + 1).padStart(2, '0')]));
  const words = (text: string | null | undefined) => hide ? '' : text ?? '';
  const projects: Record<string, unknown>[] = [], answers: Record<string, unknown>[] = [], stages: Record<string, unknown>[] = [], steps: Record<string, unknown>[] = [];
  const log: Record<string, unknown>[] = [], changes: Record<string, unknown>[] = [];
  for (const view of views) {
    const project = view.projects[0]!, id = code.get(project.id)!, book = view.book, a = book?.answers;
    const place = (stageId: string | null) => stageId ? view.milestones.findIndex(stage => stage.id === stageId) + 1 || '' : '';
    const stepNumber = new Map(view.milestones.flatMap((stage, index) => stepsOf(view, stage.id).map((step, at) => [step.id, `${index + 1}.${at + 1}`] as const)));
    const noted = (ticketId: string) => view.log.reduce((sum, entry) => sum + (entry.kind === 'feeling' && entry.ticketId === ticketId ? entry.data.minutes ?? 0 : 0), 0);
    const all = view.tickets.filter(step => !view.parts[step.id]);
    projects.push({ id, title: hide ? id : project.title, goal: words(a?.want || project.description), created: project.createdAt, locked: book?.lockedAt ?? '', until: a?.until ?? '',
      hoursPerWeek: a?.hours ?? '', helpsIdealLife: a?.life ?? '', state: project.archivedAt ? 'archived' : endOf(view), archived: project.archivedAt ?? '', lastActive: view.activeOn ?? '',
      stages: view.milestones.length, stagesFinished: view.milestones.filter(stage => stage.finishedAt).length, steps: all.length, stepsDone: all.filter(step => step.status === 'done').length, minutes: view.effort.total });
    if (a) {
      const verdicts = verdictsOf(view.log), row = (question: string, text: string, more: Record<string, unknown> = {}) => answers.push({ project: id, question, persona: '', text: words(text), came: '', seen: '', ...more });
      for (const guess of a.guesses) row('guess', [guess.act, guess.effect, guess.sign].join(' | '), { came: verdicts[guess.id] ? verdicts[guess.id]!.holds ? 'yes' : 'no' : '', seen: words(verdicts[guess.id]?.seen) });
      for (const death of a.deaths) row('death', death.text);
      for (const hold of a.holds) row('hold', hold.text, { persona: words(hold.persona), came: a.deaths.find(death => death.id === hold.death)?.text ? 'against: ' + words(a.deaths.find(death => death.id === hold.death)!.text) : '' });
      if (a.life) row('idealLife', [a.life, a.gain, a.helps].filter(Boolean).join(' | '));
      for (const loss of a.losses) row('loss', loss);
      for (const item of a.have) row('have', item);
      for (const lack of a.lacks) row('missing', lack.text, { came: lack.stepId ? 'solved in ' + (stepNumber.get(lack.stepId) ?? 'a removed step') : '' });
      for (const other of a.others ?? []) row('needed', [other.who, other.act, other.why].join(' | '), { came: verdicts[other.id] ? verdicts[other.id]!.holds ? 'yes' : 'no' : '', seen: words(verdicts[other.id]?.seen) });
      for (const stage of a.path) row('plannedStage', stage.title, { came: String(stage.steps.length) + ' steps' });
    }
    view.milestones.forEach((stage, index) => stages.push({ project: id, stage: index + 1, partOf: place(parentOf(view.milestones, stage)?.id ?? null), title: words(stage.title), created: stage.createdAt, finished: stage.finishedAt ?? '' }));
    for (const step of all) steps.push({ project: id, stage: place(step.milestoneId), step: stepNumber.get(step.id) ?? '', title: words(step.title), status: step.status, created: step.createdAt,
      started: step.startedAt ?? '', done: step.doneAt ?? '', minutesNoted: noted(step.id) || '', result: words(step.result) });
    for (const entry of view.log) {
      const data = entry.data as unknown as Record<string, unknown>;
      log.push({ project: id, at: entry.at, kind: entry.kind, stage: place(entry.milestoneId), step: entry.ticketId ? stepNumber.get(entry.ticketId) ?? '' : '',
        decision: entry.kind === 'gate' ? entry.data.decision : entry.kind === 'review' ? entry.data.met ?? '' : '', data: hide ? '' : JSON.stringify(data) });
    }
    for (const change of trails[project.id] ?? []) changes.push({ project: id, at: change.at, subject: change.subject, change: change.change,
      before: hide || !change.before ? '' : JSON.stringify(change.before), after: hide || !change.after ? '' : JSON.stringify(change.after) });
  }
  const lines = personas.flatMap((persona, index) => persona.traits.map(trait => ({ persona: hide ? 'R' + String(index + 1).padStart(2, '0') : persona.name, line: words(trait.text), seen: words(trait.proof).replaceAll('\n', ' / '),
    seenToWork: trait.proof ? 'yes' : 'no', from: hide ? '' : trait.source, held: trait.kept, notHeld: trait.lost, setAside: trait.retiredAt ? 'yes' : 'no', created: trait.createdAt })));
  return {
    'projects.csv': [projects, ['id', 'title', 'goal', 'created', 'locked', 'until', 'hoursPerWeek', 'helpsIdealLife', 'state', 'archived', 'lastActive', 'stages', 'stagesFinished', 'steps', 'stepsDone', 'minutes']],
    'project-answers.csv': [answers, ['project', 'question', 'persona', 'text', 'came', 'seen']],
    'project-stages.csv': [stages, ['project', 'stage', 'partOf', 'title', 'created', 'finished']],
    'project-steps.csv': [steps, ['project', 'stage', 'step', 'title', 'status', 'created', 'started', 'done', 'minutesNoted', 'result']],
    'project-log.csv': [log, ['project', 'at', 'kind', 'stage', 'step', 'decision', 'data']],
    'project-changes.csv': [changes, ['project', 'at', 'subject', 'change', 'before', 'after']],
    'personas.csv': [lines, ['persona', 'line', 'seen', 'seenToWork', 'from', 'held', 'notHeld', 'setAside', 'created']],
  };
}
