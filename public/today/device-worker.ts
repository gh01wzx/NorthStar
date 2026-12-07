import { offlineAssets } from '../../src/shared/offline-assets.ts';

declare const FOCUSFLOW_OFFLINE_BUILD: string;

interface LifetimeEvent { waitUntil(promise: Promise<unknown>): void }
interface NavigationEvent {
  request: Request;
  respondWith(response: Promise<Response>): void;
}
const worker = self as unknown as {
  addEventListener(name: 'install' | 'activate', handler: (event: LifetimeEvent) => void): void;
  addEventListener(name: 'fetch', handler: (event: NavigationEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
};
const cacheName = 'focusflow-browser-' + FOCUSFLOW_OFFLINE_BUILD;
const assets = new Set<string>(offlineAssets);

worker.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(offlineAssets.map(path => new Request(path, { cache: 'reload' }))))
    .then(() => worker.skipWaiting()));
});
worker.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('focusflow-browser-') && key !== cacheName)
    .slice(0, -1).map(key => caches.delete(key)))).then(() => worker.clients.claim()));
});
worker.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (assets.has(url.pathname) && !url.search) {
    event.respondWith(caches.match(url.pathname, { cacheName }).then(cached => cached ?? fetch(event.request)));
    return;
  }
  if (event.request.mode !== 'navigate' || url.pathname !== '/') return;
  const offline = async () => await caches.match('/browser-shell.html', { cacheName })
    ?? await caches.match('/offline.html', { cacheName }) ?? Response.error();
  // An installed workspace opens locally while the app checks the Mac.
  event.respondWith(caches.match('/browser-shell.html', { cacheName }).then(saved =>
    saved ?? fetch(event.request).then(response => response.status >= 500 ? offline() : response, offline)));
});
