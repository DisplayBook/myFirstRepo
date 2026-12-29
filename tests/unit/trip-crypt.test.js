import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { seal, open, newKey, isKey, sealBytes, openBytes } from '../../travel-planner/js/crypt.js';
import { sealReminders } from '../../travel-planner/js/notify.js';

test('trip crypt: values round trip; wrong key, tampering or a moved piece fail', async () => {
  const k = newKey();
  assert.ok(isKey(k));
  const item = { type: 'flight', number: 'BA2582', ref: 'X7KQ2P', start: '2026-12-19T07:20' };
  const box = await seal(k, item, 'T/items/f1');
  assert.doesNotMatch(box, /BA2582|X7KQ2P|flight/);
  assert.deepEqual(await open(k, box, 'T/items/f1'), item);
  await assert.rejects(open(newKey(), box, 'T/items/f1'));
  await assert.rejects(open(k, box, 'T/items/f2'));
  await assert.rejects(open(k, box, 'OTHER/items/f1'));
});

test('trip crypt: documents (bytes) round trip and are bound to their file', async () => {
  const k = newKey();
  const pdf = new TextEncoder().encode('%PDF-1.4 boarding pass BA2582');
  const sealed = await sealBytes(k, pdf, 'T/files/d1');
  assert.equal(sealed.length, pdf.length + 28);
  assert.ok(!Buffer.from(sealed).toString('latin1').includes('%PDF'));
  assert.deepEqual(await openBytes(k, sealed, 'T/files/d1'), pdf);
  await assert.rejects(openBytes(k, sealed, 'T/files/d2'));
});

test('encrypted reminders: the server gets sealed text that fits; the service worker unlocks it', async () => {
  const k = newKey();
  const tripId = 'T'.repeat(22);
  const list = [
    { id: 'r1', kind: 'flight', at: 1, title: '✈️ BA2582 to Lyon in 3 hours', body: 'Gatwick North Terminal. Booking X7KQ2P.', day: '2026-12-19' },
    { id: 'r2', kind: 'morning', at: 2, title: '☀️ Today in Les Arcs', body: 'x'.repeat(290), day: '2026-12-20' },
  ];
  const out = await sealReminders(list, k, tripId);
  for (const r of out) {
    assert.ok(r.body.length <= 300, `fits the server's 300 characters (${r.body.length})`);
    assert.doesNotMatch(JSON.stringify(r), /BA2582|Gatwick|X7KQ2P|Les Arcs/);
  }
  assert.equal(out[0].title, '✈️ Flight day');

  // Run the service worker's push handler with this key in its key store.
  const handlers = {};
  const shown = [];
  const fakeIdb = {
    open: () => {
      const req = {};
      setTimeout(() => {
        req.result = { transaction: () => ({ objectStore: () => ({ get: (id) => { const g = {}; setTimeout(() => { g.result = id === tripId ? k : undefined; g.onsuccess(); }); return g; } }) }) };
        req.onsuccess();
      });
      return req;
    },
  };
  const ctx = {
    self: { addEventListener: (t, f) => { handlers[t] = f; }, registration: { showNotification: async (title, o) => shown.push({ title, body: o.body }), scope: 'https://x/' }, clients: {}, skipWaiting() {} },
    caches: {}, indexedDB: fakeIdb, crypto, TextEncoder, TextDecoder, atob, fetch: () => {}, URL, Response,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../../travel-planner/sw.js', import.meta.url), 'utf8'), ctx);
  const push = async (msg) => {
    let p;
    handlers.push({ data: { json: () => msg }, waitUntil: (x) => { p = x; } });
    await p;
  };
  await push({ title: out[0].title, body: out[0].body, url: `#/today/2026-12-19/${tripId}` });
  await push({ title: out[1].title, body: out[1].body, url: `#/today/2026-12-20/${tripId}` });
  await push({ title: out[0].title, body: out[0].body, url: `#/today/2026-12-19/${'U'.repeat(22)}` }); // no key here
  assert.deepEqual(shown[0], { title: '✈️ BA2582 to Lyon in 3 hours', body: 'Gatwick North Terminal. Booking X7KQ2P.' });
  assert.equal(shown[1].title, '☀️ Today in Les Arcs');
  assert.ok(shown[1].body.endsWith('…') && shown[1].body.length > 50, 'long text is shortened, not dropped');
  assert.deepEqual(shown[2], { title: '✈️ Flight day', body: 'Open the app to see it.' });
});
