import { createWindowsClient } from '../workspace/windows-client.ts';
import { windowsLinkStorage } from './windows-link-storage.ts';
import { deviceSharingConfigured } from '../workspace/device-access.ts';
import { app, BrowserWindow, clipboard, dialog, Menu, nativeImage, safeStorage, screen, ShareMenu, shell } from 'electron';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import { startWorkspaceServer } from '../workspace/server.ts';
import type { LocalServer } from '../http/local-server.ts';
import { MigrationError, NewerDatabaseError } from '../database/migrate.ts';
import { SCHEMA_VERSION } from '../database/schema.ts';
import { APP_ID, browserDirectory, DataMoveError, documentsDirectory, localDataDirectory, notesDirectory, prepareRoot, productName, productRoot, profilePorts, selectProfile,
  separateBrowserData } from '../runtime/profile.ts';
import { DataLocationError, dataLocationReady, readDataLocation, saveDataLocation } from '../runtime/location.ts';
import { applyPendingImport } from '../database/data-file.ts';
import { UnreadableDataError, unreadableText } from '../database/unreadable-data.ts';
import type { CredentialCrypto } from '../github/vault.ts';
import { createGitHubVault } from '../github/vault.ts';
import { createGitHubService } from '../github/service.ts';
import { isGitHubIssueUrl, isGitHubPullUrl } from '../shared/github.ts';
import { awaitInterfaceReady, StartupFailure } from '../runtime/startup.ts';
import { RUNTIME_MARKER } from '../runtime/diagnostic.ts';
import { loginAgentOn, repairLoginAgent, setLoginAgent } from '../runtime/login-agent.ts';
import { commandParts, loginTargetGone, readWindowsLoginEntry } from '../runtime/login-item.ts';
import { createErrorLog } from '../runtime/error-log.ts';
import { keepInTray } from './tray.ts';
import { keepPlace } from './window-place.ts';
import { readPlace, SMALLEST_SIZE, windowBounds } from '../runtime/window-place.ts';
import { translate } from '../shared/translate.ts';

let window: BrowserWindow | null = null;
const isDark = (color: string) => [1, 3, 5].every(at => parseInt(color.slice(at, at + 2), 16) < 128);
let service: LocalServer | undefined;
let tray: ReturnType<typeof keepInTray> | undefined;
let place: ReturnType<typeof keepPlace> | undefined;

// Native dialogs use the interface language chosen in Settings, read from the service when it runs.
// Before that, they follow the system language.
let dialogLanguage: string | undefined;
function say(source: string, ...values: (string | number)[]): string {
  const language = dialogLanguage ?? (app.getPreferredSystemLanguages()[0]?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en');
  return translate(language, source, ...values);
}
async function learnDialogLanguage(origin: string): Promise<void> {
  try {
    const settings = await (await fetch(origin + '/api/interface', { signal: AbortSignal.timeout(2000) })).json() as { language?: unknown };
    if (settings.language === 'zh-CN' || settings.language === 'en') dialogLanguage = settings.language;
  } catch { /* Keep the language known so far. */ }
}

// Inside, the app keeps the name it had when it was FocusFlow. A Mac keeps the key of the saved Windows link
// in the keychain under that name, so a new name would lose the link. People see productName() instead.
const STORAGE_NAME = 'FocusFlow';
app.setName(STORAGE_NAME);
// The height of the title bar the page draws on Windows. On a Mac the system decides.
const TITLE_BAR_HEIGHT = 36;
// Quitting takes well under a second: the service finishes accepted work, backs up if asked to, and closes the
// data. The window and the tray icon are gone by then, so a quit that hangs would leave a hidden NorthStar behind.
// After this long the app records the steps it reached in logs/errors.log and ends anyway.
const QUIT_LIMIT_MS = 20_000;
// The installed app shares this ID with its shortcuts, which carry its icon. A source run keeps the ID Windows
// gives electron.exe, so the taskbar shows the window icon instead of the icon of Electron.
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(APP_ID);
if (process.argv.includes('--runtime-diagnostic')) {
  void app.whenReady().then(() => { console.log(RUNTIME_MARKER); app.exit(0); }, () => app.exit(1));
} else {
  void startDesktop();
}

async function startDesktop(): Promise<void> {
  let preparingProfile = true;
  try {
    const local = localDataDirectory(app.getPath('appData')), root = productRoot(documentsDirectory(app.getPath('documents')));
    const testProfile = process.env.FOCUSFLOW_TEST_PROFILE;
    // A test profile never touches the folder of the app.
    if (!testProfile) prepareRoot(root, local);
    const profile = selectProfile({ packaged: app.isPackaged, args: process.argv, root,
      checkoutDirectory: app.getAppPath(), schemaVersion: SCHEMA_VERSION, testProfile });
    const profileDirectory = profile.directory;
    mkdirSync(profileDirectory, { recursive: true });
    const browser = browserDirectory(local, root, profileDirectory, !!testProfile);
    separateBrowserData(profileDirectory, browser);
    app.setPath('userData', browser);

    let closing = false;
    let interfaceReady = false;
    const errorLog = createErrorLog(join(profileDirectory, 'logs'));
    const shutdownSteps: string[] = [];
    const traceShutdown = (stage: string) => {
      shutdownSteps.push(stage);
      if (process.env.FOCUSFLOW_SHUTDOWN_TRACE === '1') console.log('FOCUSFLOW_SHUTDOWN:' + stage);
    };
    // Records why a quit failed, then ends the app.
    const endAfter = (error: unknown) => { void errorLog('Quit', error).finally(() => { app.exit(1); }); };
    let unmarkBuild = () => {};

    if (!app.requestSingleInstanceLock()) {
      app.quit();
    } else {
      preparingProfile = false;
      // A source run marks its build as in use, so a rebuild from this checkout does not delete the
      // files it still reads (scripts/build-in-use.ts). The mark names the program, because Windows later gives
      // the same process number to other programs. The mark goes when the app quits.
      if (!app.isPackaged) {
        const mark = join(app.getAppPath(), 'dist', 'in-use', String(process.pid));
        try {
          mkdirSync(dirname(mark), { recursive: true });
          writeFileSync(mark, process.execPath);
          unmarkBuild = () => { try { rmSync(mark, { force: true }); } catch { /* Checked again at the next build. */ } };
          process.on('exit', unmarkBuild);
        } catch { /* A read-only checkout runs without the mark. */ }
      }
      app.on('second-instance', () => {
        if (interfaceReady) place?.show();
      });

      app.on('before-quit', event => {
        if (closing || !service) return;
        event.preventDefault();
        closing = true;
        traceShutdown('desktop:begin');
        // Release renderer connections before awaiting the local HTTP service.
        tray?.destroy();
        place?.save();
        window?.destroy();
        const limit = setTimeout(() => {
          endAfter(new Error(`Quit did not finish within ${QUIT_LIMIT_MS / 1000} seconds. Steps reached: ${shutdownSteps.join(', ')}.`));
        }, QUIT_LIMIT_MS);
        void service.close().then(() => { clearTimeout(limit); traceShutdown('desktop:complete'); app.quit(); },
          (error: unknown) => { clearTimeout(limit); traceShutdown('desktop:failed'); endAfter(error); });
      });
      app.on('window-all-closed', () => { if (!closing) app.quit(); });

      await app.whenReady();
      if (process.platform === 'darwin') {
        // The standard Mac menus, without the Help menu of Electron, whose links lead to its website. The app menu
        // is spelled out so it shows the product name, not the name the app keeps inside.
        const name = productName();
        app.setAboutPanelOptions({ applicationName: name });
        Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: name, submenu: [{ role: 'about', label: 'About ' + name }, { type: 'separator' },
          { role: 'services' }, { type: 'separator' }, { role: 'hide', label: 'Hide ' + name }, { role: 'hideOthers' }, { role: 'unhide' },
          { type: 'separator' }, { role: 'quit', label: 'Quit ' + name }] }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }]));
        // A source run is Electron itself, so the Dock would show the icon of Electron.
        if (!app.isPackaged) {
          const icon = nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png'));
          if (!icon.isEmpty()) app.dock?.setIcon(icon);
        }
      }
      // The everyday profile may keep its data in a folder chosen in Settings.
      const personal = !profile.workspaceLabel && !process.env.FOCUSFLOW_TEST_PROFILE;
      const defaultData = join(profileDirectory, 'data');
      let dataDirectory = defaultData;
      let everyday = personal;
      const linkWindows = process.platform === 'win32' && !process.env.FOCUSFLOW_TEST_PROFILE
        && (personal || !!profile.workspaceLabel?.startsWith('Review '));
      const windowsClient = linkWindows ? await createWindowsClient(windowsLinkStorage(profileDirectory)) : undefined;
      const usingWindowsCopy = windowsClient?.status().configured || windowsClient?.status().disconnected;
      const chosen = personal && !usingWindowsCopy ? readDataLocation(profileDirectory) : null;
      if (chosen && dataLocationReady(chosen)) dataDirectory = chosen;
      else if (chosen) {
        const answer = dialog.showMessageBoxSync({ type: 'warning', title: 'NorthStar', buttons: [say('Quit'), say('Open the default folder for now')],
          defaultId: 0, cancelId: 0, message: say('Your data folder cannot be reached.'),
          detail: say('NorthStar keeps your data in {0}, but its database is not there now. Reconnect the drive and open NorthStar again to resume using it.\n\nThe default folder ({1}) may have older data. If you open it for now, device sharing is paused and edits stay in that folder.', chosen, defaultData) });
        if (answer === 0) { app.exit(0); return; }
        everyday = false;
      }
      // A data file imported in Settings takes the data's place now, before anything opens it.
      if (everyday && !usingWindowsCopy) applyPendingImport(dataDirectory);
      const sharing = process.platform === 'darwin' && (everyday || !!profile.workspaceLabel?.startsWith('Review ')
        && process.env.FOCUSFLOW_REVIEW_SHARE === '1' && !process.env.FOCUSFLOW_TEST_PROFILE);
      if (sharing && deviceSharingConfigured(profileDirectory) && !dataLocationReady(dataDirectory)) {
        dialog.showErrorBox('NorthStar', say('The shared database is missing. Reconnect or restore the saved data before opening NorthStar.'));
        app.exit(1);
        return;
      }
      const pickFolder = async (title: string) => {
        if (service) await learnDialogLanguage(service.origin);
        const options = { title: say(title), properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[] };
        const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
        return result.canceled ? null : result.filePaths[0] ?? null;
      };
      const dataFiles = () => [{ name: say('NorthStar data'), extensions: ['focusflow', 'db'] }];
      let confirmReady!: () => void;
      const ready = new Promise<void>(resolve => { confirmReady = resolve; });
      const loginArgs = app.isPackaged ? ['--background'] : [app.getAppPath(), '--personal', '--background'];
      // Starting at login opens the everyday profile quietly in the tray or the menu bar. A Mac uses a
      // launch agent, because its login items cannot pass these arguments to a source run.
      // On Windows the entry always has the app ID as its name, as in earlier versions. A source run no longer
      // sets that ID, and Electron would otherwise name the entry after the ID of electron.exe.
      const canStartAtLogin = !profile.workspaceLabel && !process.env.FOCUSFLOW_TEST_PROFILE;
      const windowsLogin = { get: () => app.getLoginItemSettings({ path: process.execPath, args: loginArgs }).launchItems.some(item => item.name === APP_ID
          && item.enabled && item.path.toLowerCase() === process.execPath.toLowerCase() && item.args.join('\n') === loginArgs.join('\n')),
        set: (on: boolean, enabled = true) => app.setLoginItemSettings({ openAtLogin: on, enabled, name: APP_ID, path: process.execPath, args: loginArgs }) };
      const loginItem = !canStartAtLogin ? undefined : process.platform === 'win32' ? { get: windowsLogin.get, set: (on: boolean) => { windowsLogin.set(on); } }
        : process.platform === 'darwin' ? { get: () => loginAgentOn([process.execPath, ...loginArgs]), set: (on: boolean) => { setLoginAgent(on, [process.execPath, ...loginArgs]); } }
        : undefined;
      // An entry left by a copy of NorthStar that was moved or renamed starts nothing at sign-in. This copy takes
      // it over, keeping it on or off in Task Manager as it was. An entry that still starts another copy stays.
      const repairLogin = async () => {
        if (!canStartAtLogin) return;
        if (process.platform === 'darwin') { repairLoginAgent([process.execPath, ...loginArgs]); return; }
        if (process.platform !== 'win32' || windowsLogin.get()) return;
        const saved = await readWindowsLoginEntry(APP_ID);
        if (saved && loginTargetGone(commandParts(saved.command), existsSync, win32.isAbsolute)) windowsLogin.set(true, saved.enabled);
      };
      const crypto: CredentialCrypto = {
        available: async () => (process.platform === 'win32' || process.platform === 'darwin') && await safeStorage.isAsyncEncryptionAvailable(),
        encrypt: value => safeStorage.encryptStringAsync(value),
        decrypt: async value => (await safeStorage.decryptStringAsync(value)).result,
      };
      const github = createGitHubService(createGitHubVault(join(profileDirectory, 'github'), crypto));
      // The protected key files and the Codex sign-in folder of earlier versions, by name and nothing else.
      const savedKeys = () => {
        const keys = join(profileDirectory, 'ai');
        const files = existsSync(keys) ? readdirSync(keys).filter(name => /^(?:deepseek|compatible|openai|claude|deepseek-api)\.bin$/.test(name)).map(name => join(keys, name)) : [];
        return [...files, join(profileDirectory, 'codex-profile')].filter(path => existsSync(path));
      };
      const restartDesktop = () => { app.relaunch({ args: app.isPackaged ? process.argv.slice(1) : [app.getAppPath(), ...process.argv.slice(2)] }); app.quit(); };
      const activeWindows = everyday || profile.workspaceLabel?.startsWith('Review ') ? windowsClient : undefined;
      const workspaceLabel = personal && !everyday ? 'Temporary default folder' : profile.workspaceLabel;
      service = await startWorkspaceServer({ restartDesktop, dataDirectory, profileDirectory, ports: profilePorts(profileDirectory), workspaceLabel,
        github, ...(activeWindows ? { windowsClient: activeWindows } : {}), ...(sharing ? { deviceSharing: {},
          shareApple: item => { if (window) new ShareMenu(item).popup({ window }); } } : {}),
        notesDirectory: notesDirectory(root, profileDirectory, !!testProfile), onShutdown: traceShutdown, onInterfaceReady: confirmReady, appVersion: app.getVersion(),
        desktop: {
          chooseFolder: () => pickFolder('NorthStar backups'),
          async saveFile(name: string) {
            if (service) await learnDialogLanguage(service.origin);
            const options = { title: say('Export NorthStar data'), defaultPath: join(app.getPath('documents'), name), filters: dataFiles() };
            const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
            return result.canceled ? null : result.filePath ?? null;
          },
          async openFile() {
            if (service) await learnDialogLanguage(service.origin);
            const options = { title: say('Import NorthStar data'), properties: ['openFile'] as 'openFile'[], filters: dataFiles() };
            const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
            return result.canceled ? null : result.filePaths[0] ?? null;
          },
          ...(everyday ? { dataLocation: {
            defaultDirectory: defaultData,
            choose: () => pickFolder('NorthStar data'),
            save: (directory: string | null) => saveDataLocation(profileDirectory, directory),
            // Quitting closes the service and database first; the new instance opens the saved folder.
            restart: restartDesktop,
          } } : {}),
          reveal: path => shell.showItemInFolder(path),
          // Only the two AI apps' own links, and only when an app on this computer opens them.
          async openLink(url) {
            if (!/^(?:claude:\/\/code\/new\?|claude:\/\/claude\.ai\/new(?:\?q=|$)|codex:\/\/threads\/new\?)/.test(url) || !app.getApplicationNameForProtocol(url)) return false;
            try { await shell.openExternal(url); return true; } catch { return false; }
          },
          copy: text => clipboard.writeText(text),
          paste: () => clipboard.readText(),
          chooseProjectFolder: () => pickFolder('Project folder'),
          // Versions up to 1.1 could save API keys and a Codex sign-in. They are not used any more.
          savedKeys: {
            exist: () => savedKeys().length > 0,
            remove: () => { for (const path of savedKeys()) rmSync(path, { recursive: true, force: true }); },
          },
          notify: (title, body) => tray?.notify(title, body) ?? false,
          ...(loginItem ? { loginItem } : {}),
        } });
      const origin = service.origin;
      // Kept with the browser data, which stays on this computer: another one has other screens.
      const placeFile = join(browser, 'window.json'), savedPlace = readPlace(placeFile);
      const areas = () => { const main = screen.getPrimaryDisplay(); return [main, ...screen.getAllDisplays().filter(other => other.id !== main.id)].map(display => display.workArea); };
      const bounds = windowBounds(savedPlace, areas());
      window = new BrowserWindow({
        ...bounds,
        minWidth: SMALLEST_SIZE.width,
        minHeight: SMALLEST_SIZE.height,
        show: false,
        backgroundColor: '#eef0f7',
        // The page runs up to the top edge, where it draws its own title bar. The window buttons stay
        // the system's: over the top right on Windows, top left on a Mac.
        titleBarStyle: 'hidden',
        titleBarOverlay: process.platform === 'darwin' ? true : { color: '#00000000', symbolColor: '#3a3a3c', height: TITLE_BAR_HEIGHT },
        title: workspaceLabel ? `NorthStar - ${workspaceLabel} - Separate workspace` : 'NorthStar',
        // A source run on Windows is Electron itself, so it shows this icon in the taskbar and the window
        // switcher. Windows icons are at most 256 pixels.
        ...(process.platform === 'win32' && !app.isPackaged ? { icon: nativeImage.createFromPath(join(app.getAppPath(), 'build', 'icon.png'))
          .resize({ width: 256, height: 256, quality: 'best' }) } : {}),
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          webSecurity: true,
        },
      });
      if (process.platform !== 'darwin') window.removeMenu();
      place = keepPlace(window, placeFile, bounds, savedPlace?.maximized ?? false, areas);
      const show = place.show;
      window.webContents.setWindowOpenHandler(({ url }) => {
        if (isGitHubIssueUrl(url) || isGitHubPullUrl(url) ||
            ['https://github.com/login/device', 'https://github.com/settings/apps', 'https://github.com/settings/personal-access-tokens/new'].includes(url)) {
          void shell.openExternal(url).catch(() => {});
        }
        return { action: 'deny' };
      });
      window.webContents.on('will-navigate', (event, url) => {
        if (url !== origin + '/') event.preventDefault();
      });
      window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      window.webContents.session.setPermissionCheckHandler(() => false);
      window.webContents.session.on('will-download', event => event.preventDefault());
      window.on('closed', () => { window = null; });
      // The page may be light or dark, by its own setting or the system's. The window follows its color, so the
      // window buttons stay readable and resizing shows no strip of the other theme.
      window.webContents.on('did-change-theme-color', (_event, color) => {
        if (!window || !color) return;
        window.setBackgroundColor(color);
        if (process.platform === 'win32') window.setTitleBarOverlay({ color: '#00000000', symbolColor: isDark(color) ? '#f5f5f7' : '#3a3a3c', height: TITLE_BAR_HEIGHT });
      });
      // A page process ended by the system or another app leaves a blank window, and Electron does not
      // load it again. Reload it, three times a minute at most, so a page that keeps failing stops.
      let reloads: number[] = [];
      window.webContents.on('render-process-gone', (_event, details) => {
        if (!interfaceReady || closing || details.reason === 'clean-exit' || !window || window.isDestroyed()) return;
        const now = Date.now();
        reloads = reloads.filter(at => now - at < 60_000);
        if (reloads.length >= 3) return;
        reloads.push(now);
        if (reloads.length === 3) {
          void learnDialogLanguage(origin).then(() => dialog.showErrorBox('NorthStar',
            say('The NorthStar window keeps closing. Quit NorthStar from its menu and open it again. Your saved data stays in its folder.')));
          return;
        }
        void window.loadURL(origin).catch(() => {});
      });
      // Signing out or shutting down Windows quits instead of hiding to the tray. Windows may end the app before
      // the quit finishes, so the build mark goes first.
      window.on('session-end', () => { unmarkBuild(); app.quit(); });
      // Automated previews close normally, so stopping a preview never leaves a hidden app.
      if (process.env.FOCUSFLOW_PREVIEW_READY !== '1') {
        tray = keepInTray(window, { origin, title: workspaceLabel ? `NorthStar - ${workspaceLabel}` : 'NorthStar',
          show, onQuit: () => app.quit() });
      }
      // Clicking the Dock icon on a Mac brings the hidden window back.
      app.on('activate', show);
      await awaitInterfaceReady(() => window!.loadURL(origin), ready);
      interfaceReady = true;
      // A start at login stays in the tray until the icon is clicked.
      if (!process.argv.includes('--background')) show();
      void repairLogin().catch((error: unknown) => errorLog('Start at login', error));
      if (profile.workspaceLabel && process.env.FOCUSFLOW_PREVIEW_READY === '1') console.log('NorthStar review window ready');
    }
  } catch (error: unknown) {
    const [source, ...values]: [string, ...string[]] = error instanceof DataMoveError && error.twice
      ? ['NorthStar found its data in more than one folder: {0}. It changed nothing. Quit any older NorthStar, move the folder you do not use out of the way, and start again.', error.folders.join(', ')]
      : error instanceof DataMoveError
      ? ['NorthStar could not move its data from {0} to {1}. Nothing was removed. Quit every other NorthStar, then start it again.', error.folders[0] ?? '', error.folders[1] ?? '']
      : preparingProfile
      ? ['NorthStar could not prepare its data profile. Check the review name, conflicting launch settings and write access. Keep existing data; do not reset or delete the profile.']
      : error instanceof NewerDatabaseError
      ? ['This data belongs to a newer app version. Open that version, or restore a verified backup to a separate location before using an older version.']
      : error instanceof MigrationError
      ? ['The database upgrade failed and was rolled back. Keep the data directory and its backups. Use a compatible previous version or follow the recovery guide.']
      : error instanceof UnreadableDataError
      ? unreadableText(error)
      : error instanceof DataLocationError
      ? ['NorthStar stopped because it could not read its saved data location in {0}. Keep this file and both data folders. Restore the saved location before opening NorthStar again.', error.path]
      : error instanceof StartupFailure && error.code === 'WINDOW_LOAD_FAILED'
      ? ['The desktop window could not load the local interface. Keep your data and report this build. Run the single-attempt desktop diagnostic before another launch.']
      : error instanceof StartupFailure
      ? ['The interface did not confirm usable task data within 15 seconds. A blank window is not a successful start. Keep your data and report this build; do not repeatedly relaunch unchanged.']
      : ['NorthStar could not open your local data. Keep the data directory and backups, check available disk space, and try again.'];
    // Test runs read the English text.
    if (process.env.FOCUSFLOW_TEST_PROFILE) console.error(translate('en', source, ...values));
    else dialog.showErrorBox(say('NorthStar could not start'), say(source, ...values));
    window?.destroy();
    await service?.close().catch(() => {});
    app.exit(1);
  }
}
