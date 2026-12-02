import type { ProjectService } from './service.ts';

// What a POST to one milestone, ticket, project or idea does. Each returns the project it belongs to.
const changes = {
  milestones: { details: 'editMilestone', move: 'moveMilestone', finish: 'finishMilestone', remove: 'removeMilestone' },
  'project-tickets': { details: 'editTicket', first: 'doFirst', remove: 'removeTicket', blocker: 'setBlocker', result: 'setResult', prerequisites: 'setPrerequisites', status: 'setStatus' },
  projects: { details: 'editProject', ideas: 'addIdea', archive: 'archiveProject' },
  'project-ideas': { remove: 'removeIdea', step: 'useIdea' },
} as const;
type Change = 'editMilestone' | 'moveMilestone' | 'finishMilestone' | 'removeMilestone' | 'editTicket' | 'doFirst' | 'removeTicket' | 'setBlocker' | 'setResult'
  | 'setPrerequisites' | 'setStatus' | 'editProject' | 'addIdea' | 'removeIdea' | 'useIdea' | 'archiveProject';
type ProjectRoute = { kind: 'actions' } | { kind: 'view'; projectId?: string } | { kind: 'addProject' | 'addMilestone' | 'addTicket' }
  | { kind: 'deleteProject'; id: string } | { kind: 'change'; change: Change; id: string };

export function matchProjectRoute(method: string | undefined, path: string): ProjectRoute | undefined {
  if (method === 'GET' && path === '/api/project-actions') return { kind: 'actions' };
  if (method === 'GET') {
    const match = /^\/api\/projects(?:\?projectId=([a-f0-9-]{36}))?$/.exec(path);
    if (match) return match[1] ? { kind: 'view', projectId: match[1] } : { kind: 'view' };
  }
  if (method !== 'POST') return undefined;
  if (path === '/api/projects') return { kind: 'addProject' };
  if (path === '/api/milestones') return { kind: 'addMilestone' };
  if (path === '/api/project-tickets') return { kind: 'addTicket' };
  const match = /^\/api\/(milestones|project-tickets|projects|project-ideas)\/([a-f0-9-]{36})\/([a-z]+)$/.exec(path);
  if (!match) return undefined;
  if (match[1] === 'projects' && match[3] === 'delete') return { kind: 'deleteProject', id: match[2]! };
  const actions: Record<string, Change> = changes[match[1] as keyof typeof changes];
  const change = Object.hasOwn(actions, match[3]!) ? actions[match[3]!] : undefined;
  return change && { kind: 'change', change, id: match[2]! };
}
export function dispatchProjectRoute(route: ProjectRoute, input: unknown, service: ProjectService) {
  const added = (projectId: string) => ({ status: 201, body: { view: service.view(projectId) } });
  switch (route.kind) {
    case 'actions': return { status: 200, body: service.actions() };
    case 'view': return { status: 200, body: service.view(route.projectId) };
    case 'addProject': return added(service.addProject(input).id);
    case 'addMilestone': return added(service.addMilestone(input).projectId);
    case 'addTicket': return added(service.addTicket(input).projectId);
    case 'deleteProject': service.deleteProject(route.id, input); return { status: 200, body: { view: service.view() } };
    case 'change': {
      const value = route.change === 'setStatus' && typeof input === 'object' && input !== null && 'status' in input ? input.status : input;
      return { status: 200, body: { view: service.view(service[route.change](route.id, value)) } };
    }
  }
}
