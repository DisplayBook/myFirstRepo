/**
 * End-to-end check of Landlord Hub in headless Chromium at phone size.
 *
 *   node tests/e2e/landlord.cjs            # run checks
 *   SHOTS=dir node tests/e2e/landlord.cjs  # also save screenshots into dir
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert/strict');

const PORT = 8767;
const BASE = `http://localhost:${PORT}/landlord-hub/`;
const SHOTS = process.env.SHOTS;

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
  };

  try {
    await page.goto(BASE);
    await check('first run offers to add a property', async () => {
      await page.getByText('Add your first property').waitFor();
      await shot('01-welcome');
    });

    await check('add an HMO property and see the licence requirement', async () => {
      await page.getByText('Add your first property').click();
      const f = page.locator('#form-dialog');
      await f.locator('input[name="name"]').fill('5 Test Lane');
      await f.locator('select[name="letting"]').selectOption('hmo');
      await f.locator('input[name="occupants"]').fill('5');
      await f.locator('input[name="households"]').fill('5');
      await f.locator('input[name="rent"]').fill('2500');
      await f.locator('input[name="value"]').fill('300000');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.waitForURL(/#\/p\//);
      await page.getByText('HMO licence', { exact: true }).waitFor();
      await page.getByText('Fire risk assessment (HMO)').waitFor();
      assert.ok(await page.getByText('Right to Rent checks for every adult').isVisible());
    });

    await check('record a gas certificate and it becomes OK', async () => {
      const row = page.locator('details.req', { hasText: 'Gas safety check every 12 months' });
      await row.locator('summary').click();
      await row.getByRole('button', { name: 'Add record' }).click();
      await page.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await page.locator('details.req', { hasText: 'Gas safety check every 12 months' }).locator('.st-ok').waitFor();
    });

    await check('add a mortgage with a deal end; it shows at the top of the property and on its card', async () => {
      await page.locator('.mstrip').getByText('No mortgage recorded').waitFor();
      await page.locator('.mstrip [data-act="add-mortgage"]').click();
      const f = page.locator('#form-dialog');
      await f.locator('input[name="lender"]').fill('Test Bank');
      await f.locator('input[name="balance"]').fill('200000');
      await f.locator('input[name="rate"]').fill('4');
      await f.locator('input[name="dealEnd"]').fill('2027-06-30');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.getByText(/Deal ends 30 Jun 2027/).waitFor();
      await page.getByText(/£667 a month \(estimated\)/).waitFor();
      await page.locator('.mstrip .mline', { hasText: 'Test Bank' }).getByText(/deal ends 30 Jun 2027/).waitFor();
      await page.goto(`${BASE}#/properties`);
      await page.locator('.pcard .p-mort', { hasText: 'Test Bank' }).waitFor();
      await page.goBack();
    });

    await check('add a landlord insurance policy; liability gap goes away', async () => {
      await page.locator('[data-act="add-insurance"]').first().click();
      const f = page.locator('#form-dialog');
      await f.locator('input[name="provider"]').fill('Test Insurer');
      await f.locator('input[name="premium"]').fill('900');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.locator('#sec-insurance').getByText('Test Insurer').waitFor();
      assert.equal(await page.locator('#sec-insurance .gap-bad', { hasText: 'liability' }).count(), 0);
      await shot('02-property');
    });

    await check('erase and load the example portfolio', async () => {
      await page.goto(`${BASE}#/settings`);
      await page.getByRole('button', { name: 'Erase everything' }).click();
      await page.goto(`${BASE}#/home`);
      await page.getByText('Try it with example properties').click();
      await page.getByText('Needs attention').waitFor();
      await page.getByText('Fire risk assessment (HMO)').first().waitFor();
      await shot('03-home');
    });

    for (const [hash, text, name] of [
      ['#/properties', '27 Victoria Road (HMO)', '04-properties'],
      ['#/p/ex-hmo', 'HMO licence', '05-hmo'],
      ['#/dates', 'Add to calendar (.ics)', '06-dates'],
      ['#/insurance', 'Who\'s covered for what', '07-insurance'],
      ['#/money', 'Next 12 months', '08-money'],
      ['#/rules', 'Is it an HMO?', '09-rules'],
      ['#/settings', 'Download backup (JSON)', '10-settings'],
      ['#/jobs', 'Shower leaking into kitchen ceiling', '11-jobs'],
      ['#/contacts', 'A1 Gas Services', '12-contacts'],
      ['#/more', 'Contacts', '13-more'],
      ['#/tenants', 'Room 5 · Max Room-Five', '14-tenants'],
      ['#/company', 'Annual accounts to Companies House', '15-company'],
      ['#/remo/ex-m1', 'Revert rate (do nothing)', '16-remortgage'],
      ['#/projection', 'Value, mortgages and equity', '17-projection'],
      ['#/todo', 'Ask the agent about the rent review', '18-todo'],
    ]) {
      await check(`${hash} renders`, async () => {
        await page.goto(`${BASE}${hash}`);
        await page.getByText(text, { exact: false }).first().waitFor();
        await shot(name);
      });
    }

    await check('move a job along: reported → booked, and it shows in Booked', async () => {
      await page.goto(`${BASE}#/jobs`);
      const job = page.locator('li.job', { hasText: 'Back gate' });
      await job.getByRole('button', { name: /Book a visit/ }).click();
      const f = page.locator('#form-dialog');
      assert.equal(await f.locator('select[name="status"]').inputValue(), 'booked');
      await f.locator('input[name="booked"]').fill('2027-01-05');
      await f.locator('select[name="contactId"]').selectOption('ex-k7');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.locator('.jobcol', { hasText: 'Booked' }).locator('li.job', { hasText: 'Back gate' }).getByText(/Dave the handyman/).waitFor();
      await page.goto(`${BASE}#/dates`);
      await page.getByText(/Back gate won't latch \(Dave the handyman\)/).waitFor();
    });

    await check('report a job from a property page', async () => {
      await page.goto(`${BASE}#/p/ex-flat`);
      await page.locator('#sec-jobs [data-act="add-job"]').click();
      const f = page.locator('#form-dialog');
      assert.equal(await f.locator('select[name="propertyId"]').inputValue(), 'ex-flat');
      await f.locator('input[name="title"]').fill('Dripping tap');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.locator('#sec-jobs').getByText('Dripping tap').waitFor();
    });

    await check('add a contact, find it by trade search, and pick them on a certificate', async () => {
      await page.goto(`${BASE}#/contacts`);
      await page.locator('[data-act="add-contact"]').first().click();
      const f = page.locator('#form-dialog');
      await f.locator('input[name="name"]').fill('Pat Plumbing');
      await f.locator('input[name="trades"][value="plumber"]').check();
      await f.locator('input[name="phone"]').fill('07700 900123');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.locator('[data-contactq]').fill('plumb');
      await page.getByText('Pat Plumbing').waitFor();
      assert.equal(await page.getByText('Bright Sparks Electrical').count(), 0);
      await page.locator('[data-contactq]').fill('');
      await page.goto(`${BASE}#/p/ex-hmo`);
      const row = page.locator('details.req').filter({ has: page.locator('summary', { hasText: 'Gas safety check every 12 months' }) });
      await row.locator('summary').click();
      await row.getByText('Last done by').waitFor();
      await row.getByRole('button', { name: 'Record renewal' }).click();
      const first = await page.locator('#form-dialog select[name="contactId"] option').nth(1).textContent();
      assert.match(first, /A1 Gas Services/);
      await page.locator('#form-dialog [data-close]').click();
    });

    await check('add a tenant from the tenancy card; Right to Rent asks for their check', async () => {
      await page.goto(`${BASE}#/p/ex-oak/tenancy`);
      await page.locator('#sec-tenancy [data-act="add-tenant"]').click();
      const f = page.locator('#form-dialog');
      assert.equal(await f.locator('select[name="propertyId"]').inputValue(), 'ex-oak');
      await f.locator('input[name="name"]').fill('Casey Lodger');
      await f.locator('input[name="phone"]').fill('07700 900999');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.locator('#sec-tenancy').getByText('Casey Lodger').waitFor();
      const row = page.locator('details.req').filter({ has: page.locator('summary', { hasText: 'Right to Rent checks for every adult' }) });
      await row.getByText('Not recorded for Casey Lodger').first().waitFor({ state: 'attached' });
      await page.locator('#sec-tenancy [data-act="edit-tenant"]', { hasText: 'Casey Lodger' }).click();
      await f.locator('input[name="r2rChecked"]').fill('2026-12-01');
      await f.getByRole('button', { name: 'Save' }).click();
      assert.equal(await page.getByText('Not recorded for Casey Lodger').count(), 0);
      await page.goto(`${BASE}#/tenants`);
      await page.locator('[data-tenantq]').fill('casey');
      await page.getByText('Casey Lodger').waitFor();
      assert.equal(await page.getByText('Jo Example').count(), 0);
      await page.locator('[data-tenantq]').fill('');
    });

    await check('company: tick off the accounts and add a dividend activity', async () => {
      await page.goto(`${BASE}#/company`);
      const row = page.locator('details.req').filter({ has: page.locator('summary', { hasText: 'Annual accounts to Companies House' }) });
      await row.locator('summary').click();
      const before = await row.locator('summary').textContent();
      await row.getByRole('button', { name: /Mark as filed/ }).click();
      const after = await page.locator('details.req').filter({ has: page.locator('summary', { hasText: 'Annual accounts to Companies House' }) }).locator('summary').textContent();
      assert.notEqual(before, after);
      await page.locator('[data-act="add-date"][data-company]').click();
      const f = page.locator('#form-dialog');
      assert.equal(await f.locator('select[name="companyId"]').inputValue(), 'ex-co');
      await f.locator('input[name="title"]').fill('Final dividend');
      await f.locator('input[name="date"]').fill('2027-04-20');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.getByText('Final dividend').waitFor();
      await page.goto(`${BASE}#/dates`);
      await page.getByText('Final dividend').first().waitFor();
    });

    await check('remortgage: add a deal with a fee, choose it, and switch to it', async () => {
      await page.goto(`${BASE}#/p/ex-oak/mortgage`);
      await page.locator('#sec-mortgage a[href="#/remo/ex-m1"]').click();
      await page.getByText('Revert rate (do nothing)').waitFor();
      await page.locator('[data-act="remo-add-deal"]').click();
      const f = page.locator('#form-dialog');
      await f.locator('input[name="lender"]').fill('Cheap Bank');
      await f.locator('input[name="rate"]').fill('3.9');
      await f.locator('input[name="fee"]').fill('999');
      await f.locator('input[name="feeAdded"]').check();
      await f.getByRole('button', { name: 'Save' }).click();
      const deal = page.locator('li.deal', { hasText: 'Cheap Bank' });
      await deal.getByText('Cheapest').waitFor();
      await deal.getByText('fee added to loan').waitFor();
      await deal.getByRole('button', { name: 'Choose this deal' }).click();
      await page.locator('li.deal.chosen', { hasText: 'Cheap Bank' }).waitFor();
      await page.locator('[data-act="remo-progress"]').click();
      await f.locator('select[name="reStatus"]').selectOption('offer');
      await f.locator('input[name="reOfferExpires"]').fill('2027-03-01');
      await f.getByRole('button', { name: 'Save' }).click();
      await page.goto(`${BASE}#/dates`);
      await page.getByText('mortgage offer expires').first().waitFor();
      await page.goto(`${BASE}#/remo/ex-m1`);
      await page.getByRole('button', { name: /New deal has started/ }).click();
      await page.locator('.card', { hasText: 'Past deals' }).getByText('Example Building Society').waitFor();
      await page.goto(`${BASE}#/p/ex-oak/mortgage`);
      await page.locator('#sec-mortgage').getByText('£150,999 at 3.9%').waitFor();
    });

    await check('mark the HMO fire risk assessment as not required, with a reason, then undo', async () => {
      await page.goto(`${BASE}#/p/ex-hmo`);
      const row = () => page.locator('details.req').filter({ has: page.locator('summary', { hasText: 'Fire risk assessment (HMO)' }) });
      await row().locator('summary').click();
      await row().locator('[data-na]').check();
      await row().locator('summary .st', { hasText: 'Not required' }).waitFor();
      await row().locator('[data-na-reason]').fill('Managing agent arranges it');
      await row().locator('[data-na-reason]').press('Tab');
      await page.goto(`${BASE}#/home`);
      assert.equal(await page.getByText('Fire risk assessment (HMO)').count(), 0);
      await page.goto(`${BASE}#/p/ex-hmo`);
      await row().getByText('Managing agent arranges it').first().waitFor();
      await row().locator('summary').click();
      await row().locator('[data-na]').uncheck();
      await row().locator('summary .st', { hasText: 'Overdue' }).waitFor();
    });

    await check('WhatsApp buttons: mobiles get one, landlines don\'t, jobs prefill the details', async () => {
      await page.goto(`${BASE}#/contacts`);
      const dave = page.locator('.ccard', { hasText: 'Dave the handyman' });
      assert.equal(await dave.locator('a.btn-wa').getAttribute('href'), 'https://wa.me/447700900007?text=Hi%20Dave%2C%20');
      assert.equal(await page.locator('.ccard', { hasText: 'A1 Gas Services' }).locator('a.btn-wa').count(), 0);
      await page.goto(`${BASE}#/jobs`);
      const job = page.locator('li.job', { hasText: 'Damp patch in bedroom' });
      const href = await job.locator('a.btn-wa').getAttribute('href');
      const text = decodeURIComponent(href.split('?text=')[1]);
      assert.match(text, /^Hi Dave,/);
      assert.match(text, /Damp patch in bedroom/);
      assert.match(text, /Riverside Court/);
      assert.equal(await job.locator('a.btn-wa').getAttribute('target'), '_blank');
      // a landline contact can be given a separate WhatsApp number
      await page.goto(`${BASE}#/contacts`);
      await page.locator('.ccard', { hasText: 'A1 Gas Services' }).locator('[data-act="edit-contact"]').click();
      await page.locator('#form-dialog input[name="whatsapp"]').fill('07700 900111');
      await page.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      assert.match(await page.locator('.ccard', { hasText: 'A1 Gas Services' }).locator('a.btn-wa').getAttribute('href'), /wa\.me\/447700900111/);
    });

    await check('Dates: Later shows dates beyond 12 months, such as the 10-year EPC', async () => {
      await page.goto(`${BASE}#/dates`);
      await page.locator('[data-datefilter="later"]').click();
      await page.getByText(/Energy Performance Certificate.*expires/).first().waitFor();
      await page.getByText(/mortgage term ends/).first().waitFor();
      await page.locator('[data-datefilter="upcoming"]').click();
    });

    await check('to do: quick add, a date puts it in Dates, tick off and undo, on the property page', async () => {
      await page.goto(`${BASE}#/todo`);
      await page.locator('[data-todoquick] input').fill('Book the chimney sweep');
      await page.keyboard.press('Enter');
      const row = page.locator('li.todo', { hasText: 'Book the chimney sweep' });
      await row.waitFor();
      await row.locator('[data-act="edit-todo"]').click();
      await page.locator('#form-dialog input[name="due"]').fill('2027-10-04');
      await page.locator('#form-dialog select[name="propertyId"]').selectOption('ex-oak');
      await page.locator('#form-dialog').getByRole('button', { name: 'Save' }).click();
      await page.goto(`${BASE}#/dates`);
      await page.getByText('Book the chimney sweep').first().waitFor();
      await page.goto(`${BASE}#/p/ex-oak/todo`);
      await page.locator('#sec-todo').getByText('Book the chimney sweep').waitFor();
      await page.locator('#sec-todo li.todo', { hasText: 'Book the chimney sweep' }).locator('input[type="checkbox"]').check();
      await page.locator('#toast').getByRole('button', { name: 'Undo' }).click();
      await page.locator('#sec-todo li.todo:not(.is-done)', { hasText: 'Book the chimney sweep' }).waitFor();
      await page.locator('#sec-todo li.todo', { hasText: 'Book the chimney sweep' }).locator('input[type="checkbox"]').check();
      await page.waitForTimeout(500);
      assert.equal(await page.locator('#sec-todo').getByText('Book the chimney sweep').count(), 0);
      await page.goto(`${BASE}#/todo`);
      await page.locator('li.todo.is-done', { hasText: 'Book the chimney sweep' }).waitFor();
    });

    await check('projection: moving a slider redraws the figures, and the setting is kept', async () => {
      await page.goto(`${BASE}#/projection`);
      const tile = page.locator('.proj-stats .stat').first();
      const before = await tile.innerText();
      await page.locator('[data-proj="capital"]').fill('8');
      await page.locator('[data-proj="capital"]').dispatchEvent('change');
      const after = await tile.innerText();
      assert.notEqual(before, after);
      assert.equal(await page.locator('#proj-v-capital').innerText(), '+8%');
      await page.locator('[data-proj="years"]').fill('20');
      assert.match(await tile.innerText(), new RegExp(String(new Date().getFullYear() + 20)));
      await page.reload();
      await page.locator('#proj-lines svg').waitFor();
      assert.equal(await page.locator('[data-proj="capital"]').inputValue(), '8');
      await page.locator('[data-act="proj-reset"]').click();
      assert.equal(await page.locator('[data-proj="capital"]').inputValue(), '3');
    });

    await check('calendar export produces an .ics with alarms', async () => {
      await page.goto(`${BASE}#/dates`);
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Add to calendar/ }).click()]);
      const fs = require('fs');
      const text = fs.readFileSync(await dl.path(), 'utf8');
      assert.match(text, /BEGIN:VCALENDAR/);
      assert.match(text, /BEGIN:VALARM/);
      assert.match(text, /HMO licence expires/);
      assert.match(text, /Corporation Tax payment/);
    });

    await check('no console errors', async () => assert.deepEqual(errors, []));
  } finally {
    await browser.close();
    server.kill();
  }
  for (const r of results) console.log(r.join('  '));
  if (results.some((r) => r[0] === 'FAIL')) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
