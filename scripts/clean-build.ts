import { rm } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildInUse } from './build-in-use.ts';

const project = resolve(fileURLToPath(new URL('..', import.meta.url)));
const output = resolve(project, 'dist');
const cwd = resolve(process.cwd());
const inProject = process.platform === 'win32' ? project.toLowerCase() === cwd.toLowerCase() : project === cwd;
if (!inProject || dirname(output) !== project || basename(output) !== 'dist') {
  throw new Error('Refusing to clean outside the project build directory.');
}
const running = await buildInUse(project);
if (running) {
  throw new Error(`FocusFlow is running from this build. Quit it, then build again. If it is not open, delete ${running}.`);
}
await rm(output, { recursive: true, force: true });
