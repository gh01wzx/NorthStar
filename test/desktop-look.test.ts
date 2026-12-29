import assert from 'node:assert/strict';
import test from 'node:test';
import { chinese } from '../src/shared/zh-CN.ts';
import { translate } from '../src/shared/translate.ts';
import { macMenus, named } from '../src/desktop/mac-menu.ts';

// What Electron 45.2.1 puts into these menus on a Mac (shell/browser/api/electron_api_menu_roles.cc).
const edit = ['Edit', 'Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Paste and Match Style', 'Delete', 'Select All', 'Substitutions', 'Show Substitutions',
  'Smart Quotes', 'Smart Dashes', 'Text Replacement', 'Speech', 'Start Speaking', 'Stop Speaking'];
const others = ['Services', 'Hide Others', 'Show All', 'View', 'Reload', 'Force Reload', 'Toggle Developer Tools', 'Actual Size', 'Zoom In', 'Zoom Out',
  'Toggle Full Screen', 'Window', 'Minimize', 'Zoom', 'Bring All to Front'];

test('the menu bar of a Mac follows the language of the interface and keeps what each item does', () => {
  for (const label of [...edit, ...others]) assert.ok(Object.hasOwn(chinese, label), label + ' has no translation');
  const say = (source: string, ...values: (string | number)[]) => translate('zh-CN', source, ...values);
  const first = macMenus('NorthStar', say)[0]!.submenu as { role?: string; label?: string }[];
  assert.deepEqual(first.filter(item => item.label).map(item => [item.role, item.label]), [['about', '\u5173\u4e8e NorthStar'], ['hide', '\u9690\u85cf NorthStar'], ['quit', '\u9000\u51fa NorthStar']]);
  const items = [{ label: 'Edit', role: 'editmenu', type: 'submenu', submenu: { items: [{ label: 'Undo', role: 'undo', type: 'normal' }, { label: '', role: null, type: 'separator' }, { label: 'New in Electron', role: 'new', type: 'normal' }] } }];
  assert.deepEqual(named(items as never, say), [{ label: chinese.Edit, role: 'editmenu', submenu: [{ label: chinese.Undo, role: 'undo' }, { type: 'separator' }, { label: 'New in Electron', role: 'new' }] }]);
  assert.deepEqual(named(items as never, (source: string) => translate('en', source)).map(item => item.label), ['Edit']);
});
