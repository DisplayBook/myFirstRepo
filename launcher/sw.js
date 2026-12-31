// My Apps service worker: offline cache for the dashboard. Bump VERSION after changing files.
// Each app inside it has its own service worker and looks after its own files.
const VERSION = 'launcher-v1.0.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/apps.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  '../icons/icon.svg',
  '../family-finance/icons/icon.svg',
  '../fluid-log/icons/icon.svg',
  '../landlord-hub/icons/icon.svg',
  '../lease-compare/icons/icon.svg',
  '../travel-planner/icons/icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('launcher-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, so a newly added app shows straight away; the cache when offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(VERSION).then((cache) => fetch(req).then((res) => {
    if (res.ok) cache.put(req, res.clone());
    return res;
  }).catch(async () => (await cache.match(req, { ignoreSearch: true })) || Response.error())));
});
