import { createDeviceRepository } from './device-repository.ts';
import { createWorkspaceTimer } from './timer.ts';
import { defaultInterface, isInterface } from '../shared/interface.ts';
import type { InterfaceSettings } from '../shared/interface.ts';
import { createProjectSettings } from '../projects/settings.ts';
import { createPersonalRepository } from '../tasks/personal-repository.ts';
import { createPersonalService } from '../tasks/personal-service.ts';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { createSnapshot } from '../database/backup.ts';
import { exportPointRows, exportTables, exportTaskRows } from '../database/export.ts';
import { recoverPlanVersions } from '../database/plan-recovery.ts';
import { openDatabase, inTransaction } from '../database/connection.ts';
import { createReplicaRepository } from '../database/windows-replica.ts';
import { createTaskRepository } from '../tasks/repository.ts';
import { createTaskNoteRepository } from '../tasks/notes.ts';
import { reconcileRecurrences } from '../tasks/recurrence.ts';
import { createTaskService } from '../tasks/service.ts';
import type { TaskTransaction } from '../tasks/service.ts';
import { createProjectRepository } from '../projects/repository.ts';
import { createProjectService } from '../projects/service.ts';
import type { ProjectTransaction } from '../projects/service.ts';
import { createPublicationRepository } from '../publication/repository.ts';
import { createLinkedWorkRepository } from '../sync/repository.ts';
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

// Catch-up can run on several devices. Keep existing stored IDs, and give any new
// occurrence for the same stored rule and calendar day one identity.
function occurrenceId(rule: string, day: string): string {
  const id = createHash('sha256').update('FocusFlow occurrence v1:' + rule + ':' + day).digest('hex');
  return id.slice(0, 8) + '-' + id.slice(8, 12) + '-8' + id.slice(13, 16) + '-a' + id.slice(17, 20) + '-' + id.slice(20, 32);
}

export async function openWorkspaceStore(path: string, clock: () => Date = () => new Date(), replica = false) {
  const db = await openDatabase(path);
  try {
    if (!replica) recoverPlanVersions(db, join(dirname(path), 'backups'));
    const repository = createTaskRepository(db);
    const dayOf = (date: Date) => replica ? localDay(date, calendarTimeZone(clock())) : localDay(date);
    const taskTransaction: TaskTransaction = operation => inTransaction(db, () => {
      const now = clock();
      const pauses = personalRepository.pauses();
      reconcileRecurrences(repository, now, occurrenceId, personal.reachedTarget, day => pauses.some(pause => pause.start <= day && day <= pause.end));
      const result = operation(now);
      followTickets(now);
      return result;
    });
    const personalRepository = createPersonalRepository(db);
    const personal = createPersonalService(personalRepository, repository, taskTransaction);
    const projectTransaction: ProjectTransaction = operation => inTransaction(db, () => {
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
      ticketToday.follow(now, taskId => {
        const task = repository.findTask(taskId);
        if (task?.status !== 'pending') return;
        personal.complete(task, now);
        repository.resolveTask(taskId, 'completed', now.toISOString());
      });
    }
    const tasks = createTaskService(repository, taskTransaction, randomUUID, personal.complete, personal.createRule, personal.reopen,
      () => ({ tickets: ticketToday.labels(), steps: ticketHabits.steps(), notes: { ...taskNotes.all(), ...ticketToday.results() } }),
      (id, text, at) => {
        const ticketId = ticketToday.ticketOf(id);
        if (ticketId) projectRepository.setResult(ticketId, text, at); else taskNotes.set(id, text, at);
      });
    const personas = createPersonas(createPersonaRepository(db), projectTransaction, randomUUID);
    const books = createBooks(createBookRepository(db, dayOf), projectRepository, projectTransaction, randomUUID, habitRepository.choices, personas);
    const projects = createProjectService(projectRepository, projectTransaction, randomUUID,
      (id, now) => { const effort = books.effort(id, localDay(now)); return { book: books.read(id), log: books.log(id), effort, activeOn: books.activeOn(id, effort, calendarTimeZone(now)) }; });
    const someday = createSomeday(createSomedayRepository(db), tasks.add, randomUUID, clock,
      { labels: ticketToday.laterLabels, link: ticketToday.linkLater, ticketOf: ticketToday.laterOf, planned: (taskId, ticketId) => ticketToday.link(taskId, ticketId, clock()) });
    const devices = createDeviceRepository(db);
    return {
      devices,
      taskNote(id: string) {
        const ticketId = ticketToday.ticketOf(id);
        return ticketId ? projectRepository.findTicket(ticketId)?.result ?? '' : taskNotes.read(id);
      },
      timer: createWorkspaceTimer(devices, taskTransaction, repository, tasks, personal),
      tasks,
      someday,
      // An idea that is too big for one task becomes a project.
      makeProject: (ideaId: string) => projectTransaction(now => someday.toProject(ideaId, title => {
        const id = randomUUID();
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
      goals: createGoals(createGoalRepository(db), randomUUID, clock, localDay),
      personal,
      insights: createInsights(createInsightRepository(db, dayOf), taskTransaction),
      interfaceSettings() {
        const row = db.prepare("SELECT value FROM personal_preferences WHERE key='interface'").get();
        const { sound, volume, reducedMotion } = personal.preferences();
        const value: unknown = { ...(row ? JSON.parse(String(row.value)) : defaultInterface), sound, volume, reducedMotion };
        return isInterface(value) ? value : defaultInterface;
      },
      saveInterface(settings: InterfaceSettings) {
        inTransaction(db, () => {
          const { language, start, size, sound, volume, reducedMotion } = settings;
          db.prepare("INSERT INTO personal_preferences(key,value) VALUES('interface',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
            .run(JSON.stringify({ language, start, size }));
          personalRepository.savePreferences(JSON.stringify({ ...personal.preferences(), sound, volume, reducedMotion }));
        });
      },
      projects,
      split: createSplit(createSplitRepository(db), projectRepository, projectTransaction, randomUUID),
      publications: createPublicationRepository(db),
      linkedWork: createLinkedWorkRepository(db),
      projectRepository,
      projectSettings: createProjectSettings(db),
      projectTransaction,
      snapshot(name?: string) {
        taskTransaction(() => {});
        return createSnapshot(db, join(dirname(path), 'backups'), undefined, name);
      },
      replica: () => createReplicaRepository(db),
      replicaBackup: (name: string) => createSnapshot(db, join(dirname(path), 'backups'), undefined, name),
      backupDirectory: join(dirname(path), 'backups'),
      exportTables: () => exportTables(db),
      exportTaskRows: () => exportTaskRows(db),
      exportPointRows: () => exportPointRows(db),
      // Backup folder and reminder choices, kept with the data so they follow its profile.
      careSettings(): unknown {
        const row = db.prepare("SELECT value FROM personal_preferences WHERE key='care'").get();
        return row ? JSON.parse(String(row.value)) : null;
      },
      saveCareSettings(value: unknown) {
        db.prepare("INSERT INTO personal_preferences(key,value) VALUES('care',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
