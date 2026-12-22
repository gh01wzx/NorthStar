import type { Project, Milestone, ProjectTicket, ProjectView } from '../shared/projects.ts';
import type { ProjectRepository } from './repository.ts';
import { entityInput, ideaInput, parentId, projectInput, ticketInput, ticketDetailsInput, prerequisiteInput, blockerInput, noteInput, ownerInput, ticketStatus, ProjectNotFoundError, ProjectInputError } from './validation.ts';
import { canStartTicket, reachesTicket, unfinishedPrerequisites } from '../shared/dependencies.ts';
import { inFront } from '../shared/path.ts';
import { inOrder, moved, ownersFor, without } from '../shared/stages.ts';

export type ProjectTransaction = <T>(operation: (now: Date) => T) => T;

// What belongs to the book of a project, kept apart from its stages and steps.
export type BookView = Pick<ProjectView, 'book' | 'log' | 'effort' | 'activeOn'>;
const noBook: BookView = { book: null, log: [], effort: { total: 0, week: 0, weeks: [] } };
export function createProjectService(repository: ProjectRepository, transaction: ProjectTransaction, nextId: () => string,
  books: (projectId: string, now: Date) => BookView = () => noBook) {
  const content = (id: string, now: Date) => ({
    milestones: repository.listMilestones(id), tickets: repository.listTickets(id), dependencies: repository.listDependencies(id),
    ideas: repository.listIdeas(id), parts: repository.listParts(id), ...books(id, now),
  });
  function milestoneOf(id: string) {
    const milestone = repository.findMilestone(id);
    if (!milestone) throw new ProjectNotFoundError('Milestone not found.');
    return milestone;
  }
  // What is on GitHub, or may be, is never removed here.
  const removable = (id: string) => !repository.findTicket(id)?.coding?.issueNumber && !repository.publicationLocked(id);
  return {
    // One place earlier or later, among the stages that belong to the same one.
    moveMilestone: (id: string, input: unknown): string => transaction(() => {
      const { projectId } = milestoneOf(id), by = input && typeof input === 'object' && 'by' in input ? input.by : 0;
      if (by === 1 || by === -1) repository.orderMilestones(moved(repository.listMilestones(projectId), id, by).map(item => item.id));
      return projectId;
    }),
    // The owner closes a stage; finished steps alone do not, so there is time to look at what was done.
    finishMilestone: (id: string, input: unknown): string => transaction(now => {
      const { projectId } = milestoneOf(id);
      repository.finishMilestone(id, input && typeof input === 'object' && 'finished' in input && input.finished === true ? now.toISOString() : null);
      return projectId;
    }),
    removeMilestone: (id: string): string => transaction(now => {
      const { projectId } = milestoneOf(id), tickets = repository.listTickets(projectId).filter(ticket => ticket.milestoneId === id);
      if (!tickets.every(ticket => removable(ticket.id))) throw new ProjectInputError('This stage has steps on GitHub, so it stays.');
      for (const ticket of tickets) repository.deleteTicket(ticket.id, now.toISOString());
      // What it was made of stays, and belongs to the next one up.
      const before = repository.listMilestones(projectId), after = without(before, id);
      for (const stage of after) if (stage.parent !== before.find(item => item.id === stage.id)!.parent) repository.ownMilestone(stage.id, stage.parent);
      repository.deleteMilestone(id);
      return projectId;
    }),
    doFirst: (id: string): string => transaction(() => {
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      repository.order(inFront(repository.listTickets(ticket.projectId), ticket.milestoneId, id));
      return ticket.projectId;
    }),
    removeTicket: (id: string): string => transaction(now => {
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (!removable(id)) throw new ProjectInputError('This step is on GitHub, so it stays.');
      repository.deleteTicket(id, now.toISOString());
      return ticket.projectId;
    }),
    addIdea: (projectId: string, input: unknown): string => transaction(now => {
      const { text, milestoneId } = ideaInput(input);
      if (!repository.findProject(projectId)) throw new ProjectNotFoundError('Project not found.');
      if (milestoneId && repository.findMilestone(milestoneId)?.projectId !== projectId) throw new ProjectInputError('Choose a stage of this project.');
      repository.insertIdea(projectId, { id: nextId(), milestoneId, text, createdAt: now.toISOString() });
      return projectId;
    }),
    removeIdea: (id: string): string => transaction(() => {
      const idea = repository.findIdea(id);
      if (!idea) throw new ProjectNotFoundError('This idea is gone.');
      repository.deleteIdea(id);
      return idea.projectId;
    }),
    // An idea becomes a step of the stage that is being worked on.
    useIdea: (id: string): string => transaction(now => {
      const idea = repository.findIdea(id);
      if (!idea) throw new ProjectNotFoundError('This idea is gone.');
      const stage = repository.listMilestones(idea.projectId).find(item => !item.finishedAt);
      if (!stage) throw new ProjectInputError('Add a stage first.');
      const at = now.toISOString(), title = idea.text.replace(/\s+/g, ' ');
      repository.insertTicket({ id: nextId(), projectId: idea.projectId, milestoneId: stage.id, title: title.slice(0, 300), description: title.length > 300 ? idea.text : '',
        acceptanceCriteria: '', firstStep: '', minutes: null, result: '', startedAt: null, doneAt: null, status: 'backlog', blockReason: '', executionMode: 'manual', createdAt: at, updatedAt: at });
      repository.deleteIdea(id);
      return idea.projectId;
    }),
    // Out of the lists, with its record kept, or back again.
    archiveProject: (id: string, input: unknown): string => transaction(now => {
      if (!repository.findProject(id)) throw new ProjectNotFoundError('Project not found.');
      repository.archive(id, input && typeof input === 'object' && 'archived' in input && input.archived === true ? now.toISOString() : null);
      return id;
    }),
    trail: (id: string) => transaction(() => {
      if (!repository.findProject(id)) throw new ProjectNotFoundError('Project not found.');
      return repository.trail(id);
    }),
    // Only what was archived first, so that a record is never lost by one click.
    deleteProject: (id: string, input: unknown): void => transaction(() => {
      const project = repository.findProject(id);
      if (!project) throw new ProjectNotFoundError('Project not found.');
      if (!project.archivedAt) throw new ProjectInputError('Archive the project first. Its record stays until you delete it.');
      if (!input || typeof input !== 'object' || !('confirm' in input) || input.confirm !== true) throw new ProjectInputError('Confirm before deleting the project.');
      repository.deleteProject(id);
    }),
    assertRepositoryChange: (projectId: string, repositoryId: unknown): void => transaction(() => {
      if (repository.publicationRepositoryChanged(projectId, repositoryId)) {
        throw new ProjectInputError('Keep the repository used by approved publication work. Reconcile it before changing projects.');
      }
      if (repository.listTickets(projectId).some(ticket => ticket.coding?.issueNumber && ticket.coding.repository?.id !== repositoryId)) {
        throw new ProjectInputError('This project has published coding work. Keep its repository; use a new project for another repository.');
      }
    }),
    editProject: (id: string, input: unknown): string => transaction(() => {
      const value = projectInput(input), project = repository.findProject(id);
      if (!project) throw new ProjectNotFoundError('Project not found.');
      repository.editProject(id, { coding: project.coding, ...value });
      return id;
    }),
    editMilestone: (id: string, input: unknown): string => transaction(() => {
      const value = entityInput(input), parent = ownerInput(input), { projectId, parent: before } = milestoneOf(id);
      repository.editMilestone(id, value);
      if (parent !== undefined && parent !== before) {
        if (parent !== null && !ownersFor(repository.listMilestones(projectId), id).some(stage => stage.id === parent)) throw new ProjectInputError('A stage cannot belong to itself or to one of its own parts.');
        repository.ownMilestone(id, parent);
        repository.orderMilestones(inOrder(repository.listMilestones(projectId)).map(item => item.id));
      }
      return projectId;
    }),
    editTicket: (id: string, input: unknown): string => transaction(now => {
      const value = ticketDetailsInput(input);
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (repository.publicationLocked(id)) throw new ProjectInputError('This ticket has an approved GitHub publication. Reconcile its linked requirements before editing.');
      if (value.executionMode !== undefined && value.executionMode !== ticket.executionMode) {
        if (ticket.status !== 'backlog' || ticket.coding?.issueNumber) {
          throw new ProjectInputError('Only an unpublished Backlog ticket can change its execution mode.');
        }
        repository.setExecutionMode(id, value.executionMode, now.toISOString());
      }
      repository.editTicket(id, value, now.toISOString());
      return ticket.projectId;
    }),
    actions: (): ProjectView[] => transaction(now => repository.listProjects().map(project => ({
      projects: [project], selectedProjectId: project.id,
      ...content(project.id, now),
    }))),
    start: (id: string): void => transaction(now => {
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (repository.isBreakdown(id)) throw new ProjectInputError('This step was cut. It is done with its last part.');
      if (ticket.status !== 'backlog') throw new ProjectInputError('This ticket is no longer in Backlog. Refresh before choosing another task.');
      if (ticket.blockReason) throw new ProjectInputError('Clear this ticket\'s blocker before starting it.');
      if (!canStartTicket(ticket, repository.listTickets(ticket.projectId), repository.listDependencies(ticket.projectId))) {
        throw new ProjectInputError('Finish this ticket\'s prerequisites before starting it.');
      }
      repository.setStatus(id, 'in_progress', now.toISOString());
    }),
    setPrerequisites: (id: string, input: unknown): string => transaction(now => {
      if (repository.publicationLocked(id)) throw new ProjectInputError('Reconcile published prerequisites explicitly instead of replacing them locally.');
      if (repository.isBreakdown(id)) throw new ProjectInputError('This step was cut. It waits for its parts.');
      const ids = prerequisiteInput(input);
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      const tickets = repository.listTickets(ticket.projectId);
      const dependencies = repository.listDependencies(ticket.projectId);
      for (const prerequisite of ids) {
        if (prerequisite === id) throw new ProjectInputError('A ticket cannot depend on itself.');
        if (!tickets.some(item => item.id === prerequisite)) throw new ProjectInputError('Choose a prerequisite from the same project.');
        if (reachesTicket(prerequisite, id, dependencies.filter(link => link.ticketId !== id))) {
          throw new ProjectInputError('These prerequisites would form a cycle. Remove the circular link.');
        }
      }
      const previous = dependencies.filter(link => link.ticketId === id).map(link => link.prerequisiteId).sort();
      if (JSON.stringify(ids) !== JSON.stringify(previous)) repository.setDependencies(id, ids, now.toISOString());
      return ticket.projectId;
    }),
    // What came out of a step. It may be written before, at and after the end, on GitHub or not.
    setResult: (id: string, input: unknown): string => transaction(now => {
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      repository.setResult(id, noteInput(input), now.toISOString());
      return ticket.projectId;
    }),
    setBlocker: (id: string, input: unknown): string => transaction(now => {
      const reason = blockerInput(input);
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      repository.setBlocker(id, reason, now.toISOString());
      return ticket.projectId;
    }),
    view: (id?: string): ProjectView => transaction(now => {
      const projects = repository.listProjects();
      const selected = id === undefined ? projects.find(project => !project.archivedAt) : repository.findProject(id);
      if (id !== undefined && !selected) throw new ProjectNotFoundError('Project not found.');
      return {
        projects, selectedProjectId: selected?.id ?? null,
        ...(selected ? content(selected.id, now) : { milestones: [], tickets: [], dependencies: [], ideas: [], parts: {}, ...noBook }),
      };
    }),
    addProject: (input: unknown): Project => transaction(now => {
      const value = { id: nextId(), coding: false, ...projectInput(input), createdAt: now.toISOString(), archivedAt: null };
      repository.insertProject(value);
      return value;
    }),
    addMilestone: (input: unknown): Milestone => transaction(now => {
      const projectId = parentId(input, 'projectId');
      if (!repository.findProject(projectId)) throw new ProjectNotFoundError('Project not found.');
      const parent = ownerInput(input) ?? null;
      if (parent && repository.findMilestone(parent)?.projectId !== projectId) throw new ProjectInputError('Choose a stage of this project.');
      const value = { id: nextId(), projectId, parent, ...entityInput(input), finishedAt: null, createdAt: now.toISOString() };
      repository.insertMilestone(value);
      // A part comes before the stage it belongs to.
      if (parent) repository.orderMilestones(inOrder(repository.listMilestones(projectId)).map(item => item.id));
      return value;
    }),
    addTicket: (input: unknown): ProjectTicket => transaction(now => {
      const draft = ticketInput(input);
      const milestone = repository.findMilestone(draft.milestoneId);
      if (!milestone) throw new ProjectNotFoundError('Milestone not found.');
      const value: ProjectTicket = { id: nextId(), projectId: milestone.projectId,
        ...draft, firstStep: draft.firstStep ?? '', minutes: draft.minutes ?? null, result: '', startedAt: null, doneAt: null, status: 'backlog', blockReason: '', executionMode: draft.executionMode ?? 'manual',
        createdAt: now.toISOString(), updatedAt: now.toISOString() };
      repository.insertTicket(value);
      return repository.findTicket(value.id)!;
    }),
    setStatus: (id: string, input: unknown): string => transaction(now => {
      const status = ticketStatus(input);
      const ticket = repository.findTicket(id);
      if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
      if (repository.isBreakdown(id) && status !== ticket.status) {
        throw new ProjectInputError('This step was cut. It is done with its last part.');
      }
      if (status === 'done' && status !== ticket.status && ticket.coding?.issueNumber && !repository.merged(id)) {
        throw new ProjectInputError('This ticket is on GitHub, so it is done when its pull request merges.');
      }
      if (status === 'in_progress' && ticket.status !== 'in_progress' && ticket.blockReason) {
        throw new ProjectInputError('Clear this ticket\'s blocker before moving it to In Progress.');
      }
      if (status === 'in_progress' && ticket.status !== 'in_progress'
        && unfinishedPrerequisites(id, repository.listTickets(ticket.projectId), repository.listDependencies(ticket.projectId)).length) {
        throw new ProjectInputError('Finish the prerequisites before moving this ticket to In Progress.');
      }
      repository.setStatus(id, status, now.toISOString());
      return ticket.projectId;
    }),
  };
}
export type ProjectService = ReturnType<typeof createProjectService>;
