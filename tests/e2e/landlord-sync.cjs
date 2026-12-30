/**
 * Landlord Hub: two devices (a laptop and a phone) sharing one portfolio through the local
 * Auth + Firestore emulators.
 *
 *   npm run test:e2e:landlord-sync     (needs Java and `npm install` for firebase-tools)
 *
 * Firebase is served from node_modules/firebase instead of gstatic.com, and
 * landlord-hub/js/config.js is replaced with an emulator config.
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');

const PORT = 8769;
const BASE = `http://localhost:${PORT}/landlord-hub/`;
const SHOTS = process.env.SHOTS;
const FB_DIR = path.dirname(require.resolve('firebase/package.json'));
const MAIL = 'https://reminders.test';
const mailCalls = [];
const CONFIG = `export const reminderServer = '${MAIL}';
export const firebaseConfig = {
  apiKey: 'demo-key', authDomain: 'demo-trips.firebaseapp.com', projectId: 'demo-trips', appId: '1:1:web:1',
  emulators: { firestore: '127.0.0.1:8085', auth: '127.0.0.1:9099' },
};`;

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const results = [];
  const errors = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n').slice(0, 4).join(' | ')]); }
  };
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

  async function device(name, opts) {
    const context = await browser.newContext({ ...opts, bypassCSP: true, serviceWorkers: 'block' });
    await context.route('https://www.gstatic.com/firebasejs/**', (route) => {
      const file = path.join(FB_DIR, path.basename(new URL(route.request().url()).pathname));
      route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(file) });
    });
    await context.route('**/landlord-hub/js/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: CONFIG }));
    // A stand-in for the reminder server: records what the app sends.
    await context.route(`${MAIL}/**`, (route) => {
      const req = route.request();
      const body = JSON.parse(req.postData() || '{}');
      mailCalls.push({ device: name, path: new URL(req.url()).pathname, body, headers: req.headers() });
      const json = new URL(req.url()).pathname === '/mail/schedule' ? { ok: true, stored: (body.items || []).length, ready: true } : { ok: true };
      route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(json) });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    return { page, context };
  }
  const T = { timeout: 15000 };

  const { page: laptop } = await device('laptop', { viewport: { width: 1280, height: 860 } });
  const { page: phone, context: phoneCtx } = await device('phone', devices['iPhone 13']);
  let invite = '';

  try {
    await check('laptop shares its portfolio and gets an invite link', async () => {
      await laptop.goto(`${BASE}#/home`);
      await laptop.getByText('Try it with example properties').click();
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('input[name="devname"]').fill('Laptop');
      await laptop.getByRole('button', { name: 'Share this portfolio' }).click();
      await laptop.getByRole('heading', { name: 'Shared with your partner' }).waitFor(T);
      await laptop.waitForFunction(() => /#\/join\//.test(document.querySelector('#invite-link')?.value || ''), null, T);
      invite = await laptop.locator('#invite-link').inputValue();
      await laptop.locator('.sync-synced').first().waitFor(T);
      await shot(laptop, 'sync-01-laptop-settings');
    });

    await check('phone joins with the link and gets every property', async () => {
      await phone.goto(`${BASE}#/home`);
      await phone.getByText('Add your first property').waitFor();
      await phone.goto(invite);
      await phone.locator('input[name="devname"]').fill('Phone');
      await phone.getByRole('button', { name: 'Join' }).click();
      await phone.waitForURL(/#\/home/);
      await phone.getByText('Fire risk assessment (HMO)').first().waitFor(T);
      await phone.goto(`${BASE}#/properties`);
      for (const n of ['12 Oak Street', 'Flat 4, Riverside Court', '27 Victoria Road (HMO)']) await phone.getByText(n, { exact: true }).waitFor(T);
      await phone.goto(`${BASE}#/insurance`);
      await phone.getByText('Example HMO Insurance').first().waitFor(T);
      await shot(phone, 'sync-02-phone-insurance');
    });

    await check('encrypted end to end: the key is in the link, and the stored copy has nothing readable', async () => {
      assert.match(invite, /#\/join\/[0-9A-Za-z]{24}\/[0-9A-Za-z]{24}\/[A-Za-z0-9_-]{43}$/);
      const pid = invite.match(/join\/([0-9A-Za-z]{24})/)[1];
      const get = async (p) => (await fetch(`http://127.0.0.1:8085/v1/projects/demo-trips/databases/(default)/documents/${p}?pageSize=1000`, { headers: { authorization: 'Bearer owner' } })).json();
      const [items, port, members] = await Promise.all([get(`portfolios/${pid}/items`), get(`portfolios/${pid}`), get(`portfolios/${pid}/members`)]);
      assert.ok(items.documents.length > 30);
      const raw = JSON.stringify({ items, port, members });
      for (const secret of ['Oak Street', 'Victoria', 'Riverside', 'Jo Example', '07700', 'Example HMO Insurance', 'Gas', 'Laptop', 'Phone', 'tenant', 'mortgage']) assert.ok(!raw.includes(secret), `found "${secret}" in the stored copy`);
      for (const d of items.documents) assert.deepEqual(Object.keys(d.fields).sort(), ['_k', 'e']);
      // The laptop still shows both device names (it decrypts them).
      await laptop.goto(`${BASE}#/home`);
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('#share-members').getByText('Phone').waitFor(T);
      await laptop.locator('#share-card .e2e').getByText('Encrypted end to end').waitFor(T);
    });

    await check('a device that joins without the key can\'t read anything', async () => {
      const { page: stranger, context } = await device('stranger', { viewport: { width: 1000, height: 800 } });
      await stranger.goto(invite.replace(/\/[A-Za-z0-9_-]{43}$/, ''));
      await stranger.locator('input[name="devname"]').fill('Stranger');
      await stranger.getByRole('button', { name: 'Join' }).click();
      await stranger.waitForURL(/#\/home/);
      await stranger.locator('.sync-error').first().waitFor(T);
      assert.equal(await stranger.getByText('12 Oak Street').count(), 0);
      await stranger.goto(`${BASE}#/settings`);
      await stranger.getByText(/encrypted and this device has no key/).waitFor(T);
      await context.close();
      // Tidy up: the laptop removes it.
      await laptop.goto(`${BASE}#/home`);
      await laptop.goto(`${BASE}#/settings`);
      const row = laptop.locator('#share-members li', { hasText: 'Stranger' });
      await row.waitFor(T);
      await row.locator('[data-act="share-remove"]').click();
      await row.waitFor({ state: 'detached', timeout: 15000 });
    });

    await check('a certificate recorded on the phone shows up on the laptop', async () => {
      await laptop.goto(`${BASE}#/p/ex-hmo`);
      await laptop.locator('details.req', { hasText: 'Fire risk assessment (HMO)' }).locator('.st-overdue').waitFor(T);
      await phone.goto(`${BASE}#/p/ex-hmo`);
      const row = phone.locator('details.req', { hasText: 'Fire risk assessment (HMO)' });
      await row.locator('summary').click();
      await row.getByRole('button', { name: 'Record renewal' }).click();
      await phone.locator('#form-dialog input[name="by"]').fill('SafeFire');
      await phone.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await laptop.locator('details.req', { hasText: 'Fire risk assessment (HMO)' }).locator('.st-ok').waitFor(T);
    });

    await check('a rent change on the laptop shows up on the phone', async () => {
      await laptop.goto(`${BASE}#/p/ex-oak`);
      await laptop.locator('[data-act="edit-property"]').first().click();
      await laptop.locator('#form-dialog input[name="rent"]').fill('1300');
      await laptop.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.goto(`${BASE}#/p/ex-oak`);
      await phone.locator('.stat', { hasText: 'Rent' }).getByText('£1,300').waitFor(T);
    });

    await check('an update arriving while a form is open waits, and nothing is lost', async () => {
      await phone.goto(`${BASE}#/p/ex-flat`);
      await phone.locator('#sec-tenancy [data-act="edit-tenancy"]').click();
      await phone.locator('#form-dialog input[name="deposit"]').fill('1234');
      // Meanwhile the laptop adds a reminder.
      await laptop.goto(`${BASE}#/dates`);
      await laptop.locator('[data-act="add-date"]').first().click();
      await laptop.locator('#form-dialog input[name="title"]').fill('Gutters cleared');
      await laptop.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.waitForTimeout(1500);
      await phone.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.locator('#sec-tenancy').getByText(/£1,234/).waitFor(T);
      await phone.goto(`${BASE}#/dates`);
      await phone.getByRole('button', { name: /Gutters cleared/ }).waitFor(T);
      await laptop.goto(`${BASE}#/p/ex-flat`);
      await laptop.locator('#sec-tenancy').getByText(/£1,234/).waitFor(T);
    });

    await check('changes made offline sync when back online', async () => {
      await phoneCtx.setOffline(true);
      await phone.goto(`${BASE}#/p/ex-hmo`).catch(() => {});
      await phone.evaluate(() => { location.hash = '#/p/ex-hmo'; });
      await phone.locator('[data-act="add-cost"]').first().click();
      await phone.locator('#form-dialog input[name="label"]').fill('Window cleaner');
      await phone.locator('#form-dialog input[name="amount"]').fill('20');
      await phone.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.getByText('Window cleaner').waitFor(T);
      await laptop.goto(`${BASE}#/p/ex-hmo`);
      await laptop.waitForTimeout(1500);
      assert.equal(await laptop.getByText('Window cleaner').count(), 0);
      await phoneCtx.setOffline(false);
      await laptop.getByText('Window cleaner').waitFor({ timeout: 30000 });
    });

    await check('contacts and maintenance jobs sync too', async () => {
      await phone.goto(`${BASE}#/contacts`);
      await phone.locator('[data-act="add-contact"]').first().click();
      await phone.locator('#form-dialog input[name="name"]').fill('Roof Co');
      await phone.locator('#form-dialog input[name="trades"][value="roofer"]').check();
      await phone.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await laptop.goto(`${BASE}#/contacts`);
      await laptop.getByText('Roof Co').waitFor(T);
      await laptop.goto(`${BASE}#/jobs`);
      await laptop.locator('[data-act="add-job"]').first().click();
      await laptop.locator('#form-dialog input[name="title"]').fill('Slipped roof tiles');
      await laptop.locator('#form-dialog select[name="contactId"]').selectOption({ label: 'Roof Co (Roofer)' });
      await laptop.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.goto(`${BASE}#/jobs`);
      await phone.locator('li.job', { hasText: 'Slipped roof tiles' }).getByText(/Roof Co/).waitFor(T);
    });

    await check('tenants and company activities sync too', async () => {
      await phone.goto(`${BASE}#/tenants`);
      await phone.getByText('Max Room-Five').waitFor(T);
      await phone.locator('[data-act="add-tenant"]').first().click();
      await phone.locator('#form-dialog select[name="propertyId"]').selectOption('ex-flat');
      await phone.locator('#form-dialog input[name="name"]').fill('Robin Newcomer');
      await phone.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await laptop.goto(`${BASE}#/p/ex-flat/tenancy`);
      await laptop.locator('#sec-tenancy').getByText('Robin Newcomer').waitFor(T);
      await laptop.goto(`${BASE}#/company`);
      await laptop.locator('[data-act="add-date"][data-company]').click();
      await laptop.locator('#form-dialog input[name="title"]').fill('Board meeting');
      await laptop.locator('#form-dialog input[name="date"]').fill('2027-05-12');
      await laptop.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await phone.goto(`${BASE}#/company`);
      await phone.getByText('Board meeting').waitFor(T);
    });

    await check('to-dos sync both ways, ticks included', async () => {
      await phone.goto(`${BASE}#/todo`);
      await phone.locator('[data-todoquick] input').fill('Chase the council about the licence');
      await phone.locator('[data-todoquick] button').click();
      await laptop.goto(`${BASE}#/todo`);
      const row = laptop.locator('li.todo', { hasText: 'Chase the council' });
      await row.waitFor(T);
      await row.locator('input[type="checkbox"]').check();
      await phone.locator('li.todo.is-done', { hasText: 'Chase the council' }).waitFor(T);
    });

    await check('email reminders: turn on, the dates go to the reminder server, test, turn off', async () => {
      await laptop.goto(`${BASE}#/settings`);
      const card = laptop.locator('#mail-card');
      await card.locator('[data-mailto]').fill('me@example.com');
      await card.locator('[data-mailto]').dispatchEvent('change');
      await card.locator('[data-act="mail-on"]').check();
      await card.getByText(/✓ On\. \d+ upcoming dates? sent/).waitFor(T);
      const sched = mailCalls.filter((c) => c.path === '/mail/schedule').at(-1);
      assert.equal(sched.body.email, 'me@example.com');
      assert.ok(sched.headers['x-portfolio-id'] && sched.headers.authorization.startsWith('Bearer '));
      assert.ok(sched.body.items.length > 5 && sched.body.items.every((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.date) && Array.isArray(i.lead)));
      await card.locator('[data-act="mail-test"]').click();
      await laptop.locator('#toast').getByText(/Test email sent to me@example.com/).waitFor(T);
      // Adding a dated to-do updates the list on the server.
      const before = mailCalls.length;
      await laptop.goto(`${BASE}#/todo`);
      await laptop.locator('[data-act="add-todo"]').first().click();
      await laptop.locator('#form-dialog input[name="title"]').fill('Renew the parking permit');
      await laptop.locator('#form-dialog input[name="due"]').fill('2027-03-03');
      await laptop.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await new Promise((r) => setTimeout(r, 4500));
      const last = mailCalls.filter((c) => c.path === '/mail/schedule').at(-1);
      // By default only the kind of thing and its date leave the device, never titles or property names.
      assert.ok(mailCalls.length > before && last.body.items.some((i) => i.title === 'A to-do' && i.date === '2027-03-03' && i.lead.includes(1)));
      assert.ok(last.body.items.every((i) => i.where === '' && !/Oak|Victoria|Riverside|parking|EPC|Gas/.test(i.title)));
      // With details on, titles and property names are sent.
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('#mail-card [data-maildetail]').check();
      await new Promise((r) => setTimeout(r, 1500));
      const detailed = mailCalls.filter((c) => c.path === '/mail/schedule').at(-1);
      assert.ok(detailed.body.items.some((i) => i.title === 'Renew the parking permit'));
      assert.ok(detailed.body.items.some((i) => /Oak Street|Victoria|Riverside/.test(i.where)));
      await laptop.locator('#mail-card [data-maildetail]').uncheck();
      // The address is this device's own: the phone isn't signed up.
      await phone.goto(`${BASE}#/settings`);
      assert.equal(await phone.locator('#mail-card [data-mailto]').inputValue(), '');
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('#mail-card [data-act="mail-on"]').uncheck();
      await laptop.locator('#toast').getByText('Email reminders off.').waitFor(T);
      assert.equal(mailCalls.filter((c) => c.path === '/mail/stop').at(-1).body.email, 'me@example.com');
    });

    await check('the laptop sees both devices and can remove the phone', async () => {
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('#share-members').getByText('Phone').waitFor(T);
      await laptop.locator('#share-members').getByText('Laptop').waitFor(T);
      await shot(laptop, 'sync-03-devices');
      await laptop.locator('[data-act="share-remove"]').click();
      await phone.goto(`${BASE}#/home`);
      await phone.locator('.sync-removed').waitFor({ timeout: 20000 });
    });

    await check('delete the shared copy: everything in the cloud goes, the laptop keeps its own copy', async () => {
      const pid = invite.match(/join\/([0-9A-Za-z]{24})/)[1];
      await laptop.goto(`${BASE}#/home`);
      await laptop.goto(`${BASE}#/settings`);
      await laptop.locator('#share-card summary', { hasText: 'Delete the shared copy' }).click();
      await laptop.locator('[data-act="share-delete"]').click();
      await laptop.locator('#toast').getByText(/Shared copy deleted/).waitFor({ timeout: 20000 });
      await laptop.getByRole('heading', { name: 'Share with your partner' }).waitFor(T);
      const get = (p) => fetch(`http://127.0.0.1:8085/v1/projects/demo-trips/databases/(default)/documents/${p}`, { headers: { authorization: 'Bearer owner' } });
      assert.equal((await get(`portfolios/${pid}`)).status, 404);
      for (const c of ['items', 'members', 'invites']) assert.deepEqual(await (await get(`portfolios/${pid}/${c}`)).json(), {}, c);
      assert.ok(mailCalls.some((c) => c.path === '/mail/forget' && c.headers['x-portfolio-id'] === pid));
      await laptop.goto(`${BASE}#/properties`);
      await laptop.locator('main b', { hasText: '12 Oak Street' }).first().waitFor(T);
    });

    await check('no page errors', async () => assert.deepEqual(errors, []));
  } finally {
    await browser.close();
    server.kill();
  }
  for (const r of results) console.log(r.join('  '));
  if (results.some((r) => r[0] === 'FAIL')) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
