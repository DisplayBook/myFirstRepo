// Family Finance service worker: offline cache for the app shell. Bump VERSION after changing files.
// Household data is not handled here: Firestore caches it itself.
const VERSION = 'finance-v1.52.0';
const SHELL = ['./', './index.html', './manifest.webmanifest', './css/styles.css', './js/app.js', './js/calc.js', './js/countries.js', './js/chart.js', './js/store.js', './js/crypto.js', './js/applock.js', './js/rules.js', './js/advice.js', './js/chat.js', './js/vault.js', './js/config.js', './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
const LIB = 'finance-lib';
const FIREBASE = 'https://www.gstatic.com/firebasejs/10.14.1/';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('finance-v') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The sync library: versioned files that never change, kept for offline starts.
  if (url.href.startsWith(FIREBASE)) {
    event.respondWith(caches.open(LIB).then(async (c) => (await c.match(req)) || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; })));
    return;
  }
  if (url.origin !== location.origin) return;
  // App files: network first (so updates show straight away), cache when offline.
  event.respondWith(fetch(req).then((res) => {
    if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html'))));
});
