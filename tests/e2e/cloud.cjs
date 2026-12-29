/**
 * End-to-end test of shared trips with several "phones" (browser contexts),
 * using the real Firebase SDK against the local Auth + Firestore emulators.
 *
 *   npm run test:e2e:cloud     (needs Java and `npm install` for firebase-tools)
 *
 * The app loads Firebase from gstatic.com; here those requests are served from
 * node_modules/firebase, and js/config.js is replaced with an emulator config.
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');

const PORT = 8767;
const BASE = `http://localhost:${PORT}/travel-planner/`;
const SHOTS = process.env.SHOTS;
const FB_DIR = path.dirname(require.resolve('firebase/package.json'));
const CONFIG = `export const firebaseConfig = {
  apiKey: 'demo-key', authDomain: 'demo-trips.firebaseapp.com', projectId: 'demo-trips', appId: '1:1:web:1',
  emulators: { firestore: '127.0.0.1:8085', auth: '127.0.0.1:9099' },
};
export const aiProxyUrl = 'https://trip-ai.test';`;

// The trip's AI server (workers/trip-ai) runs in this process. Membership is checked
// against the Firestore emulator; Anthropic is mocked. Emulator sign-in tokens are
// unsigned, so the token's signature check is replaced by a project check here.
const upstreamCalls = [];
class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k, type) { const v = this.m.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; }
  async put(k, v) { this.m.set(k, String(v)); }
  async delete(k) { this.m.delete(k); }
}
// Notifications the trip server sent (to the phones' push services).
const pushes = [];
// Google place searches the trip server made (simulated Google Places API).
const placeCalls = [];
const proxyEnv = { AERODATABOX_API_KEY: 'adb-test-key', GOOGLE_MAPS_API_KEY: 'g-test-key', ANTHROPIC_API_KEY: 'sk-ant-server-key', ALLOWED_ORIGIN: `http://localhost:${PORT}`, FIREBASE_PROJECT_ID: 'demo-trips', USAGE: new FakeKV(), DAILY_LIMIT: '3' };
let flightLookups = 0;
let proxyHandler;
async function getProxy() {
  if (proxyHandler) return proxyHandler;
  const { makeHandler } = await import('../worker-loader.mjs');
  proxyHandler = makeHandler({
    firestoreBase: 'http://127.0.0.1:8085/v1',
    verifyToken: async (token, project) => {
      const p = JSON.parse(Buffer.from(String(token).split('.')[1] || '', 'base64url').toString() || '{}');
      if (p.aud !== project || !p.sub) throw new Error('bad token');
      return p.sub;
    },
    fetch: async (url, init) => {
      if (String(url).startsWith('https://aerodatabox.p.rapidapi.com/flights/number/BA2582/2026-12-19')) {
        flightLookups++;
        return Response.json([{ number: 'BA 2582', status: 'Expected', codeshareStatus: 'IsOperator', airline: { name: 'British Airways' }, aircraft: { model: 'Airbus A320' },
          departure: { airport: { iata: 'LGW', name: 'London Gatwick', municipalityName: 'London', timeZone: 'Europe/London', location: { lat: 51.1481, lon: -0.1903 } }, scheduledTime: { local: '2026-12-19 07:20+00:00' }, revisedTime: { local: '2026-12-19 07:50+00:00' }, terminal: 'S', gate: '' },
          arrival: { airport: { iata: 'INN', name: 'Innsbruck', municipalityName: 'Innsbruck', timeZone: 'Europe/Vienna', location: { lat: 47.2602, lon: 11.344 } }, scheduledTime: { local: '2026-12-19 10:25+01:00' } } }]);
      }
      if (String(url).startsWith('https://places.googleapis.com/')) {
        placeCalls.push(JSON.parse(init.body));
        return Response.json({ places: [{ id: 'ChIJcolosseum', displayName: { text: 'Colosseum' }, formattedAddress: 'Piazza del Colosseo, 1, 00184 Roma RM, Italy', location: { latitude: 41.8902, longitude: 12.4922 } }] });
      }
      if (String(url).startsWith('https://fcm.googleapis.com/')) { pushes.push({ url: String(url), headers: init.headers }); return new Response(null, { status: 201 }); }
      if (!String(url).startsWith('https://api.anthropic.com/')) return fetch(url, init);
      upstreamCalls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
      const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
      const lastQ = JSON.stringify(JSON.parse(init.body).messages.at(-1));
      const places = /ideas/i.test(lastQ)
        ? ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_p', name: 'report_places', input: {} } })
          + ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ places: [{ name: 'Gelateria del Teatro', category: 'cafe', why: 'Excellent gelato.', when: 'Afternoon', address: 'Via dei Coronari 65, Rome' }] }) } })
          + ev('content_block_stop', { index: 1 })
        : '';
      const sse = ev('message_start', { message: { id: 'msg_p', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } })
        + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
        + ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'The Colosseum tour is at **10:00** on Wed 2 Dec.' } })
        + ev('content_block_stop', { index: 0 })
        + places
        + ev('message_delta', { delta: { stop_reason: places ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } })
        + ev('message_stop', {});
      return new Response(sse, { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_p' } });
    },
  });
  return proxyHandler;
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); } catch (e) {
      results.push(['FAIL', name, e.message.split('\n').slice(0, process.env.VERBOSE ? 12 : 1).join(' | ')]);
    }
  };
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const errors = [];

  async function phone(name, { push = false } = {}) {
    const context = await browser.newContext({ ...devices['iPhone 13'], bypassCSP: true });
    // A phone that can get notifications (added to the Home Screen): its push service is simulated.
    if (push) {
      await context.addInitScript(() => {
        const sub = {
          endpoint: 'https://fcm.googleapis.com/fcm/send/fake-phone', options: {},
          toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } }; },
          async unsubscribe() { window.__pushSub = null; return true; },
        };
        window.__pushSub = null;
        const pushManager = {
          async getSubscription() { return window.__pushSub; },
          async subscribe(o) { sub.options = { applicationServerKey: o.applicationServerKey.buffer }; window.__pushSub = sub; return sub; },
        };
        window.PushManager = function PushManager() {};
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
          ready: Promise.resolve({ pushManager }), register: async () => ({ update() {} }), addEventListener() {}, getRegistration: async () => null, controller: null,
        } });
        const N = { permission: 'default', requestPermission: async () => { N.permission = 'granted'; return 'granted'; } };
        window.Notification = N;
      });
    }
    await context.route('https://www.gstatic.com/firebasejs/**', (route) => {
      const file = path.join(FB_DIR, path.basename(new URL(route.request().url()).pathname));
      route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(file) });
    });
    await context.route('**/travel-planner/js/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: CONFIG }));
    await context.route('https://trip-ai.test/**', async (route) => {
      const r = route.request();
      const handler = await getProxy();
      const res = await handler(new Request(r.url(), { method: r.method(), headers: await r.allHeaders(), body: ['GET', 'HEAD'].includes(r.method()) ? undefined : r.postDataBuffer() }), proxyEnv);
      await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
    });
    await context.route(/nominatim|project-osrm|tile\.openstreetmap/, (route) => route.fulfill({ json: [] }));
    // Most checks read tile details, so start phones with tiles expanded (compact is tested separately).
    await context.addInitScript(() => { if (!localStorage.getItem('tp:settings')) localStorage.setItem('tp:settings', JSON.stringify({ tiles: 'full' })); });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/favicon|ERR_|Failed to load resource|update time that is in the future/.test(m.text())) errors.push(`${name}: ${m.text()}`);
    });
    page.shot = (n) => SHOTS && page.screenshot({ path: path.join(SHOTS, `cloud-${n}.png`) });
    return page;
  }
  const addActivity = async (page, title, start) => {
    await page.getByRole('button', { name: 'Add to the plan' }).click();
    await page.locator('.typegrid').getByRole('button', { name: 'Activity', exact: true }).click();
    await page.getByLabel('What').fill(title);
    await page.getByLabel('Starts').fill(start);
    await page.locator('#save-item').click();
    await page.locator('#sheet').waitFor({ state: 'hidden' });
  };

  let viewLink = '', adminLink = '';
  try {
    const alice = await phone('alice');
    const viewer = await phone('viewer', { push: true });
    const carol = await phone('carol');

    await check('admin creates a shared trip', async () => {
      await alice.goto(BASE);
      await alice.getByRole('heading', { name: 'Join a shared trip' }).waitFor();
      await alice.getByLabel('Trip name').fill('Rome');
      await alice.getByLabel('First day').fill('2026-12-01');
      await alice.getByLabel('Last day').fill('2026-12-04');
      await alice.getByRole('button', { name: 'Create trip' }).click();
      await alice.locator('#sync', { hasText: 'Shared · synced' }).waitFor({ timeout: 20000 });
      await alice.getByRole('button', { name: 'Add to the plan' }).waitFor();
      await addActivity(alice, 'Colosseum tour', '2026-12-02T10:00');
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByText('Colosseum tour').waitFor();
    });

    await check('admin sees a view link and an admin link', async () => {
      await alice.goto(`${BASE}#/trip`);
      viewLink = await alice.locator('#view-link').inputValue();
      // The trip's key is in the link, after the "#".
      assert.match(viewLink, /#\/join\/[0-9A-Za-z]{22}\/v\/[A-Za-z0-9_-]{43}$/);
      await alice.locator('.enc-box', { hasText: 'End-to-end encrypted' }).waitFor();
      await alice.getByRole('button', { name: 'Show admin link' }).click();
      adminLink = await alice.locator('#admin-link').inputValue();
      assert.match(adminLink, /#\/join\/[0-9A-Za-z]{22}\/[0-9A-Za-z]{24}\/[A-Za-z0-9_-]{43}$/);
      assert.equal(adminLink.split('/').pop(), viewLink.split('/').pop(), 'same key in both links');
      await alice.shot('01-share');
    });

    await check('view link: everything visible, nothing editable', async () => {
      await viewer.goto(viewLink);
      await viewer.locator('#sync', { hasText: 'View only' }).waitFor({ timeout: 20000 });
      assert.doesNotMatch(viewer.url(), /join/, 'link is cleared from the address bar');
      await viewer.goto(`${BASE}#/today/2026-12-02`);
      await viewer.getByText('Colosseum tour').waitFor();
      assert.equal(await viewer.getByRole('button', { name: 'Add to the plan' }).isVisible(), false, 'no + button');
      await viewer.getByRole('button', { name: /Colosseum tour/ }).click();
      await viewer.locator('.item-view').getByText(/👁 View only/).waitFor();
      assert.equal(await viewer.getByRole('button', { name: '✏️ Edit' }).count(), 0, 'no Edit');
      assert.equal(await viewer.locator('#save-item, #del-item').count(), 0, 'no Save or Delete');
      assert.equal(await viewer.locator('.item-view input, .item-view textarea').count(), 0, 'nothing to type in');
      await viewer.shot('02-viewer-item');
      await viewer.locator('.sticky-actions').getByRole('button', { name: 'Close' }).click();
      await viewer.goto(`${BASE}#/trip`);
      assert.equal(await viewer.locator('#show-admin').count(), 0, 'no admin link for viewers');
      assert.equal(await viewer.locator('#del-trip').count(), 0, 'cannot delete the trip');
      assert.ok(await viewer.getByLabel('Trip name').isDisabled());
      await viewer.goto(`${BASE}#/budget`);
      assert.equal(await viewer.getByRole('heading', { name: 'Budget settings' }).isVisible(), false);
    });

    await check('changes by the admin appear live on the viewer', async () => {
      await viewer.goto(`${BASE}#/today/2026-12-03`);
      await viewer.getByText('Nothing planned for this day.').first().waitFor();
      await alice.goto(`${BASE}#/today/2026-12-03`);
      await alice.goto(`${BASE}#/today`);
      await addActivity(alice, 'Vatican Museums', '2026-12-03T09:00');
      await viewer.getByText('Vatican Museums').waitFor({ timeout: 15000 });
    });

    await check('Today opens on today while the shared trip is still loading', async () => {
      await viewer.clock.setFixedTime(new Date(2026, 11, 3, 10, 0, 0));
      // No saved copy: the trip has to load before the days can be shown.
      await viewer.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tp:snap')).forEach((k) => localStorage.removeItem(k)));
      await viewer.goto(`${BASE}#/today`);
      await viewer.reload();
      await viewer.waitForFunction(() => document.querySelector('.daystrip a.sel')?.dataset.day === '2026-12-03', null, { timeout: 20000 });
      await viewer.waitForTimeout(500);
      const top = await viewer.locator('#day-2026-12-03').evaluate((el) => el.getBoundingClientRect().top);
      const head = await viewer.evaluate(() => document.querySelector('.topbar').offsetHeight + document.querySelector('.today-head').offsetHeight);
      assert.ok(Math.abs(top - head) < 40, `today's heading is at the top (${top} vs ${head})`);
      await viewer.clock.setFixedTime(new Date());
    });

    await check('the admin link (pasted in the app) makes another phone an admin', async () => {
      await carol.goto(`${BASE}#/trips`);
      await carol.getByLabel(/Paste the link/).fill(adminLink);
      await carol.getByRole('button', { name: 'Join' }).click();
      await carol.getByText('You can now edit this trip').waitFor({ timeout: 20000 });
      await carol.getByRole('button', { name: 'Add to the plan' }).waitFor();
      await carol.goto(`${BASE}#/today/2026-12-04`);
      await addActivity(carol, 'Trastevere dinner', '2026-12-04T20:00');
      await alice.goto(`${BASE}#/today/2026-12-04`);
      await alice.getByText('Trastevere dinner').waitFor({ timeout: 15000 });
    });

    await check('a new admin link cancels the old one; existing admins stay', async () => {
      await alice.goto(`${BASE}#/trip`);
      await alice.getByRole('button', { name: 'Show admin link' }).click();
      alice.once('dialog', (d) => d.accept());
      await alice.getByRole('button', { name: 'Make a new admin link' }).click();
      await alice.getByText('New admin link made').waitFor();
      const fresh = await alice.locator('#admin-link').inputValue();
      assert.notEqual(fresh, adminLink);
      const dave = await phone('dave');
      await dave.goto(adminLink);
      await dave.getByText('This admin link is no longer valid').waitFor({ timeout: 20000 });
      await dave.locator('#sync', { hasText: 'View only' }).waitFor();
      await carol.goto(`${BASE}#/today/2026-12-04`);
      await carol.getByRole('button', { name: 'Add to the plan' }).waitFor();
      await dave.context().close();
    });

    await check('documents attached by an admin can be opened by the viewer', async () => {
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByRole('button', { name: /Colosseum tour/ }).click();
      await alice.getByRole('button', { name: '✏️ Edit' }).click();
      await alice.locator('#docs input[type=file]:not([data-camera])').setInputFiles({ name: 'tickets.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 tickets') });
      await alice.locator('#docs').getByText('tickets.pdf').waitFor();
      await alice.getByRole('button', { name: 'Cancel' }).click();
      await alice.locator('.sticky-actions').getByRole('button', { name: 'Close' }).click();
      await viewer.goto(`${BASE}#/today/2026-12-02`);
      await viewer.getByText('📎 1 document').waitFor({ timeout: 15000 });
      await viewer.getByRole('button', { name: /Colosseum tour/ }).click();
      assert.equal(await viewer.locator('#sheet input[type=file]').count(), 0, 'viewer cannot add documents');
      assert.equal(await viewer.getByRole('button', { name: 'Remove tickets.pdf' }).count(), 0);
      await viewer.getByRole('button', { name: 'View tickets.pdf' }).click();
      await viewer.locator('.doc-view a', { hasText: 'Open' }).waitFor({ timeout: 15000 });
      await viewer.locator('.sticky-actions').getByRole('button', { name: 'Close' }).click();
    });

    // Reads the database directly, like someone with access to the Firebase console.
    const consoleRead = async (docPath) => {
      const r = await fetch(`http://127.0.0.1:8085/v1/projects/demo-trips/databases/(default)/documents/${docPath}?pageSize=300`, { headers: { authorization: 'Bearer owner' } });
      assert.ok(r.ok, `read ${docPath}: ${r.status}`);
      return r.json();
    };
    const tripIdOf = (link) => link.match(/join\/([0-9A-Za-z]{22})/)[1];

    await check('end-to-end encryption: the database only holds scrambled text', async () => {
      const id = tripIdOf(viewLink);
      const trip = JSON.stringify(await consoleRead(`trips/${id}`));
      assert.doesNotMatch(trip, /Rome|2026-12-01/, 'trip name and dates are sealed');
      assert.match(trip, /e1\./);
      const items = JSON.stringify(await consoleRead(`trips/${id}/items`));
      for (const word of ['Colosseum', 'Vatican', 'Trastevere', 'activity', '2026-12-02T10']) assert.ok(!items.includes(word), `"${word}" is readable in the bookings`);
      const files = await consoleRead(`trips/${id}/files`);
      assert.doesNotMatch(JSON.stringify(files), /tickets|pdf/i, 'document names are sealed');
      const fid = files.documents[0].name.split('/').pop();
      const chunks = await consoleRead(`trips/${id}/files/${fid}/chunks`);
      const bytes = Buffer.from(chunks.documents[0].fields.b.bytesValue, 'base64');
      assert.ok(!bytes.toString('latin1').includes('%PDF'), 'the document itself is encrypted');
    });

    await check('a phone without the key sees the trip locked; the full link unlocks it', async () => {
      const eve = await phone('eve');
      await eve.goto(`${BASE}#/join/${tripIdOf(viewLink)}`);
      await eve.getByRole('heading', { name: '🔒 This trip is locked' }).waitFor({ timeout: 20000 });
      await eve.locator('#sync', { hasText: '🔒 Locked' }).waitFor();
      assert.equal(await eve.getByText('Colosseum').count(), 0);
      await eve.goto(viewLink);
      await eve.goto(`${BASE}#/today/2026-12-02`);
      await eve.getByText('Colosseum tour').waitFor({ timeout: 20000 });
      await eve.context().close();
    });

    await check('a trip shared before encryption: an admin encrypts it, and old links stop opening it', async () => {
      // Sign-in ids so far (from the test sign-in server), to find the new phone's.
      const uids = async () => {
        const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/projects/demo-trips/accounts:batchGet?maxResults=500', { headers: { authorization: 'Bearer owner' } });
        return ((await r.json()).users || []).map((u) => u.localId);
      };
      const before = new Set(await uids());
      const frank = await phone('frank');
      const old = 'OLDtrip0000000000000ab';
      const oldLink = `${BASE}#/join/${old}`;
      // Opening the link signs this phone in (the trip appears once it's written below).
      await frank.goto(oldLink);
      let uid = '';
      for (let i = 0; i < 60 && !uid; i++) {
        uid = (await uids()).find((u) => !before.has(u)) || '';
        if (!uid) await frank.waitForTimeout(250);
      }
      assert.ok(uid, 'signed in');
      const put = async (docPath, fields) => {
        const body = { fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === 'number' ? { integerValue: String(v) } : { stringValue: v }])) };
        const r = await fetch(`http://127.0.0.1:8085/v1/projects/demo-trips/databases/(default)/documents/${docPath}`, { method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify(body) });
        assert.ok(r.ok, `write ${docPath}: ${r.status} ${await r.text()}`);
      };
      await put(`trips/${old}`, { owner: uid, name: 'Paris', start: '2026-12-10', end: '2026-12-12' });
      await put(`trips/${old}/admins/${uid}`, { at: 'now' });
      await put(`trips/${old}/invites/oldInviteCode00000000000`, { at: 'now' });
      await put(`trips/${old}/items/louvre`, { type: 'activity', title: 'Louvre', start: '2026-12-11T10:00' });
      await put(`trips/${old}/todos/t1`, { text: 'Book the Eiffel Tower' });
      await frank.goto(`${BASE}#/today/2026-12-11`);
      await frank.getByText('Louvre').first().waitFor({ timeout: 20000 });
      await frank.goto(`${BASE}#/trip`);
      const box = frank.locator('.enc-box', { hasText: 'Not encrypted' });
      await box.waitFor();
      frank.once('dialog', (d) => d.accept());
      await box.getByRole('button', { name: 'Encrypt this trip' }).click();
      await frank.getByText('Trip encrypted. Send everyone the new links.').waitFor({ timeout: 20000 });
      await frank.locator('.enc-box', { hasText: 'End-to-end encrypted' }).waitFor();
      const newLink = await frank.locator('#view-link').inputValue();
      assert.match(newLink, /\/v\/[A-Za-z0-9_-]{43}$/);
      // Nothing readable is left in the database.
      const dump = JSON.stringify([await consoleRead(`trips/${old}`), await consoleRead(`trips/${old}/items`), await consoleRead(`trips/${old}/todos`)]);
      for (const word of ['Paris', 'Louvre', 'Eiffel', '2026-12-11T10']) assert.ok(!dump.includes(word), `"${word}" is still readable`);
      // This phone still sees everything.
      await frank.goto(`${BASE}#/today/2026-12-11`);
      await frank.getByText('Louvre').first().waitFor();
      // The old link no longer opens it; the new one does.
      const gina = await phone('gina');
      await gina.goto(oldLink);
      await gina.getByRole('heading', { name: '🔒 This trip is locked' }).waitFor({ timeout: 20000 });
      await gina.goto(newLink);
      await gina.goto(`${BASE}#/today/2026-12-11`);
      await gina.getByText('Louvre').first().waitFor({ timeout: 20000 });
      await gina.context().close();
      await frank.context().close();
    });

    await check('shared AI key: a view-only phone uses the trip chat through the AI server', async () => {
      await viewer.goto(`${BASE}#/trip`);
      await viewer.getByText('On for everyone on this trip').waitFor({ timeout: 20000 });
      await viewer.getByRole('button', { name: 'Ask about this trip' }).click();
      await viewer.getByLabel('Your question').fill('When is the Colosseum tour?');
      await viewer.getByLabel('Your question').press('Enter');
      await viewer.locator('.msg.bot strong', { hasText: '10:00' }).waitFor({ timeout: 20000 });
      const up = upstreamCalls.at(-1);
      assert.equal(up.headers.get('x-api-key'), 'sk-ant-server-key', 'the server adds the real key');
      assert.equal(up.headers.get('authorization'), null, 'the phone\'s sign-in token is not passed to Anthropic');
      assert.match(JSON.stringify(up.body.system), /Colosseum tour/);
      // Daily limit (3 in this test): two more answers, then the limit message.
      for (const q of ['Second question?', 'Third question?']) {
        await viewer.getByLabel('Your question').fill(q);
        await viewer.getByLabel('Your question').press('Enter');
        await viewer.locator('.msg.bot').nth(upstreamCalls.length - 1).waitFor({ timeout: 20000 });
        await viewer.locator('#chat-send:not([disabled])').waitFor();
      }
      await viewer.getByLabel('Your question').fill('Fourth question?');
      await viewer.getByLabel('Your question').press('Enter');
      await viewer.getByText(/this phone has used today's 3 AI requests/).waitFor({ timeout: 20000 });
      assert.equal(upstreamCalls.length, 3);
      await viewer.shot('03-shared-ai');
      await viewer.locator('#sheet').getByRole('button', { name: 'Close' }).click();
    });

    await check('ideas saved from the chat are shared live; viewers can\'t change them', async () => {
      await alice.goto(`${BASE}#/plan`);
      await alice.getByRole('button', { name: 'Ask about this trip' }).click();
      await alice.getByLabel('Your question').fill('Any ideas for gelato?');
      await alice.getByLabel('Your question').press('Enter');
      const card = alice.locator('.place-card', { hasText: 'Gelateria del Teatro' });
      await card.getByRole('button', { name: /Save idea/ }).click();
      await card.getByText('✓ In Ideas').waitFor({ timeout: 15000 });
      await alice.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      // Appears on the viewer's Ideas screen, without edit buttons.
      await viewer.goto(`${BASE}#/ideas`);
      await viewer.locator('#ideas').getByText('Gelateria del Teatro').waitFor({ timeout: 15000 });
      assert.equal(await viewer.locator('#ideas').getByRole('button', { name: 'Remove' }).count(), 0);
      // The admin removes it; it disappears for the viewer too.
      assert.equal(await viewer.locator('#idea-add').count(), 0, 'no add form on view-only phones');
      await alice.goto(`${BASE}#/ideas`);
      await alice.locator('#ideas').getByText('Gelateria del Teatro').waitFor();
      alice.once('dialog', (d) => d.accept());
      await alice.locator('#ideas').getByRole('button', { name: 'Remove' }).click();
      await alice.locator('#ideas').getByText('Gelateria del Teatro').waitFor({ state: 'detached', timeout: 15000 });
      await viewer.locator('#ideas-empty').waitFor({ timeout: 15000 });
    });

    await check('packing: a view-only phone ticks items; the admin sees it live', async () => {
      await alice.goto(`${BASE}#/packing`);
      await alice.getByLabel('What to take').fill('Passport');
      await alice.getByLabel('For').selectOption('shared');
      await alice.getByLabel('What to take').press('Enter');
      await alice.locator('.pk', { hasText: 'Passport' }).waitFor({ timeout: 15000 });
      await viewer.goto(`${BASE}#/packing`);
      await viewer.locator('.pk', { hasText: 'Passport' }).getByRole('checkbox').check({ timeout: 15000 });
      await alice.locator('.pk.done', { hasText: 'Passport' }).waitFor({ timeout: 15000 });
      await alice.getByText('1 of 1 packed').waitFor();
    });

    await check('to-do list: a view-only phone adds and ticks; the admin sees it live', async () => {
      await viewer.goto(`${BASE}#/todo`);
      await viewer.getByLabel('What to do').fill('Buy travel insurance');
      await viewer.getByRole('button', { name: 'Add', exact: true }).click();
      await alice.goto(`${BASE}#/todo`);
      await alice.locator('.todo', { hasText: 'Buy travel insurance' }).waitFor({ timeout: 15000 });
      await viewer.locator('.todo', { hasText: 'Buy travel insurance' }).getByRole('checkbox').check({ timeout: 15000 });
      await alice.locator('.todo.done', { hasText: 'Buy travel insurance' }).waitFor({ timeout: 15000 });
      await alice.getByText('1 of 1 done').waitFor();
    });

    await check('spending: a view-only phone logs spending; the admin sees it in the budget live', async () => {
      await viewer.goto(`${BASE}#/budget`);
      await viewer.getByRole('button', { name: '＋ Add spending' }).click();
      const form = viewer.locator('#spend-form');
      await form.getByLabel('Amount').fill('18.50');
      await form.getByLabel('What for').fill('Gelato for everyone');
      await form.getByRole('button', { name: 'Save' }).click();
      await alice.goto(`${BASE}#/budget`);
      await alice.locator('#spending .cost-row', { hasText: 'Gelato for everyone' }).waitFor({ timeout: 15000 });
      await alice.locator('.small-kpis', { hasText: 'Spent on the trip' }).waitFor();
    });

    await check('spending appears without a restart once the rules are published', async () => {
      const fsRules = async (content) => {
        const r = await fetch('http://127.0.0.1:8085/emulator/v1/projects/demo-trips:securityRules', {
          method: 'PUT', body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content }] } }),
        });
        assert.ok(r.ok, `rules update ${r.status}`);
      };
      const full = fs.readFileSync(path.join(__dirname, '../../travel-planner/firestore.rules'), 'utf8');
      const start = full.indexOf('      match /expenses/');
      const end = full.indexOf('      match /items/');
      try {
        // The old rules (no spending): the app opens with an empty, refused list.
        await fsRules(full.slice(0, start) + full.slice(end));
        await alice.goto(`${BASE}#/today`);
        await alice.reload();
        await alice.goto(`${BASE}#/budget`);
        await alice.getByRole('heading', { name: 'Budget', level: 1 }).waitFor({ timeout: 15000 });
        await alice.locator('#spending').getByText(/anything that isn't a booking/).waitFor({ timeout: 15000 });
        await alice.waitForTimeout(3000);
        assert.equal(await alice.locator('#spending .cost-row', { hasText: 'Gelato' }).count(), 0, 'the old rules should hide spending');
      } finally {
        await fsRules(full);
      }
      // The rules are published; someone else logs spending; it shows up here by itself.
      await viewer.goto(`${BASE}#/budget`);
      await viewer.getByRole('button', { name: '＋ Add spending' }).click();
      await viewer.locator('#spend-form').getByLabel('Amount').fill('64');
      await viewer.locator('#spend-form').getByLabel('What for').fill('Fondue night');
      await viewer.locator('#spend-form').getByRole('button', { name: 'Save' }).click();
      await viewer.locator('#spending .cost-row', { hasText: 'Fondue night' }).waitFor({ timeout: 15000 });
      await alice.locator('#spending .cost-row', { hasText: 'Fondue night' }).waitFor({ timeout: 90000 });
    });

    await check('reminders: a phone turns them on, the server gets the plan\'s reminders and sends them when due', async () => {
      const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
      await alice.goto(`${BASE}#/today`);
      await addActivity(alice, 'Sistine Chapel', `${day(10)}T10:00`);
      await viewer.goto(`${BASE}#/trip`);
      const card = viewer.locator('#reminders');
      await card.getByRole('heading', { name: '🔔 Reminders' }).waitFor();
      await card.locator('.rem-next li', { hasText: /In 1 hour: / }).first().waitFor({ timeout: 15000 });
      await viewer.shot('reminders-off');
      await card.getByLabel(/Payments due/).uncheck();
      await card.getByRole('button', { name: /Turn on reminders/ }).click();
      await card.getByText('✅ On for this phone').waitFor({ timeout: 15000 });
      if (process.env.SHOTS) await card.screenshot({ path: path.join(process.env.SHOTS, 'cloud-reminders-card.png') });

      const kv = proxyEnv.USAGE.m;
      const subsKey = [...kv.keys()].find((k) => k.startsWith('p:subs:'));
      const tripId = subsKey.slice('p:subs:'.length);
      const subs = Object.values(JSON.parse(kv.get(subsKey)));
      assert.equal(subs.length, 1);
      assert.equal(subs[0].endpoint, 'https://fcm.googleapis.com/fcm/send/fake-phone');
      assert.ok(!subs[0].kinds.includes('payment') && subs[0].kinds.includes('leave'));
      // The trip is encrypted, so the server only gets sealed reminder text; the phone unlocks it.
      const tripKey = JSON.parse(await viewer.evaluate(() => localStorage.getItem('tp:mytrips'))).find((t) => t.id === tripId).key;
      const unseal = async (text) => {
        const b = (x) => Buffer.from(x.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
        const raw = b(text.slice(3));
        const k = await crypto.subtle.importKey('raw', b(tripKey), 'AES-GCM', false, ['decrypt']);
        const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: Buffer.from(`push/${tripId}`) }, k, raw.subarray(12));
        return JSON.parse(Buffer.from(pt).toString());
      };
      const sched = async (re) => {
        for (let i = 0; i < 60; i++) {
          const v = kv.get(`p:sched:${tripId}`);
          if (v) {
            const list = JSON.parse(v).reminders;
            const open = await Promise.all(list.map(async (r) => ({ ...r, ...(await unseal(r.body)) })));
            if (open.some((r) => re.test(r.t))) {
              assert.doesNotMatch(v, re, 'the server can\'t read the reminder');
              return open;
            }
          }
          await new Promise((r) => setTimeout(r, 250));
        }
        throw new Error(`no reminder matching ${re}`);
      };
      const list = await sched(/Sistine/);
      const vatican = list.find((r) => /Sistine/.test(r.t));
      assert.match(vatican.title, /^(🧭|✈️|☀️)/, 'a general title only');

      // Test message.
      await card.getByRole('button', { name: 'Send a test' }).click();
      await viewer.getByText('Test sent: it should arrive').waitFor();
      assert.equal(pushes.length, 1);
      assert.match(pushes[0].headers.authorization, /^vapid t=/);

      // A change on another phone reaches the server's list too.
      await addActivity(alice, 'Borghese Gallery', `${day(11)}T15:00`);
      await sched(/Borghese/);

      // When it's due, the cron sends it (once).
      const { sendDue } = await import('../worker-loader.mjs');
      const handler = await getProxy();
      void handler;
      const send = (now) => sendDue(proxyEnv, { now, fetchImpl: async (url, init) => { pushes.push({ url: String(url), headers: init.headers }); return new Response(null, { status: 201 }); } });
      assert.ok((await send(vatican.at + 60000)).sent >= 1);
      assert.equal((await send(vatican.at + 120000)).sent, 0);

      // Opening a notification goes to that day of that trip.
      await viewer.goto(`${BASE}#/today/${day(10)}/${tripId}`);
      await viewer.getByText('Sistine Chapel').first().waitFor();

      await viewer.goto(`${BASE}#/trip`);
      await card.getByRole('button', { name: 'Turn off' }).click();
      await card.getByRole('button', { name: /Turn on reminders/ }).waitFor();
      assert.equal(kv.get(subsKey), undefined);
    });

    await check('place search uses Google Maps through the trip server; directions use the Google place', async () => {
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByRole('button', { name: 'Add to the plan' }).click();
      await alice.locator('.typegrid').getByRole('button', { name: 'Activity', exact: true }).click();
      await alice.getByLabel('What').fill('Colosseum visit');
      await alice.getByLabel('Starts').fill('2026-12-03T09:00');
      const field = alice.locator('.place-field', { has: alice.locator('.lbl', { hasText: 'Where' }) });
      await field.getByRole('searchbox').fill('colosseum');
      await field.getByRole('button', { name: 'Search' }).click();
      await field.getByText('Results from Google Maps').waitFor({ timeout: 15000 });
      assert.equal(placeCalls.at(-1).textQuery, 'colosseum');
      await field.locator('.place-results button', { hasText: 'Piazza del Colosseo' }).click();
      const go = field.locator('.place-chosen a', { hasText: 'Directions' });
      assert.equal(await go.getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=41.8902%2C12.4922&destination_place_id=ChIJcolosseum');
      await alice.locator('#save-item').click();
      await alice.locator('#sheet').waitFor({ state: 'hidden' });
      // Without Google on the server, search falls back to OpenStreetMap.
      const key = proxyEnv.GOOGLE_MAPS_API_KEY;
      delete proxyEnv.GOOGLE_MAPS_API_KEY;
      await alice.reload();
      await alice.getByRole('button', { name: 'Add to the plan' }).click();
      await alice.locator('.typegrid').getByRole('button', { name: 'Activity', exact: true }).click();
      const f2 = alice.locator('.place-field', { has: alice.locator('.lbl', { hasText: 'Where' }) });
      const n = placeCalls.length;
      await f2.getByRole('searchbox').fill('trevi fountain');
      await f2.getByRole('button', { name: 'Search' }).click();
      await f2.getByText('No matches').waitFor({ timeout: 15000 }); // the simulated OpenStreetMap finds nothing
      assert.equal(placeCalls.length, n, 'Google not asked');
      await alice.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      proxyEnv.GOOGLE_MAPS_API_KEY = key;
    });

    await check('flight look-up uses airline schedules (AeroDataBox) through the trip server', async () => {
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByRole('button', { name: 'Add to the plan' }).click();
      await alice.locator('.typegrid').getByRole('button', { name: 'Flight', exact: true }).click();
      await alice.locator('#fl-number').fill('ba2582');
      await alice.locator('#fl-date').fill('2026-12-19');
      const before = upstreamCalls.length;
      await alice.getByRole('button', { name: /Find flight/ }).click();
      await alice.getByText('Filled in from airline schedules (AeroDataBox)').waitFor({ timeout: 15000 });
      assert.equal(upstreamCalls.length, before, 'no AI web search needed');
      assert.equal(await alice.getByLabel('Departs (local time)').inputValue(), '2026-12-19T07:20');
      assert.equal(await alice.getByLabel('Arrives (local time)').inputValue(), '2026-12-19T10:25');
      assert.equal(await alice.getByLabel('Departure terminal').inputValue(), 'S');
      assert.equal(await alice.getByLabel('Airline').inputValue(), 'British Airways');
      await alice.locator('.place-field', { hasText: 'London Gatwick (LGW)' }).waitFor();
      await alice.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
    });

    await check('live flight status comes from the airline schedule, checked automatically the day before', async () => {
      await alice.clock.setFixedTime(new Date(2026, 11, 18, 10, 0, 0));
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByRole('button', { name: 'Add to the plan' }).click();
      await alice.locator('.typegrid').getByRole('button', { name: 'Flight', exact: true }).click();
      await alice.locator('#fl-number').fill('BA2582');
      await alice.locator('#fl-date').fill('2026-12-19');
      await alice.getByRole('button', { name: /Find flight/ }).click();
      await alice.getByText('Filled in from airline schedules (AeroDataBox)').waitFor({ timeout: 15000 });
      const ai = upstreamCalls.length;
      const looked = flightLookups;
      await alice.locator('#save-item').click();
      await alice.locator('#sheet').waitFor({ state: 'hidden' });
      await alice.goto(`${BASE}#/today/2026-12-19`);
      const tile = alice.locator('#day-2026-12-19 .ev', { hasText: /Fly London Gatwick/ });
      await tile.getByText(/Delayed 30 min · departs 07:50/).waitFor({ timeout: 15000 });
      await tile.getByText(/Airline schedule \(AeroDataBox\)/).waitFor();
      // 07:20 London → 10:25 Innsbruck (an hour ahead): a 2 h 5 min flight.
      await tile.getByText(/arrives 10:25 · 2 h 5 min flight/).waitFor();
      assert.equal(flightLookups, looked + 1, 'one schedule look-up, by itself');
      assert.equal(upstreamCalls.length, ai, 'no AI web search');
      await alice.clock.resume();
    });

    await check('offline start: the saved copy shows, edits wait, and it reconnects by itself', async () => {
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.locator('#sync', { hasText: 'Shared · synced' }).waitFor({ timeout: 20000 });
      await alice.getByText('Colosseum tour').first().waitFor();
      await alice.waitForTimeout(1200); // the copy is saved shortly after each update
      // No signal: the sync library can't be downloaded.
      await alice.route('https://www.gstatic.com/firebasejs/**', (r) => r.abort('internetdisconnected'));
      await alice.reload();
      await alice.locator('#sync', { hasText: 'Offline copy' }).waitFor({ timeout: 20000 });
      await alice.getByText('Colosseum tour').first().waitFor();
      await alice.goto(`${BASE}#/todo`);
      await alice.getByLabel('What to do').fill('Buy euros');
      await alice.getByRole('button', { name: 'Add', exact: true }).click();
      await alice.getByText(/changes can't be saved/).waitFor();
      // Back online: it connects and shows the live trip without reopening.
      await alice.unroute('https://www.gstatic.com/firebasejs/**');
      await alice.evaluate(() => window.dispatchEvent(new Event('online')));
      await alice.locator('#sync', { hasText: 'Shared · synced' }).waitFor({ timeout: 20000 });
    });

    await check('viewer can remove the trip from their phone only', async () => {
      await viewer.goto(`${BASE}#/trip`);
      viewer.once('dialog', (d) => d.accept());
      await viewer.getByRole('button', { name: 'Remove from this device' }).click();
      await viewer.getByRole('heading', { name: 'Your trips' }).waitFor();
      await alice.goto(`${BASE}#/today/2026-12-02`);
      await alice.getByText('Colosseum tour').waitFor();
    });

    await check('no errors in the console', async () => {
      assert.deepEqual(errors, []);
    });
  } finally {
    await browser.close();
    server.kill();
  }

  for (const r of results) console.log(r.join('  '));
  const failed = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
