import { build } from 'esbuild';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const project = fileURLToPath(new URL('..', import.meta.url));

await build({
  absWorkingDir: project,
  entryPoints: { 'today/app': resolve(project, 'public/today/app.tsx') },
  outdir: resolve(project, 'dist/public'), bundle: true, format: 'esm', platform: 'browser', target: ['safari16.4', 'chrome111'],
  jsx: 'automatic', tsconfig: resolve(project, 'tsconfig.browser.json'), minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
});

await build({
  absWorkingDir: project,
  entryPoints: [resolve(project, 'src/browser/workspace-worker.ts')],
  outfile: resolve(project, 'dist/public/today/browser-workspace.js'),
  bundle: true, target: ['safari16.4', 'chrome111'], minify: true,
});

const hash = createHash('sha256');
for (const file of ['today/app.js', 'today/browser-workspace.js', 'today/browser-sql.js', 'today/browser-sql.wasm',
  'today/browser-shell.html', 'today/manifest.webmanifest', 'today/touch-icon.png', 'today/style.css', 'projects/style.css',
  'today/fonts/inter-latin-wght-normal.woff2', 'today/fonts/inter-latin-ext-wght-normal.woff2', 'today/offline.html']) {
  hash.update(await readFile(resolve(project, 'dist/public', file)));
}
await build({
  absWorkingDir: project,
  entryPoints: [resolve(project, 'public/today/device-worker.ts')],
  outfile: 'dist/public/today/device-worker.js',
  bundle: true,
  target: ['safari16.4', 'chrome111'],
  define: { FOCUSFLOW_OFFLINE_BUILD: JSON.stringify(hash.digest('hex')) },
});
