import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';

// What stays the same when the app gets another name. It marks the app's folder on a Mac.
export const APP_ID = 'dev.focusflow.desktop';
const MARK = '.app-id';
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
// The folder that holds everything of the app: every profile with its data and backups, and the notes for AI
// apps. On a Mac it is Documents/tools data/<the name of the app>. After the app got a new name, the folder of
// the earlier name is found by its mark and used where it is, so nothing is lost or moved.
export function productRoot(fallback?: string, home = homedir(), platform: NodeJS.Platform = process.platform, name = productName()): string {
  // Windows keeps the folder of the first name, FocusFlow, so a new name never moves the data.
  if (platform !== 'darwin') return join(localDataDirectory(fallback), 'FocusFlow');
  const tools = join(home, 'Documents', 'tools data'), named = join(tools, name);
  const marked = (folder: string) => {
    try { return readFileSync(join(folder, MARK), 'utf8').trim() === APP_ID; }
    catch { return false; }
  };
  if (marked(named)) return named;
  let folders: string[] = [];
  try {
    folders = readdirSync(tools, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => join(tools, entry.name)).filter(marked);
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
  }
  if (folders.length > 1) throw new Error('More than one NorthStar data folder was found. Keep both until the active folder is verified.');
  return folders[0] ?? named;
}
// Makes the Mac folder on the first start and marks it. What an earlier version kept in Application Support is
// copied there once; the old folder stays as it was.
export function prepareRoot(root: string, home = homedir(), platform: NodeJS.Platform = process.platform): void {
  if (platform !== 'darwin') return;
  const earlier = join(home, 'Library', 'Application Support', 'FocusFlow');
  const present = existsSync(root);
  const empty = present && readdirSync(root).every(name => name === MARK && readFileSync(join(root, MARK), 'utf8').trim() === APP_ID);
  if ((!present || empty) && existsSync(earlier)) {
    mkdirSync(dirname(root), { recursive: true });
    const stage = mkdtempSync(join(dirname(root), '.focusflow-migration-'));
    const stagedRoot = join(stage, 'data');
    cpSync(earlier, stagedRoot, { recursive: true, errorOnExist: true, force: false });
    writeFileSync(join(stagedRoot, MARK), APP_ID + '\n');
    const prior = join(stage, 'empty');
    if (empty) renameSync(root, prior);
    try { renameSync(stagedRoot, root); }
    catch (error) {
      if (empty) renameSync(prior, root);
      throw error;
    }
    if (empty) {
      if (existsSync(join(prior, MARK))) unlinkSync(join(prior, MARK));
      rmdirSync(prior);
    }
    rmdirSync(stage);
  }
  mkdirSync(root, { recursive: true });
  if (!existsSync(join(root, MARK))) writeFileSync(join(root, MARK), APP_ID + '\n');
}

export interface LaunchProfile {
  directory: string;
  workspaceLabel: string | null;
}

// The desktop, browser development server and CLI installer must agree on the product data root.
export function localDataDirectory(fallback?: string): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  if (process.platform === 'win32') return process.env.LOCALAPPDATA ?? fallback ?? join(homedir(), 'AppData', 'Local');
  return fallback ?? join(homedir(), '.local', 'share');
}

export function selectProfile(options: {
  packaged: boolean;
  args: readonly string[];
  localDataDirectory: string;
  // The folder of the app. Without it, a FocusFlow folder in localDataDirectory.
  root?: string;
  checkoutDirectory: string;
  schemaVersion: number;
  testProfile?: string | undefined;
}): LaunchProfile {
  const root = options.root ?? join(options.localDataDirectory, 'FocusFlow');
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
  if (options.packaged || personal) return { directory: join(root, 'desktop'), workspaceLabel: null };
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
  const path = process.platform === 'win32' ? directory.toLowerCase() : directory;
  const first = 20_000 + parseInt(createHash('sha256').update(path).digest('hex').slice(0, 8), 16) % 20_000;
  return [0, 1, 2, 3, 4].map(step => first + step);
}

// Notes for AI apps stay outside every profile, so an app that opens one is not a step away from the data. On a
// Mac they stay inside the folder of the app, beside the profiles; elsewhere beside that folder.
export function notesDirectory(root: string, profileDirectory: string, disposable: boolean, platform: NodeJS.Platform = process.platform): string {
  if (disposable) return join(profileDirectory, 'notes');
  const name = createHash('sha256').update(platform === 'win32' ? profileDirectory.toLowerCase() : profileDirectory).digest('hex').slice(0, 8);
  return platform === 'darwin' ? join(root, 'ai-notes', name) : join(dirname(root), 'FocusFlow-notes', name);
}
