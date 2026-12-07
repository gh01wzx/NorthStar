import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

// A NorthStar started from this checkout's source writes dist/in-use/<process id> and removes it when
// it quits (see src/desktop/main.ts). The app reads its pages from dist while it runs, so a build
// must not delete dist under it. A mark left by a crash names a process that has ended and is removed.
export async function buildInUse(project: string): Promise<string | null> {
  const folder = join(project, 'dist', 'in-use');
  for (const name of await readdir(folder).catch(() => [] as string[])) {
    const pid = Number(name);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    try {
      process.kill(pid, 0);
      return folder;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'EPERM') return folder;
      await rm(join(folder, name), { force: true });
    }
  }
  return null;
}
