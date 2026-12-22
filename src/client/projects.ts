import { jsonOptions, requestJson } from './request.ts';
import type { Answers, Entry, PlanStage } from '../shared/book.ts';
import { parseProjectView, parseTrail } from '../shared/project-codec.ts';
import type { EntityDraft, ProjectDraft, ProjectView, TicketDraft, TicketDetailsDraft, TicketEdit, TicketStatus, TrailEntry } from '../shared/projects.ts';

export function createProjectClient(transport: typeof fetch = fetch) {
  async function request(path: string, value?: unknown): Promise<ProjectView> {
    const payload = await requestJson(transport, path, jsonOptions(value), 'Could not save. Please try again.', 'Could not read your projects. Restart NorthStar and try again.');
    const view = typeof payload === 'object' && payload !== null && 'view' in payload ? payload.view : payload;
    return parseProjectView(view);
  }
  const change = (kind: string, id: string, action: string, value: unknown = {}) => request(`/api/${kind}/${encodeURIComponent(id)}/${action}`, value);
  return {
    trail: async (id: string): Promise<TrailEntry[]> => parseTrail(await requestJson(transport, `/api/projects/${encodeURIComponent(id)}/trail`, jsonOptions(undefined), 'Could not read the changes of this project.', 'Could not read the changes of this project.')),
    read: (id?: string) => request('/api/projects' + (id ? `?projectId=${encodeURIComponent(id)}` : '')),
    addProject: (draft: ProjectDraft) => request('/api/projects', draft),
    editProject: (id: string, draft: ProjectDraft) => change('projects', id, 'details', draft),
    archiveProject: (id: string, archived: boolean) => change('projects', id, 'archive', { archived }),
    deleteProject: (id: string) => change('projects', id, 'delete', { confirm: true }),
    addMilestone: (projectId: string, draft: EntityDraft & { parent?: string | null }) => request('/api/milestones', { ...draft, projectId }),
    editMilestone: (id: string, draft: EntityDraft & { parent?: string | null }) => change('milestones', id, 'details', draft),
    moveMilestone: (id: string, by: -1 | 1) => change('milestones', id, 'move', { by }),
    finishMilestone: (id: string, finished: boolean) => change('milestones', id, 'finish', { finished }),
    removeMilestone: (id: string) => change('milestones', id, 'remove'),
    addTicket: (draft: TicketDraft) => request('/api/project-tickets', draft),
    editTicket: (id: string, draft: TicketDetailsDraft) => change('project-tickets', id, 'details', draft),
    saveStep: (id: string, draft: TicketEdit) => change('project-tickets', id, 'edit', draft),
    setStatus: (id: string, status: TicketStatus) => change('project-tickets', id, 'status', { status }),
    doFirst: (id: string) => change('project-tickets', id, 'first'),
    removeTicket: (id: string) => change('project-tickets', id, 'remove'),
    setPrerequisites: (id: string, prerequisiteIds: string[]) => change('project-tickets', id, 'prerequisites', { prerequisiteIds }),
    setBlocker: (id: string, reason: string) => change('project-tickets', id, 'blocker', { reason }),
    setResult: (id: string, text: string, previous?: string) => change('project-tickets', id, 'result', { text, previous }),
    setHabit: (id: string, habitId: string | null, target: number | null) => change('project-tickets', id, 'habit', { habitId, target }),
    addIdea: (projectId: string, text: string, milestoneId: string | null) => change('projects', projectId, 'ideas', { text, milestoneId }),
    removeIdea: (id: string) => change('project-ideas', id, 'remove'),
    useIdea: (id: string) => change('project-ideas', id, 'step'),
    // A draft of the book, or with `lock` the start of the project.
    saveBook: (id: string, answers: Answers, lock = false, previous: Answers | null = null) => change('projects', id, 'book', { answers, previous, lock }),
    savePath: (id: string, path: PlanStage[]) => change('projects', id, 'path', { path }),
    putIntoLater: (stageId: string) => change('milestones', stageId, 'later'),
    addEntry: (id: string, entry: Entry, at: { ticketId?: string; milestoneId?: string } = {}) => change('projects', id, 'log', { ...entry, ...at }),
    linkHabits: (id: string, habitIds: string[]) => change('projects', id, 'habit', { habitIds }),
    removeEntry: (id: string) => change('project-log', id, 'remove'),
  };
}
