import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeBuildInfo } from './write-build-info.ts';
import { buildInUse } from './build-in-use.ts';

// The platform launchers call this instead of a full build. A full build type-checks and compiles
// everything again, which costs several seconds on every launch even when nothing changed.
process.chdir(fileURLToPath(new URL('..', import.meta.url)));

// Everything the build reads. npm rewrites node_modules/.package-lock.json whenever it changes the
// installed dependencies.
const inputs = ['src', 'public', 'scripts', 'test', 'build/icon.png', 'build/touch-icon.png', 'package.json', 'package-lock.json', 'tsconfig.json',
  'tsconfig.base.json', 'tsconfig.browser.json', 'tsconfig.desktop.json', 'node_modules/.package-lock.json'];
// A hash of those inputs, saved after a successful build. Each build first removes the whole dist
// directory, so a failed or interrupted build leaves no record and the next launch builds again.
const record = join('dist', 'build-inputs.sha256');

async function hashInputs(): Promise<string> {
  const files: string[] = [];
  for (const input of inputs) {
    const info = await stat(input).catch(() => null);
    if (info?.isFile()) files.push(input);
    else if (info?.isDirectory()) {
      for (const entry of await readdir(input, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) files.push(join(entry.parentPath, entry.name));
      }
    }
  }
  const lines = await Promise.all(files.map(path => path.replaceAll('\\', '/')).sort().map(async path =>
    path + ' ' + createHash('sha256').update(await readFile(path)).digest('hex')));
  return createHash('sha256').update(lines.join('\n')).digest('hex');
}

const current = await hashInputs();
const outputs = ['src/desktop/main.js', 'public/today/index.html', 'public/today/app.js', 'public/today/style.css',
  'public/projects/style.css', 'public/today/device-worker.js', 'public/today/touch-icon.png',
  'public/today/browser-workspace.js', 'public/today/browser-shell.html', 'public/today/browser-sql.js', 'public/today/browser-sql.wasm',
  'public/today/manifest.webmanifest', 'public/today/offline.html', 'public/today/fonts/inter-latin-wght-normal.woff2',
  'public/today/fonts/inter-latin-ext-wght-normal.woff2', 'src/workspace/server.js'];
const present = await Promise.all(outputs.map(path => stat(join('dist', path)).then(value => value.isFile() && value.size > 0, () => false)));
if (present.every(Boolean) && (await readFile(record, 'utf8').catch(() => '')).trim() === current) {
  // The compiled app already matches the source. Only the Git details shown in the app can be newer.
  await writeBuildInfo();
  console.log('The NorthStar build matches the source. Skipping the rebuild.');
} else if (await buildInUse(process.cwd())) {
  // Rebuilding deletes dist, which the open app still reads. The launcher then brings that app forward.
  console.log('NorthStar is open, so it keeps its current build. Quit it and start it again to use the changed source.');
} else {
  const build = spawnSync('npm run build', { stdio: 'inherit', shell: true });
  // Saves the hash taken before building, so a change made during the build is built next time.
  if (build.status === 0) await writeFile(record, current + '\n');
  else process.exitCode = build.status || 1;
}
