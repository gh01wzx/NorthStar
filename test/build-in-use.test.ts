import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInUse } from '../scripts/build-in-use.ts';

test('a build mark counts only while the program that wrote it still runs under that number', async t => {
  const project = await mkdtemp(join(tmpdir(), 'focusflow-build-mark-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  const folder = join(project, 'dist', 'in-use');
  await mkdir(folder, { recursive: true });
  const mark = (pid: number, program: string) => writeFile(join(folder, String(pid)), program);
  assert.equal(await buildInUse(project), null);

  // This test process stands in for a running app.
  await mark(process.pid, process.execPath);
  assert.equal(await buildInUse(project), folder);
  // A mark of an earlier version names no program and counts while its number runs.
  await mark(process.pid, '');
  assert.equal(await buildInUse(project), folder);
  // The number now belongs to another program: the app that wrote the mark was stopped.
  await mark(process.pid, process.platform === 'win32' ? 'C:\\Elsewhere\\electron.exe' : '/elsewhere/Electron');
  assert.equal(await buildInUse(project), null);
  assert.equal(existsSync(join(folder, String(process.pid))), false);

  // A process that has ended leaves its mark behind.
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore', windowsHide: true });
  const ended = child.pid!;
  await new Promise(resolve => child.once('exit', resolve));
  await mark(ended, process.execPath);
  assert.equal(await buildInUse(project), null);
  assert.equal(existsSync(join(folder, String(ended))), false);
});
