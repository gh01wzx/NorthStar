import { dispatchProjectRoute, matchProjectRoute } from '../projects/routes.ts';
import { dispatchTaskRoute, matchTaskRoute } from '../tasks/routes.ts';
import type { createWorkspaceModel } from './model.ts';
import type { Scope } from '../shared/periods.ts';
import { ticketEditBase, TICKET_STATUSES } from '../shared/projects.ts';
import { isInterface } from '../shared/interface.ts';
import { ProjectInputError, ProjectNotFoundError } from '../projects/validation.ts';
import { historyRoute, HISTORY_PAGE } from '../shared/history.ts';
import { validDate } from '../shared/calendar.ts';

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
  const { previous, text } = fields(input);
  // The same text again overwrites nothing: its first reply was lost on the way.
  if (previous === current || typeof text === 'string' && text.trim() === current || previous === undefined && !required) return undefined;
  return { status: 412, body: { error: 'This note changed on another device.', current } };
}

const ok = (body: unknown): Reply => ({ status: 200, body });

const sharedActions = {
  timer: /^\/api\/timer(?:\/(start|stop|cancel))?$/,
  personal: /^\/api\/personal(?:\/(rule|remove|reward|preferences|pin|log|redeem|reverse|edit|pause|resume))?$/,
  insights: /^\/api\/insights\/(?:(day|week|note)|(stats|analysis)\/(all|week|month|year)(?:\/([0-9-]{4,10}))?)$/,
};
const editStep = /^\/api\/project-tickets\/([a-f0-9-]{36})\/edit$/;
const extraRoutes = {
  settings: /^\/api\/projects\/([a-f0-9-]{36})\/settings$/,
  trail: /^\/api\/projects\/([a-f0-9-]{36})\/trail$/,
  book: /^\/api\/(?:projects\/([a-f0-9-]{36})\/(book|log|habit|path)|project-log\/([a-f0-9-]{36})\/remove)$/,
  later: /^\/api\/milestones\/([a-f0-9-]{36})\/later$/,
  stepLink: /^\/api\/project-tickets\/([a-f0-9-]{36})\/(today|habit)$/,
  self: /^\/api\/self(?:\/(personas|life)|\/(persona|trait)\/([a-f0-9-]{36})\/(name|remove|traits|text|away))?$/,
  goal: /^\/api\/goals(?:\/([a-f0-9-]{36})\/(done|drop|carry))?$/,
  someday: /^\/api\/someday(?:\/([a-f0-9-]{36})\/(schedule|remove|project))?$/,
};

function extraRoute(method: string | undefined, path: string) {
  if (method !== 'GET' && method !== 'POST') return undefined;
  if (path === '/api/interface') return { key: 'interface' as const, parts: [], limit: 512 };
  const limits = { settings: 100000, trail: 0, book: 262144, later: 64, stepLink: 4096, self: 131072, goal: 2048, someday: 2048 };
  for (const key of Object.keys(extraRoutes) as (keyof typeof extraRoutes)[]) {
    const parts = extraRoutes[key].exec(path);
    if (!parts) continue;
    const valid = key === 'settings' ? true : key === 'trail' ? method === 'GET'
      : key === 'self' ? method === (parts[1] || parts[2] ? 'POST' : 'GET')
        : key === 'goal' || key === 'someday' ? method === 'POST' || !parts[1] : method === 'POST';
    if (valid) return { key, parts, limit: limits[key] };
  }
  return undefined;
}

export function workspaceActionLimit(method: string | undefined, resource: string): number | undefined {
  if (method === 'GET' && historyRoute.test(resource)) return 0;
  if (method === 'POST' && editStep.test(resource)) return 32768;
  const timer = sharedActions.timer.exec(resource);
  if (timer && method === (timer[1] ? 'POST' : 'GET')) return 1024;
  const personal = sharedActions.personal.exec(resource);
  if (personal && method === (personal[1] ? 'POST' : 'GET')) return 4096;
  if (method === 'GET' && resource === '/api/habits/history') return 0;
  const insight = sharedActions.insights.exec(resource);
  if (insight && method === (insight[1] === 'note' ? 'POST' : 'GET')) return 8192;
  const route = extraRoute(method, resource);
  if (route) return route.limit;
  return undefined;
}

// Shared task and project commands run directly against the selected model. Transport,
// request limits, authorization, receipts and host-only operations live at the caller.
export function dispatchWorkspace(store: Workspace, method: string | undefined, resource: string, input: unknown,
  sharedClient: boolean, replay = false): Reply | undefined {
  const history = method === 'GET' && historyRoute.exec(resource);
  if (history) {
    const query = new URLSearchParams(history[2] ?? ''), from = query.get('from') || '0001-01-01', to = query.get('to') || '9999-12-31';
    const cursor = query.get('after') ?? '', after = cursor ? cursor.slice(0, 10) : '9999-12-31', id = cursor ? cursor.slice(11) : '~';
    if (!validDate(from) || !validDate(to) || from > to || !validDate(after) || !id || id.length > 100 || cursor && cursor[10] !== ':') {
      throw new ProjectInputError('Choose a valid history date range.');
    }
    const range = { from, to, after, id };
    const rows = history[1] === 'tasks' ? store.taskHistory(range) : store.pointsHistory(range), last = rows[HISTORY_PAGE - 1];
    return ok({ rows: rows.slice(0, HISTORY_PAGE), next: rows.length > HISTORY_PAGE && last ? ('plannedDate' in last ? last.plannedDate : last.day) + ':' + last.id : '' });
  }
  const route = extraRoute(method, resource);
  if (route) {
    const { key, parts } = route, first = parts[1] ?? '', second = parts[2] ?? '', third = parts[3] ?? '';
    const read = method === 'GET', view = (id: string) => ok({ view: workspaceProjects(store).view(id) });
    switch (key) {
      case 'interface': {
        const current = store.interfaceSettings();
        if (read) return ok(current);
        // A page from before the dark theme sends no appearance.
        const next = { appearance: current.appearance, ...fields(input) };
        if (!isInterface(next)) throw new ProjectInputError('Invalid interface settings.');
        store.saveInterface(sharedClient ? { ...current, language: next.language, start: next.start } : next);
        return ok(store.interfaceSettings());
      }
      case 'settings': {
        store.projects.view(first);
        const current = store.projectSettings.read(first), value = fields(input);
        const visible = sharedClient ? { ...current, sourcePath: '' } : current;
        if (read) return ok(visible);
        if (typeof value.revision === 'number' && value.revision !== current.revision) {
          return { status: 412, body: { error: 'Settings changed on another device. Compare with the Mac before saving.', current: visible } };
        }
        const saved = store.projectSettings.save(first, sharedClient ? { ...current, revision: value.revision, requirements: value.requirements, decisions: value.decisions } : input);
        return ok(sharedClient ? { ...saved, sourcePath: '' } : saved);
      }
      case 'trail': return ok(store.projects.trail(first));
      case 'book': {
        const { save, add, link, route: path, remove } = store.books;
        const actions = { book: save, habit: link, path, log: add };
        return view(third ? remove(third) : actions[second as keyof typeof actions](first, input));
      }
      case 'later': return view(store.putIntoLater(first));
      case 'stepLink': return view(second === 'today' ? store.putIntoToday(first) : store.ticketHabits.set(first, input));
      case 'self': {
        const { personas } = store;
        const actions = { '': personas.view, life: () => personas.saveLife(input), personas: () => personas.addPersona(input),
          'persona/name': () => personas.renamePersona(third, input), 'persona/remove': () => personas.removePersona(third),
          'persona/traits': () => personas.addTrait(third, input), 'trait/text': () => personas.editTrait(third, input),
          'trait/away': () => personas.retireTrait(third, input) };
        const action = (first || (second ? second + '/' + parts[4] : '')) as keyof typeof actions;
        return actions[action] ? ok(actions[action]()) : undefined;
      }
      case 'goal': return ok(first ? store.goals.act(first, second) : read ? store.goals.view() : store.goals.add(input));
      case 'someday': return ok(read ? store.someday.list() : !first ? store.someday.add(input)
        : second === 'schedule' ? store.someday.schedule(first, input) : second === 'project' ? store.makeProject(first) : store.someday.remove(first));
    }
  }
  const step = method === 'POST' && editStep.exec(resource)?.[1];
  if (step) return store.projectTransaction(() => {
    const { previous, details, blocker, habit, status } = fields(input);
    const ticket = store.projectRepository.findTicket(step);
    if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
    const current = ticketEditBase(ticket, store.ticketHabits.links()[step]);
    const expected = fields(previous);
    if (Object.entries(current).some(([key, value]) => expected[key] !== value)) {
      return { status: 412, body: { error: 'This step changed in another editor. Keep your draft and reopen the latest step.', current } };
    }
    if (status !== undefined && !TICKET_STATUSES.some(valid => valid === status)) throw new ProjectInputError('Choose a valid status.');
    if (details !== undefined) store.projects.editTicket(step, details);
    if (blocker !== undefined) store.projects.setBlocker(step, blocker);
    if (habit !== undefined) store.ticketHabits.set(step, habit);
    if (status !== undefined) store.projects.setStatus(step, status);
    return ok({ view: workspaceProjects(store).view(ticket.projectId) });
  });
  const timer = sharedActions.timer.exec(resource);
  if (timer && method === (timer[1] ? 'POST' : 'GET')) {
    return ok(timer[1] ? store.timer.change(timer[1], input, !sharedClient) : store.timer.view());
  }
  const personal = sharedActions.personal.exec(resource);
  if (personal && method === (personal[1] ? 'POST' : 'GET')) {
    if (sharedClient && personal[1] === 'preferences') return undefined;
    if (replay && personal[1] === 'log') return ok(store.personal.replayLog(input));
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
  if (!project) return undefined;
  const conflict = project.kind === 'change' && project.change === 'setResult'
    ? staleNote(input, store.projectRepository.findTicket(project.id)?.result ?? '', sharedClient) : undefined;
  return conflict ?? dispatchProjectRoute(project, input, { ...store.projects, ...workspaceProjects(store) });
}
