import test from 'node:test';
import assert from 'node:assert/strict';
import { posix, win32 } from 'node:path';
import { commandParts, loginTargetGone, parseWindowsLoginEntry, readWindowsLoginEntry } from '../src/runtime/login-item.ts';

const encoded = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64') + '\r\n';

test('a Windows start-at-login command splits into its program, checkout folder and flags', () => {
  assert.deepEqual(commandParts('"C:\\Users\\me\\Desktop\\focus flow\\node_modules\\electron\\dist\\electron.exe" "C:\\Users\\me\\Desktop\\focus flow" --personal --background'),
    ['C:\\Users\\me\\Desktop\\focus flow\\node_modules\\electron\\dist\\electron.exe', 'C:\\Users\\me\\Desktop\\focus flow', '--personal', '--background']);
  assert.deepEqual(commandParts('"C:\\Program Files\\NorthStar\\NorthStar.exe" --background'), ['C:\\Program Files\\NorthStar\\NorthStar.exe', '--background']);
  assert.deepEqual(commandParts('C:\\Tools\\app.exe'), ['C:\\Tools\\app.exe']);
});

test('an entry is left over only when its program or its checkout folder is gone', () => {
  const present = new Set(['C:\\NorthStar\\node_modules\\electron\\dist\\electron.exe', 'C:\\NorthStar', 'C:\\Program Files\\NorthStar\\NorthStar.exe']);
  const exists = (path: string) => present.has(path);
  const gone = (command: string) => loginTargetGone(commandParts(command), exists, win32.isAbsolute);
  // The checkout was renamed: the old electron.exe and folder are gone.
  assert.equal(gone('"C:\\focusflow\\node_modules\\electron\\dist\\electron.exe" "C:\\focusflow" --personal --background'), true);
  // The program is present but the checkout folder it opens is not.
  assert.equal(gone('"C:\\NorthStar\\node_modules\\electron\\dist\\electron.exe" "C:\\moved" --personal --background'), true);
  assert.equal(gone('"C:\\NorthStar\\node_modules\\electron\\dist\\electron.exe" "C:\\NorthStar" --personal --background'), false);
  assert.equal(gone('"C:\\Program Files\\NorthStar\\NorthStar.exe" --background'), false);
  assert.equal(gone('"C:\\Program Files\\FocusFlow\\FocusFlow.exe" --background'), true);
  assert.equal(gone(''), false);
  assert.equal(loginTargetGone(['/Applications/FocusFlow.app/Contents/MacOS/FocusFlow', '--background'], () => false, posix.isAbsolute), true);
  assert.equal(loginTargetGone(['/Users/me/NorthStar/Electron', '/Users/me/NorthStar', '--personal'], () => true, posix.isAbsolute), false);
});

test('a saved Windows entry keeps whether Task Manager turned it off', () => {
  const command = '"C:\\\u5de5\u5177\\electron.exe" "C:\\\u5de5\u5177" --personal --background';
  assert.deepEqual(parseWindowsLoginEntry(encoded({ command, approved: 2 })), { command, enabled: true });
  assert.deepEqual(parseWindowsLoginEntry(encoded({ command, approved: 3 })), { command, enabled: false });
  assert.deepEqual(parseWindowsLoginEntry(encoded({ command, approved: 6 })), { command, enabled: true });
  assert.deepEqual(parseWindowsLoginEntry(encoded({ command, approved: -1 })), { command, enabled: true });
  assert.equal(parseWindowsLoginEntry(encoded({ command: null, approved: -1 })), null);
  assert.equal(parseWindowsLoginEntry(encoded({ command: '  ', approved: 2 })), null);
});

test('reading an entry that does not exist finds nothing and changes nothing', { skip: process.platform !== 'win32' }, async () => {
  assert.equal(await readWindowsLoginEntry('dev.northstar.test-missing-entry'), null);
  await assert.rejects(readWindowsLoginEntry("x'; Remove-Item"), /INVALID_LOGIN_ITEM_NAME/);
});
