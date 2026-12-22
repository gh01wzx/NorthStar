import { cleanAnswers, cleanPath, emptyAnswers, endOf, isAnswers, isEntry, isPath, mergeAnswers, missingAnswers, readAnswers, REMOVABLE } from '../shared/book.ts';
import type { Answers, Effort, PlanStage } from '../shared/book.ts';
import type { HabitChoice } from '../shared/projects.ts';
import { localDay } from '../shared/calendar.ts';
import { mondayOf } from '../shared/insights.ts';
import { inFront } from '../shared/path.ts';
import { parentOf } from '../shared/stages.ts';
import type { Personas } from './personas-service.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';
import type { createBookRepository } from './book-repository.ts';

export class BookDraftConflict extends ProjectInputError {
  readonly current: Answers;
  constructor(current: Answers) { super('Another editor changed these answers. Compare its draft with yours.'); this.current = current; }
}

export function createBooks(repository: ReturnType<typeof createBookRepository>, projects: ProjectRepository, transaction: ProjectTransaction, nextId: () => string, habits: () => HabitChoice[], personas: Pick<Personas, 'ensure' | 'learn' | 'count'>) {
  function project(id: string) {
    if (!projects.findProject(id)) throw new ProjectNotFoundError('Project not found.');
    return id;
  }
  const step = (projectId: string, milestoneId: string, title: string, at: string, id = nextId()): string => {
    projects.insertTicket({ id, projectId, milestoneId, title: title.slice(0, 300), description: '', acceptanceCriteria: '', firstStep: '', minutes: null,
      status: 'backlog', blockReason: '', executionMode: 'manual', createdAt: at, updatedAt: at, result: '', startedAt: null, doneAt: null });
    return id;
  };
  // Makes the stages and steps of a path. The path that comes back names them by their new ids.
  // Every id is chosen first, because a part is made before the stage it belongs to.
  function build(projectId: string, path: PlanStage[], at: string): PlanStage[] {
    const made = path.map(({ title, steps }) => ({ id: nextId(), title, steps: steps.map(item => ({ id: nextId(), title: item.title })) }));
    const idOf = (id: string | undefined) => made[path.findIndex(stage => stage.id === id)]?.id ?? null;
    const stages = made.map((stage, index) => ({ ...stage, parent: idOf(parentOf(path, path[index]!)?.id) }));
    for (const { id, title, steps, parent } of stages) {
      projects.insertMilestone({ id, projectId, parent, title, description: '', finishedAt: null, createdAt: at });
      for (const item of steps) step(projectId, id, item.title, at, item.id);
    }
    return stages;
  }
  // What was written becomes real: the path its stages and steps, the rules lines of their personas.
  function begin(projectId: string, answers: Answers, at: string): Answers {
    const source = projects.findProject(projectId)!.title, existing = projects.listMilestones(projectId).length > 0;
    for (const name of answers.personas) personas.ensure(name, at);
    const holds = answers.holds.map(hold => ({ ...hold, traitId: hold.persona ? personas.learn({ persona: hold.persona, text: hold.text, proof: '' }, source, at) : null }));
    const path = existing ? [] : build(projectId, answers.path, at), before = answers.path.flatMap(stage => stage.steps), after = path.flatMap(stage => stage.steps);
    const known = new Set([...after.map(item => item.id), ...projects.listTickets(projectId).map(ticket => ticket.id)]);
    const lacks = answers.lacks.map(lack => {
      const id = after[before.findIndex(item => item.id === lack.stepId)]?.id ?? lack.stepId;
      return { ...lack, stepId: id && known.has(id) ? id : null };
    });
    return { ...answers, holds, path, lacks };
  }
  return {
    read: repository.find,
    log: repository.log,
    // The last local day anything happened, minutes of its habits included. A quiet project is asked about.
    activeOn(projectId: string, effort: Effort, timeZone?: string): string {
      const touched = repository.touched(projectId), days = [touched ? localDay(new Date(touched), timeZone) : '', ...effort.weeks.length ? [repository.lastMinutes(projectId)] : []];
      return days.reduce((last, day) => day > last ? day : last, '');
    },
    effort(projectId: string, today: string): Effort {
      const weeks: Record<string, number> = {}, log = repository.log(projectId);
      const closed = endOf({ milestones: projects.listMilestones(projectId), log, book: repository.find(projectId) }) === 'closed';
      const until = closed ? log.filter(entry => entry.kind === 'review').at(-1)?.at ?? null : null;
      for (const { day, minutes } of repository.minutes(projectId, until)) weeks[mondayOf(day)] = (weeks[mondayOf(day)] ?? 0) + minutes;
      return { total: Object.values(weeks).reduce((sum, minutes) => sum + minutes, 0), week: weeks[mondayOf(today)] ?? 0,
        weeks: Object.entries(weeks).sort(([a], [b]) => a < b ? -1 : 1).map(([week, minutes]) => ({ week, minutes })) };
    },
    // Saves a draft, or with `lock` starts the project. After that the answers never change.
    save: (projectId: string, input: unknown): string => transaction(now => {
      const { answers, lock, previous } = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const book = repository.find(project(projectId));
      if (book?.lockedAt) throw new ProjectInputError('This was locked when the project started. You can add to it.');
      if (!isAnswers(answers)) throw new ProjectInputError('Shorten your answers.');
      const blank = { ...emptyAnswers, want: projects.findProject(projectId)!.description };
      const saved = book?.answers ?? blank, base = previous === null || previous === undefined && !book ? blank : previous;
      if (!isAnswers(base)) throw new BookDraftConflict(saved);
      const merged = mergeAnswers(base, readAnswers(answers), saved);
      if (merged.conflicts.length || lock === true && JSON.stringify(readAnswers(base)) !== JSON.stringify(readAnswers(saved))) {
        throw new BookDraftConflict(saved);
      }
      const at = now.toISOString(), clean = cleanAnswers(merged.answers);
      if (lock === true && missingAnswers(clean, projects.listMilestones(projectId).length > 0).length) throw new ProjectInputError('Write what it will be, the way there, and one way it may fail.');
      const final = lock === true ? begin(projectId, clean, at) : merged.answers;
      repository.save(projectId, { answers: readAnswers(final), startedAt: book?.startedAt ?? at, lockedAt: lock === true ? at : null });
      // What it looks like when it is done shows at its name.
      if (lock === true && !projects.findProject(projectId)!.description) projects.editProject(projectId, { ...projects.findProject(projectId)!, description: final.want });
      return projectId;
    }),
    // A path for a project that has none.
    route: (projectId: string, input: unknown): string => transaction(now => {
      const path = input && typeof input === 'object' ? (input as Record<string, unknown>).path : undefined;
      if (projects.listMilestones(project(projectId)).length) throw new ProjectInputError('This project has a path already. Change it in the whole path.');
      if (!isPath(path) || !cleanPath(path).length) throw new ProjectInputError('Write at least one stage.');
      build(projectId, cleanPath(path), now.toISOString());
      return projectId;
    }),
    // Which habits give their time to the project. These are links and no expectation, so they may change.
    link: (projectId: string, input: unknown): string => transaction(() => {
      const { habitIds } = input && typeof input === 'object' ? input as Record<string, unknown> : {}, book = repository.find(project(projectId));
      if (!book) throw new ProjectInputError('Answer the questions of this project first.');
      const timed = habits().filter(item => item.unit === 'minutes').map(item => item.id);
      if (!Array.isArray(habitIds) || habitIds.length > 10 || !habitIds.every(id => typeof id === 'string' && (timed.includes(id) || book.answers.habitIds.includes(id)))) throw new ProjectInputError('Choose some of your timed habits.');
      repository.link(projectId, [...new Set(habitIds as string[])]);
      return projectId;
    }),
    add: (projectId: string, input: unknown): string => transaction(now => {
      const { kind, data, ticketId, milestoneId } = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const entry = { kind, data };
      project(projectId);
      if (!isEntry(entry)) throw new ProjectInputError('Write a line first, and not too long.');
      const ticket = typeof ticketId === 'string' ? projects.findTicket(ticketId) : undefined, stage = typeof milestoneId === 'string' ? projects.findMilestone(milestoneId) : undefined;
      if (ticketId && ticket?.projectId !== projectId || milestoneId && stage?.projectId !== projectId) throw new ProjectInputError('Choose something of this project.');
      const book = repository.find(projectId);
      if (entry.kind === 'addition' && !book?.lockedAt) throw new ProjectInputError('Nothing is locked yet, so you can still change the answer.');
      const at = now.toISOString(), source = projects.findProject(projectId)!.title;
      // A rule found on the way is one more line of its persona, and what the review found too.
      if (entry.kind === 'addition' && entry.data.rule?.trim() && entry.data.persona?.trim()) entry.data.traitId = personas.learn({ persona: entry.data.persona, text: entry.data.rule, proof: '' }, source, at);
      if (entry.kind === 'review') for (const item of entry.data.learned ?? []) personas.learn(item, source, at);
      if (entry.kind === 'gate') for (const guard of entry.data.guards) if (guard.traitId) personas.count(guard.traitId, guard.kept);
      repository.add(projectId, { ...entry, id: nextId(), ticketId: ticket?.id ?? null, milestoneId: stage?.id ?? null, at });
      if (entry.kind === 'gate' && stage && entry.data.decision !== 'stop') projects.finishMilestone(stage.id, at);
      // The failure was foreseen: putting it right becomes the step in front.
      if (entry.kind === 'signal' && entry.data.response.trim()) {
        const current = projects.listMilestones(projectId).find(item => !item.finishedAt);
        if (current) {
          const before = projects.listTickets(projectId);
          projects.order(inFront(before, current.id, step(projectId, current.id, entry.data.response.trim(), at)));
        }
      }
      return projectId;
    }),
    remove: (id: string): string => transaction(() => {
      const entry = repository.entry(id);
      if (!entry) throw new ProjectNotFoundError('This line is gone.');
      if (!REMOVABLE.includes(entry.kind)) throw new ProjectInputError('This is part of the record, so it stays.');
      repository.remove(id);
      return entry.projectId;
    }),
  };
}
