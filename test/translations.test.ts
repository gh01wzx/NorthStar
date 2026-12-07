import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { chinese } from '../src/shared/zh-CN.ts';
import { reliabilityChinese } from '../src/shared/reliability-zh-CN.ts';

const root = join(import.meta.dirname, '..');
const known = new Set([...Object.keys(chinese), ...Object.keys(reliabilityChinese)]);

async function sources(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.tsx?$/.test(entry.name) && !/zh-CN\.ts$/.test(entry.name)) found.push(path);
  }
  return found;
}

// The text inside a quoted literal as the program sees it.
const unquote = (text: string) => text.replace(/\\(['"\\])/g, '$1').replace(/\\n/g, '\n');

// Texts passed to t() in the interface or say() in native dialogs, and messages that the service
// sends to people through its input and HTTP errors. A missing entry shows English in a Chinese window.
test('every interface text and service message for people has a Chinese translation', async () => {
  const missing = new Set<string>();
  for (const path of [...await sources(join(root, 'public')), ...await sources(join(root, 'src'))]) {
    const content = await readFile(path, 'utf8'), file = relative(root, path).replaceAll('\\', '/');
    const texts = [
      ...content.matchAll(/\b(?:t|say)\(\s*(['"])((?:\\.|(?!\1).)*)\1/g),
      ...content.matchAll(/new (?:TaskInputError|ProjectInputError|ProjectNotFoundError|HttpError|CareInputError|PublicationError|LinkedWorkError|DataFileError)\((?:\d+,\s*)?(['"])((?:\\.|(?!\1).)*)\1/g),
    ].map(match => unquote(match[2]!));
    for (const text of texts) if (!known.has(text)) missing.add(`${file}: ${text}`);
  }
  assert.deepEqual([...missing], [], 'Add these texts to src/shared/zh-CN.ts.');
});
