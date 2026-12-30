import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { announceLocalName } from '../src/workspace/local-name.ts';

// Stands in for the tool of macOS: it writes down its process and what it was asked for, and then waits.
async function standIn(context: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'focusflow-local-name-')), tool = join(folder, 'tool'), log = join(folder, 'log');
  await writeFile(tool, `#!/bin/sh\necho "$$ $*" >> '${log}'\nexec /bin/sleep 60\n`);
  await chmod(tool, 0o755);
  context.after(() => rm(folder, { recursive: true, force: true }));
  const started = async () => (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean);
  return { tool, started, pid: async (index: number) => Number((await started())[index]!.split(' ')[0]) };
}
const runs = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let turn = 0; turn < 200; turn++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(what);
}
const options = { skip: process.platform !== 'darwin' && 'Only a Mac shares its workspace.' };

test('the local name is announced again after its tool ended, and stops with sharing', options, async context => {
  const { tool, started, pid } = await standIn(context);
  const reports: boolean[] = [];
  const stop = announceLocalName('focusflow-test.local', '192.168.1.2', 42871, working => { reports.push(working); }, { tool, pause: 100 });
  context.after(stop);
  await until(async () => (await started()).length === 1, 'The tool did not start.');
  assert.match((await started())[0]!, / -P focusflow-test _focusflow\._tcp local 42871 focusflow-test\.local 192\.168\.1\.2$/);
  await until(() => reports.at(-1) === true, 'A working tool was not reported.');

  process.kill(await pid(0));
  await until(() => reports.at(-1) === false, 'The end of the tool was not reported.');
  await until(async () => (await started()).length === 2, 'The tool was not started again.');
  await until(() => reports.at(-1) === true, 'The tool works again, but that was not reported.');

  const last = await pid(1);
  assert.equal(runs(last), true);
  stop();
  await until(() => !runs(last), 'The tool went on after sharing stopped.');
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal((await started()).length, 2);
  assert.equal(reports.at(-1), true);
});

test('the tool ends with NorthStar when NorthStar is ended by force', options, async context => {
  const { tool, started, pid } = await standIn(context);
  const module = new URL('../src/workspace/local-name.ts', import.meta.url).href;
  const app = spawn(process.execPath, ['--input-type=module', '-e', `import { announceLocalName } from ${JSON.stringify(module)};
    announceLocalName('focusflow-test.local', '192.168.1.2', 42871, () => {}, { tool: ${JSON.stringify(tool)} }); setInterval(() => {}, 1000);`], { stdio: 'ignore' });
  context.after(() => { app.kill('SIGKILL'); });
  await until(async () => (await started()).length === 1, 'The tool did not start.');
  const running = await pid(0);
  assert.equal(runs(running), true);
  app.kill('SIGKILL');
  await until(() => !runs(running), 'The tool went on alone.');
});
