import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler, sendMailDue, cleanMailItems, mailDue, mailMessage, ukNow } from '../worker-loader.mjs';

function memoryKV() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
  };
}
const ORIGIN = 'https://displaybook.github.io';
const PID = 'Port0123456789abcdefABCD';
const ME = 'me@example.com';

function setup({ member = true, env = {} } = {}) {
  const kv = memoryKV();
  const mails = [];
  const fetchImpl = async (url, init = {}) => {
    if (String(url).includes('firestore')) return member ? Response.json({ name: 'p' }) : new Response('{}', { status: 403 });
    if (String(url) === 'https://api.resend.com/emails') { mails.push(JSON.parse(init.body)); return Response.json({ id: 'x' }); }
    throw new Error(`unexpected ${url}`);
  };
  const E = { USAGE: kv, RESEND_API_KEY: 're_test', MAIL_TO: `${ME}, partner@example.com`, ...env };
  const handle = makeHandler({ fetch: fetchImpl, verifyToken: async () => 'dev-1' });
  const call = (path, body, headers = {}) => handle(new Request(`https://w.example${path}`, {
    method: 'POST', headers: { origin: ORIGIN, authorization: 'Bearer t', 'x-portfolio-id': PID, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }), E);
  return { kv, mails, fetchImpl, call, env: E };
}
const items = [
  { id: 'a', date: '2027-01-28', title: 'EPC expires', where: '12 Oak Street', lead: [30, 7] },
  { id: 'b', date: '2026-12-30', title: 'Call the letting agent', where: '', lead: [1] },
  { id: 'c', date: '2027-06-01', title: 'Far away', lead: [30] },
];

test('mail: what is due on a day, cleaning and the message', () => {
  assert.deepEqual(mailDue(cleanMailItems(items), '2026-12-29').map((r) => [r.id, r.inDays]), [['b', 1], ['a', 30]]);
  assert.deepEqual(mailDue(cleanMailItems(items), '2027-01-28').map((r) => r.id), ['a']);
  assert.equal(cleanMailItems([{ date: 'soon' }, { date: '2027-01-01', lead: [9999, 'x', 5] }]).length, 1);
  assert.deepEqual(cleanMailItems([{ date: '2027-01-01', lead: [9999, 'x', 5] }])[0].lead, [5]);
  const m = mailMessage(mailDue(cleanMailItems(items), '2026-12-29'), 'https://displaybook.github.io/myFirstRepo/landlord-hub/');
  assert.equal(m.subject, 'Landlord Hub: 2 reminders');
  assert.match(m.text, /EPC expires — 12 Oak Street/);
  assert.match(m.text, /tomorrow/);
  assert.match(m.html, /landlord-hub\/#\/dates/);
  assert.doesNotMatch(mailMessage([{ date: '2027-01-01', inDays: 0, title: '<b>x</b>', where: '' }], '').html, /<b>x/);
  // UK time, with summer time
  assert.deepEqual(ukNow(Date.parse('2026-07-01T23:30:00Z')), { day: '2026-07-02', hour: 0 });
});

test('mail: only portfolio members, only allowed addresses; daily send once after the hour; stop', async () => {
  const { kv, mails, call, env, fetchImpl } = setup();
  const appUrl = 'https://displaybook.github.io/myFirstRepo/landlord-hub/';
  let r = await call('/mail/schedule', { email: 'someone@else.com', items, hour: 8 });
  assert.equal(r.status, 403);
  r = await call('/mail/schedule', { email: 'ME@example.com ', items, hour: 8, appUrl });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).stored, 3);
  // 7:30 UK: too early. 8:05: sends. 8:10: already sent today.
  assert.equal((await sendMailDue(env, { now: Date.parse('2026-12-29T07:30:00Z'), fetchImpl })).sent, 0);
  assert.equal((await sendMailDue(env, { now: Date.parse('2026-12-29T08:05:00Z'), fetchImpl })).sent, 1);
  assert.equal((await sendMailDue(env, { now: Date.parse('2026-12-29T08:10:00Z'), fetchImpl })).sent, 0);
  assert.equal(mails.length, 1);
  assert.deepEqual(mails[0].to, [ME]);
  assert.match(mails[0].subject, /2 reminders/);
  // A new list from the app keeps "already sent today".
  await call('/mail/schedule', { email: ME, items, hour: 8, appUrl });
  assert.equal((await sendMailDue(env, { now: Date.parse('2026-12-29T09:00:00Z'), fetchImpl })).sent, 0);
  // Nothing due → no email.
  assert.equal((await sendMailDue(env, { now: Date.parse('2026-12-31T09:00:00Z'), fetchImpl })).sent, 0);
  // Removed from MAIL_TO on the server → no more email.
  assert.equal((await sendMailDue({ ...env, MAIL_TO: 'partner@example.com' }, { now: Date.parse('2027-01-21T09:00:00Z'), fetchImpl })).sent, 0);
  // Test email, limited per day.
  r = await call('/mail/test', { email: ME, items, appUrl });
  assert.equal(r.status, 200);
  assert.match(mails.at(-1).subject, /working/);
  for (let i = 0; i < 4; i++) await call('/mail/test', { email: ME, items });
  assert.equal((await call('/mail/test', { email: ME, items })).status, 429);
  // Stop.
  await call('/mail/stop', { email: ME });
  assert.deepEqual(await kv.get('m:index', 'json'), {});
  assert.equal((await sendMailDue(env, { now: Date.parse('2027-01-21T09:00:00Z'), fetchImpl })).sent, 0);
});

test('mail: a device outside the portfolio, or a bad portfolio id, is refused', async () => {
  const { call } = setup({ member: false });
  assert.equal((await call('/mail/schedule', { email: ME, items })).status, 403);
  assert.equal((await setup().call('/mail/schedule', { email: ME, items }, { 'x-portfolio-id': 'bad' })).status, 403);
});

test('mail: lists not refreshed for 60 days are dropped', async () => {
  const { kv, call, env, fetchImpl } = setup();
  await call('/mail/schedule', { email: ME, items, hour: 8 });
  await sendMailDue(env, { now: Date.now() + 61 * 86400000, fetchImpl });
  assert.deepEqual(await kv.get('m:index', 'json'), {});
});

test('mail: forget drops every address for a portfolio being deleted', async () => {
  const { kv, call } = setup();
  await call('/mail/schedule', { email: ME, items });
  await call('/mail/schedule', { email: 'partner@example.com', items });
  assert.equal(Object.keys(await kv.get('m:index', 'json')).length, 2);
  const r = await call('/mail/forget', {});
  assert.equal((await r.json()).removed, 2);
  assert.deepEqual(await kv.get('m:index', 'json'), {});
  assert.ok(![...kv.m.keys()].some((k) => k.startsWith('m:sched:')));
});
