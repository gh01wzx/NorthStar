type Say = (source: string, ...values: string[]) => string;
// The parts of an Electron menu used here. The tests read this file without the types of Electron.
interface Item<Role> { label: string; role?: Role; type: string; submenu?: { items: Item<Role>[] } }
interface Part<Role> { label?: string; role?: Role; type?: 'separator'; submenu?: Part<Role>[] }
type Standard = 'about' | 'services' | 'hide' | 'hideOthers' | 'unhide' | 'quit' | 'editMenu' | 'viewMenu' | 'windowMenu';

// The standard menus of a Mac, without the Help menu of Electron, whose links lead to its website. The first
// menu is spelled out so it shows the product name, not the name the app keeps inside.
export const macMenus = (name: string, say: Say): Part<Standard>[] => [{ label: name, submenu: [
  { role: 'about', label: say('About {0}', name) }, { type: 'separator' }, { role: 'services' }, { type: 'separator' },
  { role: 'hide', label: say('Hide {0}', name) }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
  { role: 'quit', label: say('Quit {0}', name) }] }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }];

// The same items with their labels in the language of the interface. Electron fills the standard menus in
// English only. A label without a translation, such as one Electron adds later, stays as it is.
export function named<Role>(items: Item<Role>[], say: Say): Part<Role>[] {
  return items.map(({ label, role, type, submenu }) => type === 'separator' ? { type }
    : { label: say(label), ...(role ? { role } : {}), ...(submenu ? { submenu: named(submenu.items, say) } : {}) });
}
