import { dispatchProjectRoute, matchProjectRoute } from '../projects/routes.ts';
import { dispatchTaskRoute, matchTaskRoute } from '../tasks/routes.ts';
import type { createWorkspaceModel } from './model.ts';
import type { Scope } from '../shared/periods.ts';

type Workspace = ReturnType<typeof createWorkspaceModel>;
type Reply = { status: number; body: unknown };

export function workspaceProjects(store: Workspace) {
  const context = () => ({ planned: store.planned(), later: store.later(), habits: store.ticketHabits.links(),
    habitChoices: store.ticketHabits.choices(), ...store.personas.view() });
  return {
    view: (id?: string) => ({ ...store.projects.view(id), ...context() }),
    actions: () => {
      const personal = context();
      return store.projects.actions().map(project => ({ ...project, ...personal }));
    },
  };
}

function fields(input: unknown): Record<string, unknown> {
  return input !== null && typeof input === 'object' ? input as Record<string, unknown> : {};
}

function staleNote(input: unknown, current: string, required: boolean): Reply | undefined {
  const { previous } = fields(input);
  if (previous === current || previous === undefined && !required) return undefined;
  return { status: 412, body: { error: 'This note changed on another device.', current } };
}

const ok = (body: unknown): Reply => ({ status: 200, body });

const sharedActions = {
  timer: /^\/api\/timer(?:\/(start|stop|cancel))?$/,
  personal: /^\/api\/personal(?:\/(rule|remove|reward|preferences|pin|log|redeem|reverse|edit|pause|resume))?$/,
  insights: /^\/api\/insights\/(?:(day|week|note)|(stats|analysis)\/(all|week|month|year)(?:\/([0-9-]{4,10}))?)$/,
};

export function workspaceActionLimit(method: string | undefined, resource: string): number | undefined {
  const timer = sharedActions.timer.exec(resource);
  if (timer && method === (timer[1] ? 'POST' : 'GET')) return 1024;
  const personal = sharedActions.personal.exec(resource);
  if (personal && method === (personal[1] ? 'POST' : 'GET')) return 4096;
  if (method === 'GET' && resource === '/api/habits/history') return 0;
  const insight = sharedActions.insights.exec(resource);
  if (insight && method === (insight[1] === 'note' ? 'POST' : 'GET')) return 8192;
  return undefined;
}

// Shared task and project commands run directly against the selected model. Transport,
// request limits, authorization, receipts and host-only operations live at the caller.
export function dispatchWorkspace(store: Workspace, method: string | undefined, resource: string, input: unknown,
  sharedClient: boolean): Reply | undefined {
  const timer = sharedActions.timer.exec(resource);
  if (timer && method === (timer[1] ? 'POST' : 'GET')) {
    return ok(timer[1] ? store.timer.change(timer[1], input, !sharedClient) : store.timer.view());
  }
  const personal = sharedActions.personal.exec(resource);
  if (personal && method === (personal[1] ? 'POST' : 'GET')) {
    if (sharedClient && personal[1] === 'preferences') return undefined;
    return ok(personal[1] ? store.personal.mutate(personal[1], input) : store.personal.view());
  }
  if (method === 'GET' && resource === '/api/habits/history') return ok(store.personal.history());
  const insight = sharedActions.insights.exec(resource);
  if (insight && method === (insight[1] === 'note' ? 'POST' : 'GET')) {
    if (insight[1] === 'day') return ok(store.insights.day());
    if (insight[1] === 'week') return ok(store.insights.week());
    if (insight[1] === 'note') {
      const { week } = fields(input);
      const conflict = typeof week === 'string' ? staleNote(input, store.insights.weekNote(week), sharedClient) : undefined;
      return conflict ?? ok(store.insights.note(input));
    }
    return ok(store.insights[insight[2] as 'stats' | 'analysis'](insight[3] as Scope, insight[4]));
  }
  const task = matchTaskRoute(method, resource);
  if (task) {
    const conflict = task.kind === 'note' ? staleNote(input, store.taskNote(task.id), sharedClient) : undefined;
    return conflict ?? dispatchTaskRoute(task, input, store.tasks);
  }
  const project = matchProjectRoute(method, resource);
  if (!project || project.kind === 'deleteProject' && sharedClient) return undefined;
  const conflict = project.kind === 'change' && project.change === 'setResult'
    ? staleNote(input, store.projectRepository.findTicket(project.id)?.result ?? '', sharedClient) : undefined;
  return conflict ?? dispatchProjectRoute(project, input, { ...store.projects, ...workspaceProjects(store) });
}
