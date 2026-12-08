import { execFile } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join, posix, win32 } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// A NorthStar started from this checkout's source writes dist/in-use/<process id> and removes it when
// it quits (see src/desktop/main.ts). The app reads its pages from dist while it runs, so a build
// must not delete dist under it. A mark left by a crash names a process that has ended and is removed.
// Windows gives the number of an ended process to new ones, so the mark also names the program that wrote
// it: a mark whose number now belongs to another program is left over as well. Marks of earlier versions
// are empty and count while their process runs.
export async function buildInUse(project: string): Promise<string | null> {
  const folder = join(project, 'dist', 'in-use');
  for (const name of await readdir(folder).catch(() => [] as string[])) {
    const pid = Number(name);
    if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    const program = (await readFile(join(folder, name), 'utf8').catch(() => '')).trim();
    if (await runs(pid, program)) return folder;
    await rm(join(folder, name), { force: true });
  }
  return null;
}

async function runs(pid: number, program: string): Promise<boolean> {
  try { process.kill(pid, 0); } catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EPERM') return false;
  }
  if (!program) return true;
  const running = await programOf(pid);
  if (running === undefined) return true;
  if (running === null) return false;
  return process.platform === 'win32' ? win32.basename(running).toLowerCase() === win32.basename(program).toLowerCase()
    : posix.basename(running) === posix.basename(program);
}

// The program a process runs, null when no process has this number, or undefined when it cannot be read.
async function programOf(pid: number): Promise<string | null | undefined> {
  const options = { timeout: 10_000, windowsHide: true, maxBuffer: 64 * 1024 };
  try {
    if (process.platform === 'win32') {
      const tasklist = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tasklist.exe');
      const { stdout } = await run(tasklist, ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], options);
      // One quoted line per process. Without a match tasklist prints a note in the system language instead.
      const line = stdout.split(/\r?\n/).find(text => text.startsWith('"'));
      return line ? /^"([^"]*)"/.exec(line)?.[1] ?? undefined : null;
    }
    const { stdout } = await run('/bin/ps', ['-p', String(pid), '-o', 'comm='], options);
    return stdout.trim() || null;
  } catch (error) {
    // ps ends with status 1 when no process has this number.
    if (process.platform !== 'win32' && error && typeof error === 'object' && 'code' in error && error.code === 1) return null;
    return undefined;
  }
}
