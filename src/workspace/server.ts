import type { createWindowsClient } from './windows-client.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { DEVICE_PORT, DEVICE_PROTOCOL, OPERATION_ID } from '../shared/devices.ts';
import { localDay, workspaceDate } from '../shared/calendar.ts';
import { REPLICA_LIMIT } from '../database/windows-replica.ts';
import { createReplicaClient, createReplicaHost, REST_MS } from './windows-replication.ts';
import { writeAppleProfile } from './apple-profile.ts';
import { createDeviceAccess, deviceDatabaseIdentity } from './device-access.ts';
import { dispatchWorkspace, workspaceActionLimit, workspaceProjects } from './dispatch.ts';
import type { InterfaceSettings } from '../shared/interface.ts';
import { BookDraftConflict } from '../projects/book-service.ts';
import { BROWSER_WRITE_BYTES } from '../shared/browser-workspace.ts';
import { createBrowserSync } from './browser-sync.ts';
import { desktopReminders } from './reminders.ts';
import { windowsReplicaUploads } from './replica-upload.ts';
import { WriteBusy } from './device-repository.ts';
import type { BrowserAddress } from './browser-address.ts';
import { sharedRoute } from '../shared/device-routes.ts';
import { git, GitFailure } from '../projects/git.ts';
import { repositoryName } from '../shared/github.ts';
import type { RepositoryContext } from '../shared/project-settings.ts';
import { createPublicationService, PublicationError } from '../publication/service.ts';
import { matchPublicationRoute, dispatchPublicationRoute } from '../publication/routes.ts';
import { createLinkedWorkService, LinkedWorkError } from '../sync/service.ts';
import { matchLinkedWorkRoute, dispatchLinkedWorkRoute } from '../sync/routes.ts';
import { readBuildInfo } from '../runtime/build-info.ts';
import { createErrorLog } from '../runtime/error-log.ts';
import { heldByOther, HELD_MESSAGE, SQLITE_FULL, sqliteCode } from '../database/sqlite-codes.ts';
import { pruneSnapshots } from '../database/backup.ts';
import type { GitHubService } from '../github/service.ts';
import { matchGitHubRoute, dispatchGitHubRoute } from '../github/routes.ts';
import { matchProjectRoute } from '../projects/routes.ts';
import { ProjectInputError, ProjectNotFoundError } from '../projects/validation.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { listenLocal } from '../http/local-server.ts';
import type { SharingNetwork } from './device-network.ts';
import type { SharingCertificate } from './device-certificate.ts';
import type { LocalServer, SecureBinding } from '../http/local-server.ts';
import { HttpError, readJson, secureRequest, sendJson } from '../http/request.ts';
import { openWorkspaceStore, WorkspaceSwitching } from './store.ts';
import { CareInputError, createDataCare } from './care.ts';
import type { DesktopHooks } from './care.ts';
import { dispatchCareRoute, matchCareRoute } from './care-routes.ts';
import { createAiFolder } from './ai-folder.ts';
import { matchTaskRoute } from '../tasks/routes.ts';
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
  ['/browser-shell.html', ['today/browser-shell.html', 'text/html; charset=utf-8']],
  ['/browser-workspace.js', ['today/browser-workspace.js', 'text/javascript; charset=utf-8']],
  ['/browser-sql.js', ['today/browser-sql.js', 'text/javascript; charset=utf-8']],
  ['/browser-sql.wasm', ['today/browser-sql.wasm', 'application/wasm']],
  ['/style.css', ['today/style.css', 'text/css; charset=utf-8']],
  ['/projects.css', ['projects/style.css', 'text/css; charset=utf-8']],
]);
type ShutdownStage = 'transport:begin' | 'transport:stopped' | 'backup:end' | 'ai-folder:end' | 'publications:end' | 'replica:end'
  | 'github:begin' | 'github:end' | 'handlers:draining' | 'database:begin' | 'database:end' | 'workspace:closed';

export async function startWorkspaceServer(options: {
  dataDirectory: string; clock?: () => Date; workspaceLabel?: string | null; github?: GitHubService;
  onShutdown?: (stage: ShutdownStage) => void;
  onInterfaceReady?: () => void;
  // The language of this computer's page, whenever the page reads or saves it.
  onLanguage?: (language: InterfaceSettings['language']) => void;
  shareApple?: (item: { urls?: string[]; filePaths?: string[] }) => void;
  appVersion?: string;
  desktop?: DesktopHooks & NoteHooks;
  // Notes for AI apps live here, apart from the data.
  notesDirectory?: string;
  // Ports to use while they are free, so the interface keeps its small state over a restart.
  ports?: readonly number[];
  // The profile folder for exports. It holds the data folder unless the data was moved.
  profileDirectory?: string;
  restartDesktop?(): void;
  deviceSharing?: {
    port?: number;
    networks?: () => SharingNetwork[];
    certificate?: (profile: string, address: string) => Promise<SharingCertificate>;
    browserAddress?: (profile: string) => BrowserAddress | undefined;
  };
  // Whether nobody uses this computer now. A paired Windows PC then asks for news rarely, so the Mac can sleep.
  ownerAway?: () => boolean;
  windowsClient?: Awaited<ReturnType<typeof createWindowsClient>>;
  listen?: typeof listenLocal;
}): Promise<LocalServer> {
  const profileDirectory = options.profileDirectory ?? join(options.dataDirectory, '..');
  // Kept in the desktop profile, so it stays on this computer when the data folder was moved.
  // Without a profile (development and tests), it sits beside the database.
  const errorLog = createErrorLog(join(options.profileDirectory ?? options.dataDirectory, 'logs'));
  const clock = options.clock ?? (() => new Date());
  const windowsClient = options.windowsClient;
  let mirror: Awaited<ReturnType<typeof openWorkspaceStore>> | undefined;
  let replica: ReturnType<typeof createReplicaClient> | undefined;
  let linkChanging = false;
  let independent: Awaited<ReturnType<typeof openWorkspaceStore>> | undefined;
  try {
    if (windowsClient?.status().configured || windowsClient?.status().disconnected) {
      mirror = await openWorkspaceStore(join(profileDirectory, 'mac-replica', 'tracker.db'), () => workspaceDate(clock(), replica?.timeZone() ?? ''), true);
      replica = createReplicaClient(mirror, windowsClient, () => clock().getTime());
    }
    // A configured client does not need the independent store to use its copy.
    if (!mirror) independent = await openWorkspaceStore(join(options.dataDirectory, 'tracker.db'), options.clock);
    if (windowsClient && !mirror) {
      mirror = await openWorkspaceStore(join(profileDirectory, 'mac-replica', 'tracker.db'), () => workspaceDate(clock(), replica?.timeZone() ?? ''), true);
      replica = createReplicaClient(mirror, windowsClient, () => clock().getTime());
    }
  } catch (failure) { mirror?.close(); independent?.close(); throw failure; }
  const mainStore = independent ?? mirror!;
  let activeWrites = 0;
  const databaseIdentity = deviceDatabaseIdentity(options.dataDirectory);
  const access = options.deviceSharing && createDeviceAccess(profileDirectory, databaseIdentity,
    options.deviceSharing.port, options.deviceSharing.networks, options.deviceSharing.certificate, options.deviceSharing.browserAddress);
  // Daily backups stay with the data; exports go to the profile folder.
  const care = createDataCare({ ...mainStore, beginDataTransition() {
    if (activeWrites > 1) throw new CareInputError('Wait for the current save before switching data.');
    return mainStore.beginDataTransition();
  } }, { data: options.dataDirectory, exports: join(profileDirectory, 'exports'),
    keepTrustForCopy: directory => access && access.keepTrustForCopy(deviceDatabaseIdentity(directory)),
  }, options.desktop, options.clock);
  const standalone = () => !windowsClient?.status().configured && !windowsClient?.status().disconnected;
  care.schedule(standalone);
  const stopReminders = desktopReminders(profileDirectory, clock, () => mainStore.whenFree('write'), () => standalone() && care.reminders(),
    mainStore.personal.reminders, () => mainStore.interfaceSettings().language, options.desktop?.notify);
  const aiFolder = createAiFolder(mainStore.insights, { read: mainStore.careSettings, save: change => {
    const saved = mainStore.careSettings();
    mainStore.saveCareSettings({ ...(saved && typeof saved === 'object' ? saved : {}), ...change });
  } }, options.desktop?.chooseFolder, options.desktop?.reveal, options.clock, mainStore.projectTables);
  const trace = (stage: ShutdownStage) => { options.onShutdown?.(stage); };
  const epoch = randomUUID();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const replicaHost = access && createReplicaHost(mainStore, createHash('sha256').update(access.workspaceIdentity()).digest('hex'), timeZone, options.ownerAway);
  const browserSync = replicaHost && createBrowserSync(mainStore, replicaHost, clock, id => publications.state(id).busy);
  const deviceView = () => {
    const state = access!.status();
    return { ...state, devices: state.devices.map(device => replicaHost && device.kind === 'windows'
      ? { ...device, online: replicaHost.online(device.id) } : device) };
  };
  const multipart = windowsReplicaUploads();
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
    let writing = false;
    try {
      if (Object.keys(request.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'))) {
        throw new HttpError(403, 'Open NorthStar directly on its local address.');
      }
      const origin = remote ? access!.originFor(request, upstream) : upstream;
      secureRequest(request, response, origin);
      if (remote) response.setHeader('Referrer-Policy', 'no-referrer');
      const resource = request.url ?? '';
      const method = request.method;
      if (method === 'POST' && resource !== '/api/runtime/ready') { writing = true; activeWrites++; }
      if (!remote && windowsClient && replica && (resource === '/api/windows-link' || /^\/api\/windows-link\/(?:find|start|confirm|cancel|disconnect|open-copy|standalone|review-change|sync|use-mac|use-windows|show-backups)$/.test(resource))) {
        if (method === 'GET' && resource === '/api/windows-link') sendJson(response, 200, windowsClient.status());
        else if (method === 'GET' && resource === '/api/windows-link/sync') sendJson(response, 200, replica.status());
        else if (method === 'POST' && resource !== '/api/windows-link') {
          const action = resource.split('/').at(-1)!;
          const input = await readJson(request, origin, action === 'review-change' ? 131072 : 1024);
          if (action === 'sync' || action === 'use-mac' || action === 'use-windows') {
            if (linkChanging || !windowsClient.status().configured) throw new HttpError(409, 'Connect to Mac');
            // The owner said which device has the latest data. Its copy replaces the other one.
            if (action !== 'sync' && requestFields(input).confirm !== true) throw new HttpError(409, 'Choose the device with the latest data.');
            await replica.sync(action === 'use-mac' ? 'mac' : action === 'use-windows' ? 'windows' : 'merge');
            sendJson(response, 200, replica.status());
          } else if (action === 'review-change') {
            if (linkChanging) throw new HttpError(409, 'Wait for the current Windows connection step.');
            await replica.settle(input);
            sendJson(response, 200, replica.status());
          } else if (action === 'show-backups') {
            if (!replica.ready() && !replica.status().pending) throw new HttpError(409, 'Waiting for the first copy from the Mac.');
            const backup = await mirror!.replicaBackup('windows-copy');
            await pruneSnapshots(mirror!.backupDirectory, 'windows-copy-', 30).catch(() => undefined);
            options.desktop?.reveal?.(backup.path);
            sendJson(response, 200, { opened: true });
          } else {
            if (linkChanging) throw new HttpError(409, 'Wait for the current Windows connection step.');
            if (action === 'standalone' && (!windowsClient.status().disconnected || !options.restartDesktop)) {
              throw new HttpError(409, 'Open the original workspace from the Windows desktop app.');
            }
            if (action === 'open-copy' && (!windowsClient.status().disconnected || !replica.ready())) {
              throw new HttpError(409, 'No verified Windows copy is available.');
            }
            linkChanging = true;
            try {
              await replica.close();
              const reply = await windowsClient.pair(action, input);
              if (action === 'confirm') queueReplicaSync(0);
              sendJson(response, 200, reply);
              if (action === 'standalone') options.restartDesktop?.();
            } finally { linkChanging = false; }
          }
        } else throw new HttpError(404, 'Not found');
        return;
      }
      const link = !remote ? windowsClient?.status() : undefined;
      const localRequest = resource === '/api/runtime/ready' || method === 'GET' && assets.has(resource);
      const onMirror = !!(link?.configured || link?.savedCopy) && !localRequest;
      if (onMirror) {
        if (!sharedRoute(method, resource)) throw new HttpError(403, 'This action is available on the Mac only.');
        if (!replica?.ready()) throw new HttpError(503, 'Waiting for the first copy from the Mac.');
      }
      if (link?.disconnected && !link.savedCopy && !localRequest) {
        throw new HttpError(401, 'Connect to Mac');
      }
      const store = onMirror ? mirror! : mainStore;
      const linkedWork = onMirror ? mirrorLinkedWork! : mainLinkedWork;
      const { view: projectView, actions: projectActions } = workspaceProjects(store);
      const whenFree = () => store.whenFree(method === 'GET' ? 'read' : 'write');
      if (replicaHost && remote && resource.startsWith('/api/windows-replica')) {
        const authorize = () => {
          if (origin !== upstream || access!.originFor(request, upstream) !== origin || access!.device(request)?.kind !== 'windows') {
            throw new HttpError(401, 'Pair Windows again on the Mac.');
          }
        };
        await whenFree();
        authorize();
        const device = access!.device(request)!.id;
        replicaHost.seen(device);
        const known = /^\/api\/windows-replica\/(-|[a-f0-9]{64})$/.exec(resource)?.[1];
        const part = /^\/api\/windows-replica\/part\/([a-f0-9]{64})\/(\d{1,3})$/.exec(resource);
        const upload = /^\/api\/windows-replica\/(upload|chunk|commit)$/.exec(resource)?.[1];
        const receipt = /^\/api\/windows-replica\/receipt\/([a-f0-9-]{36})$/.exec(resource)?.[1];
        if (method === 'GET' && resource === '/api/windows-replica/head') sendJson(response, 200, browserSync!.head());
        else if (method === 'GET' && resource === '/api/windows-replica/request') sendJson(response, 200, replicaHost.request(device));
        else if (method === 'POST' && resource === '/api/windows-replica/loaded') {
          const input = await readJson(request, origin, 1024);
          authorize();
          replicaHost.loaded(device, requestFields(input).digest);
          sendJson(response, 200, { received: true });
        }
        else if (method === 'GET' && part) sendJson(response, 200, { data: browserSync!.chunk(part[1]!, Number(part[2])).toString('base64') });
        else if (method === 'GET' && receipt) sendJson(response, 200, { received: replicaHost.received(receipt) });
        else if (method === 'POST' && resource === '/api/windows-replica/change') {
          // One change saved on Windows, replayed here like a browser's.
          const input = await readJson(request, origin, BROWSER_WRITE_BYTES);
          authorize();
          const reply = browserSync!.apply(input, device);
          sendJson(response, reply.status, reply.body);
        }
        else if (method === 'POST' && upload) {
          const input = await readJson(request, origin, 600_000);
          authorize();
          sendJson(response, 200, await multipart(upload, device, input, value => replicaHost.push(value, authorize, device)));
        }
        else if (method === 'GET' && known) sendJson(response, 200, replicaHost.read(known));
        else if (method === 'POST' && resource === '/api/windows-replica') {
          const input = await readJson(request, origin, REPLICA_LIMIT);
          authorize();
          sendJson(response, 200, await replicaHost.push(input, authorize, device));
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
      if (remote && resource.startsWith('/api/browser-workspace/')) {
        const pairedBrowser = () => {
          const device = access!.device(request);
          if (!browserSync || device?.kind !== 'browser' || !access!.isBrowserOrigin(origin) || device.id !== actor) throw new HttpError(401, 'Pair this browser on the Mac.');
          return device.id;
        };
        await whenFree();
        pairedBrowser();
        const part = /^\/api\/browser-workspace\/([a-f0-9]{64})\/(\d{1,3})$/.exec(resource);
        if (method === 'GET' && resource === '/api/browser-workspace/head') sendJson(response, 200, browserSync!.head());
        else if (method === 'GET' && /^\/api\/browser-workspace\/delta\?from=[a-f0-9]{64}&to=[a-f0-9]{64}$/.test(resource)) {
          const params = new URLSearchParams(resource.split('?')[1]);
          sendJson(response, 200, browserSync!.delta(params.get('from')!, params.get('to')!));
        } else if (method === 'GET' && part) {
          const bytes = browserSync!.chunk(part[1]!, Number(part[2]));
          response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': bytes.byteLength });
          response.end(bytes);
        } else if (method === 'POST' && resource === '/api/browser-workspace/change') {
          const input = await readJson(request, origin, BROWSER_WRITE_BYTES);
          const reply = browserSync!.apply(input, pairedBrowser());
          sendJson(response, reply.status, reply.body);
        } else throw new HttpError(404, 'Not found');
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
        sendJson(response, 200, deviceView()); return;
      }
      if (!remote && access && replicaHost && method === 'POST' && resource === '/api/device-settings/latest') {
        // The owner said on the Mac which device has the latest data. Connected Windows PCs
        // either load the Mac copy, or the chosen PC sends its copy to replace the Mac's.
        const { source } = requestFields(await readJson(request, origin, 1024));
        const connected = deviceView().devices.filter(device => device.online);
        const chosen = connected.find(device => device.id === source);
        if (source !== 'mac' && !chosen) throw new HttpError(409, 'This Windows PC is not connected. Open NorthStar on it and try again.');
        const targets = source === 'mac' ? connected : [chosen!];
        await Promise.all(targets.map(device => replicaHost.ask(device.id, source === 'mac' ? 'use-mac' : 'send-windows')));
        sendJson(response, 200, { synced: targets.map(device => device.name) }); return;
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
      async function result(input: unknown, operation: () => { status: number; body: unknown }) {
        if (method === 'POST') store.checkAvailable();
        const make = () => {
          const reply = operation();
          return { ...reply, body: remote ? publicData(reply.body) : reply.body };
        };
        const id = request.headers['x-focusflow-operation'];
        let reply: ReturnType<typeof make>;
        if (method !== 'POST') reply = await store.whileHeld(make);
        // Only a shared route is one transaction. Another one starts once the file is free, and is not repeated.
        else if (!sharedRoute(method, resource)) { await store.whenFree('write'); reply = make(); }
        // On Windows each saved change is also kept as a command for the Mac.
        else if (onMirror) reply = await store.whileHeld(() => replica!.record(resource, input, make));
        else if (!remote && typeof id !== 'string') reply = await store.whileHeld(() => store.devices.commit(make));
        else reply = await store.whileHeld(() => {
          if (remote && access!.device(request)?.id !== actor) throw new HttpError(401, 'Pair this device on the Mac.');
          if (remote && access!.originFor(request, upstream) !== origin) throw new HttpError(403, 'Invalid origin');
          if (typeof id !== 'string') throw new HttpError(400, 'Refresh NorthStar before saving.');
          return store.devices.write(actor!, id, resource, input, request.headers['x-focusflow-epoch'] === epoch, make);
        });
        if (!remote && resource === '/api/interface' && reply.status === 200) options.onLanguage?.((reply.body as InterfaceSettings).language);
        sendJson(response, reply.status, reply.body);
        if (onMirror && method === 'POST' && reply.status >= 200 && reply.status < 300) queueReplicaSync(350);
      }
      projectRequest = /^\/api\/(?:projects|milestones|project-tickets|project-ideas|project-log)(?:[/?]|$)/.test(resource);
      if (projectRequest) projectRequests++;
      const actionLimit = workspaceActionLimit(method, resource);
      if (actionLimit !== undefined) {
        const input = method === 'POST' ? await readJson(request, origin, actionLimit) : undefined;
        await result(input, () => dispatchWorkspace(store, method, resource, input, remote || onMirror)
          ?? { status: 404, body: { error: 'Not found' } });
        return;
      }
      const route = matchTaskRoute(request.method, resource);
      const projectRoute = matchProjectRoute(request.method, resource);
      // The other routes work in several steps. They start once the file is free, so none of them stops the window.
      if (!route && !projectRoute && resource.startsWith('/api/') && resource !== '/api/build' && resource !== '/api/runtime/ready') await whenFree();
      if (!remote && method === 'POST' && resource === '/api/tasks/backup') {
        await readJson(request, origin, 4096);
        sendJson(response, 201, { name: (await store.snapshot()).name }); return;
      }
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
      const work = /^\/api\/project-tickets\/([a-f0-9-]{36})\/work$/.exec(resource);
      if (request.method === 'POST' && work) {
        const id = work[1]!, input = await readJson(request, origin, 262144) as Record<string, unknown> | null;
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
      const asset = assets.get(resource);
      if (request.method === 'GET' && asset) {
        const [name, type] = asset;
        if (resource === '/browser-workspace.js') response.setHeader('Content-Security-Policy',
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; object-src 'none'");
        if (type === 'image/png' || type === 'application/wasm') {
          // These are binary and seldom change.
          const content = await readFile(new URL(`../../public/${name}`, import.meta.url));
          response.writeHead(200, { 'Content-Type': type!, 'Cache-Control': 'max-age=86400' });
          response.end(content);
          return;
        }
        let content = await readFile(new URL(`../../public/${name}`, import.meta.url), 'utf8');
        if (resource === '/') {
          if (remote || windowsClient || access) {
            const attributes = (windowsClient ? ' data-windows-client="true"' : '')
              + (link?.disconnected && !link.savedCopy ? ' data-windows-disconnected="true"' : '')
              + (link?.savedCopy ? ' data-windows-copy="true"' : '')
              + (!remote && access ? ' data-device-host="true"' : '')
              + (remote && access!.isBrowserOrigin(origin) ? ' data-browser-address="true"' : '')
              + (remote || link?.configured || link?.savedCopy ? ' data-remote="true"' : '');
            content = content.replace('<html lang="en">', '<html lang="en"' + attributes + '>');
          }
          const label = (options.workspaceLabel ?? '').replace(/[&<>"']/g, character => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
          })[character]!);
          const notice = label ? `<div class="workspace-notice" role="note"><strong>Separate workspace</strong> &middot; ${label}. Your everyday data stays separate.</div>` : '';
          content = content.replace('<!-- workspace-notice-placeholder -->', notice);
          if (label) content = content.replace('<title>NorthStar</title>', `<title>NorthStar - ${label} - Separate workspace</title>`);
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
      // Files for an AI tool the owner runs. Nothing is sent from here.
      const folder = /^\/api\/ai-folder(?:\/(choose|clear|open|titles|write|ask|analysis|report)(?:\/(\d{4}-\d{2}))?)?$/.exec(resource);
      if (folder && (request.method === 'GET' ? !folder[1] || /^(?:analysis|report)$/.test(folder[1]) : request.method === 'POST' && folder[1] && !/^(?:analysis|report)$/.test(folder[1]))) {
        if (request.method === 'GET') { sendJson(response, 200, folder[1] === 'report' ? aiFolder.report(folder[2]) : folder[1] ? await aiFolder.analysis(folder[2]) : aiFolder.status()); return; }
        const input = await readJson(request, origin, 1024);
        const value = requestFields(input);
        sendJson(response, 200, folder[1] === 'choose' ? await aiFolder.choose() : folder[1] === 'clear' ? aiFolder.clear() : folder[1] === 'open' ? aiFolder.open()
          : folder[1] === 'titles' ? await aiFolder.hideTitles(value.hide, mainStore.interfaceSettings().language) : folder[1] === 'ask' ? await notes.ask(value.app, aiFolder.status().folder, value.prompt) : await aiFolder.write(input));
        return;
      }
      if (!route && !projectRoute) {
        sendJson(response, 404, { error: 'Not found' });
        return;
      }
      const input = request.method === 'GET' ? undefined : await readJson(request, origin, route?.kind === 'note' || route?.kind === 'order' || projectRoute?.kind === 'change' && projectRoute.change === 'setResult' ? 65536
        : projectRoute ? 32768 : 4096);
      if (projectRoute?.kind === 'deleteProject') {
        const id = projectRoute.id;
        if (projectRequests > 1 || publications.state(id).busy) {
          throw new ProjectInputError('Wait for the current project work to finish, then retry deletion.');
        }
      }
      await result(input, () => dispatchWorkspace(store, method, resource, input, remote)
        ?? { status: 404, body: { error: 'Not found' } });
    } catch (error) {
      const known = error instanceof HttpError || error instanceof WorkspaceSwitching || error instanceof TaskInputError || error instanceof ProjectInputError || error instanceof ProjectNotFoundError || error instanceof PublicationError || error instanceof LinkedWorkError || error instanceof GitFailure || error instanceof CareInputError;
      // An error without a message for people goes to the error log, so its cause can be found later.
      if (!known && !(error instanceof BookDraftConflict)) void errorLog(`${request.method ?? ''} ${(request.url ?? '').split('?')[0]}`, error);
      if (response.headersSent) {
        response.end();
        return;
      }
      const diskFull = sqliteCode(error) === SQLITE_FULL || !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOSPC';
      const status = error instanceof HttpError ? error.status : error instanceof BookDraftConflict ? 412 : error instanceof WorkspaceSwitching ? 423 : error instanceof ProjectNotFoundError ? 404
        : error instanceof TaskInputError || error instanceof ProjectInputError || error instanceof PublicationError || error instanceof LinkedWorkError || error instanceof GitFailure || error instanceof CareInputError ? 400 : 500;
      sendJson(response, status, {
        error: known ? error.message : diskFull ? 'Could not save local data. Check disk space and try again.'
          : heldByOther(error) ? HELD_MESSAGE
          : 'Something went wrong. Try again, and restart NorthStar if it keeps happening.',
        ...(error instanceof BookDraftConflict ? { current: error.current } : {}),
        ...(error instanceof WriteBusy ? { retry: true } : {}),
      });
    } finally {
      if (writing) activeWrites--;
      if (projectRequest) projectRequests--;
    }
  }
  const listen = options.listen ?? listenLocal;
  const openSharing = (binding: SecureBinding) => listen((request, response, origin) => handle(request, response, origin, true),
    () => {}, undefined, [options.deviceSharing?.port ?? DEVICE_PORT], binding);
  let syncTimer: ReturnType<typeof setTimeout> | undefined;
  let syncDue = Infinity, recheck = 5000, replicaRunning = false, shuttingDown = false;
  function queueReplicaSync(delay: number) {
    if (shuttingDown || !replica || !windowsClient?.status().configured || Date.now() + delay >= syncDue) return;
    clearTimeout(syncTimer);
    syncDue = Date.now() + delay;
    syncTimer = setTimeout(() => {
      syncDue = Infinity;
      if (shuttingDown || !windowsClient.status().configured) return;
      if (replicaRunning || linkChanging) { queueReplicaSync(1000); return; }
      replicaRunning = true;
      void mirror!.whenFree('write').then(() => replica!.sync()).then(() => {
        // Changes waiting for review do not slow the usual sync of the others.
        const phase = replica!.status().phase;
        recheck = phase === 'connected' || phase === 'conflict' ? 5000 : Math.min(60_000, recheck * 2);
      }).catch(() => {
        recheck = Math.min(60_000, recheck * 2);
      }).finally(() => {
        replicaRunning = false;
        queueReplicaSync((replica!.resting() ? REST_MS : recheck) + Math.floor(Math.random() * 500));
      });
    }, delay);
    syncTimer.unref();
  }
  const askTimer = replica && windowsClient ? setInterval(() => {
    if (shuttingDown || replicaRunning || linkChanging || !windowsClient.status().configured) return;
    replicaRunning = true;
    void mirror!.whenFree('write').then(() => replica.answer()).catch(() => {}).finally(() => { replicaRunning = false; });
  }, 5000) : undefined;
  askTimer?.unref();
  const local = await listen(handle, () => { trace('database:begin'); mirror?.close(); independent?.close(); trace('database:end'); }, async () => {
    trace('transport:stopped');
    replicaHost?.cancel();
    // Each part reports when it is done, so a quit that stalls names the part it waited for.
    const results = await Promise.allSettled([
      care.close(standalone()).finally(() => { trace('backup:end'); }),
      aiFolder.close().finally(() => { trace('ai-folder:end'); }),
      publications.close().finally(() => { trace('publications:end'); }),
      replica?.close(true).finally(() => { trace('replica:end'); }),
      (async () => { trace('github:begin'); await options.github?.close(); trace('github:end'); })(),
    ]);
    trace('handlers:draining');
    if (results.some(result => result.status === 'rejected')) throw new Error('OWNED_REQUEST_SHUTDOWN_FAILED');
  }, options.ports);
  await access?.start(openSharing);
  queueReplicaSync(0);
  let closing: Promise<void> | undefined;
  return { origin: local.origin, close() {
    return closing ??= (async () => {
      trace('transport:begin');
      shuttingDown = true;
      stopReminders();
      clearTimeout(syncTimer);
      clearInterval(askTimer);
      windowsClient?.stop();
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


function requestFields(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}
