import type { Answers, Entry, PlanStage } from '../shared/book.ts';
import { parseProjectView } from '../shared/project-codec.ts';
import type { EntityDraft, ProjectDraft, ProjectView, TicketDraft, TicketDetailsDraft, TicketStatus } from '../shared/projects.ts';

export function createProjectClient(transport: typeof fetch = fetch) {
  async function request(path: string, value?: unknown): Promise<ProjectView> {
    const response = await transport(path, value === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    });
    let payload: unknown;
    try { payload = await response.json(); }
    catch { throw new Error('Could not read your projects. Restart FocusFlow and try again.'); }
    if (!response.ok) {
      const error = typeof payload === 'object' && payload !== null && 'error' in payload ? payload.error : undefined;
      throw new Error(typeof error === 'string' ? error : 'Could not save. Please try again.');
    }
    const view = typeof payload === 'object' && payload !== null && 'view' in payload ? payload.view : payload;
    return parseProjectView(view);
  }
  const change = (kind: string, id: string, action: string, value: unknown = {}) => request(`/api/${kind}/${encodeURIComponent(id)}/${action}`, value);
  return {
    read: (id?: string) => request('/api/projects' + (id ? `?projectId=${encodeURIComponent(id)}` : '')),
    addProject: (draft: ProjectDraft) => request('/api/projects', draft),
    editProject: (id: string, draft: ProjectDraft) => change('projects', id, 'details', draft),
    deleteProject: (id: string) => change('projects', id, 'delete', { confirm: true }),
    addMilestone: (projectId: string, draft: EntityDraft) => request('/api/milestones', { ...draft, projectId }),
    editMilestone: (id: string, draft: EntityDraft) => change('milestones', id, 'details', draft),
    moveMilestone: (id: string, by: -1 | 1) => change('milestones', id, 'move', { by }),
    finishMilestone: (id: string, finished: boolean) => change('milestones', id, 'finish', { finished }),
    removeMilestone: (id: string) => change('milestones', id, 'remove'),
    addTicket: (draft: TicketDraft) => request('/api/project-tickets', draft),
    editTicket: (id: string, draft: TicketDetailsDraft) => change('project-tickets', id, 'details', draft),
    setStatus: (id: string, status: TicketStatus) => change('project-tickets', id, 'status', { status }),
    doFirst: (id: string) => change('project-tickets', id, 'first'),
    removeTicket: (id: string) => change('project-tickets', id, 'remove'),
    setPrerequisites: (id: string, prerequisiteIds: string[]) => change('project-tickets', id, 'prerequisites', { prerequisiteIds }),
    setBlocker: (id: string, reason: string) => change('project-tickets', id, 'blocker', { reason }),
    setResult: (id: string, text: string) => change('project-tickets', id, 'result', { text }),
    setHabit: (id: string, habitId: string | null, target: number | null) => change('project-tickets', id, 'habit', { habitId, target }),
    addIdea: (projectId: string, text: string, milestoneId: string | null) => change('projects', projectId, 'ideas', { text, milestoneId }),
    removeIdea: (id: string) => change('project-ideas', id, 'remove'),
    useIdea: (id: string) => change('project-ideas', id, 'step'),
    // A draft of the book, or with `lock` the start of the project.
    saveBook: (id: string, answers: Answers, lock = false) => change('projects', id, 'book', { answers, lock }),
    savePath: (id: string, path: PlanStage[]) => change('projects', id, 'path', { path }),
    putIntoLater: (stageId: string) => change('milestones', stageId, 'later'),
    addEntry: (id: string, entry: Entry, at: { ticketId?: string; milestoneId?: string } = {}) => change('projects', id, 'log', { ...entry, ...at }),
    linkHabits: (id: string, habitIds: string[]) => change('projects', id, 'habit', { habitIds }),
    removeEntry: (id: string) => change('project-log', id, 'remove'),
  };
}
