import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, rmdirSync, unlinkSync,
  writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';

// What stays the same when the app gets another name. It marks the app's folder.
export const APP_ID = 'dev.focusflow.desktop';
const MARK = '.app-id';
// A profile that moved keeps the path it had before, so its ports, and with them what the page kept, and its
// notes for AI apps stay the same.
const MOVED_FROM = '.moved-from';
// The name of the app, as package.json says. A new name needs no change in the code.
export function productName(): string {
  for (const up of ['../../package.json', '../../../package.json']) {
    try {
      const value: unknown = JSON.parse(readFileSync(new URL(up, import.meta.url), 'utf8'));
      const name = value && typeof value === 'object' ? (value as Record<string, unknown>).productName : undefined;
      if (typeof name === 'string' && /^[^/\\:*?"<>|]{1,60}$/.test(name.trim())) return name.trim();
    } catch { /* Not at this depth. */ }
  }
  return 'NorthStar';
}

// The Documents folder. On Windows it is the one Windows reports, also after the owner moved it: the desktop
// passes what Electron reads, other callers ask the registry. FOCUSFLOW_DOCUMENTS stands in for it in tests and
// smoke runs, so they never reach the owner's data.
export function documentsDirectory(reported?: string, env: NodeJS.ProcessEnv = process.env, home = homedir(),
  platform: NodeJS.Platform = process.platform): string {
  if (env.FOCUSFLOW_DOCUMENTS) return resolve(env.FOCUSFLOW_DOCUMENTS);
  if (platform === 'win32') return reported ?? registryDocuments(env) ?? join(home, 'Documents');
  return join(home, 'Documents');
}

function registryDocuments(env: NodeJS.ProcessEnv): string | undefined {
  try {
    const output = execFileSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders', '/v', 'Personal'],
      { encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    const value = /Personal\s+REG_(?:EXPAND_)?SZ\s+(.+)/.exec(output)?.[1]?.trim()
      .replace(/%([^%]+)%/g, (whole, name: string) => env[name] ?? whole);
    return value && isAbsolute(value) && !value.includes('%') ? value : undefined;
  } catch { return undefined; }
}

// The folder of the app: Documents/tools data/<the name of the app>, on Windows and on a Mac. The everyday data
// sits in it directly, beside the review and development workspaces (workspaces) and the notes for AI apps (ai-notes).
export function productRoot(documents: string, name = productName()): string {
  return join(documents, 'tools data', name);
}

// The data could not move into the folder of the app: it is in more than one folder, or another NorthStar still
// uses it. Nothing was moved or removed.
export class DataMoveError extends Error {
  readonly twice: boolean;
  readonly folders: string[];
  constructor(twice: boolean, folders: string[], cause?: unknown) {
    super(twice ? 'NorthStar found data in more than one folder: ' + folders.join(', ')
      : `NorthStar could not move its data from ${folders[0]} to ${folders[1]}.`, { cause });
    this.twice = twice;
    this.folders = folders;
  }
}

// Makes the folder of the app and marks it. On the first start of this version, what earlier versions kept
// elsewhere moves into it, so both computers keep the data in one place and nothing is left behind:
// - a marked folder of an earlier name beside it, such as Documents/tools data/FocusFlow on a Mac;
// - on Windows, %LOCALAPPDATA%\FocusFlow and the notes beside it, FocusFlow-notes.
// The everyday data then moves up out of the desktop folder it had. What a much older Mac version kept in
// Application Support is copied once, as before, and that folder stays.
export function prepareRoot(root: string, local: string, home = homedir(), platform: NodeJS.Platform = process.platform): void {
  const tools = dirname(root);
  const windows = platform === 'win32' ? join(local, 'FocusFlow') : undefined;
  const aside = windows && windows + MOVING;
  if (aside && existsSync(aside)) {
    // A copy to another drive stopped. Once the copy is in place only the removal is left.
    if (empty(root)) copyInto(aside, root);
    rmSync(aside, { recursive: true });
  }
  const earlier = [...markedFolders(tools).filter(folder => resolve(folder) !== resolve(root)), ...(windows && existsSync(windows) ? [windows] : [])];
  const source = earlier[0];
  if (earlier.length > 1 || source && !empty(root)) throw new DataMoveError(true, [...earlier, ...empty(root) ? [] : [root]]);
  if (source) {
    const everyday = join(source, 'desktop');
    if (running(everyday, platform)) throw new DataMoveError(false, [source, root]);
    if (existsSync(everyday) && !existsSync(join(everyday, MOVED_FROM))) writeFileSync(join(everyday, MOVED_FROM), pathKey(everyday, platform) + '\n');
    clear(root);
    mkdirSync(tools, { recursive: true });
    try { moveFolder(source, root); }
    catch (error) { throw new DataMoveError(false, [source, root], error); }
  } else if (platform === 'darwin' && empty(root)) copyApplicationSupport(root, home, platform);
  mkdirSync(root, { recursive: true });
  if (!existsSync(join(root, MARK))) writeFileSync(join(root, MARK), APP_ID + '\n');
  if (windows) moveInto(join(local, 'FocusFlow-notes'), join(root, 'ai-notes'));
  flatten(root);
}

function copyApplicationSupport(root: string, home: string, platform: NodeJS.Platform) {
  const earlier = join(home, 'Library', 'Application Support', 'FocusFlow');
  if (!existsSync(earlier)) return;
  mkdirSync(dirname(root), { recursive: true });
  const stage = mkdtempSync(join(dirname(root), '.focusflow-migration-'));
  const stagedRoot = join(stage, 'data');
  cpSync(earlier, stagedRoot, { recursive: true, errorOnExist: true, force: false });
  if (existsSync(join(stagedRoot, 'desktop'))) writeFileSync(join(stagedRoot, 'desktop', MOVED_FROM), pathKey(join(earlier, 'desktop'), platform) + '\n');
  writeFileSync(join(stagedRoot, MARK), APP_ID + '\n');
  clear(root);
  renameSync(stagedRoot, root);
  rmdirSync(stage);
}

// The everyday data used to sit in a folder of its own, desktop. It moves up into the folder of the app.
function flatten(root: string) {
  const nested = join(root, 'desktop');
  if (!existsSync(nested)) return;
  const names = readdirSync(nested);
  const both = names.filter(name => existsSync(join(root, name)));
  if (both.length) throw new Error(`NorthStar could not move its data up from ${nested}: ${both.join(', ')} is in both folders.`);
  for (const name of names) renameSync(join(nested, name), join(root, name));
  rmdirSync(nested);
}

// Moves what is in one folder into another, leaving whatever is in both, and removes the first one once it is empty.
function moveInto(from: string, to: string) {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) if (!existsSync(join(to, name))) moveFolder(join(from, name), join(to, name));
  if (!readdirSync(from).length) rmdirSync(from);
}

const MOVING = '.moving';
// Moves a folder or file. To another drive it is first set aside under a new name, which also fails while a
// program uses it, then copied whole and put in place under its new name, and only then removed.
export function moveFolder(from: string, to: string, rename: (from: string, to: string) => void = renameSync): void {
  try { rename(from, to); return; }
  catch (error) { if (!(error instanceof Error) || !('code' in error) || error.code !== 'EXDEV') throw error; }
  rename(from, from + MOVING);
  copyInto(from + MOVING, to);
  rmSync(from + MOVING, { recursive: true });
}

function copyInto(from: string, to: string) {
  const stage = to + '.partial';
  rmSync(stage, { recursive: true, force: true });
  cpSync(from, stage, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
  clear(to);
  renameSync(stage, to);
}

// Whether an earlier NorthStar still runs on this profile. Electron leaves a link to its process on a Mac; on
// Windows the move itself fails then.
function running(profile: string, platform: NodeJS.Platform) {
  if (platform === 'win32') return false;
  let pid: number;
  try { pid = Number(/-(\d+)$/.exec(readlinkSync(join(profile, 'SingletonLock')))?.[1]); }
  catch { return false; }
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error instanceof Error && 'code' in error && error.code === 'EPERM'; }
}

const marked = (folder: string) => {
  try { return readFileSync(join(folder, MARK), 'utf8').trim() === APP_ID; }
  catch { return false; }
};
function markedFolders(tools: string): string[] {
  try {
    return readdirSync(tools, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => join(tools, entry.name)).filter(marked);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}
// A folder that is missing, or holds only the mark of the app.
const empty = (folder: string) => !existsSync(folder)
  || readdirSync(folder).every(name => name === MARK && marked(folder));
// Removes such a folder, so another one can take its name.
function clear(folder: string) {
  if (!existsSync(folder)) return;
  if (!empty(folder)) throw new Error(folder + ' is in use.');
  if (existsSync(join(folder, MARK))) unlinkSync(join(folder, MARK));
  rmdirSync(folder);
}

const pathKey = (directory: string, platform: NodeJS.Platform) => platform === 'win32' ? directory.toLowerCase() : directory;
// What names a profile for its ports and notes: the path it had before it moved, or else its path.
function profileKey(directory: string, platform: NodeJS.Platform) {
  try { return readFileSync(join(directory, MOVED_FROM), 'utf8').trim() || pathKey(directory, platform); }
  catch { return pathKey(directory, platform); }
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex');

// What Electron keeps for its pages: caches, page storage and, on Windows, the key that protects the saved Mac
// and GitHub connections. It stays apart from the data, because caches do not belong in Documents, which may sync.
const BROWSER_FILES = ['Cache', 'Code Cache', 'Cookies', 'Cookies-journal', 'Crashpad', 'DIPS', 'DIPS-journal', 'DIPS-shm', 'DIPS-wal',
  'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Dictionaries', 'Extension State', 'GPUCache', 'GPUPersistentCache', 'GrShaderCache', 'GraphiteDawnCache',
  'IndexedDB', 'Local State', 'Local Storage', 'Network', 'Network Persistent State', 'Preferences', 'Service Worker', 'Session Storage',
  'ShaderCache', 'Shared Dictionary', 'SharedStorage', 'SharedStorage-wal', 'SingletonCookie', 'SingletonLock', 'SingletonSocket',
  'TransportSecurity', 'Trust Tokens', 'Trust Tokens-journal', 'VideoDecodeStats', 'WebStorage', 'blob_storage', 'databases',
  'declarative_performance_observer.db', 'declarative_performance_observer.db-journal', 'lockfile'];

// Where Electron keeps that for a profile: under the local app data, in NorthStar/browser, a folder that keeps
// this name if the app gets another one. A test profile keeps it inside.
export function browserDirectory(local: string, root: string, profileDirectory: string, disposable: boolean): string {
  if (disposable) return join(profileDirectory, 'browser');
  const inside = relative(root, profileDirectory).split(sep).join('/');
  return join(local, 'NorthStar', 'browser', inside ? digest(inside).slice(0, 16) : 'personal');
}

// Earlier versions kept it in the profile. It moves out once, before Electron starts, and appears only when all of it is there.
export function separateBrowserData(profileDirectory: string, browser: string): void {
  if (existsSync(browser)) { removeLeftCache(join(profileDirectory, 'GraphiteDawnCache')); return; }
  const stage = browser + '.partial';
  mkdirSync(stage, { recursive: true });
  for (const name of BROWSER_FILES) {
    const from = join(profileDirectory, name);
    if (lstatSync(from, { throwIfNoEntry: false })) moveFolder(from, join(stage, name));
  }
  renameSync(stage, browser);
}

// The first version that moved the browser data did not know this cache of a Mac and left it in Documents. Electron has
// made a new one since. The old one goes only if it holds nothing but the files of such a cache.
function removeLeftCache(folder: string) {
  try {
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return;
    const files = readdirSync(folder, { withFileTypes: true });
    if (files.every(file => file.isFile() && /^(index|data_[0-3]|f_[0-9a-f]{6})$/.test(file.name))) rmSync(folder, { recursive: true });
  } catch { /* It does no harm there, so it never keeps the app from starting. */ }
}

interface LaunchProfile {
  directory: string;
  workspaceLabel: string | null;
}

// The local app data: where earlier versions kept the data on Windows, and where Electron keeps its browser data.
export function localDataDirectory(fallback?: string): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  if (process.platform === 'win32') return process.env.LOCALAPPDATA ?? fallback ?? join(homedir(), 'AppData', 'Local');
  return fallback ?? join(homedir(), '.local', 'share');
}

export function selectProfile(options: {
  packaged: boolean;
  args: readonly string[];
  // The folder of the app, from productRoot.
  root: string;
  checkoutDirectory: string;
  schemaVersion: number;
  testProfile?: string | undefined;
}): LaunchProfile {
  const { root } = options;
  const reviewIndex = options.args.indexOf('--review');
  const personal = options.args.includes('--personal');
  if (personal && (reviewIndex !== -1 || options.testProfile)) {
    throw new Error('Clear --review and FOCUSFLOW_TEST_PROFILE before opening personal data.');
  }
  if (reviewIndex !== -1) {
    if (options.testProfile) throw new Error('Clear FOCUSFLOW_TEST_PROFILE before opening review data.');
    const name = options.args[reviewIndex + 1] ?? 'local';
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/i.test(name)) {
      throw new Error('Use a review name of up to 48 letters, numbers or hyphens, such as pr-72.');
    }
    return {
      directory: join(root, 'workspaces', 'reviews', name.toLowerCase(), `schema-${options.schemaVersion}`),
      workspaceLabel: `Review ${name.toLowerCase()}`,
    };
  }
  if (options.testProfile) return { directory: resolve(options.testProfile), workspaceLabel: null };
  if (options.packaged || personal) return { directory: root, workspaceLabel: null };
  const checkout = resolve(options.checkoutDirectory);
  const identity = createHash('sha256').update(process.platform === 'win32' ? checkout.toLowerCase() : checkout)
    .digest('hex').slice(0, 16);
  return {
    directory: join(root, 'workspaces', 'development', identity, `schema-${options.schemaVersion}`),
    workspaceLabel: 'Development',
  };
}

// The ports a profile opens on, so its address stays the same over restarts and the interface finds
// what it kept there. They lie between the ports browsers refuse and the usual dynamic range.
export function profilePorts(directory: string): number[] {
  const first = 20_000 + parseInt(digest(profileKey(directory, process.platform)).slice(0, 8), 16) % 20_000;
  return [0, 1, 2, 3, 4].map(step => first + step);
}

// Notes for AI apps stay in a folder of their own, ai-notes, so an app that opens one is not a step away from the data.
export function notesDirectory(root: string, profileDirectory: string, disposable: boolean, platform: NodeJS.Platform = process.platform): string {
  if (disposable) return join(profileDirectory, 'notes');
  return join(root, 'ai-notes', digest(profileKey(profileDirectory, platform)).slice(0, 8));
}
