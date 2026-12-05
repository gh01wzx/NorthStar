export {};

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
const cacheName = 'focusflow-offline-v1';

worker.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add('/offline.html')).then(() => worker.skipWaiting()));
});
worker.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('focusflow-offline-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => worker.clients.claim()));
});
worker.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate' || event.request.method !== 'GET') return;
  const offline = async () => await caches.match('/offline.html', { cacheName }) ?? Response.error();
  event.respondWith(fetch(event.request).then(response => response.status >= 500 ? offline() : response, offline));
});
