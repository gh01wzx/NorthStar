import assert from 'node:assert/strict';
import test from 'node:test';
import ts from 'typescript';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { chinese } from '../src/shared/zh-CN.ts';
import { reliabilityChinese } from '../src/shared/reliability-zh-CN.ts';
import { ONE, translate } from '../src/shared/translate.ts';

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

// The texts a call may show: its first value, or both sides of a choice, or each text of a small table.
function shown(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return shown(node.expression);
  if (ts.isConditionalExpression(node)) return [...shown(node.whenTrue), ...shown(node.whenFalse)];
  if (ts.isElementAccessExpression(node) && ts.isObjectLiteralExpression(node.expression)) {
    return node.expression.properties.flatMap(property => ts.isPropertyAssignment(property) ? shown(property.initializer) : []);
  }
  return [];
}

// Texts passed to t() in the interface or say() in native dialogs, and messages that the service
// sends to people through its input and HTTP errors. A missing entry shows English in a Chinese window.
test('every interface text and service message for people has a Chinese translation', async () => {
  const missing = new Set<string>();
  for (const path of [...await sources(join(root, 'public')), ...await sources(join(root, 'src'))]) {
    const content = await readFile(path, 'utf8'), file = relative(root, path).replaceAll('\\', '/');
    const called: string[] = [], visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['t', 'say'].includes(node.expression.text)) called.push(...shown(node.arguments[0]));
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(path, content, ts.ScriptTarget.Latest, false, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
    const texts = [
      ...content.matchAll(/new (?:TaskInputError|ProjectInputError|ProjectNotFoundError|HttpError|CareInputError|PublicationError|LinkedWorkError|DataFileError)\((?:\d+,\s*)?(['"])((?:\\.|(?!\1).)*)\1/g),
    ].map(match => unquote(match[2]!));
    for (const text of [...called, ...texts]) if (!known.has(text)) missing.add(`${file}: ${text}`);
  }
  assert.deepEqual([...missing], [], 'Add these texts to src/shared/zh-CN.ts.');
});

test('English says one of anything in the singular', () => {
  const en = (text: string, ...values: (string | number)[]) => translate('en', text, ...values);
  assert.equal(en('{0} points to go', '1'), '1 point to go');
  assert.equal(en('{0} points to go', '0.5'), '0.5 points to go');
  assert.equal(en('{0} points to go', 11), '11 points to go');
  assert.equal(en('You showed up {0} of {1} times.', 0, 1), 'You showed up 0 of 1 time.');
  assert.equal(en('{0}, {1} more times than the week before', 'Read', 1), 'Read, 1 more time than the week before');
  assert.equal(en('{0} stages, {1} steps.', 1, 1), '1 stage, 1 step.');
  assert.equal(en('{0} days', '1'), '1 day');
  assert.equal(translate('zh-CN', '{0} points to go', '1'), chinese['{0} points to go']!.replace('{0}', '1'));
  // Every plural that may follow a number is known. The others here are verbs, and "this".
  const verbs = ['does', 'has', 'is', 'needs', 'starts', 'this', 'waits', 'was'], unknown = new Set<string>();
  for (const text of known) for (const [, word] of text.matchAll(/\{\d+\}(?: [a-z]+)? ([a-z]+s)\b/g)) {
    if (!Object.hasOwn(ONE, word!) && !verbs.includes(word!)) unknown.add(text);
  }
  assert.deepEqual([...unknown], [], 'Add the singular to ONE in src/shared/translate.ts.');
});

test('texts end an unfinished thought with one kind of dots', () => {
  const dots = [...Object.entries(chinese), ...Object.entries(reliabilityChinese)]
    .filter(([source, text]) => /\.\.\./.test(source + text) || /(?:^|[^\u2026])\u2026(?!\u2026)/.test(text));
  assert.deepEqual(dots, []);
});
