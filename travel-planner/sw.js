// Trip Planner service worker: offline cache for the app shell. Bump VERSION after changing files.
// Trip data is not handled here: shared trips are cached by Firestore itself,
// device-only trips live in localStorage.
const VERSION = 'trips-v1.70.0';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/app.js',
  './js/logic.js',
  './js/store.js',
  './js/crypt.js',
  './js/geo.js',
  './js/map.js',
  './js/files.js',
  './js/budget.js',
  './js/ai.js',
  './js/chat.js',
  './js/packing.js',
  './js/todos.js',
  './js/plan.js',
  './js/essentials.js',
  './js/lock.js',
  './js/weather.js',
  './js/reminders.js',
  './js/notify.js',
  './js/voice.js',
  './vendor/tz-lookup/tz.js',
  './vendor/anthropic/anthropic-sdk.js',
  './js/config.js',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];
const TILES = 'trips-tiles';
// The sync library (Firebase) comes from Google's servers. Its files are versioned and
// never change, so keep them for offline starts: the app can open shared trips with no signal.
const LIB = 'trips-lib';
const FIREBASE = 'https://www.gstatic.com/firebasejs/10.14.1/';
const LIB_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map((f) => FIREBASE + f);
const TILE_LIMIT = 600;

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages lets it keep files
  // for 10 minutes), so a new version never gets stored with old files mixed in.
  event.waitUntil(caches.open(VERSION)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    // Best effort: a missing library file shouldn't stop the app updating.
    .then(() => caches.open(LIB)).then((c) => Promise.all(LIB_FILES.map((u) => c.match(u).then((hit) => hit || c.add(u)).catch(() => {}))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('trips-v') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimTiles() {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - TILE_LIMIT))) await cache.delete(k);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Map tiles you've already looked at stay available offline.
  if (url.hostname === 'tile.openstreetmap.org') {
    event.respondWith(caches.open(TILES).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) { cache.put(req, res.clone()); trimTiles(); }
      return res;
    }));
    return;
  }
  // The sync library: from the phone first (versioned files never change), else the network.
  if (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/')) {
    event.respondWith(caches.open(LIB).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // App files: straight from the phone, so the app opens instantly even with a weak
  // signal. Each version's files are downloaded together when it installs, so they
  // always match; the page checks for a new version on every start (sw.js is never
  // cached) and switches to it once it's ready. Anything not stored yet comes from
  // the network (and is kept for next time).
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const hit = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('./index.html') || await cache.match('./') : null);
    if (hit) return hit;
    try {
      const res = await fetch(new Request(req, { cache: 'no-cache' }));
      if (res.ok && req.mode !== 'navigate') cache.put(req, res.clone());
      return res;
    } catch (err) {
      return (await caches.match('./index.html')) || Response.error();
    }
  })());
});

// ---------- reminders (push notifications from the trip server) ----------

// Reminders on encrypted trips arrive sealed (the trip server can't read them): the text is unlocked
// here with the trip's key, which the app keeps in IndexedDB for this (see notify.js, pushKeys).
function keyFor(tripId) {
  return new Promise((resolve) => {
    const req = indexedDB.open('tp-push', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('keys');
    req.onerror = () => resolve('');
    req.onsuccess = () => {
      try {
        const get = req.result.transaction('keys').objectStore('keys').get(tripId);
        get.onsuccess = () => resolve(get.result || '');
        get.onerror = () => resolve('');
      } catch { resolve(''); }
    };
  });
}
const unb64 = (s) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0)); };
async function unsealPush(msg) {
  if (!String(msg.body || '').startsWith('e1.')) return msg;
  const tripId = String(msg.url || '').split('/').pop();
  try {
    const k = await keyFor(tripId);
    const key = await crypto.subtle.importKey('raw', unb64(k), 'AES-GCM', false, ['decrypt']);
    const raw = unb64(msg.body.slice(3));
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: new TextEncoder().encode(`push/${tripId}`) }, key, raw.subarray(12));
    const v = JSON.parse(new TextDecoder().decode(pt));
    return { ...msg, title: v.t || msg.title, body: v.b || '' };
  } catch {
    return { ...msg, body: 'Open the app to see it.' };
  }
}

self.addEventListener('push', (event) => {
  let msg = {};
  try { msg = event.data ? event.data.json() : {}; } catch { msg = { body: event.data?.text() || '' }; }
  event.waitUntil(unsealPush(msg).then((m) => self.registration.showNotification(m.title || 'Trip reminder', {
    body: m.body || '',
    tag: m.tag || undefined,
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    data: { url: m.url || '#/today' },
  })));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = String(event.notification.data?.url || '#/today');
  const url = new URL(hash, self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(self.registration.scope)) || wins[0];
    if (win) {
      await win.focus();
      win.postMessage({ type: 'open', hash });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
