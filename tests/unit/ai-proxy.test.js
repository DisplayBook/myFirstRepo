import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { makeHandler, verifyFirebaseToken, checkBody } from '../worker-loader.mjs';

test('proxy: the deployable file only exports fetch and scheduled', () => {
  assert.deepEqual(Object.keys(worker), ['fetch', 'scheduled']);
});

const PROJECT = 'my-travel-planner-57cef';
const ORIGIN = 'https://displaybook.github.io';
const TRIP = 'Trip0123456789abcdefABCD';
const HH = 'House0123456789abcdefABCD';
const now = () => Math.floor(Date.now() / 1000);
const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

// A real RSA key pair stands in for Google's token signing key.
const { publicKey, privateKey } = await crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };

async function token(claims = {}, { kid = 'k1', key = privateKey } = {}) {
  const h = b64url(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' }));
  const p = b64url(JSON.stringify({
    iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, sub: 'phone-1', iat: now() - 10, exp: now() + 3600, ...claims,
  }));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(new Uint8Array(sig))}`;
}

/** Outbound fetch: Google keys, Firestore membership, Anthropic. */
function fakeFetch({ members = { [`trips/${TRIP}`]: true }, upstream } = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('securetoken@system')) return Response.json({ keys: [jwk] }, { headers: { 'cache-control': 'max-age=600' } });
    if (String(url).includes('firestore')) {
      const path = String(url).split('/documents/')[1];
      return members[path] ? Response.json({ name: path }) : Response.json({ error: { status: 'PERMISSION_DENIED' } }, { status: 403 });
    }
    if (String(url).startsWith('https://api.anthropic.com/')) {
      return upstream ? upstream(url, init) : new Response('event: message_stop\ndata: {}\n\n', { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' } });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  fn.calls = calls;
  return fn;
}

const goodBody = { model: 'claude-opus-5-5', max_tokens: 16000, messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 3 }, { name: 'report_day_brief', input_schema: {} }] };
async function req({ tok, body = goodBody, origin = ORIGIN, trip = TRIP, method = 'POST', path = '/v1/messages?beta=true' } = {}) {
  return new Request(`https://trip-ai.example.workers.dev${path}`, {
    method,
    headers: { origin, authorization: `Bearer ${tok ?? await token()}`, 'x-trip-id': trip, 'content-type': 'application/json', 'anthropic-version': '2026-10-21', 'anthropic-beta': 'server-side-fallback-2026-07-01' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}
const env = (extra = {}) => ({ ANTHROPIC_API_KEY: 'sk-ant-secret', ...extra });
const msg = async (res) => (await res.json()).error.message;

class FakeKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k) ?? null; }
  async put(k, v) { this.m.set(k, v); }
}

test('proxy: verifies real Firebase-style tokens', async () => {
  const f = fakeFetch();
  assert.equal(await verifyFirebaseToken(await token(), PROJECT, f), 'phone-1');
  await assert.rejects(verifyFirebaseToken(await token({ aud: 'other' }), PROJECT, f), /another project/);
  await assert.rejects(verifyFirebaseToken(await token({ exp: now() - 5 }), PROJECT, f), /expired/);
  await assert.rejects(verifyFirebaseToken(await token({}, { kid: 'nope' }), PROJECT, f), /unknown signing key/);
  const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  await assert.rejects(verifyFirebaseToken(await token({}, { key: other.privateKey }), PROJECT, f), /bad signature/);
  await assert.rejects(verifyFirebaseToken('not.a.token', PROJECT, f));
});

test('proxy: a phone on the trip gets the answer; the real key is added, the token is not passed on', async () => {
  const f = fakeFetch();
  const res = await makeHandler({ fetch: f })(await req(), env());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  assert.match(await res.text(), /message_stop/);
  const up = f.calls.find((c) => c.url.startsWith('https://api.anthropic.com/'));
  assert.equal(up.url, 'https://api.anthropic.com/v1/messages?beta=true');
  assert.equal(up.init.headers.get('x-api-key'), 'sk-ant-secret');
  assert.equal(up.init.headers.get('authorization'), null);
  assert.equal(up.init.headers.get('anthropic-beta'), 'server-side-fallback-2026-07-01');
  assert.equal(up.init.headers.get('anthropic-version'), '2026-10-21');
  const fs = f.calls.find((c) => c.url.includes('firestore'));
  assert.match(fs.init.headers.authorization, /^Bearer ey/, 'membership is checked with the phone\'s own token');
});

test('proxy: refuses other web addresses, bad tokens and phones not on the trip', async () => {
  const h = makeHandler({ fetch: fakeFetch() });
  let res = await h(await req({ origin: 'https://evil.example' }), env());
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  res = await h(await req({ tok: 'garbage' }), env());
  assert.equal(res.status, 401);
  assert.match(await msg(res), /^Trip AI: sign-in not accepted/);
  res = await h(await req({ trip: 'Other0123456789abcdefABCD' }), env());
  assert.equal(res.status, 403);
  assert.match(await msg(res), /not on that trip/);
  res = await h(await req({ trip: 'bad' }), env());
  assert.equal(res.status, 403);
});

test('proxy: "admins" mode needs an admin entry', async () => {
  const notAdmin = makeHandler({ fetch: fakeFetch() });
  let res = await notAdmin(await req(), env({ ACCESS: 'admins' }));
  assert.equal(res.status, 403);
  assert.match(await msg(res), /admins only/);
  const admin = makeHandler({ fetch: fakeFetch({ members: { [`trips/${TRIP}/admins/phone-1`]: true } }) });
  res = await admin(await req(), env({ ACCESS: 'admins' }));
  assert.equal(res.status, 200);
});

test('proxy: only the requests the app makes are passed on', async () => {
  assert.equal(checkBody(goodBody), '');
  assert.match(checkBody({ ...goodBody, model: 'claude-fable-5-2' }), /model/);
  assert.match(checkBody({ ...goodBody, max_tokens: 64000 }), /max_tokens/);
  assert.match(checkBody({ ...goodBody, tools: [{ type: 'code_execution_20260521', name: 'code_execution' }] }), /tool not allowed/);
  assert.match(checkBody({ ...goodBody, tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 50 }] }), /tool not allowed/);
  assert.match(checkBody({ ...goodBody, messages: [] }), /messages/);
  const h = makeHandler({ fetch: fakeFetch() });
  const res = await h(await req({ body: { ...goodBody, model: 'claude-fable-5-2' } }), env());
  assert.equal(res.status, 400);
  const other = await h(await req({ path: '/v1/models' }), env());
  assert.equal(other.status, 404);
});

test('proxy: daily limit per phone', async () => {
  const kv = new FakeKV();
  const h = makeHandler({ fetch: fakeFetch() });
  const e = env({ USAGE: kv, DAILY_LIMIT: '2' });
  assert.equal((await h(await req(), e)).status, 200);
  assert.equal((await h(await req(), e)).status, 200);
  const res = await h(await req(), e);
  assert.equal(res.status, 429);
  assert.match(await msg(res), /used today's 2 AI requests/);
  const other = await h(await req({ tok: await token({ sub: 'phone-2' }) }), e);
  assert.equal(other.status, 200, 'other phones have their own allowance');
});

test('proxy: CORS preflight and missing key', async () => {
  const h = makeHandler({ fetch: fakeFetch() });
  const pre = await h(new Request('https://w.dev/v1/messages', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-headers': 'authorization,x-trip-id' } }), env());
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-headers'), 'authorization,x-trip-id');
  const res = await h(await req(), {});
  assert.equal(res.status, 500);
  assert.match(await msg(res), /no Anthropic key yet/);
});

test('proxy: the finance adviser checks household membership instead of a trip', async () => {
  const hreq = async (hid, extra = {}) => new Request('https://trip-ai.example.workers.dev/v1/messages?beta=true', {
    method: 'POST',
    headers: { origin: ORIGIN, authorization: `Bearer ${await token()}`, 'x-household-id': hid, 'content-type': 'application/json', ...extra },
    body: JSON.stringify(goodBody),
  });
  const f = fakeFetch({ members: { [`households/${HH}`]: true } });
  const h = makeHandler({ fetch: f });
  let res = await h(await hreq(HH), env());
  assert.equal(res.status, 200);
  assert.ok(f.calls.some((c) => c.url.endsWith(`/documents/households/${HH}`)));
  assert.ok(!f.calls.some((c) => c.url.includes('/documents/trips/')), 'no trip check for a household');
  // "admins" mode is about trips: it does not apply to households.
  res = await h(await hreq(HH), env({ ACCESS: 'admins' }));
  assert.equal(res.status, 200);
  res = await h(await hreq('Other0123456789abcdefABCD'), env());
  assert.equal(res.status, 403);
  assert.match(await msg(res), /not in that household/);
  res = await h(await hreq('bad'), env());
  assert.equal(res.status, 403);
  // The household header does not open the trip-only features.
  const push = await h(new Request('https://trip-ai.example.workers.dev/v1/places', {
    method: 'POST', headers: { origin: ORIGIN, authorization: `Bearer ${await token()}`, 'x-household-id': HH }, body: '{}',
  }), env());
  assert.equal(push.status, 403);
  // Preflight allows the header.
  const pre = await h(new Request('https://trip-ai.example.workers.dev/v1/messages', { method: 'OPTIONS', headers: { origin: ORIGIN } }), env());
  assert.match(pre.headers.get('access-control-allow-headers'), /x-household-id/);
});

// ---------- car reviews (Lease Compare) ----------

const reviewReq = (body, origin = ORIGIN, path = 'car-review') => new Request(`https://trip-ai.example.workers.dev/v1/${path}`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const PARKERS = 'https://www.parkers.co.uk/kia/ev4/review/';
const review = (o = {}) => ({ url: PARKERS, covers: 'Kia EV4, 2026', rating: '4.5 out of 5', summary: 'Good.', good: ['a', 'b', 'c', 'd'], bad: [], ...o });
const searched = { type: 'web_search_tool_result', content: [{ type: 'web_search_result', url: PARKERS }, { type: 'web_search_result', url: 'https://example.com/kia' }] };
const reported = (reviews) => ({ stop_reason: 'tool_use', content: [searched, { type: 'tool_use', name: 'report_car_reviews', input: { reviews } }] });

test('car reviews: only real results from the allowed sites, and the answer is kept', async () => {
  const f = fakeFetch({ upstream: () => Response.json(reported([
    review(), review({ rating: '1/5' }), review({ url: 'https://example.com/kia' }), review({ url: 'https://www.whatcar.com/made-up' }),
  ])) });
  const e = env({ USAGE: new FakeKV() });
  const handle = makeHandler({ fetch: f });
  const data = await (await handle(reviewReq({ make: 'Kia', model: 'EV4' }), e)).json();
  assert.deepEqual(data.reviews.map((r) => [r.site, r.rating, r.good.length]), [['Parkers', '4.5/5', 3]]);
  const sent = JSON.parse(f.calls[0].init.body);
  assert.deepEqual(sent.system[0].cache_control, { type: 'ephemeral' }, 'pages already read are not charged in full again');
  assert.deepEqual(sent.tools[0].allowed_domains, ['whatcar.com', 'autoexpress.co.uk', 'parkers.co.uk']);
  assert.deepEqual(await (await handle(reviewReq({ make: 'KIA', model: ' ev4 ' }), e)).json(), data);
  assert.equal(f.calls.length, 1, 'the second look-up comes from the saved copy');
});

test('car reviews: continues a paused search, and asks again if there was no report', async () => {
  const replies = [{ stop_reason: 'pause_turn', content: [searched] }, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] }, { stop_reason: 'tool_use', content: [{ type: 'tool_use', name: 'report_car_reviews', input: { reviews: [review()] } }] }];
  const f = fakeFetch({ upstream: () => Response.json(replies.shift()) });
  const data = await (await makeHandler({ fetch: f })(reviewReq({ make: 'Kia', model: 'EV4' }), env({ USAGE: new FakeKV() }))).json();
  assert.equal(data.reviews.length, 1);
  assert.deepEqual(JSON.parse(f.calls[2].init.body).messages.map((m) => m.role), ['user', 'assistant', 'assistant', 'user']);
});

test('car reviews: refuses other addresses, odd input and look-ups over the daily limit', async () => {
  const f = fakeFetch({ upstream: () => Response.json(reported([])) });
  const handle = makeHandler({ fetch: f });
  const e = env({ USAGE: new FakeKV(), REVIEW_DAILY_LIMIT: '1' });
  assert.equal((await handle(reviewReq({ make: 'Kia', model: 'EV4' }, 'https://evil.example'), e)).status, 403);
  for (const model of ['', 'x'.repeat(61), 'EV4"}', '<b>', undefined]) assert.equal((await handle(reviewReq({ make: 'Kia', model }), e)).status, 400);
  assert.equal((await handle(reviewReq({ make: 'Kia', model: 'EV4' }), env())).status, 500, 'needs somewhere to count');
  assert.equal(f.calls.length, 0);
  assert.equal((await handle(reviewReq({ make: 'Kia', model: 'EV4' }), e)).status, 200);
  assert.equal((await handle(reviewReq({ make: 'Kia', model: 'EV6' }), e)).status, 429);
  assert.notEqual((await handle(reviewReq({ make: 'Kia', model: 'EV6' }, ORIGIN, 'car-prices'), e)).status, 429, 'each kind has its own limit');
  assert.equal((await makeHandler({ fetch: fakeFetch({ upstream: () => new Response('no', { status: 529 }) }) })(reviewReq({ make: 'Kia', model: 'EV4' }), env({ USAGE: new FakeKV() }))).status, 502);
});

const OPENED = 'https://www.kia.example/sportage/specs';
const opened = { type: 'web_fetch_tool_result', content: { type: 'web_fetch_result', url: OPENED, content: {} } };

test('car details: figures are tidied, and the year and version are part of the question', async () => {
  const input = {
    specs: { length: 4515, boot: 0, seats: 5 }, comfort: ' Quiet. ', sources: [PARKERS, OPENED, 'https://www.whatcar.com/made-up'],
  };
  const f = fakeFetch({ upstream: () => Response.json({ stop_reason: 'tool_use', content: [searched, opened, { type: 'tool_use', name: 'report_car_details', input }] }) });
  const handle = makeHandler({ fetch: f });
  const e = env({ USAGE: new FakeKV() });
  const ask = (body) => handle(reviewReq({ make: 'Kia', model: 'Sportage', ...body }, ORIGIN, 'car-details'), e);
  const { checked, ...data } = await (await ask({ year: 2023, trim: 'GT-Line' })).json();
  assert.deepEqual(data, { specs: { length: 4515, seats: 5 }, comfort: 'Quiet.', sources: [PARKERS, OPENED] });
  assert.match(JSON.parse(f.calls[0].init.body).messages[0].content, /Version: GT-Line\nFirst registered: 2023/);
  await ask({ year: '2023', trim: 'gt-line' });
  assert.equal(f.calls.length, 1, 'kept');
  await ask({ year: 2020 });
  assert.equal(f.calls.length, 2, 'another year is another look-up');
  for (const bad of [{ year: 1890 }, { year: '20x3' }, { year: 2999 }, { trim: '<b>' }]) assert.equal((await ask(bad)).status, 400);
});

test('car features: equipment is sorted into yes, some and no', async () => {
  const input = { standard: ['heatedSeats', 'camera', 'nonsense', 'toString'], some_versions: ['camera'], not_available: ['glassRoof'], sources: [OPENED] };
  const f = fakeFetch({ upstream: () => Response.json({ stop_reason: 'tool_use', content: [opened, { type: 'tool_use', name: 'report_car_features', input }] }) });
  const { checked, ...data } = await (await makeHandler({ fetch: f })(reviewReq({ make: 'Kia', model: 'Sportage' }, ORIGIN, 'car-features'), env({ USAGE: new FakeKV() }))).json();
  assert.deepEqual(data, { features: { glassRoof: 'no', heatedSeats: 'yes', camera: 'some' }, sources: [OPENED] });
});

test('car look-ups: the names match the ones Lease Compare uses', async () => {
  const { SPECS, FEATURES } = await import('../../lease-compare/js/logic.js');
  const f = fakeFetch({ upstream: () => Response.json({ stop_reason: 'refusal', content: [] }) });
  for (const path of ['car-details', 'car-features']) await makeHandler({ fetch: f })(reviewReq({ make: 'Kia', model: 'Sportage' }, ORIGIN, path), env({ USAGE: new FakeKV() }));
  const [size, equipment] = f.calls.map((c) => JSON.parse(c.init.body).tools.at(-1).input_schema.properties);
  assert.deepEqual(Object.keys(size.specs.properties), Object.keys(SPECS));
  assert.deepEqual(equipment.standard.items.enum, Object.keys(FEATURES));
});

test('separate keys: each app uses its own if it has one, or the shared one', async () => {
  const used = async (req, keys) => {
    const f = fakeFetch({ members: { [`trips/${TRIP}`]: true, [`households/${HH}`]: true }, upstream: () => Response.json(reported([])) });
    await makeHandler({ fetch: f, verifyToken: async () => 'phone-1' })(req, env({ USAGE: new FakeKV(), ...keys }));
    return new Headers(f.calls.find((c) => c.url.startsWith('https://api.anthropic.com/')).init.headers).get('x-api-key');
  };
  const message = (header) => new Request('https://trip-ai.example.workers.dev/v1/messages', {
    method: 'POST', headers: { origin: ORIGIN, authorization: 'Bearer t', 'content-type': 'application/json', ...header },
    body: JSON.stringify({ model: 'claude-opus-5-5', max_tokens: 1000, messages: [{ role: 'user', content: 'hi' }] }),
  });
  const own = { ANTHROPIC_API_KEY_LEASE: 'lease', ANTHROPIC_API_KEY_FINANCE: 'finance' };
  const shared = env().ANTHROPIC_API_KEY;
  const all = () => [
    reviewReq({ make: 'Kia', model: 'EV4' }),
    reviewReq({ cars: '', messages: [{ role: 'user', text: 'a' }] }, ORIGIN, 'car-chat'),
    message({ 'x-household-id': HH }),
    message({ 'x-trip-id': TRIP }),
  ];
  assert.deepEqual(await Promise.all(all().map((r) => used(r, own))), ['lease', 'lease', 'finance', shared]);
  assert.deepEqual(await Promise.all(all().map((r) => used(r, {}))), [shared, shared, shared, shared]);
});

test('car chat: the saved cars go with the question, and the answer is passed on as it is written', async () => {
  const f = fakeFetch();
  const handle = makeHandler({ fetch: f });
  const e = env({ USAGE: new FakeKV(), CHAT_DAILY_LIMIT: '2' });
  const q = (o = {}, origin) => handle(reviewReq({ cars: 'Kia EV4', messages: [{ role: 'user', text: 'Which?' }], ...o }, origin, 'car-chat'), e);
  const u = { role: 'user', text: 'a' }, a = { role: 'assistant', text: 'b' };
  for (const bad of [{ cars: 1 }, { cars: 'x'.repeat(40001) }, { messages: [] }, { messages: [u, a] }, { messages: [a] }, { messages: [u, u, u] }, { messages: [{ role: 'user', text: 'x'.repeat(1001) }] }, { messages: Array.from({ length: 13 }, (_, i) => (i % 2 ? a : u)) }]) assert.equal((await q(bad)).status, 400);
  assert.equal((await q({}, 'https://evil.example')).status, 403);
  assert.equal(f.calls.length, 0);
  const res = await q({ messages: [u, a, { role: 'user', text: 'Which?' }], system: 'ignored', model: 'ignored' });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(await res.text(), /message_stop/);
  const sent = JSON.parse(f.calls[0].init.body);
  assert.deepEqual(sent.system[0].cache_control, { type: 'ephemeral' });
  assert.ok(sent.stream && sent.system !== 'ignored' && sent.model !== 'ignored');
  assert.match(sent.messages[0].content[0].text, /<saved_cars>\nKia EV4/);
  assert.deepEqual([sent.messages[0].content[1].text, ...sent.messages.slice(1).map((m) => m.content)], ['a', 'b', 'Which?']);
  assert.equal((await q()).status, 200);
  assert.equal((await q()).status, 429);
  const replies = [new Response('{}', { status: 400 }), new Response('data: {}\n\n')];
  const g = fakeFetch({ upstream: () => replies.shift() });
  assert.equal((await makeHandler({ fetch: g })(reviewReq({ cars: '', messages: [u] }, ORIGIN, 'car-chat'), env({ USAGE: new FakeKV() }))).status, 200);
  assert.deepEqual(g.calls.map((c) => JSON.parse(c.init.body).tools.length), [2, 1], 'tries again without opening pages');
});

test('car prices: searches everywhere and opens pages, or only searches if opening pages is refused', async () => {
  const input = { new_price: 30000, used_low: 17000, used_high: -1, sources: [OPENED, 'http://x.example/'] };
  const replies = [new Response('{}', { status: 400 }), Response.json({ stop_reason: 'tool_use', content: [searched, opened, { type: 'tool_use', name: 'report_car_prices', input }] })];
  const f = fakeFetch({ upstream: () => replies.shift() });
  const res = await makeHandler({ fetch: f })(reviewReq({ make: 'Kia', model: 'Sportage', year: 2023 }, ORIGIN, 'car-prices'), env({ USAGE: new FakeKV() }));
  const { checked, ...data } = await res.json();
  assert.deepEqual(data, { newPrice: 30000, usedLow: 17000, usedHigh: 0, sources: [OPENED] });
  const tools = f.calls.map((c) => JSON.parse(c.init.body).tools);
  assert.deepEqual(tools.map((t) => t.map((x) => x.name)), [['web_search', 'web_fetch', 'report_car_prices'], ['web_search', 'report_car_prices']]);
  assert.equal(tools[0][0].allowed_domains, undefined);
});
