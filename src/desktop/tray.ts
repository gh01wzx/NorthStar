import { Menu, nativeImage, Notification, screen, Tray } from 'electron';
import type { BrowserWindow } from 'electron';
import { TRAY_TEMPLATE, trayIcon } from './tray-icon.ts';

const labels = {
  en: { open: 'Open NorthStar', quit: 'Quit NorthStar', still: 'NorthStar is still running. Use the tray icon to open or quit it.' },
  'zh-CN': { open: '\u6253\u5f00 NorthStar', quit: '\u9000\u51fa NorthStar', still: 'NorthStar \u4ecd\u5728\u540e\u53f0\u8fd0\u884c\u3002\u53ef\u5728\u6258\u76d8\u56fe\u6807\u4e2d\u6253\u5f00\u6216\u9000\u51fa\u3002' },
};

// Closing the window keeps NorthStar running in the Windows notification area or the macOS
// menu bar. Quit from the tray menu, or with Cmd+Q on a Mac, ends it.
export function keepInTray(window: BrowserWindow, options: { language: 'en' | 'zh-CN'; title: string; show(): void; onQuit(): void }) {
  const mac = process.platform === 'darwin';
  const picture = (url: string, scaleFactor: number) => nativeImage.createFromBuffer(Buffer.from(url.split(',')[1]!, 'base64'), { scaleFactor });
  const image = () => mac ? picture(TRAY_TEMPLATE, 2) : picture(trayIcon(screen.getPrimaryDisplay().scaleFactor), 1);
  const first = image();
  if (mac) first.setTemplateImage(true);
  const tray = new Tray(first);
  // The scale of the screen can change while NorthStar runs.
  if (!mac) screen.on('display-metrics-changed', () => { if (!tray.isDestroyed()) tray.setImage(image()); });
  tray.setToolTip(options.title);
  let text = labels[options.language];
  let told = false;

  const { show } = options;
  const nameMenu = (language: keyof typeof labels) => {
    if (tray.isDestroyed()) return;
    text = labels[language];
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: text.open, click: show },
      { type: 'separator' },
      { label: text.quit, click: options.onQuit },
    ]));
  };
  nameMenu(options.language);

  // On Windows a click opens the window; the right-click menu offers Quit.
  tray.on('click', () => { if (!mac) show(); });
  window.on('close', event => {
    event.preventDefault();
    window.hide();
    if (process.platform === 'win32' && !told) {
      told = true;
      tray.displayBalloon({ title: 'NorthStar', content: text.still });
    }
  });
  // Reminders: a tray balloon on Windows, which needs no installed shortcut, and a system
  // notification on a Mac. Clicking either opens the window.
  tray.on('balloon-click', show);
  const notify = (title: string, body: string) => {
    if (tray.isDestroyed()) return false;
    if (process.platform === 'win32') tray.displayBalloon({ title, content: body });
    else if (Notification.isSupported()) {
      const note = new Notification({ title, body });
      note.on('click', show);
      note.show();
    } else return false;
    return true;
  };
  return { notify, nameMenu, destroy: () => { if (!tray.isDestroyed()) tray.destroy(); } };
}
