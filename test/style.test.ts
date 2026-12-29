import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { offlineAssets } from '../src/shared/offline-assets.ts';

interface Rule { file: string; selector: string; property: string; value: string }

const text = async (path: string) => (await readFile(path, 'utf8')).replaceAll('\r\n', '\n');

// Reads the declarations of a style sheet, with every selector and at-rule they stand in.
function declarations(file: string, css: string): Rule[] {
  const found: Rule[] = [], within: string[] = [];
  let part = '', depth = 0;
  const finish = () => {
    const at = part.indexOf(':');
    if (within.length && at > 0) found.push({ file, selector: within.join(' '), property: part.slice(0, at).trim(), value: part.slice(at + 1).trim().replace(/\s+/g, ' ') });
    part = '';
  };
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (depth === 0 && char === '{') { within.push(part.trim()); part = ''; }
    else if (depth === 0 && char === ';') finish();
    else if (depth === 0 && char === '}') { finish(); within.pop(); }
    else part += char;
  }
  return found;
}

const files = ['public/today/style.css', 'public/projects/style.css'];
const rules = (await Promise.all(files.map(async file => declarations(file, await text(file))))).flat();
const isVariable = (rule: Rule) => rule.property.startsWith('--');
const variables = new Map(rules.filter(rule => rule.selector === ':root' && isVariable(rule)).map(rule => [rule.property, rule.value]));
const darkValues = new Map(rules.filter(rule => rule.selector === ':root[data-theme=dark]' && isVariable(rule)).map(rule => [rule.property, rule.value]));
const themes = { light: variables, dark: new Map([...variables, ...darkValues]) };
type Theme = keyof typeof themes;
const used = rules.filter(rule => !isVariable(rule));
const named = (prefix: string) => [...variables.keys()].filter(name => name.startsWith(prefix));
const lines = (wrong: Rule[]) => wrong.map(rule => `${rule.file}: ${rule.selector} { ${rule.property}: ${rule.value} }`);
const none = (wrong: Rule[], message: string) => assert.equal(wrong.length, 0, `${wrong.length} times: ${message}\n${lines(wrong).slice(0, 12).join('\n')}`);

const components = (await Promise.all((await readdir('public', { recursive: true })).filter(name => name.endsWith('.tsx'))
  .map(async name => ({ name: name.replaceAll('\\', '/'), source: await text(join('public', name)) }))));

test('text uses the fonts of the system and the app carries none', () => {
  const family = rules.find(rule => rule.selector === ':root' && rule.property === 'font-family')?.value ?? '';
  const fonts = family.split(',').map(name => name.trim().replaceAll("'", ''));
  assert.deepEqual(fonts, ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI Variable Text', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', 'system-ui', 'sans-serif']);
  none(rules.filter(rule => rule.selector.includes('@font-face')), 'a font of the app');
  assert.deepEqual(offlineAssets.filter(path => path.includes('font')), []);
});

test('text has seven sizes, three weights and four line heights', () => {
  assert.equal(named('--size-').length, 7);
  assert.equal(named('--weight-').length, 3);
  assert.equal(named('--line-').length, 4);
  for (const [property, prefix] of [['font-size', 'size'], ['font-weight', 'weight'], ['line-height', 'line']] as const) {
    none(used.filter(rule => rule.property === property && !new RegExp(`^var\\(--${prefix}-[a-z]+\\)$`).test(rule.value)), property + ' outside the scale');
  }
  none(used.filter(rule => rule.property === 'font' && rule.value !== 'inherit'), 'font set in one line');
  // Capitals and wide spacing suit Latin text only.
  none(used.filter(rule => ['letter-spacing', 'text-transform'].includes(rule.property) && !/^(var\(--label-(tracking|case)\)|inherit)$/.test(rule.value)), 'letter spacing or capitals for every language');
  assert.equal(variables.get('--label-tracking'), 'normal');
  assert.equal(variables.get('--label-case'), 'none');
});

test('colors are written once, as variables', () => {
  const literal = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(/i;
  none(used.filter(rule => literal.test(rule.value)), 'a color outside the variables');
  // The star of the app is a drawing with its own colors.
  const drawn = components.filter(({ name, source }) => name !== 'workspace/WorkspaceShell.tsx' && /#[0-9a-f]{6}\b/i.test(source)).map(({ name }) => name);
  assert.deepEqual(drawn, [], 'Colors written in components.');
});

test('the dark theme changes every color that is not the same in both', () => {
  const literal = /#[0-9a-f]{3,8}\b|\brgba?\(/i;
  // White text and marks, the strong colors beneath them, the faint washes over glass, and the star with its light tile.
  const same = ['--on-color', '--on-color-soft', '--green-strong', '--green-light', '--green-solid', '--orange-light', '--orange-solid', '--pink-strong', '--pink-light',
    '--wash-cool', '--wash-fresh', '--wash-dusk', '--wash-warm', '--wash-top', '--wash-window', '--tile-fresh', '--mark', '--mark-shade'];
  assert.deepEqual([...variables].filter(([name, value]) => literal.test(value) && !darkValues.has(name)).map(([name]) => name).sort(), same.sort());
  assert.deepEqual([...darkValues.keys()].filter(name => !literal.test(variables.get(name) ?? '')), [], 'The dark theme changes colors only.');
});

test('the window, the phone and the page share one background color', async () => {
  const page = variables.get('--page');
  assert.match(page ?? '', /^#[0-9a-f]{6}$/);
  assert.match(await text('src/desktop/main.ts'), new RegExp(`backgroundColor: '${page}'`));
  assert.match(await text('public/today/index.html'), new RegExp(`name="theme-color" content="${page}"`));
  const manifest = JSON.parse(await text('public/today/manifest.webmanifest')) as Record<string, string>;
  assert.deepEqual([manifest.background_color, manifest.theme_color], [page, page]);
});

type Color = [number, number, number, number];
function color(name: string, theme: Theme): Color {
  const value = themes[theme].get(name) ?? '';
  const inner = /^var\((--[a-z-]+)\)$/.exec(value);
  if (inner) return color(inner[1]!, theme);
  if (/^#[0-9a-f]{6}$/i.test(value)) return [1, 3, 5].map(at => parseInt(value.slice(at, at + 2), 16)).concat(1) as Color;
  if (/^#fff$/i.test(value)) return [255, 255, 255, 1];
  const parts = /^rgba\(([^)]+)\)$/.exec(value)?.[1]?.split(',').map(Number);
  assert.equal(parts?.length, 4, `${name} is a color: ${value}`);
  return parts as unknown as Color;
}
const over = (top: Color, below: Color): Color => [0, 1, 2].map(at => top[at]! * top[3] + below[at]! * (1 - top[3])).concat(1) as Color;
function contrast(a: Color, b: Color): number {
  const light = (value: Color) => value.slice(0, 3).map(part => part / 255)
    .map(part => part <= .03928 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
    .reduce((sum, part, at) => sum + part * [.2126, .7152, .0722][at]!, 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x) as [number, number];
  return (high + .05) / (low + .05);
}

for (const theme of Object.keys(themes) as Theme[]) test(`text stands out from what is behind it in the ${theme} theme`, () => {
  const of = (name: string) => color(name, theme);
  const page = of('--page'), glass = over(of('--glass'), page), surface = of('--surface');
  const weak: string[] = [];
  const check = (front: string, back: Color, where: string, least = 4.5) => {
    const ratio = contrast(of(front), back);
    if (ratio < least) weak.push(`${front} on ${where}: ${ratio.toFixed(2)}`);
  };
  for (const name of ['--text', '--text-secondary', '--muted']) {
    for (const [where, back] of Object.entries({ page, glass, surface, 'a badge on the page': over(of('--fill'), page), 'a switch': over(of('--fill-strong'), page) })) check(name, back, where);
  }
  check('--text', of('--surface-chosen'), 'the chosen side of a switch');
  for (const [where, back] of Object.entries({ glass, 'a field': over(of('--surface-raised'), page) })) check('--hint', back, where);
  for (const name of ['accent', 'green', 'orange', 'red', 'sky', 'pink']) {
    const soft = of(`--${name}-soft`);
    for (const [where, back] of Object.entries({ page, glass, 'its soft color on the page': over(soft, page), 'its soft color on glass': over(soft, glass) })) check(`--${name}-text`, back, where);
  }
  for (const name of ['--accent', '--accent-hover', '--accent-raised', '--green-solid', '--orange-solid']) check('--on-color', of(name), name);
  check('--on-color', over(of('--on-color-soft'), of('--accent')), 'a count in the chosen page');
  // Marks such as a check are shapes, which need 3:1.
  for (const name of ['--green-strong', '--pink-strong']) check('--on-color', of(name), name, 3);
  for (const [where, back] of Object.entries({ page, glass })) check('--accent', back, where, 3);
  assert.deepEqual(weak, []);
  none(used.filter(rule => rule.selector.includes('::placeholder') && rule.property === 'color' && rule.value !== 'var(--hint)'), 'the hint of a field');
});

test('corners, shadows and icons come from their scales', () => {
  assert.equal(named('--radius').length, 4);
  assert.deepEqual(named('--shadow-').sort(), ['--shadow-lg', '--shadow-md', '--shadow-sm']);
  const corner = /^(var\(--radius-[a-z]+\)|calc\(var\(--radius-[a-z]+\) \+ var\(--space-\d+\)\)|50%|999px|0|inherit)$/;
  none(used.filter(rule => rule.property === 'border-radius' && !corner.test(rule.value)), 'a corner outside the scale');
  // A smooth corner is drawn with a larger radius, so an element that has one without the other looks too round.
  // Every element with a large corner also has the smooth shape, by its own name or as glass.
  const parts = (rule: Rule) => rule.selector.replace(/^@supports[^.]*?\) /, '').split(/,\s*/);
  const smooth = new Set(rules.filter(rule => rule.property === 'corner-shape').flatMap(parts));
  const glass = new Set(components.flatMap(({ source }) => [...source.matchAll(/["'`]([^"'`]*\bglass\b[^"'`]*)["'`]/g)]).flatMap(match => match[1]!.split(/\s+/)).map(name => '.' + name));
  const plain = used.filter(rule => rule.property === 'border-radius' && /radius-(lg|xl)/.test(rule.value)).flatMap(parts).filter(name => !smooth.has(name) && !glass.has(name));
  assert.deepEqual(plain, [], 'Large corners without the smooth shape.');
  // A shadow is a variable. A ring without blur is a line, in a color that is a variable.
  const shadow = /^(none|var\(--(edge|focus-ring|shadow-(sm|md|lg))\)|(inset )?(0|-?\d+px) (0|-?\d+px)( 0( [\d.]+px)?)? var\(--[a-z-]+\))$/;
  none(used.filter(rule => rule.property === 'box-shadow' && !rule.value.split(/, (?![^(]*\))/).every(part => shadow.test(part))), 'a shadow outside the scale');
  none(used.filter(rule => rule.property === 'stroke-width' && /\.icon/.test(rule.selector) && rule.value !== 'calc(var(--icon-line) * 24 / var(--icon))'), 'an icon with its own line width');
  none(rules.filter(rule => rule.property === '--icon-line' && !['1.5', '2.25'].includes(rule.value)), 'an icon line outside the scale');
  none(rules.filter(rule => rule.property === '--icon' && !['14', '16', '18', '24'].includes(rule.value)), 'an icon size outside the scale');
});

test('gaps and margins come from one spacing scale', () => {
  assert.deepEqual(named('--space-').map(name => variables.get(name)), ['2px', '4px', '6px', '8px', '12px', '16px', '20px', '24px', '32px', '48px']);
  // The squares and bars of a chart are measured, not spaced.
  const chart = /\.heatmap|\.bars|\.ripple|\.sr-only/;
  none(used.filter(rule => /^(gap|(row|column)-gap|padding|margin)(-|$)/.test(rule.property) && !chart.test(rule.selector) && /(?<![\w-])-?\d*\.?\d+(px|rem)/.test(rule.value.replace(/env\([^)]*\)/g, ''))), 'spacing outside the scale');
});

test('every variable exists and has a use', async () => {
  const everywhere = (await Promise.all(files.map(text))).concat(components.map(({ source }) => source)).join('\n');
  const wanted = new Set([...everywhere.matchAll(/var\((--[a-z0-9-]+)/g)].map(match => match[1]!));
  const known = new Set(rules.filter(isVariable).map(rule => rule.property));
  assert.deepEqual([...wanted].filter(name => !known.has(name)), [], 'Used but never set.');
  assert.deepEqual([...known].filter(name => !wanted.has(name)), [], 'Set but never used.');
});
