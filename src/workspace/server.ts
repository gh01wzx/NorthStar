import { isInterface } from '../shared/interface.ts';
import { git, GitFailure } from '../projects/git.ts';
import { repositoryName } from '../shared/github.ts';
import type { RepositoryContext } from '../shared/project-settings.ts';
import { createPublicationService, PublicationError } from '../publication/service.ts';
import { matchPublicationRoute, dispatchPublicationRoute } from '../publication/routes.ts';
import { createLinkedWorkService, LinkedWorkError } from '../sync/service.ts';
import { matchLinkedWorkRoute, dispatchLinkedWorkRoute } from '../sync/routes.ts';
import { readBuildInfo } from '../runtime/build-info.ts';
import type { GitHubService } from '../github/service.ts';
import { matchGitHubRoute, dispatchGitHubRoute } from '../github/routes.ts';
import { matchProjectRoute, dispatchProjectRoute } from '../projects/routes.ts';
import { ProjectInputError, ProjectNotFoundError } from '../projects/validation.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { listenLocal } from '../http/local-server.ts';
import type { LocalServer } from '../http/local-server.ts';
import { HttpError, readJson, secureRequest, sendJson } from '../http/request.ts';
import { openWorkspaceStore } from './store.ts';
import { CareInputError, createDataCare } from './care.ts';
import type { DesktopHooks } from './care.ts';
import { dispatchCareRoute, matchCareRoute } from './care-routes.ts';
import { createAiFolder } from './ai-folder.ts';
import type { Scope } from '../shared/periods.ts';
import { matchTaskRoute, dispatchTaskRoute } from '../tasks/routes.ts';
import { TaskInputError } from '../tasks/validation.ts';
import { createNotes } from './notes.ts';
import type { NoteHooks } from './notes.ts';
import { NOTE_KINDS } from '../shared/notes.ts';
import type { NoteKind } from '../shared/notes.ts';

const assets = new Map([
  ['/', ['today/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['today/app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['today/style.css', 'text/css; charset=utf-8']],
  ['/projects.css', ['projects/style.css', 'text/css; charset=utf-8']],
  ['/fonts/inter-latin.woff2', ['today/fonts/inter-latin-wght-normal.woff2', 'font/woff2']],
  ['/fonts/inter-latin-ext.woff2', ['today/fonts/inter-latin-ext-wght-normal.woff2', 'font/woff2']],
]);
export type ShutdownStage = 'transport:begin' | 'transport:stopped' | 'github:begin' | 'github:end' | 'handlers:draining' | 'database:begin' | 'database:end' | 'workspace:closed';

export async function startWorkspaceServer(options: {
  dataDirectory: string; clock?: () => Date; workspaceLabel?: string | null; github?: GitHubService;
  onShutdown?: (stage: ShutdownStage) => void;
  onInterfaceReady?: () => void;
  appVersion?: string;
  desktop?: DesktopHooks & NoteHooks;
  // Notes for AI apps live here, apart from the data.
  notesDirectory?: string;
  // Ports to use while they are free, so the interface keeps its small state over a restart.
  ports?: readonly number[];
  // The profile folder for exports. It holds the data folder unless the data was moved.
  profileDirectory?: string;
}): Promise<LocalServer> {
  const store = await openWorkspaceStore(join(options.dataDirectory, 'tracker.db'), options.clock);
  const profileDirectory = options.profileDirectory ?? join(options.dataDirectory, '..');
  // Daily backups stay with the data; exports go to the profile folder.
  const care = createDataCare(store, { data: options.dataDirectory, exports: join(profileDirectory, 'exports') }, options.desktop, options.clock);
  care.schedule();
  const aiFolder = createAiFolder(store.insights, { read: store.careSettings, save: change => {
    const saved = store.careSettings();
    store.saveCareSettings({ ...(saved && typeof saved === 'object' ? saved : {}), ...change });
  } }, options.desktop?.chooseFolder, options.desktop?.reveal, options.clock, store.projectTables);
  const trace = (stage: ShutdownStage) => { options.onShutdown?.(stage); };
  const taskApi = { ...store.tasks, snapshot: store.snapshot };
  const notes = createNotes(options.notesDirectory ?? join(profileDirectory, 'notes'), store.split, options.desktop, options.clock);
  void notes.tidy();
  const publications = createPublicationService(store.publications, store.projects, store.projectTransaction, options.github?.issues);
  const linkedWork = createLinkedWorkService(store.linkedWork, store.projectRepository, store.projectTransaction, options.github?.issues);
  const beside = () => ({ planned: store.planned(), later: store.later(), habits: store.ticketHabits.links(), habitChoices: store.ticketHabits.choices(), ...store.personas.view() });
  const projectView = (id?: string) => ({ ...store.projects.view(id), ...beside() });
  const projectActions = () => { const personal = beside(); return store.projects.actions().map(view => ({ ...view, ...personal })); };
  let ready = false;
  let projectRequests = 0;
  const local = await listenLocal(async (request, response, origin) => {
    let projectRequest = false;
    try {
      secureRequest(request, response, origin);
      const resource = request.url ?? '';
      projectRequest = /^\/api\/(?:projects|milestones|project-tickets|project-ideas|project-log)(?:[/?]|$)/.test(resource);
      if (projectRequest) projectRequests++;
      // Cutting a project, stage or step: the note for an AI app, what came back, and what was chosen from it.
      const split = /^\/api\/notes\/([a-z]+)\/([a-f0-9-]{36})(?:\/(prepare|open|apply|close))?$/.exec(resource);
      if (split && NOTE_KINDS.includes(split[1] as NoteKind) && request.method === (split[3] ? 'POST' : 'GET')) {
        const kind = split[1] as NoteKind, subject = split[2]!, action = split[3];
        const input = action ? await readJson(request, origin, 262144) : undefined;
        sendJson(response, 200, action === 'prepare' ? await notes.prepare(kind, subject, input) : action === 'open' ? await notes.open(kind, subject, input)
          : action === 'apply' ? { view: projectView(await notes.apply(kind, subject, input)) } : action === 'close' ? await notes.close(kind, subject) : await notes.state(kind, subject));
        return;
      }
      const tool = /^\/api\/notes\/(copy|chat|paste)$/.exec(resource);
      if (request.method === 'POST' && tool) {
        const input = await readJson(request, origin, 262144);
        sendJson(response, 200, tool[1] === 'copy' ? notes.copy(input) : tool[1] === 'chat' ? await notes.chat(input) : await notes.paste());
        return;
      }
      // Hands a coding ticket to the owner's AI app, in the project folder.
      const work = /^\/api\/project-tickets\/([a-f0-9-]{36})\/(work|today|habit)$/.exec(resource);
      if (request.method === 'POST' && work) {
        const id = work[1]!, input = await readJson(request, origin, 262144) as Record<string, unknown> | null;
        if (work[2] !== 'work') { sendJson(response, 200, { view: projectView(work[2] === 'today' ? store.putIntoToday(id) : store.ticketHabits.set(id, input)) }); return; }
        const ticket = store.projectRepository.findTicket(id);
        if (!ticket) throw new ProjectNotFoundError('Ticket not found.');
        if (ticket.executionMode !== 'codex') throw new ProjectInputError('Choose a coding ticket.');
        const { opened } = await notes.hand(input?.app, store.projectSettings.read(ticket.projectId).sourcePath, input?.text, input?.prompt);
        if (opened && ticket.status === 'backlog') store.projects.start(id);
        sendJson(response, 200, { opened, view: projectView(ticket.projectId) });
        return;
      }
      if (request.method === 'POST' && resource === '/api/project-actions/check') {
        await readJson(request, origin, 256);
        await linkedWork.check((options.clock?.() ?? new Date()).getTime());
        sendJson(response, 200, projectActions()); return;
      }
      if (request.method === 'GET' && resource === '/api/build') { sendJson(response, 200, await readBuildInfo(!!options.workspaceLabel, options.appVersion)); return; }
      if (request.method === 'POST' && resource === '/api/runtime/ready') {
        const value = await readJson(request, origin, 256);
        if (!value || typeof value !== 'object' || !('ready' in value) || value.ready !== true) throw new HttpError(400, 'Confirm interface readiness.');
        if (!ready) { ready = true; options.onInterfaceReady?.(); }
        sendJson(response, 200, { ready: true }); return;
      }
      if (resource === '/api/interface' && (request.method === 'GET' || request.method === 'POST')) {
        if (request.method === 'POST') {
          const settings = await readJson(request, origin, 512);
          if (!isInterface(settings)) throw new HttpError(400, 'Invalid interface settings.');
          store.saveInterface(settings);
        }
        sendJson(response, 200, store.interfaceSettings()); return;
      }
      const asset = assets.get(resource);
      if (request.method === 'GET' && asset) {
        const [name, type] = asset;
        if (type!.startsWith('font/')) {
          // Fonts are binary and change only with a dependency update.
          const font = await readFile(new URL(`../../public/${name}`, import.meta.url));
          response.writeHead(200, { 'Content-Type': type!, 'Cache-Control': 'max-age=86400' });
          response.end(font);
          return;
        }
        let content = await readFile(new URL(`../../public/${name}`, import.meta.url), 'utf8');
        if (resource === '/') {
          const label = (options.workspaceLabel ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
          })[character]!);
          const notice = label ? `<div class="workspace-notice" role="note"><strong>Separate workspace</strong> &middot; ${label}. Your everyday data stays separate.</div>` : '';
          content = content.replace('<!-- workspace-notice-placeholder -->', notice);
          if (label) content = content.replace('<title>FocusFlow</title>', `<title>FocusFlow - ${label} - Separate workspace</title>`);
        }
        response.writeHead(200, { 'Content-Type': type! });
        response.end(content);
        return;
      }
      const linkedWorkRoute = matchLinkedWorkRoute(request.method, resource);
      if (linkedWorkRoute) {
        const input = request.method === 'GET' ? undefined : await readJson(request, origin, 32768);
        sendJson(response, 200, await dispatchLinkedWorkRoute(linkedWorkRoute, input, linkedWork));
        return;
      }
      const publicationRoute = matchPublicationRoute(request.method, resource);
      if (publicationRoute) {
        store.projects.view(publicationRoute.projectId);
        const input = request.method === 'GET' ? undefined : await readJson(request, origin, 4096);
        sendJson(response, 200, await dispatchPublicationRoute(publicationRoute, input, publications));
        return;
      }
      const suggestedRepo = /^\/api\/projects\/([a-f0-9-]{36})\/repository-suggestion$/.exec(resource);
      if (request.method === 'GET' && suggestedRepo?.[1]) {
        store.projects.view(suggestedRepo[1]);
        const path = store.projectSettings.read(suggestedRepo[1]).sourcePath;
        let name = '';
        try {
          if (path) name = repositoryName(await git(path, ['remote', 'get-url', 'origin']));
        } catch { /* Manual repository entry remains available. */ }
        sendJson(response, 200, { name });
        return;
      }
      const contextReferences = /^\/api\/projects\/([a-f0-9-]{36})\/context\/references$/.exec(resource);
      if (request.method === 'GET' && contextReferences?.[1]) {
        const id = contextReferences[1];
        store.projects.view(id);
        const folder = store.projectSettings.read(id).sourcePath;
        if (!folder) throw new ProjectInputError('Save a local repository folder first.');
        const revision = await git(folder, ['rev-parse', '--verify', 'HEAD']);
        const paths = ['README.md', 'AGENTS.md', 'docs/ARCHITECTURE.md'];
        const tree = await git(folder, ['ls-tree', '-r', '--full-tree', revision, '--', ...paths]);
        const files: RepositoryContext['files'] = [];
        for (const path of paths) {
          const entry = tree.split('\n').find(line => /^100(?:644|755) blob /.test(line) && line.endsWith('\t' + path));
          if (!entry) continue;
          const size = Number(await git(folder, ['cat-file', '-s', revision + ':' + path]));
          if (!Number.isSafeInteger(size) || size < 1 || size > 65536) continue;
          const content = await git(folder, ['cat-file', 'blob', revision + ':' + path]);
          if (content.includes('\0')) continue;
          const excerpt = content.slice(0, 1500).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
          if (excerpt) files.push({ path, excerpt, truncated: excerpt.length < content.length });
        }
        sendJson(response, 200, { revision, files } satisfies RepositoryContext);
        return;
      }
      const settings = /^\/api\/projects\/([a-f0-9-]{36})\/settings$/.exec(resource);
      if (settings?.[1] && (request.method === 'GET' || request.method === 'POST')) {
        const id = settings[1];
        store.projects.view(id);
        const input = request.method === 'POST' ? await readJson(request, origin, 100000) : undefined;
        sendJson(response, 200, request.method === 'POST' ? store.projectSettings.save(id, input) : store.projectSettings.read(id));
        return;
      }
      // Every change of a project, for its book.
      const trail = /^\/api\/projects\/([a-f0-9-]{36})\/trail$/.exec(resource);
      if (request.method === 'GET' && trail) { sendJson(response, 200, store.projects.trail(trail[1]!)); return; }
      // The book of a project: answers before the start, and lines added since.
      const book = /^\/api\/(?:projects\/([a-f0-9-]{36})\/(book|log|habit|path)|project-log\/([a-f0-9-]{36})\/remove)$/.exec(resource);
      if (request.method === 'POST' && book) {
        const input = await readJson(request, origin, 262144);
        const { save, add, link, route, remove } = store.books;
        let id: string;
        if (book[3]) id = remove(book[3]);
        else {
          const actions = { book: save, habit: link, path: route, log: add };
          id = actions[book[2] as keyof typeof actions](book[1]!, input);
        }
        sendJson(response, 200, { view: projectView(id) });
        return;
      }
      // The steps of a stage wait in Later until each one gets a day.
      const later = /^\/api\/milestones\/([a-f0-9-]{36})\/later$/.exec(resource);
      if (request.method === 'POST' && later) {
        await readJson(request, origin, 64);
        sendJson(response, 200, { view: projectView(store.putIntoLater(later[1]!)) });
        return;
      }
      // Who the owner works like, and the life they want. They belong to no single project.
      const self = /^\/api\/self(?:\/(personas|life)|\/(persona|trait)\/([a-f0-9-]{36})\/(name|remove|traits|text|away))?$/.exec(resource);
      if (self && request.method === (self[1] || self[2] ? 'POST' : 'GET')) {
        const input = request.method === 'POST' ? await readJson(request, origin, 131072) : undefined, id = self[3] ?? '', { personas } = store;
        const actions: Record<string, () => ReturnType<typeof personas.view>> = {
          '': personas.view, life: () => personas.saveLife(input), personas: () => personas.addPersona(input),
          'persona/name': () => personas.renamePersona(id, input), 'persona/remove': () => personas.removePersona(id),
          'persona/traits': () => personas.addTrait(id, input), 'trait/text': () => personas.editTrait(id, input),
          'trait/away': () => personas.retireTrait(id, input),
        };
        const act = actions[self[1] ?? (self[2] ? self[2] + '/' + self[4] : '')];
        if (!act) throw new HttpError(404, 'Not found');
        sendJson(response, 200, act());
        return;
      }
      const projectFolder = /^\/api\/projects\/([a-f0-9-]{36})\/folder$/.exec(resource);
      if (request.method === 'POST' && projectFolder?.[1]) {
        const id = projectFolder[1];
        store.projects.view(id);
        await readJson(request, origin, 64);
        const chosen = await notes.chooseFolder(), current = store.projectSettings.read(id);
        sendJson(response, 200, chosen ? store.projectSettings.save(id, { ...current, sourcePath: chosen }) : current);
        return;
      }
      const githubRoute = matchGitHubRoute(request.method, resource);
      if (githubRoute) {
        store.projects.view(githubRoute.projectId);
        const input = request.method === 'GET' ? undefined : await readJson(request, origin);
        if (githubRoute.action === 'connect') {
          store.projects.assertRepositoryChange(githubRoute.projectId,
            input && typeof input === 'object' && 'repositoryId' in input ? input.repositoryId : undefined);
        }
        sendJson(response, 200, await dispatchGitHubRoute(githubRoute, input, options.github));
        return;
      }
      const careRoute = matchCareRoute(request.method, resource);
      if (careRoute) {
        const input = request.method === 'GET' ? undefined : await readJson(request, origin, 4096);
        sendJson(response, 200, await dispatchCareRoute(careRoute, input, care)); return;
      }
      // Reviews of today and the week, the data and analysis of a period, and a line about a week.
      const insight = /^\/api\/insights\/(?:(day|week)|(stats|analysis)\/(all|week|month|year)(?:\/([0-9-]{4,10}))?)$/.exec(resource);
      if (request.method === 'GET' && insight) {
        sendJson(response, 200, insight[1] === 'day' ? store.insights.day() : insight[1] === 'week' ? store.insights.week()
          : store.insights[insight[2] as 'stats' | 'analysis'](insight[3] as Scope, insight[4]));
        return;
      }
      if (request.method === 'POST' && resource === '/api/insights/note') {
        sendJson(response, 200, store.insights.note(await readJson(request, origin, 4096))); return;
      }
      // Files for an AI tool the owner runs. Nothing is sent from here.
      const folder = /^\/api\/ai-folder(?:\/(choose|clear|open|titles|write|ask|analysis|report)(?:\/(\d{4}-\d{2}))?)?$/.exec(resource);
      if (folder && (request.method === 'GET' ? !folder[1] || /^(?:analysis|report)$/.test(folder[1]) : request.method === 'POST' && folder[1] && !/^(?:analysis|report)$/.test(folder[1]))) {
        if (request.method === 'GET') { sendJson(response, 200, folder[1] === 'report' ? aiFolder.report(folder[2]) : folder[1] ? await aiFolder.analysis(folder[2]) : aiFolder.status()); return; }
        const input = await readJson(request, origin, folder[1] === 'write' ? 2_000_000 : 1024);
        const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
        sendJson(response, 200, folder[1] === 'choose' ? await aiFolder.choose() : folder[1] === 'clear' ? aiFolder.clear() : folder[1] === 'open' ? aiFolder.open()
          : folder[1] === 'titles' ? aiFolder.hideTitles(value.hide) : folder[1] === 'ask' ? await notes.ask(value.app, aiFolder.status().folder, value.prompt) : await aiFolder.write(input));
        return;
      }
      // Quarterly goals: list, add, and close or carry on at the quarterly review.
      const goal = /^\/api\/goals(?:\/([a-f0-9-]{36})\/(done|drop|carry))?$/.exec(resource);
      if (goal && (request.method === 'GET' ? !goal[1] : request.method === 'POST')) {
        const input = request.method === 'POST' ? await readJson(request, origin, 2048) : undefined;
        sendJson(response, 200, !goal[1] ? (request.method === 'GET' ? store.goals.view() : store.goals.add(input)) : store.goals.act(goal[1], goal[2]!));
        return;
      }
      // Ideas without a date: list, add, plan as a task, or remove.
      const someday = /^\/api\/someday(?:\/([a-f0-9-]{36})\/(schedule|remove|project))?$/.exec(resource);
      if (someday && (request.method === 'GET' ? !someday[1] : request.method === 'POST')) {
        const input = request.method === 'POST' ? await readJson(request, origin, 2048) : undefined;
        sendJson(response, 200, !someday[1] ? (request.method === 'GET' ? store.someday.list() : store.someday.add(input))
          : someday[2] === 'schedule' ? store.someday.schedule(someday[1], input) : someday[2] === 'project' ? store.makeProject(someday[1]) : store.someday.remove(someday[1]));
        return;
      }
      // Reminders: the interface checks each minute and writes the text in the chosen language;
      // the desktop app shows it from the tray.
      if (request.method === 'GET' && resource === '/api/reminders') {
        sendJson(response, 200, { enabled: care.reminders(), ...store.personal.reminders() }); return;
      }
      if (request.method === 'POST' && resource === '/api/reminders/show') {
        const input = await readJson(request, origin, 1024);
        const { title, body } = input && typeof input === 'object' ? input as Record<string, unknown> : {};
        if (typeof title !== 'string' || typeof body !== 'string' || !title.trim() || title.length > 200 || body.length > 300) throw new HttpError(400, 'Invalid reminder.');
        options.desktop?.notify?.(title, body);
        sendJson(response, 200, { shown: !!options.desktop?.notify }); return;
      }
      if (request.method === 'GET' && resource === '/api/habits/history') {
        sendJson(response, 200, store.personal.history()); return;
      }
      if (request.method === 'GET' && resource === '/api/personal') {
        sendJson(response, 200, store.personal.view()); return;
      }
      const personalAction = /^\/api\/personal\/(rule|remove|reward|preferences|pin|log|redeem|reverse|edit|pause|resume)$/.exec(resource);
      if (request.method === 'POST' && personalAction?.[1]) {
        sendJson(response, 200, store.personal.mutate(personalAction[1], await readJson(request, origin, 4096))); return;
      }
      const route = matchTaskRoute(request.method, resource);
      const projectRoute = matchProjectRoute(request.method, resource);
      if (!route && !projectRoute) {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      const input = request.method === 'GET' ? undefined : await readJson(request, origin, projectRoute ? 32768 : 4096);
      if (projectRoute?.kind === 'deleteProject') {
        const id = projectRoute.id;
        if (projectRequests > 1 || publications.state(id).busy) {
          throw new ProjectInputError('Wait for the current project work to finish, then retry deletion.');
        }
      }
      const result = route ? await dispatchTaskRoute(route, input, taskApi)
        : dispatchProjectRoute(projectRoute!, input, { ...store.projects, view: projectView, actions: projectActions });
      sendJson(response, result.status, result.body);
    } catch (error) {
      if (response.headersSent) {
        response.end();
        return;
      }
      const known = error instanceof HttpError || error instanceof TaskInputError || error instanceof ProjectInputError || error instanceof ProjectNotFoundError || error instanceof PublicationError || error instanceof LinkedWorkError || error instanceof GitFailure || error instanceof CareInputError;
      const status = error instanceof HttpError ? error.status : error instanceof ProjectNotFoundError ? 404
        : error instanceof TaskInputError || error instanceof ProjectInputError || error instanceof PublicationError || error instanceof LinkedWorkError || error instanceof GitFailure || error instanceof CareInputError ? 400 : 500;
      sendJson(response, status, {
        error: known ? error.message : 'Could not save local data. Check disk space and try again.',
      });
    } finally {
      if (projectRequest) projectRequests--;
    }
  }, () => { trace('database:begin'); store.close(); trace('database:end'); }, async () => {
    trace('transport:stopped');
    const results = await Promise.allSettled([
      care.close(),
      aiFolder.close(),
      publications.close(),
      (async () => { trace('github:begin'); await options.github?.close(); trace('github:end'); })(),
    ]);
    trace('handlers:draining');
    if (results.some(result => result.status === 'rejected')) throw new Error('OWNED_REQUEST_SHUTDOWN_FAILED');
  }, options.ports);
  let closing: Promise<void> | undefined;
  return { origin: local.origin, close() {
    return closing ??= (async () => {
      trace('transport:begin');
      await local.close();
      trace('workspace:closed');
    })();
  } };
}
