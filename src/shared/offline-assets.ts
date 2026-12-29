// Only static, public build files belong in the offline cache.
export const offlineAssets = [
  '/browser-shell.html', '/app.js', '/browser-workspace.js', '/browser-sql.js', '/browser-sql.wasm',
  '/manifest.webmanifest', '/touch-icon.png', '/style.css', '/projects.css',
  '/offline.html',
] as const;
