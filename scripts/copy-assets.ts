import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { writeBuildInfo } from './write-build-info.ts';

for (const path of ['today/index.html', 'today/style.css', 'projects/style.css', 'today/manifest.webmanifest', 'today/offline.html']) {
  const destination = resolve('dist', 'public', path);
  await mkdir(resolve(destination, '..'), { recursive: true });
  await copyFile(resolve('public', path), destination);
}
// The Home Screen icon fills its square: phones and tablets round the corners themselves.
await copyFile(resolve('build', 'touch-icon.png'), resolve('dist', 'public', 'today', 'touch-icon.png'));
const shell = await readFile(resolve('public', 'today', 'index.html'), 'utf8');
await writeFile(resolve('dist', 'public', 'today', 'browser-shell.html'),
  shell.replace('<html lang="en">', '<html lang="en" data-remote="true" data-browser-address="true">'));
for (const extension of ['js', 'wasm']) {
  await copyFile(resolve('node_modules', 'sql.js', 'dist', 'sql-wasm-browser.' + extension),
    resolve('dist', 'public', 'today', 'browser-sql.' + extension));
}
await copyFile(resolve('node_modules', 'sql.js', 'LICENSE'), resolve('dist', 'public', 'today', 'sql-js-LICENSE.txt'));
// The interface font is served locally because the page policy allows only same-origin fonts.
await mkdir(resolve('dist', 'public', 'today', 'fonts'), { recursive: true });
for (const file of ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2']) {
  await copyFile(resolve('node_modules', '@fontsource-variable', 'inter', 'files', file), resolve('dist', 'public', 'today', 'fonts', file));
}
await writeBuildInfo();
