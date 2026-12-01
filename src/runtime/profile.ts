import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';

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
  checkoutDirectory: string;
  schemaVersion: number;
  testProfile?: string | undefined;
}): LaunchProfile {
  const root = join(options.localDataDirectory, 'FocusFlow');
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

// Notes for AI apps stay outside every profile, so an app that opens one is not a step away from the data.
export function notesDirectory(dataRoot: string, profileDirectory: string, disposable: boolean): string {
  if (disposable) return join(profileDirectory, 'notes');
  const name = createHash('sha256').update(process.platform === 'win32' ? profileDirectory.toLowerCase() : profileDirectory).digest('hex').slice(0, 8);
  return join(dataRoot, 'FocusFlow-notes', name);
}
