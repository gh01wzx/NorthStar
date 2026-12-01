import type { DatabaseSync } from 'node:sqlite';
import { cleanAnswers, cleanPath, endOf, isAnswers, isEntry, isPath, missingAnswers, readAnswers, REMOVABLE } from '../shared/book.ts';
import type { Answers, Book, Effort, LogEntry, PlanStage } from '../shared/book.ts';
import type { HabitChoice } from '../shared/projects.ts';
import { localDay } from '../shared/calendar.ts';
import { mondayOf } from '../shared/insights.ts';
import { inFront } from '../shared/path.ts';
import type { Personas } from './personas.ts';
import type { ProjectRepository } from './repository.ts';
import type { ProjectTransaction } from './service.ts';
import { ProjectInputError, ProjectNotFoundError } from './validation.ts';

// SQL for the book of a project: the answers given before it began, the log, and the minutes it got.
export function createBookRepository(db: DatabaseSync) {
  const log = db.prepare('SELECT id,kind,ticket_id AS ticketId,milestone_id AS milestoneId,data_json AS data,created_at AS at FROM project_log WHERE project_id=? ORDER BY created_at,rowid');
  // What was logged for the habit of the book from the start until the end, and for a habit that carries a
  // step from the day the two were linked until the step was done. A record counts once. Only minutes are
  // effort.
  const logged = db.prepare(`WITH carried(id,since,until) AS (
      SELECT h.value,b.locked_at,?2 FROM project_books b,
        json_each(COALESCE(json_extract(b.answers_json,'$.habitIds'),json_array(json_extract(b.answers_json,'$.habitId')))) h WHERE b.project_id=?1 AND b.locked_at IS NOT NULL
      UNION ALL SELECT h.recurrence_id,h.since,COALESCE(t.done_at,?2) FROM ticket_habits h JOIN project_tickets t ON t.id=h.ticket_id JOIN milestones m ON m.id=t.milestone_id WHERE m.project_id=?1)
    SELECT e.day,e.minutes+COALESCE((SELECT SUM(x.minutes) FROM personal_entries x WHERE x.reference=e.id),0) AS minutes
    FROM personal_entries e JOIN tasks o ON o.id=e.subject JOIN personal_scoring s ON s.subject=o.recurrence_id
    WHERE e.kind='earn' AND s.mode='minutes' AND s.unit='minutes'
      AND EXISTS (SELECT 1 FROM carried c WHERE c.id=o.recurrence_id AND e.logged_at>=c.since AND (c.until IS NULL OR e.logged_at<=c.until))`);
  return {
    find(projectId: string): Book | null {
      const row = db.prepare('SELECT answers_json AS answers,started_at AS startedAt,locked_at AS lockedAt FROM project_books WHERE project_id=?').get(projectId);
      return row ? { answers: readAnswers(JSON.parse(String(row.answers))), startedAt: String(row.startedAt), lockedAt: row.lockedAt === null ? null : String(row.lockedAt) } as Book : null;
    },
    save(projectId: string, book: Book) {
      db.prepare('INSERT INTO project_books(project_id,answers_json,started_at,locked_at) VALUES(?1,?2,?3,?4) ON CONFLICT(project_id) DO UPDATE SET answers_json=?2,locked_at=?4')
        .run(projectId, JSON.stringify(book.answers), book.startedAt, book.lockedAt);
    },
    // Only the link changes; what was written stays byte for byte.
    link(projectId: string, habitIds: string[]) { db.prepare("UPDATE project_books SET answers_json=json_set(json_remove(answers_json,'$.habitId'),'$.habitIds',json(?2)) WHERE project_id=?1").run(projectId, JSON.stringify(habitIds)); },
    log: (projectId: string) => log.all(projectId).map(row => ({ ...row, data: JSON.parse(String(row.data)) as unknown })).filter(isEntry) as unknown as LogEntry[],
    entry: (id: string) => db.prepare('SELECT project_id AS projectId,kind FROM project_log WHERE id=?').get(id) as { projectId: string; kind: string } | undefined,
    add(projectId: string, entry: LogEntry) {
      db.prepare('INSERT INTO project_log(id,project_id,kind,ticket_id,milestone_id,data_json,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(entry.id, projectId, entry.kind, entry.ticketId, entry.milestoneId, JSON.stringify(entry.data), entry.at);
    },
    remove(id: string) { db.prepare('DELETE FROM project_log WHERE id=?').run(id); },
    minutes(projectId: string, until: string | null): { day: string; minutes: number }[] {
      const carried = logged.all(projectId, until) as { day: string; minutes: number }[];
      const noted = log.all(projectId).filter(row => row.kind === 'feeling').map(row => ({ at: String(row.at), minutes: (JSON.parse(String(row.data)) as { minutes: number | null }).minutes }))
        .filter(item => item.minutes).map(item => ({ day: localDay(new Date(item.at)), minutes: item.minutes! }));
      return [...carried, ...noted];
    },
  };
}

export function createBooks(repository: ReturnType<typeof createBookRepository>, projects: ProjectRepository, transaction: ProjectTransaction, nextId: () => string, habits: () => HabitChoice[], personas: Pick<Personas, 'ensure' | 'learn' | 'count'>) {
  function project(id: string) {
    if (!projects.findProject(id)) throw new ProjectNotFoundError('Project not found.');
    return id;
  }
  const step = (projectId: string, milestoneId: string, title: string, at: string): string => {
    const id = nextId();
    projects.insertTicket({ id, projectId, milestoneId, title: title.slice(0, 300), description: '', acceptanceCriteria: '', firstStep: '', minutes: null,
      status: 'backlog', blockReason: '', executionMode: 'manual', createdAt: at, updatedAt: at, result: '', doneAt: null });
    return id;
  };
  // Makes the stages and steps of a path. The path that comes back names them by their new ids.
  const build = (projectId: string, path: PlanStage[], at: string): PlanStage[] => path.map(stage => {
    const id = nextId();
    projects.insertMilestone({ id, projectId, title: stage.title, description: '', finishedAt: null, createdAt: at });
    return { id, title: stage.title, steps: stage.steps.map(({ title }) => ({ id: step(projectId, id, title, at), title })) };
  });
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
      const { answers, lock } = input && typeof input === 'object' ? input as Record<string, unknown> : {};
      const book = repository.find(project(projectId));
      if (book?.lockedAt) throw new ProjectInputError('This was locked when the project started. You can add to it.');
      if (!isAnswers(answers)) throw new ProjectInputError('Shorten your answers.');
      const at = now.toISOString(), clean = cleanAnswers(answers);
      if (lock === true && missingAnswers(clean, projects.listMilestones(projectId).length > 0).length) throw new ProjectInputError('Write what it will be, the way there, and one way it may fail.');
      const final = lock === true ? begin(projectId, clean, at) : answers;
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
