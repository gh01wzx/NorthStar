import type { createWindowsClient } from './windows-client.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DEVICE_PORT, DEVICE_PROTOCOL, OPERATION_ID } from '../shared/devices.ts';
import { localDay, workspaceDate } from '../shared/calendar.ts';
import { REPLICA_LIMIT } from '../database/windows-replica.ts';
import { createReplicaClient, createReplicaHost } from './windows-replication.ts';
import { writeAppleProfile } from './apple-profile.ts';
import { createDeviceAccess, deviceDatabaseIdentity } from './device-access.ts';
import { WriteBusy } from './device-repository.ts';
import type { BrowserAddress } from './browser-address.ts';
import { sharedRoute } from '../shared/device-routes.ts';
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
import type { SharingNetwork } from './device-network.ts';
import type { SharingCertificate } from './device-certificate.ts';
import type { LocalServer, SecureBinding } from '../http/local-server.ts';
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
  ['/manifest.webmanifest', ['today/manifest.webmanifest', 'application/manifest+json']],
  ['/touch-icon.png', ['today/touch-icon.png', 'image/png']],
  ['/offline.html', ['today/offline.html', 'text/html; charset=utf-8']],
  ['/device-worker.js', ['today/device-worker.js', 'text/javascript; charset=utf-8']],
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
  shareApple?: (item: { urls?: string[]; filePaths?: string[] }) => void;
  appVersion?: string;
  desktop?: DesktopHooks & NoteHooks;
  // Notes for AI apps live here, apart from the data.
  notesDirectory?: string;
  // Ports to use while they are free, so the interface keeps its small state over a restart.
  ports?: readonly number[];
  // The profile folder for exports. It holds the data folder unless the data was moved.
  profileDirectory?: string;
  deviceSharing?: {
    port?: number;
    networks?: () => SharingNetwork[];
    certificate?: (profile: string, address: string) => Promise<SharingCertificate>;
    browserAddress?: (profile: string) => BrowserAddress | undefined;
  };
  windowsClient?: Awaited<ReturnType<typeof createWindowsClient>>;
  listen?: typeof listenLocal;
}): Promise<LocalServer> {
  const profileDirectory = options.profileDirectory ?? join(options.dataDirectory, '..');
  const clock = options.clock ?? (() => new Date());
  const windowsClient = options.windowsClient;
  let mirror: Awaited<ReturnType<typeof openWorkspaceStore>> | undefined;
  let replica: ReturnType<typeof createReplicaClient> | undefined;
  let linkChanging = false;
  let independent: Awaited<ReturnType<typeof openWorkspaceStore>> | undefined;
  try {
    if (windowsClient?.status().configured) {
      mirror = await openWorkspaceStore(join(profileDirectory, 'mac-replica', 'tracker.db'), () => workspaceDate(clock(), replica?.timeZone() ?? ''), true);
      replica = createReplicaClient(mirror, windowsClient);
    }
    // A configured client does not need the independent store to use its copy.
    if (!mirror) independent = await openWorkspaceStore(join(options.dataDirectory, 'tracker.db'), options.clock);
    if (windowsClient && !mirror) {
      mirror = await openWorkspaceStore(join(profileDirectory, 'mac-replica', 'tracker.db'), () => workspaceDate(clock(), replica?.timeZone() ?? ''), true);
      replica = createReplicaClient(mirror, windowsClient);
    }
  } catch (failure) { mirror?.close(); independent?.close(); throw failure; }
  const mainStore = independent ?? mirror!;
  // Daily backups stay with the data; exports go to the profile folder.
  const care = createDataCare(mainStore, { data: options.dataDirectory, exports: join(profileDirectory, 'exports') }, options.desktop, options.clock);
  const standalone = () => !windowsClient?.status().configured && !windowsClient?.status().disconnected;
  care.schedule(standalone);
  const aiFolder = createAiFolder(mainStore.insights, { read: mainStore.careSettings, save: change => {
    const saved = mainStore.careSettings();
    mainStore.saveCareSettings({ ...(saved && typeof saved === 'object' ? saved : {}), ...change });
  } }, options.desktop?.chooseFolder, options.desktop?.reveal, options.clock, mainStore.projectTables);
  const trace = (stage: ShutdownStage) => { options.onShutdown?.(stage); };
  const databaseIdentity = deviceDatabaseIdentity(options.dataDirectory);
  const access = options.deviceSharing && createDeviceAccess(profileDirectory, databaseIdentity,
    options.deviceSharing.port, options.deviceSharing.networks, options.deviceSharing.certificate, options.deviceSharing.browserAddress);
  const epoch = randomUUID();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const replicaHost = access && createReplicaHost(mainStore, createHash('sha256').update(databaseIdentity).digest('hex'), timeZone);
  const notes = createNotes(options.notesDirectory ?? join(profileDirectory, 'notes'), mainStore.split, options.desktop, options.clock);
  void notes.tidy();
  const publications = createPublicationService(mainStore.publications, mainStore.projects, mainStore.projectTransaction, options.github?.issues);
  const linkedWorkService = (store: typeof mainStore, github?: GitHubService) =>
    createLinkedWorkService(store.linkedWork, store.projectRepository, store.projectTransaction, github?.issues);
  const mainLinkedWork = linkedWorkService(mainStore, options.github);
  const mirrorLinkedWork = mirror && linkedWorkService(mirror);
  let ready = false;
  let projectRequests = 0;
  async function handle(request: IncomingMessage, response: ServerResponse, upstream: string, remote = false) {
    let projectRequest = false;
    try {
      if (Object.keys(request.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'))) {
        throw new HttpError(403, 'Open FocusFlow directly on its local address.');
      }
      const origin = remote ? access!.originFor(request, upstream) : upstream;
      secureRequest(request, response, origin);
      if (remote) response.setHeader('Referrer-Policy', 'no-referrer');
      const resource = request.url ?? '';
      const method = request.method;
      if (!remote && windowsClient && replica && (resource === '/api/windows-link' || /^\/api\/windows-link\/(?:find|start|confirm|cancel|disconnect|sync|use-mac|show-backups)$/.test(resource))) {
        if (method === 'GET' && resource === '/api/windows-link') sendJson(response, 200, windowsClient.status());
        else if (method === 'GET' && resource === '/api/windows-link/sync') sendJson(response, 200, replica.status());
        else if (method === 'POST' && resource !== '/api/windows-link') {
          const input = await readJson(request, origin, 1024);
          const action = resource.split('/').at(-1)!;
          if (action === 'sync' || action === 'use-mac') {
            if (linkChanging || !windowsClient.status().configured) throw new HttpError(409, 'Connect to Mac');
            if (action === 'use-mac' && (requestFields(input).confirm !== true || !['conflict', 'different'].includes(replica.status().phase))) {
              throw new HttpError(409, 'Review the Windows copy before using the Mac data.');
            }
            await replica.sync(action === 'use-mac');
            sendJson(response, 200, replica.status());
          } else if (action === 'show-backups') {
            if (!replica.ready()) throw new HttpError(409, 'Waiting for the first copy from the Mac.');
            const backup = await mirror!.replicaBackup('windows-copy');
            options.desktop?.reveal?.(backup.path);
            sendJson(response, 200, { opened: true });
          } else {
            if (linkChanging) throw new HttpError(409, 'Wait for the current Windows connection step.');
            linkChanging = true;
            try {
              await replica.close();
              const reply = await windowsClient.pair(action, input);
              if (action === 'confirm') void replica.sync();
              sendJson(response, 200, reply);
            } finally { linkChanging = false; }
          }
        } else throw new HttpError(404, 'Not found');
        return;
      }
      const link = !remote ? windowsClient?.status() : undefined;
      const localRequest = resource === '/api/runtime/ready' || method === 'GET' && assets.has(resource);
      const onMirror = !!link?.configured && !localRequest;
      if (onMirror) {
        if (!sharedRoute(method, resource)) throw new HttpError(403, 'This action is available on the Mac only.');
        if (!replica?.ready()) throw new HttpError(503, 'Waiting for the first copy from the Mac.');
      }
      if (link?.disconnected && !localRequest) {
        throw new HttpError(401, 'Connect to Mac');
      }
      const store = onMirror ? mirror! : mainStore;
      const linkedWork = onMirror ? mirrorLinkedWork! : mainLinkedWork;
      const taskApi = store.tasks;
      const beside = () => ({ planned: store.planned(), later: store.later(), habits: store.ticketHabits.links(), habitChoices: store.ticketHabits.choices(), ...store.personas.view() });
      const projectView = (id?: string) => ({ ...store.projects.view(id), ...beside() });
      const projectActions = () => { const personal = beside(); return store.projects.actions().map(view => ({ ...view, ...personal })); };
      if (replicaHost && remote && resource.startsWith('/api/windows-replica')) {
        const authorize = () => {
          if (origin !== upstream || access!.originFor(request, upstream) !== origin || access!.device(request)?.kind !== 'windows') {
            throw new HttpError(401, 'Pair Windows again on the Mac.');
          }
        };
        authorize();
        const known = /^\/api\/windows-replica\/(-|[a-f0-9]{64})$/.exec(resource)?.[1];
        if (method === 'GET' && known) sendJson(response, 200, replicaHost.read(known));
        else if (method === 'POST' && resource === '/api/windows-replica') {
          const input = await readJson(request, origin, REPLICA_LIMIT);
          authorize();
          sendJson(response, 200, await replicaHost.push(input, authorize));
        } else throw new HttpError(404, 'Not found');
        return;
      }
      if (access && resource.startsWith('/api/windows-pair/')) {
        if (remote && origin !== upstream) throw new HttpError(403, 'This action is available on the Mac only.');
        const action = resource.slice('/api/windows-pair/'.length);
        if (remote && method === 'GET' && action === 'certificate') {
          access.windows.requireOpen();
          sendJson(response, 200, { root: access.publicCertificate().toString('base64') }); return;
        }
        if (remote && method === 'POST' && action === 'disconnect') {
          await readJson(request, origin, 1024);
          const device = access.device(request);
          if (!device) throw new HttpError(401, 'Pair this device on the Mac.');
          access.revoke({ id: device.id });
          sendJson(response, 200, { disconnected: true }); return;
        }
        if (remote && method === 'POST' && ['start', 'show', 'claim'].includes(action)) {
          const input = await readJson(request, origin, 1024);
          access.originFor(request, upstream);
          const reply = action === 'start' ? access.beginWindows(input)
            : action === 'show' ? access.windows.show(input) : access.windows.claim(input);
          sendJson(response, 200, reply); return;
        }
        if (!remote && method === 'GET' && action === 'status') {
          sendJson(response, 200, access.windows.status()); return;
        }
        if (!remote && method === 'POST' && ['open', 'allow', 'cancel'].includes(action)) {
          const input = await readJson(request, origin, 1024);
          if (action === 'open' && !access.status().enabled) {
            const { address } = requestFields(input);
            const state = await access.configure({ enabled: true, address }, openSharing);
            if (!state.enabled) throw new HttpError(409, state.error || 'Enable device sharing first.');
          }
          const reply = action === 'open' ? access.openWindows() : action === 'allow' ? access.windows.approve() : access.stopWindows();
          sendJson(response, 200, reply); return;
        }
        throw new HttpError(404, 'Not found');
      }
      const actor = remote ? access!.device(request)?.id : 'desktop';
      if (remote && method === 'POST' && resource === '/api/device-browser-pair') {
        const input = await readJson(request, origin, 1024);
        if (!access!.isBrowserOrigin(origin) || access!.originFor(request, upstream) !== origin) throw new HttpError(403, 'Ask the Mac for a new browser link.');
        sendJson(response, 200, access!.pairBrowser(input, response));
        return;
      }
      if (remote && method === 'POST' && resource === '/api/device-browser-renew') {
        const input = await readJson(request, origin, 1024);
        if (!access!.isBrowserOrigin(origin) || access!.originFor(request, upstream) !== origin) throw new HttpError(403, 'Invalid origin');
        sendJson(response, 200, access!.renewBrowser(input, response));
        return;
      }
      if (remote && method === 'GET' && resource === '/api/device-session') {
        sendJson(response, 200, { paired: !!actor });
        return;
      }
      if (remote && !(method === 'GET' && assets.has(resource))) {
        if (!actor) throw new HttpError(401, 'Pair this device on the Mac.');
        const deviceResource = method === 'GET' && (resource === '/api/device-status' || resource.startsWith('/api/device-receipts/'));
        if (!deviceResource && !sharedRoute(method, resource)) throw new HttpError(403, 'This action is available on the Mac only.');
      }
      if (method === 'GET' && resource === '/api/device-status') {
        sendJson(response, 200, { protocol: DEVICE_PROTOCOL, epoch, revision: store.devices.revision(), timeZone, today: localDay(clock()) }); return;
      }
      if (method === 'GET' && resource.startsWith('/api/device-receipts/')) {
        const id = resource.slice('/api/device-receipts/'.length);
        if (!OPERATION_ID.test(id)) throw new HttpError(400, 'Invalid save request.');
        sendJson(response, 200, { received: store.devices.received(actor!, id) }); return;
      }
      if (!remote && access && resource === '/api/device-settings' && method === 'GET') {
        sendJson(response, 200, access.status()); return;
      }
      if (!remote && access && method === 'POST' && /^\/api\/device-settings(?:\/(?:revoke|browser-link|browser-refresh|browser-profile))?$/.test(resource)) {
        const input = await readJson(request, origin, 1024);
        let reply: unknown;
        if (resource.endsWith('/browser-link')) {
          const state = access.status();
          if (!state.enabled) {
            const { address } = requestFields(input);
            const active = await access.configure({ enabled: true, address: address || state.networks[0]?.address }, openSharing);
            if (!active.enabled) throw new HttpError(409, active.error || 'Enable device sharing first.');
          }
          const invitation = access.browserLink();
          options.shareApple?.({ urls: [invitation.link] });
          reply = invitation;
        } else if (resource.endsWith('/browser-profile')) {
          if (!options.shareApple) throw new HttpError(409, 'Share the certificate from the Mac desktop app.');
          const path = await writeAppleProfile(profileDirectory, access.publicCertificate());
          options.shareApple({ filePaths: [path] });
          reply = { shared: true };
        } else reply = resource.endsWith('/browser-refresh') ? access.refreshBrowser()
          : resource.endsWith('/revoke') ? access.revoke(input) : await access.configure(input, openSharing);
        sendJson(response, 200, reply);
        return;
      }
      function write(input: unknown, operation: () => unknown, status = 200) {
        result(input, () => ({ status, body: operation() }));
      }
      function result(input: unknown, operation: () => { status: number; body: unknown }) {
        const make = () => {
          const reply = operation();
          return { ...reply, body: remote ? publicData(reply.body) : reply.body };
        };
        const id = request.headers['x-focusflow-operation'];
        let reply: ReturnType<typeof make>;
        if (method !== 'POST' || !sharedRoute(method, resource)) reply = make();
        else if (!remote && typeof id !== 'string') reply = store.devices.commit(make);
        else {
          if (remote && access!.device(request)?.id !== actor) throw new HttpError(401, 'Pair this device on the Mac.');
          if (remote && access!.originFor(request, upstream) !== origin) throw new HttpError(403, 'Invalid origin');
          if (typeof id !== 'string') throw new HttpError(400, 'Refresh FocusFlow before saving.');
          reply = store.devices.write(actor!, id, resource, input, request.headers['x-focusflow-epoch'] === epoch, make);
        }
        sendJson(response, reply.status, reply.body);
      }
      if (method === 'GET' && resource === '/api/timer') {
        sendJson(response, 200, store.timer.view()); return;
      }
      const timerAction = /^\/api\/timer\/(start|stop|cancel)$/.exec(resource)?.[1];
      if (method === 'POST' && timerAction) {
        const input = await readJson(request, origin, 1024);
        write(input, () => store.timer.change(timerAction, input, !remote)); return;
      }
      if (!remote && method === 'POST' && resource === '/api/tasks/backup') {
        await readJson(request, origin, 4096);
        sendJson(response, 201, { name: (await store.snapshot()).name }); return;
      }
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
        if (work[2] !== 'work') { write(input, () => ({ view: projectView(work[2] === 'today' ? store.putIntoToday(id) : store.ticketHabits.set(id, input)) })); return; }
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
          write(settings, () => {
            const current = store.interfaceSettings();
            store.saveInterface(remote || onMirror ? { ...current, language: settings.language, start: settings.start } : settings);
            return store.interfaceSettings();
          });
        } else sendJson(response, 200, store.interfaceSettings());
        return;
      }
      const asset = assets.get(resource);
      if (request.method === 'GET' && asset) {
        const [name, type] = asset;
        if (type!.startsWith('font/') || type === 'image/png') {
          // Fonts are binary and change only with a dependency update.
          const font = await readFile(new URL(`../../public/${name}`, import.meta.url));
          response.writeHead(200, { 'Content-Type': type!, 'Cache-Control': 'max-age=86400' });
          response.end(font);
          return;
        }
        let content = await readFile(new URL(`../../public/${name}`, import.meta.url), 'utf8');
        if (resource === '/') {
          if (remote || windowsClient || access) {
            const attributes = (windowsClient ? ' data-windows-client="true"' : '')
              + (link?.disconnected ? ' data-windows-disconnected="true"' : '')
              + (!remote && access ? ' data-device-host="true"' : '')
              + (remote && access!.isBrowserOrigin(origin) ? ' data-browser-address="true"' : '')
              + (remote || link?.configured ? ' data-remote="true"' : '');
            content = content.replace('<html lang="en">', '<html lang="en"' + attributes + '>');
          }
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
        const value = await dispatchLinkedWorkRoute(linkedWorkRoute, input, linkedWork);
        sendJson(response, 200, remote ? publicData(value) : value);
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
        if (request.method === 'POST') write(input, () => {
          const fields = requestFields(input), current = store.projectSettings.read(id);
          if (typeof fields.revision === 'number' && fields.revision !== current.revision) {
            throw new EditConflict('Settings changed on another device. Compare with the Mac before saving.', remote ? publicData(current) : current);
          }
          return store.projectSettings.save(id, remote ? { revision: fields.revision, requirements: fields.requirements,
            decisions: fields.decisions, references: current.references, sourcePath: current.sourcePath } : input);
        });
        else sendJson(response, 200, remote ? publicData(store.projectSettings.read(id)) : store.projectSettings.read(id));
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
        write(input, () => {
          const actions = { book: save, habit: link, path: route, log: add };
          const id = book[3] ? remove(book[3]) : actions[book[2] as keyof typeof actions](book[1]!, input);
          return { view: projectView(id) };
        });
        return;
      }
      // The steps of a stage wait in Later until each one gets a day.
      const later = /^\/api\/milestones\/([a-f0-9-]{36})\/later$/.exec(resource);
      if (request.method === 'POST' && later) {
        const input = await readJson(request, origin, 64);
        write(input, () => ({ view: projectView(store.putIntoLater(later[1]!)) }));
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
        write(input, act);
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
        const input = await readJson(request, origin, 8192);
        write(input, () => {
          const week = requestFields(input).week;
          if (typeof week === 'string') compareNote(input, () => store.insights.weekNote(week), remote);
          return store.insights.note(input);
        }); return;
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
        write(input, () => !goal[1] ? (request.method === 'GET' ? store.goals.view() : store.goals.add(input)) : store.goals.act(goal[1], goal[2]!));
        return;
      }
      // Ideas without a date: list, add, plan as a task, or remove.
      const someday = /^\/api\/someday(?:\/([a-f0-9-]{36})\/(schedule|remove|project))?$/.exec(resource);
      if (someday && (request.method === 'GET' ? !someday[1] : request.method === 'POST')) {
        const input = request.method === 'POST' ? await readJson(request, origin, 2048) : undefined;
        write(input, () => !someday[1] ? (request.method === 'GET' ? store.someday.list() : store.someday.add(input))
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
        const input = await readJson(request, origin, 4096);
        write(input, () => store.personal.mutate(personalAction[1]!, input)); return;
      }
      const route = matchTaskRoute(request.method, resource);
      const projectRoute = matchProjectRoute(request.method, resource);
      if (!route && !projectRoute) {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      const input = request.method === 'GET' ? undefined : await readJson(request, origin, route?.kind === 'note' || projectRoute?.kind === 'change' && projectRoute.change === 'setResult' ? 65536
        : projectRoute ? 32768 : 4096);
      if (projectRoute?.kind === 'deleteProject') {
        const id = projectRoute.id;
        if (projectRequests > 1 || publications.state(id).busy) {
          throw new ProjectInputError('Wait for the current project work to finish, then retry deletion.');
        }
      }
      result(input, () => {
        if (route?.kind === 'note') compareNote(input, () => store.taskNote(route.id), remote);
        if (projectRoute?.kind === 'change' && projectRoute.change === 'setResult') {
          compareNote(input, () => store.projectRepository.findTicket(projectRoute.id)?.result ?? '', remote);
        }
        return route ? dispatchTaskRoute(route, input, taskApi)
          : dispatchProjectRoute(projectRoute!, input, { ...store.projects, view: projectView, actions: projectActions });
      });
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
        ...(error instanceof EditConflict ? { current: error.current } : {}),
        ...(error instanceof WriteBusy ? { retry: true } : {}),
      });
    } finally {
      if (projectRequest) projectRequests--;
    }
  }
  const listen = options.listen ?? listenLocal;
  const openSharing = (binding: SecureBinding) => listen((request, response, origin) => handle(request, response, origin, true),
    () => {}, undefined, [options.deviceSharing?.port ?? DEVICE_PORT], binding);
  const runReplica = () => { if (!linkChanging && windowsClient?.status().configured) void replica?.sync(); };
  const local = await listen(handle, () => { trace('database:begin'); mirror?.close(); independent?.close(); trace('database:end'); }, async () => {
    trace('transport:stopped');
    const results = await Promise.allSettled([
      care.close(standalone()),
      aiFolder.close(),
      publications.close(),
      replica?.close(true),
      (async () => { trace('github:begin'); await options.github?.close(); trace('github:end'); })(),
    ]);
    trace('handlers:draining');
    if (results.some(result => result.status === 'rejected')) throw new Error('OWNED_REQUEST_SHUTDOWN_FAILED');
  }, options.ports);
  await access?.start(openSharing);
  const syncTimer = replica && setInterval(runReplica, 5000);
  syncTimer?.unref();
  runReplica();
  let closing: Promise<void> | undefined;
  return { origin: local.origin, close() {
    return closing ??= (async () => {
      trace('transport:begin');
      clearInterval(syncTimer);
      try { await access?.close(); } finally { await local.close(); }
      trace('workspace:closed');
    })();
  } };
}

// Shared views may include a typed reference to a host path. Keep its shape without the path.
function publicData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(publicData);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === 'sourcePath' ? '' : publicData(entry)]));
}

class EditConflict extends HttpError {
  readonly current: unknown;
  constructor(message: string, current: unknown) { super(412, message); this.current = current; }
}

function requestFields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function compareNote(input: unknown, read: () => string, required: boolean) {
  const { previous } = requestFields(input);
  if (previous === undefined && !required) return;
  const current = read();
  if (previous !== current) throw new EditConflict('This note changed on another device.', current);
}
