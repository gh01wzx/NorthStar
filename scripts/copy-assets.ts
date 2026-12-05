import { copyFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeBuildInfo } from './write-build-info.ts';

for (const path of ['today/index.html', 'today/style.css', 'projects/style.css', 'today/manifest.webmanifest', 'today/offline.html']) {
  const destination = resolve('dist', 'public', path);
  await mkdir(resolve(destination, '..'), { recursive: true });
  await copyFile(resolve('public', path), destination);
}
await copyFile(resolve('build', 'icon.png'), resolve('dist', 'public', 'today', 'touch-icon.png'));
// The interface font is served locally because the page policy allows only same-origin fonts.
await mkdir(resolve('dist', 'public', 'today', 'fonts'), { recursive: true });
for (const file of ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2']) {
  await copyFile(resolve('node_modules', '@fontsource-variable', 'inter', 'files', file), resolve('dist', 'public', 'today', 'fonts', file));
}
await writeBuildInfo();
