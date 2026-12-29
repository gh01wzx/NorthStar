import { createWorkspaceTimer } from './timer.ts';
import { defaultInterface, isInterface } from '../shared/interface.ts';
import type { InterfaceSettings } from '../shared/interface.ts';
import { createPersonalRepository } from '../tasks/personal-repository.ts';
import { createPersonalService } from '../tasks/personal-service.ts';
import { createTaskRepository } from '../tasks/repository.ts';
import { createTaskNoteRepository } from '../tasks/notes.ts';
import { reconcileRecurrences } from '../tasks/recurrence.ts';
import { createTaskService } from '../tasks/service.ts';
import type { TaskTransaction } from '../tasks/service.ts';
import { createProjectRepository } from '../projects/repository.ts';
import { createProjectService } from '../projects/service.ts';
import type { ProjectTransaction } from '../projects/service.ts';
import { createTicketToday } from '../projects/today-service.ts';
import { createTicketTodayRepository } from '../projects/today-repository.ts';
import { createTicketHabitRepository } from '../projects/habits-repository.ts';
import { createTicketHabits } from '../projects/habits-service.ts';
import { ProjectInputError } from '../projects/validation.ts';
import { projectTables } from '../projects/tables.ts';
import { createBookRepository } from '../projects/book-repository.ts';
import { createBooks } from '../projects/book-service.ts';
import { createPersonaRepository } from '../projects/personas-repository.ts';
import { createPersonas } from '../projects/personas-service.ts';
import { createSplit } from '../projects/split-service.ts';
import { createSplitRepository } from '../projects/split-repository.ts';
import { createSomeday } from '../tasks/someday-service.ts';
import { createSomedayRepository } from '../tasks/someday-repository.ts';
import { createGoalRepository } from '../tasks/goals-repository.ts';
import { createGoals } from '../tasks/goals-service.ts';
import { createInsightRepository } from '../tasks/insights-repository.ts';
import { createInsights } from '../tasks/insights-service.ts';
import { calendarTimeZone, localDay } from '../shared/calendar.ts';
import { inTransaction } from '../database/workspace-transaction.ts';
import type { WorkspaceDatabase } from '../database/workspace-db.ts';
import { createTimerRepository } from './timer-repository.ts';
import { createSettingsService } from '../projects/settings-service.ts';
import { createProjectSettingsRepository } from '../projects/settings-repository.ts';
import type { HistoryRange } from '../shared/history.ts';

export function createWorkspaceModel(db: WorkspaceDatabase, clock: () => Date, replica: boolean,
  nextId: () => string, occurrenceId: (rule: string, day: string) => string, checkAvailable = () => {},
  validSourcePath = (_path: string) => false) {
  const repository = createTaskRepository(db);
  const dayOf = (date: Date) => replica ? localDay(date, calendarTimeZone(clock())) : localDay(date);
  const taskTransaction: TaskTransaction = operation => inTransaction(db, () => {
    checkAvailable();
    const now = clock();
    const pauses = personalRepository.pauses();
    reconcileRecurrences(repository, now, occurrenceId, personal.reachedTarget, day => pauses.some(pause => pause.start <= day && day <= pause.end));
    const result = operation(now);
    followTickets(now);
    return result;
  });
  const personalRepository = createPersonalRepository(db);
  const personal = createPersonalService(personalRepository, repository, taskTransaction, nextId);
  const projectTransaction: ProjectTransaction = operation => inTransaction(db, () => {
    checkAvailable();
    const now = clock(), result = operation(now);
    followTickets(now);
    return result;
  });
  const projectRepository = createProjectRepository(db);
  const ticketToday = createTicketToday(createTicketTodayRepository(db), projectRepository);
  const taskNotes = createTaskNoteRepository(db);
  const habitRepository = createTicketHabitRepository(db);
  const ticketHabits = createTicketHabits(habitRepository, projectRepository, projectTransaction);
  // Whatever changed a task or a ticket, the other one follows in the same transaction.
  function followTickets(now: Date) {
    projectRepository.followParts(now.toISOString());
    ticketToday.follow(now, taskId => {
      const task = repository.findTask(taskId);
      if (task?.status !== 'pending') return;
      personal.complete(task, now);
      repository.resolveTask(taskId, 'completed', now.toISOString());
    });
  }
  const tasks = createTaskService(repository, taskTransaction, nextId, personal.complete, personal.createRule, personal.reopen,
    () => ({ tickets: ticketToday.labels(), steps: ticketHabits.steps(), notes: { ...taskNotes.all(), ...ticketToday.results() } }),
    (id, text, at) => {
      const ticketId = ticketToday.ticketOf(id);
      if (ticketId) projectRepository.setResult(ticketId, text, at); else taskNotes.set(id, text, at);
    });
  const personas = createPersonas(createPersonaRepository(db), projectTransaction, nextId);
  const books = createBooks(createBookRepository(db, dayOf), projectRepository, projectTransaction, nextId, habitRepository.choices, personas);
  const projects = createProjectService(projectRepository, projectTransaction, nextId,
    (id, now) => { const effort = books.effort(id, localDay(now)); return { book: books.read(id), log: books.log(id), effort, activeOn: books.activeOn(id, effort, calendarTimeZone(now)) }; });
  const someday = createSomeday(createSomedayRepository(db), tasks.add, nextId, clock,
    { labels: ticketToday.laterLabels, link: ticketToday.linkLater, ticketOf: ticketToday.laterOf, planned: (taskId, ticketId) => ticketToday.link(taskId, ticketId, clock()) });
  const settings = createSettingsService(createProjectSettingsRepository(db), validSourcePath);
  return {
    taskNote(id: string) {
      const ticketId = ticketToday.ticketOf(id);
      return ticketId ? projectRepository.findTicket(ticketId)?.result ?? '' : taskNotes.read(id);
    },
    timer: createWorkspaceTimer(createTimerRepository(db), taskTransaction, repository, tasks, personal, nextId),
    tasks,
    someday,
    // An idea that is too big for one task becomes a project.
    makeProject: (ideaId: string) => projectTransaction(now => someday.toProject(ideaId, title => {
      const id = nextId();
      projectRepository.insertProject({ id, title, description: '', coding: false, createdAt: now.toISOString(), archivedAt: null });
      return id;
    })),
    // Puts a ticket into Today as a one-off task, by hand.
    putIntoToday(ticketId: string) {
      const ticket = ticketToday.check(ticketId);
      tasks.add({ title: ticket.title, plannedDate: localDay(clock()), frequency: 'none' }, task => ticketToday.link(task.id, ticketId, clock()));
      return ticket.projectId;
    },
    // Puts the open steps of a stage into Later, where each one waits for a day.
    putIntoLater: (stageId: string) => projectTransaction(() => {
      const { projectId, steps } = ticketToday.waiting(stageId);
      if (!steps.length) throw new ProjectInputError('Every step of this stage is done or in Personal already.');
      // The list shows what came last on top, so the first step goes in last.
      for (const step of [...steps].reverse()) someday.insertStep(step.title, step.id);
      return projectId;
    }),
    planned: ticketToday.planned,
    // Every project, archived ones too, as tables for the AI folder.
    projectTables: (hide: boolean) => {
      const views = projects.actions();
      return projectTables(views, Object.fromEntries(views.map(view => [view.selectedProjectId!, projects.trail(view.selectedProjectId!)])), personas.view().personas, hide);
    },
    later: ticketToday.later,
    personas,
    ticketHabits,
    books,
    goals: createGoals(createGoalRepository(db), nextId, clock, localDay),
    personal,
    taskHistory: (range: HistoryRange) => repository.historyPage(range),
    pointsHistory: (range: HistoryRange) => personalRepository.historyPage(range),
    insights: createInsights(createInsightRepository(db, dayOf), taskTransaction),
    interfaceSettings() {
      const row = db.prepare("SELECT value FROM personal_preferences WHERE key='interface'").get();
      const { sound, volume, reducedMotion } = personal.preferences();
      const value: unknown = { ...defaultInterface, ...(row ? JSON.parse(String(row.value)) : {}), sound, volume, reducedMotion };
      return isInterface(value) ? value : defaultInterface;
    },
    saveInterface(settings: InterfaceSettings) {
      inTransaction(db, () => {
        const { language, start, size, appearance, sound, volume, reducedMotion } = settings;
        db.prepare("INSERT INTO personal_preferences(key,value) VALUES('interface',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
          .run(JSON.stringify({ language, start, size, appearance }));
        personalRepository.savePreferences(JSON.stringify({ ...personal.preferences(), sound, volume, reducedMotion }));
      });
    },
    projects,
    catchUp: () => taskTransaction(() => {}),
    split: createSplit(createSplitRepository(db), projectRepository, projectTransaction, nextId),
    projectRepository,
    projectTransaction,
    projectSettings: { read: settings.read, save: (id: string, input: unknown) => { checkAvailable(); return settings.save(id, input); } },
  };
}
