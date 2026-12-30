/**
 * End-to-end test of Family Finance with two devices (a laptop and a phone)
 * sharing one household through the local Auth + Firestore emulators.
 *
 *   npm run test:e2e:finance     (needs Java and `npm install` for firebase-tools)
 *   SHOTS=dir npm run test:e2e:finance   also saves screenshots
 *
 * Firebase is served from node_modules/firebase instead of gstatic.com, and
 * family-finance/js/config.js is replaced with an emulator config.
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');

const PORT = 8768;
const BASE = `http://localhost:${PORT}/family-finance/`;
const SHOTS = process.env.SHOTS;
const FB_DIR = path.dirname(require.resolve('firebase/package.json'));
const CONFIG = `export const firebaseConfig = {
  apiKey: 'demo-key', authDomain: 'demo-trips.firebaseapp.com', projectId: 'demo-trips', appId: '1:1:web:1',
  emulators: { firestore: '127.0.0.1:8085', auth: '127.0.0.1:9099' },
};
export const aiProxyUrl = 'https://finance-ai.test';`;

// A stand-in for the AI server: streams a fixed answer and records what was sent.
const aiCalls = [];
function sse(text) {
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  return ev('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 0 } } })
    + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    + text.match(/.{1,12}/gs).map((t) => ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } })).join('')
    + ev('content_block_stop', { index: 0 })
    + ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } })
    + ev('message_stop', {});
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const results = [];
  const errors = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n').slice(0, 8).join(' | ') + (process.env.VERBOSE ? ' @ ' + (e.stack.match(/finance\.cjs:\d+/g) || []).join(',') : '')]); }
  };
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const shot = async (page, name) => { if (SHOTS) { await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); await page.waitForTimeout(400); } }; // a full-page shot resizes the window, which redraws the charts
  const openPlanGroups = (page) => page.$$eval('details.plan-group:not([open]) > summary', (ss) => ss.forEach((x) => x.click()));

  async function device(name, opts) {
    const context = await browser.newContext({ ...opts, bypassCSP: true });
    await context.route('https://www.gstatic.com/firebasejs/**', (route) => {
      const file = path.join(FB_DIR, path.basename(new URL(route.request().url()).pathname));
      route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(file) });
    });
    await context.route('**/family-finance/js/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: CONFIG }));
    await context.route('https://finance-ai.test/**', async (route) => {
      const r = route.request();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
      if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      aiCalls.push({ headers: await r.allHeaders(), body: JSON.parse(r.postData()) });
      await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: sse('**Yes, mostly.** With your figures:\n- Pay £10,000 more into the pension\n- Keep the ISA') });
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
    page.on('dialog', (d) => d.accept());
    return page;
  }
  const sheet = (page) => page.locator('#sheet form');
  // What Firebase itself holds (read past the security rules, as the project owner could).
  const rawDb = async (path) => (await fetch(`http://127.0.0.1:8085/v1/projects/demo-trips/databases/(default)/documents/${path}${path.includes("/records") && !path.split("/records")[1] ? "?pageSize=500" : ""}`, { headers: { authorization: 'Bearer owner' } })).text();
  const rawHas = async (path, re, want = true) => {
    for (let i = 0; i < 40; i++) { if (re.test(await rawDb(path)) === want) return; await new Promise((r) => setTimeout(r, 250)); }
    assert.fail(`${path} ${want ? 'has' : 'lacks'} ${re}`);
  };
  const hid = () => invite.match(/#\/join\/([0-9A-Za-z]{24})\//)[1];
  async function add(page, kind, values, preset) {
    await page.locator(`[data-add="${kind}"]`).first().click();
    const f = sheet(page);
    for (const [k, v] of Object.entries(values)) {
      const input = f.locator(`[name="${k}"]`);
      const tag = await input.evaluate((e) => e.tagName + (e.type || ''));
      if (tag === 'SELECTselect-one') await input.selectOption(String(v));
      else if (tag === 'INPUTcheckbox') await input.setChecked(!!v);
      else await input.fill(String(v));
    }
    await f.locator('button[type=submit]').click();
    await page.locator('#sheet').waitFor({ state: 'hidden' });
  }

  const alex = await device('alex', { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const sam = await device('sam', { ...devices['iPhone 13'] });
  let invite = '';
  try {
    await check('Alex creates a shared household', async () => {
      await alex.goto(BASE);
      await alex.fill('#create [name=me]', 'Alex');
      await alex.fill('#create [name=partner]', 'Sam');
      await alex.click('#create button.primary');
      await alex.waitForURL(/#\/settings/);
      await alex.getByText('Devices in the household (1)').waitFor({ timeout: 15000 });
      invite = await alex.inputValue('#invite');
      assert.match(invite, /#\/join\/[0-9A-Za-z]{24}\/[0-9A-Za-z]{24}$/);
    });

    await check('people details and assumptions', async () => {
      for (const [who, dob, salary] of [['Alex', '1978-03-10', 65000], ['Sam', '1980-07-22', 42000]]) {
        await alex.locator('[data-person]', { hasText: who }).click();
        const f = sheet(alex);
        await f.locator('[name=dob]').fill(dob);
        await f.locator('[name=salary]').fill(String(salary));
        await f.locator('button.primary').click();
      }
      await alex.getByText('salary £65,000').waitFor();
      // The State Pension age comes from the date of birth (current law, same for men and women).
      await alex.getByText(/retires at 67 · State Pension at 67 and 11 months/).waitFor();
      await alex.getByText(/State Pension at 68/).waitFor();
      await alex.locator('[data-person]', { hasText: 'Alex' }).click();
      await sheet(alex).locator('[name=bonus]').fill('5000');
      await sheet(alex).locator('[name=bonusPensionable]').check();
      await sheet(alex).locator('button.primary').click();
      await alex.getByText('bonus £5,000').waitFor();
    });

    await check('personal: accounts, pensions, mortgage and insurance', async () => {
      await alex.goto(`${BASE}#/personal`);
      await add(alex, 'account', { name: 'Easy access saver', type: 'savings', balance: 25000, monthly: 300 });
      await add(alex, 'account', { name: 'Stocks ISA', type: 'ss_isa', balance: 40000, monthly: 500, growth: 5 });
      await add(alex, 'account', { name: 'Our home', type: 'home', owner: 'joint', balance: 450000 });
      // The home shows what it will be worth when you've both retired, at the property increase in Settings.
      await alex.locator('.row', { hasText: 'Our home' }).locator('.rside', { hasText: /≈ £[\d,]+ by 20\d\d \(3% a year\)/ }).waitFor();
      // A car: "count towards retirement" unticks itself and the field is hidden.
      await alex.locator('[data-add="account"]').click();
      await sheet(alex).locator('[name=type]').selectOption('vehicle');
      assert.equal(await sheet(alex).locator('[data-k=inRetirement]').isHidden(), true, 'no retirement box for a car');
      await sheet(alex).locator('[name=type]').selectOption('current');
      assert.equal(await sheet(alex).locator('[name=inRetirement]').isChecked(), false, 'current account starts unticked');
      await sheet(alex).locator('[name=type]').selectOption('cash_isa');
      assert.equal(await sheet(alex).locator('[name=inRetirement]').isChecked(), true, 'ISA starts ticked');
      await sheet(alex).locator('[data-close]').first().click();
      await add(alex, 'account', { name: 'Family car', type: 'vehicle', owner: 'joint', balance: 15000, depreciation: 15 });
      await alex.getByText('Family car').waitFor();
      await add(alex, 'pension', { name: 'Work pension', provider: 'Aviva', value: 180000, employeePct: 5, employerPct: 5, fee: 0.5 });
      await alex.locator('[data-add="pension"]').click();
      await sheet(alex).locator('[name=owner]').selectOption({ label: 'Sam only' });
      await sheet(alex).locator('[name=name]').fill('NHS pension');
      await sheet(alex).locator('[name=type]').selectOption('db');
      await sheet(alex).locator('[name=dbIncome]').fill('9000');
      await sheet(alex).locator('[name=dbAge]').fill('67');
      assert.equal(await sheet(alex).locator('[data-k=value]').isHidden(), true, 'pot value hidden for DB pensions');
      await sheet(alex).locator('button[type=submit]').click();
      await add(alex, 'liability', { name: 'Home mortgage', lender: 'Nationwide', balance: 180000, rate: 4.2, payment: 1100, dealEnd: '2027-02-28' });
      await add(alex, 'liability', { name: 'Old flat loan', repayType: 'interest', lender: 'Halifax', balance: 50000, rate: 4.8, endDate: '2034-05-01', repayFrom: 'savings' });
      await alex.locator('.row', { hasText: 'Old flat loan' }).getByText('Interest-only mortgage').waitFor();
      await alex.locator('.row', { hasText: 'Old flat loan' }).getByText(/£50,000 due (1 May|May 1,) 2034/).waitFor();
      await alex.locator('.row', { hasText: 'Old flat loan' }).getByText(/£200\/mo \(est\.\)/).waitFor();
      await alex.locator('.row', { hasText: 'Home mortgage' }).getByText('Repayment mortgage').waitFor();
      await add(alex, 'policy', { type: 'car', provider: 'Admiral', premium: 620, renewal: '2027-01-10' });
      await add(alex, 'policy', { type: 'life', provider: 'Aviva', cover: 300000, premium: 45, frequency: 'monthly', lifeTerm: 'term', lifeEnd: '2045-03-01', inTrust: 'yes' });
      await alex.getByText('Work pension').waitFor();
      await alex.getByText('+£583/mo').waitFor(); // 10% of £65,000 salary + £5,000 pensionable bonus
      await alex.getByText('Net worth').waitFor();
      const nw = await alex.locator('.tile', { hasText: 'Net worth' }).locator('.tv').textContent();
      assert.equal(nw, '£480,000'); // 25k + 40k + 450k + 15k car + 180k - 180k mortgage - 50k interest-only loan (before the DLA is added)
      const hc = await alex.locator('.tile', { hasText: 'Home & cars' }).locator('.tv').textContent();
      assert.equal(hc, '£465,000');
      await shot(alex, 'personal');
    });

    await check('business: properties, mortgage deal end and landlord insurance', async () => {
      await alex.goto(`${BASE}#/business`);
      await add(alex, 'property', { name: '14 Mill Lane', heldBy: await alex.evaluate(() => 'joint'), value: 240000, lender: 'TMW', mortgageBalance: 168000, mortgageRate: 4.5, mortgageEnd: '2027-01-31', rent: 1250, insurance: 320, maintenance: 900, otherCosts: 300 });
      await add(alex, 'property', { name: 'Flat 3, Quay House', value: 185000, lender: 'Paragon', mortgageBalance: 120000, mortgageRate: 5.1, mortgageEnd: '2028-05-31', rent: 950, serviceCharge: 1800 });
      // Average costs: shown with the typical defaults, and changing one updates the cash flow.
      await alex.locator('.prop-costs [data-propcost=maintPct]').waitFor();
      const flow0 = await alex.locator('.tile', { hasText: 'Net cash flow' }).textContent();
      await alex.locator('.prop-costs [data-propcost=maintPct]').fill('20');
      await alex.locator('.prop-costs [data-propcost=maintPct]').dispatchEvent('change');
      await alex.waitForFunction((f) => !document.querySelector('.tiles').textContent.includes(f.replace('Net cash flow', '').split('/mo')[0]), flow0);
      // Back to 8% (a sync can redraw the page mid-edit, so try until it sticks).
      for (let i = 0; i < 6; i += 1) {
        await alex.waitForTimeout(700);
        await alex.evaluate(() => { const el = document.querySelector('.prop-costs [data-propcost=maintPct]'); el.value = '8'; el.dispatchEvent(new Event('change', { bubbles: true })); });
        await alex.waitForTimeout(700);
        if (await alex.locator('.prop-costs [data-propcost=maintPct][value="8"]').count()) break;
      }
      await alex.locator('.prop-costs [data-propcost=maintPct][value="8"]').waitFor();
      await alex.locator('[data-add="policy"]').click();
      await sheet(alex).locator('[name=type]').selectOption('landlord');
      await sheet(alex).locator('[name=propertyId]').selectOption({ label: '14 Mill Lane' });
      await sheet(alex).locator('[name=provider]').fill('Simply Business');
      await sheet(alex).locator('[name=premium]').fill('410');
      await sheet(alex).locator('[name=renewal]').fill('2027-03-15');
      await sheet(alex).locator('button[type=submit]').click();
      await alex.getByText('Simply Business').waitFor();
      let na = await alex.locator('.tile', { hasText: 'Net assets' }).locator('.tv').textContent();
      assert.equal(na, '£137,000');
      // Business savings and a director's loan account.
      await alex.locator('[data-add="account"]').first().click();
      await sheet(alex).locator('[name=name]').fill('Business reserve');
      await sheet(alex).locator('[name=balance]').fill('30000');
      assert.equal(await sheet(alex).locator('[name=inRetirement]').isChecked(), false, 'business money starts outside retirement');
      await sheet(alex).locator('button[type=submit]').click();
      await alex.getByRole('button', { name: /director’s loan/ }).click();
      await sheet(alex).locator('[name=name]').fill('DLA – Alex');
      await sheet(alex).locator('[name=balance]').fill('20000');
      assert.equal(await sheet(alex).locator('[data-k=inRetirement]').isHidden(), true);
      await sheet(alex).locator('button[type=submit]').click();
      await alex.getByText('DLA – Alex').waitFor();
      na = await alex.locator('.tile', { hasText: 'Net assets' }).locator('.tv').textContent();
      assert.equal(na, '£147,000'); // 137k equity + 30k cash - 20k owed to Alex
      await alex.getByText('Income from the business').waitFor();
      await alex.getByText('After tax in retirement').waitFor();
      await shot(alex, 'business');
    });

    await check('Sam joins with the invite link on a phone and sees the same figures', async () => {
      await sam.goto(BASE);
      await sam.fill('#join [name=me]', 'Sam');
      await sam.fill('#join [name=link]', invite);
      await sam.click('#join button');
      await sam.getByText('Hi Sam').waitFor({ timeout: 15000 });
      await sam.goto(`${BASE}#/business`);
      await sam.getByRole('heading', { name: '14 Mill Lane' }).waitFor();
      await sam.goto(`${BASE}#/home`);
      await sam.getByText('Mortgage deal ends · TMW').waitFor();
      await shot(sam, 'home-phone');
    });

    await check('a change on the phone shows up on the laptop live', async () => {
      await sam.goto(`${BASE}#/retire`);
      await sam.locator('[data-rtab=bucket]').click();
      await add(sam, 'bucket', { name: 'Northern Lights in Norway', cost: 6000, year: 2029, priority: 'must' });
      await add(sam, 'bucket', { name: 'Campervan round New Zealand', cost: 18000, year: 2040 });
      await alex.goto(`${BASE}#/retire`);
      await alex.locator('[data-rtab=bucket]').click();
      await alex.getByText('Northern Lights in Norway').waitFor({ timeout: 10000 });
      const row = alex.locator('.row', { hasText: 'Campervan' });
      await alex.locator('.row', { hasText: 'Northern Lights' }).locator('[data-tick]').click();
      await sam.locator('.row.done', { hasText: 'Northern Lights' }).waitFor({ timeout: 10000 });
      assert.ok(await row.count());
      await alex.locator('[data-rtab=overview]').click();
      await sam.locator('[data-rtab=overview]').click();
    });

    await check('retirement sliders change the projection', async () => {
      await alex.locator('#chart svg').waitFor();
      const potTile = alex.locator('.tile', { hasText: 'Pots & savings when' }).locator('.tv');
      const before = await potTile.textContent();
      const slider = alex.locator('input[type=range][data-w^="age:"]').first();
      await slider.fill('60');
      const later = await potTile.textContent();
      const toNum = (s) => Number(s.replace(/[^\d]/g, ''));
      assert.ok(toNum(later) !== toNum(before), `${before} -> ${later}`);
      // The plan's sections fold away and show a one-line summary.
      await alex.locator('.gsum[data-gsum=grow]', { hasText: '% growth' }).waitFor();
      if (await alex.locator('input[data-w=growthOverride]').isVisible()) throw new Error('Saving & growth should start folded');
      await openPlanGroups(alex);
      await alex.locator('input[data-w=growthOverride]').fill('7');
      const higher = await potTile.textContent();
      assert.ok(toNum(higher) > toNum(later), `${later} -> ${higher}`);
      await alex.locator('input[data-w=growthOverride]').fill('5');
      await alex.locator('input[data-w^="age:"]').first().fill('62');
      // The adviser: recommendations, the Die with Zero figures and "try" buttons.
      await alex.locator('[data-rtab=adviser]').click();
      await alex.locator('[data-count=adviser]').waitFor({ state: 'attached' });
      await alex.locator('.adviser').getByText('Your adviser').waitFor();
      await alex.locator('.adv').first().waitFor();
      await alex.locator("label.check", { hasText: "Count the rental properties in this plan" }).waitFor();
      await alex.locator(".biz-note", { hasText: /a year after costs/ }).waitFor({ state: "attached" });
      const titles = await alex.locator('.adv summary b').allTextContents();
      assert.ok(titles.some((t) => /director's loan/.test(t)), titles.join(' / '));
      assert.ok(titles.some((t) => /inheritance tax/i.test(t)), titles.join(' / '));
      assert.ok(titles.some((t) => /State Pension/.test(t)), titles.join(' / '));
      await alex.locator('select[data-w=spendPattern]').selectOption('flat');
      // Gradually less: the sliders appear, and the note says what it means at 85 and 95.
      await alex.locator('select[data-w=spendPattern]').selectOption('gradual');
      await alex.locator('input[data-w=spendDecline]').fill('2');
      await alex.locator('[data-decline-note]', { hasText: 'at 85' }).waitFor();
      // Care in the last years: shows where it starts on the income chart.
      await alex.locator('input[data-w=careCost]').fill('70000');
      await alex.locator('input[data-w=careCost]').locator('xpath=..').locator('output', { hasText: '£70,000' }).waitFor();
      await alex.locator('[data-rtab=overview]').click();
      await alex.locator('#income-chart .marker text', { hasText: 'Care costs start' }).waitFor();
      await alex.locator('input[data-w=careCost]').fill('0');
      await alex.locator('[data-rtab=adviser]').click();
      await alex.locator('select[data-w=spendPattern]').selectOption('dwz');
      const tryBtn = alex.locator('[data-use-max]');
      if (await tryBtn.count()) {
        await tryBtn.click();
        await alex.locator('.adviser').waitFor();
      }
      await alex.locator('input[data-w^="age:"]').first().fill('62');
      await alex.locator('[data-rtab=overview]').click();
      // Tax-free cash at retirement, used to pay off debts.
      await alex.locator('input[data-w^="lump:"]').first().fill('25');
      await alex.locator('input[data-w^="lumpAge:"]').first().fill('62');
      await alex.locator('select[data-w=lumpUse]').selectOption('debts');
      await alex.locator('.tile', { hasText: /tax-free cash at 62 pays off debts/ }).first().waitFor();
      // Rent increases change the retirement income.
      const netTile = alex.locator('.tile', { hasText: 'Your first year both retired' }).locator('.ts');
      await alex.locator('input[data-w=rentGrowth]').fill('0');
      const rentBefore = await alex.locator('.tax-summary .tile', { hasText: 'Money coming in' }).locator('.tv').textContent();
      await alex.locator('input[data-w=rentGrowth]').fill('6');
      await alex.locator('input[data-w=rentGrowth]').locator('xpath=..').locator('output', { hasText: '6%' }).waitFor();
      const rentAfter = await alex.locator('.tax-summary .tile', { hasText: 'Money coming in' }).locator('.tv').textContent();
      if (rentAfter === rentBefore) throw new Error('rent growth should change the money coming in');
      await alex.locator('input[data-w=rentGrowth]').fill('2.5');
      await netTile.waitFor();
      await alex.locator('#chart .tick.age').first().waitFor();
      await alex.locator('[data-rtab=adviser]').click();
      await alex.locator('.adv summary b', { hasText: /tax-free cash in/ }).first().waitFor();
      await alex.locator('[data-rtab=overview]').click();
      // The property business over time: values, mortgages, equity and income.
      // Assets: everything you own, personal and business, projected.
      await alex.locator('[data-rtab=assets]').click();
      await alex.locator('.assets-card h2', { hasText: 'Everything you own' }).waitFor();
      await alex.locator('#assets-chart svg').waitFor();
      await alex.locator('.assets-tbl tr', { hasText: 'Personal total' }).waitFor();
      await alex.locator('.assets-tbl tr', { hasText: 'Business total' }).waitFor();
      await alex.locator('.tile', { hasText: 'Net worth when you’ve both retired' }).waitFor();
      await alex.locator('.money-mode label', { hasText: 'Actual prices' }).click();
      await alex.locator('.values-card p', { hasText: 'Actual prices' }).waitFor();
      await alex.locator('.money-note', { hasText: 'inflation built in' }).waitFor();
      const homeRow = alex.locator('.values-card tr', { hasText: 'Our home' });
      await homeRow.waitFor();
      const homeCells = await homeRow.locator('td').allTextContents();
      const amt = (t) => Number((t.match(/£([\d,]+)/) || [])[1].replace(/,/g, ''));
      if (!(amt(homeCells[2]) > amt(homeCells[1]) && amt(homeCells[3]) > amt(homeCells[2]))) throw new Error(`home value should rise: ${homeCells.join(' | ')}`);
      // Switch between actual prices and today's money: the home is worth less in today's money, and the choice is remembered.
      await alex.locator('.money-mode label', { hasText: 'Today’s money' }).click();
      await alex.locator('.values-card p', { hasText: 'Today’s money' }).waitFor();
      const todayCells = await alex.locator('.values-card tr', { hasText: 'Our home' }).locator('td').allTextContents();
      if (!(amt(todayCells[2]) < amt(homeCells[2]) && amt(todayCells[1]) === amt(homeCells[1]))) throw new Error(`today's money should be lower later on: ${todayCells.join(' | ')} vs ${homeCells.join(' | ')}`);
      if ((await alex.evaluate(() => localStorage.getItem('ff-money'))) !== 'today') throw new Error('the choice should be remembered');
      await alex.locator('.assets-card h2 .mode-chip', { hasText: 'Today’s money' }).waitFor();
      await alex.locator('.money-mode label', { hasText: 'Actual prices' }).click();
      await alex.locator('.values-card p', { hasText: 'Actual prices' }).waitFor();
      await shot(alex, 'retirement-assets');
      // Estate: what counts for inheritance tax and what doesn't.
      const estate = alex.locator('.estate-card');
      await estate.locator('h2', { hasText: 'Your estate and inheritance tax' }).waitFor();
      await estate.locator('tr', { hasText: 'Inheritance tax at 40%' }).waitFor();
      await estate.locator('h3', { hasText: 'Not part of your estate' }).waitFor();
      // Selling the home: the cash released goes into savings.
      await openPlanGroups(alex);
      await alex.locator('.seg label', { hasText: 'Move somewhere cheaper' }).click();
      await openPlanGroups(alex);
      await alex.locator('input[data-w=homeYear]').fill(String(new Date().getFullYear() + 10));
      await alex.locator('#home-sale-note', { hasText: 'into savings' }).waitFor();
      const sale = alex.locator('.home-sale-card');
      await sale.locator('h2', { hasText: `Selling your home in ${new Date().getFullYear() + 10}` }).waitFor();
      await sale.locator('tr.total', { hasText: 'Released into savings' }).waitFor();
      await alex.locator('.values-card tr', { hasText: 'Our home' }).locator('small', { hasText: 'new home' }).first().waitFor();
      await shot(alex, 'retirement-home-sale');
      await alex.locator('.seg label', { hasText: 'Sell and rent' }).click();
      await alex.locator('input[data-w=rent]').waitFor();
      await alex.locator('.seg label', { hasText: 'Keep it' }).click();
      await alex.locator('.home-sale-card').waitFor({ state: 'detached' });
      const propCard = alex.locator('.prop-card');
      await propCard.locator('h2', { hasText: 'Your property business' }).waitFor();
      await propCard.locator('#prop-chart svg').waitFor();
      const endTile = propCard.locator('.tile', { hasText: 'At the end of the plan' }).locator('.tv');
      const endBefore = await endTile.textContent();
      await alex.locator('input[data-w=propertyGrowth]').fill('6');
      await alex.locator('input[data-w=propertyGrowth]').locator('xpath=..').locator('output', { hasText: '6%' }).waitFor();
      if ((await endTile.textContent()) === endBefore) throw new Error('property growth should change what the properties are worth');
      await alex.locator('input[data-w=propertyGrowth]').fill('3');
      await alex.locator('input[data-w=propertyGrowth]').locator('xpath=..').locator('output', { hasText: /^3%$/ }).waitFor();
      // The card is redrawn as the slider settles: retry the scroll until it holds still.
      for (let i = 0; i < 5; i += 1) {
        await alex.waitForTimeout(300);
        try { await alex.locator('.prop-card h2').scrollIntoViewIfNeeded({ timeout: 2000 }); break; } catch (e) { if (i === 4) throw e; }
      }
      await shot(alex, 'retirement-property');
      await alex.locator('[data-rtab=overview]').click();
      await alex.locator('#chart svg').hover({ position: { x: 300, y: 150 } });
      await alex.locator('#chart .tip').waitFor();
      await shot(alex, 'retirement');
      // Net income after tax and the tax calculator.
      await alex.locator('.tile', { hasText: 'Your first year both retired' }).waitFor();
      await alex.locator('[data-rtab=tax]').click();
      await shot(alex, 'retirement-tax-tab');
      const card = alex.locator('.tax-card');
      await card.getByRole('heading', { name: 'Tax calculator' }).waitFor();
      // Limited to the plan: the sliders share out what the plan draws.
      await card.locator('#tc-budget', { hasText: 'Shared out' }).waitFor();
      const capMax = Number(await card.locator('input[data-tc=gross]').getAttribute('max'));
      const budgetTxt = await card.locator('#tc-limit').locator('xpath=..').textContent();
      const budgetNum = Number(budgetTxt.replace(/[^0-9]/g, ''));
      if (capMax < budgetNum || capMax > budgetNum + 500) throw new Error(`slider max ${capMax} should match the plan ${budgetNum}`);
      await card.locator('input[data-tc=gross]').fill(String(capMax));
      const sumOf = async () => {
        let t = 0;
        for (const k of ['gross', 'savings', 'business']) { const el = card.locator(`input[data-tc=${k}]`); if (await el.count()) t += Number(await el.inputValue()); }
        return t;
      };
      if ((await sumOf()) > budgetNum) throw new Error('total should stay within the plan');
      await card.locator('h2', { hasText: 'Tax calculator' }).scrollIntoViewIfNeeded();
      await shot(alex, 'retirement-tax-limited');
      // Not limited: any amounts.
      await card.locator('#tc-limit').uncheck();
      await card.locator('#tc-budget', { hasText: 'Not limited' }).waitFor();
      const pen = card.locator('input[data-tc=gross]');
      await pen.fill('20000');
      const low = await card.locator('#tc-result .tile', { hasText: 'Next £1,000' }).locator('.tv').textContent();
      await pen.fill('150000');
      const high = await card.locator('#tc-result .tile', { hasText: 'Next £1,000' }).locator('.tv').textContent();
      if (!(parseFloat(high) > parseFloat(low))) throw new Error(`marginal rate should rise: ${low} → ${high}`);
      await pen.fill('40000');
      // Savings and business sliders: a row each with tax, and a total.
      await card.locator('input[data-tc=savings]').fill('10000');
      await card.locator('input[data-tc=business]').fill('5000');
      await card.locator('.tax-sources tr', { hasText: 'Savings & ISAs' }).waitFor();
      await card.locator('.tax-sources tr', { hasText: 'Business' }).waitFor();
      const total = await card.locator('.tax-sources tr.sum td').nth(1).textContent();
      if (!total.includes('£')) throw new Error('total row missing');
      // Set each person's withdrawals by hand.
      await card.locator('.seg label', { hasText: 'Set each person' }).click();
      const perPen = alex.locator('.tax-card input[data-tc^="per:"][data-tc$=":pension"]');
      await perPen.first().waitFor();
      await perPen.nth(0).fill('30000');
      await perPen.nth(1).fill('10000');
      await alex.locator('.tax-card .tax-people tr.sum td', { hasText: '£40,000' }).first().waitFor();
      await alex.locator('.tax-card').scrollIntoViewIfNeeded();
      await shot(alex, 'retirement-tax-manual');
      await alex.locator('.tax-card .seg label', { hasText: 'Share it for least tax' }).click();
      await alex.locator('.tax-card input[data-tc=gross]').waitFor();
      await card.scrollIntoViewIfNeeded();
      await shot(alex, 'retirement-tax');
      await sam.goto(`${BASE}#/retire`);
      await sam.locator('#chart svg').waitFor();
      await shot(sam, 'retirement-phone');
    });

    await check('the adviser chat answers with the household figures', async () => {
      await alex.goto(`${BASE}#/ask`);
      await alex.getByRole('heading', { name: 'Ask the adviser' }).waitFor();
      await alex.locator('[data-ask]').first().click();
      await alex.locator('.msg.bot .bubble strong', { hasText: 'Yes, mostly.' }).waitFor({ timeout: 15000 });
      await alex.locator('.msg.bot li', { hasText: 'Keep the ISA' }).waitFor();
      const call = aiCalls[aiCalls.length - 1];
      assert.equal(call.body.model, 'claude-opus-5-5');
      assert.match(call.headers['x-household-id'], /^[0-9A-Za-z]{24}$/);
      assert.match(call.headers.authorization, /^Bearer ey/);
      const brief = call.body.system.map((b) => b.text).join('\n');
      assert.match(brief, /Die with Zero/);
      for (const s of ['Alex', 'Sam', 'Retirement projection', "The app's own recommendations", 'TMW']) assert.ok(brief.includes(s), `brief has ${s}`);
      // A follow-up sends the conversation so far; it is kept on this device after a reload.
      await alex.locator('#chat-form textarea').fill('And for Sam?');
      await alex.locator('#chat-form textarea').press('Enter');
      await alex.locator('.msg.me', { hasText: 'And for Sam?' }).waitFor();
      await alex.locator('.msg.bot').nth(1).locator('strong').waitFor({ timeout: 15000 });
      const msgs = aiCalls[aiCalls.length - 1].body.messages;
      assert.equal(msgs.length, 3);
      assert.equal(msgs[2].content, 'And for Sam?');
      await alex.reload();
      await alex.locator('.msg.me', { hasText: 'And for Sam?' }).waitFor();
      await shot(alex, 'adviser-chat');
      await alex.locator('[data-chat-clear]').click();
      await alex.locator('[data-ask]').first().waitFor();
    });

    await check('a device with an old or wrong invite cannot get in', async () => {
      const eve = await device('eve', { viewport: { width: 800, height: 800 } });
      const bad = invite.replace(/\/[0-9A-Za-z]{24}$/, '/WrongCode0123456789abcdef').replace(/^https?:\/\/[^/]+/, `http://localhost:${PORT}`);
      await eve.goto(bad);
      await eve.getByText('That invite link has expired').waitFor({ timeout: 15000 });
    });

    await check('home: renewals in date order and calendar export', async () => {
      await alex.goto(`${BASE}#/home`);
      const items = await alex.locator('.ren b:first-child').allTextContents();
      assert.ok(items[0].startsWith('Car'), items.join(' / '));
      const [dl] = await Promise.all([alex.waitForEvent('download'), alex.click('[data-ics]')]);
      const ics = fs.readFileSync(await dl.path(), 'utf8');
      assert.match(ics, /SUMMARY:Renewal: Mortgage deal ends · TMW/);
      assert.match(ics, /TRIGGER:-P30D/);
      await shot(alex, 'home');
    });

    // Put one property in the limited company, or back in your names.
    const setHeldBy = async (v) => {
      await alex.goto(`${BASE}#/business`);
      await alex.locator('.prop', { hasText: 'Flat 3, Quay House' }).click();
      await sheet(alex).locator('[name=heldBy]').selectOption(v);
      await sheet(alex).locator('button[type=submit]').click();
      await alex.locator('#sheet').waitFor({ state: 'hidden' });
    };
    await check('income by source, and how much to take from the company', async () => {
      await setHeldBy('company');
      await alex.goto(`${BASE}#/retire/overview`);
      const card = alex.locator('.income-card');
      await card.locator('h2', { hasText: 'Your income in retirement' }).waitFor();
      await card.locator('#income-chart svg rect.bar').first().waitFor();
      await card.locator(':scope > .legend span', { hasText: 'Company: dividends' }).waitFor();
      await card.locator(':scope > .legend span', { hasText: 'Rent (owned personally)' }).waitFor();
      // How much to take from the company: as needed (default), all, or a set amount.
      await alex.locator('input[name=co-mode][value=needed]:checked').waitFor({ state: 'attached' });
      await openPlanGroups(alex);
      // Choosing redraws the page: the button stays where it was on screen.
      const setAmt = alex.locator('.seg label', { hasText: 'Set amount' });
      await setAmt.scrollIntoViewIfNeeded();
      const coBefore = (await setAmt.boundingBox()).y;
      await setAmt.click();
      await alex.locator('input[name=co-mode][value=fixed]:checked').waitFor({ state: 'attached' });
      const setAmt2 = alex.locator('.seg label', { hasText: 'Set amount' });
      await setAmt2.waitFor();
      const coAfter = (await setAmt2.boundingBox()).y;
      if (Math.abs(coAfter - coBefore) > 2) throw new Error(`"Set amount" moved the page (${coBefore} -> ${coAfter})`);
      const slider = alex.locator('input[data-w=companyDraw]');
      await slider.waitFor();
      await slider.fill('0');
      await slider.locator('xpath=..').locator('output', { hasText: '£0' }).waitFor();
      if (await card.locator(':scope > .legend span', { hasText: 'Company:' }).count()) throw new Error('taking nothing from the company should remove company income');
      await card.locator('p', { hasText: 'is still in the company at the end' }).waitFor();
      await alex.locator('#retire-results > .card .legend span', { hasText: 'Cash kept in the company' }).waitFor();
      await alex.locator('.seg label', { hasText: /^All$/ }).click();
      await card.locator(':scope > .legend span', { hasText: 'Company: dividends' }).waitFor();
      await alex.locator('.tile', { hasText: 'to spend' }).first().waitFor();
      await alex.locator('.seg label', { hasText: 'As needed' }).click();
      await card.locator(':scope > .legend span', { hasText: 'Company: loan repaid' }).waitFor();
      await card.locator('#income-chart svg').hover({ position: { x: 400, y: 120 } });
      await card.locator('.tip', { hasText: 'Before tax' }).waitFor();
      await shot(alex, 'retirement-income');
      // The story, the year in words, and the "Where it goes" view.
      await card.locator('.income-story li', { hasText: 'mostly' }).first().waitFor();
      await card.locator('#income-year', { hasText: 'comes in before tax' }).waitFor();
      // Switching views keeps the page where it is, and an opened table stays open.
      const goes = card.locator('label', { hasText: 'Where it goes' });
      await card.locator('summary', { hasText: 'Year by year' }).click();
      await goes.scrollIntoViewIfNeeded();
      await alex.mouse.wheel(0, 80);
      await alex.waitForTimeout(200);
      const atBefore = (await goes.boundingBox()).y;
      await goes.click();
      await card.locator(':scope > .legend span', { hasText: 'Income tax' }).waitFor();
      const atAfter = (await goes.boundingBox()).y;
      if (Math.abs(atAfter - atBefore) > 2) throw new Error(`the page moved when switching views (${atBefore} -> ${atAfter})`);
      if (!(await card.locator('details', { hasText: 'Year by year' }).evaluate((d) => d.open))) throw new Error('the year-by-year table closed');
      await card.locator('summary', { hasText: 'Year by year' }).click();
      await card.locator(':scope > .legend span', { hasText: 'Spent' }).waitFor();
      await card.locator('#income-chart svg rect.bar.inc-spent').first().waitFor();
      await shot(alex, 'retirement-income-uses');
      await card.locator('label', { hasText: 'Where it comes from' }).click();
      // With a mortgage, the dashed line is everything going out, and the story adds it up.
      await card.locator(':scope > .legend span', { hasText: 'Everything going out' }).waitFor();
      await card.locator('.out-note', { hasText: 'mortgage & loan payments' }).waitFor();
      await card.locator('#income-year', { hasText: 'mortgage & loan payments' }).waitFor();
      // Spending too much: the tile says which years are short, and the chart shows what's missing.
      const spend = alex.locator('input[data-w=targetIncome]');
      const was = await spend.inputValue();
      await spend.fill('150000');
      await alex.locator('.tile', { hasText: 'Short from' }).locator('.ts', { hasText: 'Not enough for your spending' }).waitFor();
      await card.locator('#income-chart svg rect.bar.inc-short').first().waitFor();
      await card.locator(':scope > .legend span', { hasText: 'Not enough (short by)' }).waitFor();
      const shortBar = card.locator('#income-chart svg rect.bar.inc-short').last();
      const box = await shortBar.boundingBox();
      await card.locator('#income-chart svg').hover({ position: { x: box.x - (await card.locator('#income-chart svg').boundingBox()).x + box.width / 2, y: 60 } });
      await card.locator('.tip .short', { hasText: 'Short by' }).waitFor();
      await shot(alex, 'retirement-short');
      await spend.fill(was);
      await alex.locator('.tile', { hasText: 'Will it last?' }).locator('.tv', { hasText: 'To age' }).waitFor();
      await setHeldBy('joint');
    });

    await check('working after retiring adds earnings to the plan', async () => {
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      const group = alex.locator('[data-group=work]');
      if (!(await group.evaluate((e) => e.open))) await group.locator('summary').click();
      const legend = alex.locator('.income-card > .legend span', { hasText: 'Work after retiring' });
      await group.locator('input[type=range]').first().fill('20000');
      await group.locator('[data-gsum=work]', { hasText: '£20,000 to' }).waitFor({ state: 'attached' });
      await legend.waitFor();
      await alex.locator('.income-card #income-chart svg rect.bar.inc-work').first().waitFor();
      await group.locator('input[type=range]').first().fill('0');
      await legend.waitFor({ state: 'detached' });
    });

    await check('Reset goes to standard settings, and back to the saved plan', async () => {
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      await openPlanGroups(alex);
      const snap = () => alex.evaluate(() => ({
        controls: [...document.querySelectorAll('#plan-panel [data-w]')].map((e) => `${e.dataset.w}=${e.value}`).concat([...document.querySelectorAll('#plan-panel input[type=radio]:checked, #plan-panel input[type=checkbox]')].map((e) => `${e.name || e.id}=${e.type === 'checkbox' ? e.checked : e.value}`)),
        tiles: [...document.querySelectorAll('#retire-summary .tv')].map((e) => e.textContent),
      }));
      const before = await snap();
      await alex.locator('input[data-w^="age:"]').first().fill('60');
      await alex.locator('input[data-w^="lump:"]').first().fill('20');
      await alex.locator('input[data-w=targetIncome]').fill('90000');
      await alex.locator('select[data-w=spendPattern]').selectOption('gradual');
      await openPlanGroups(alex);
      await alex.locator('input[data-w=careCost]').fill('50000');
      await alex.locator('input[data-w=growthOverride]').fill('8');
      await alex.locator('select[data-w=lumpUse]').selectOption('spend');
      await alex.locator('.seg label', { hasText: 'Move somewhere cheaper' }).click();
      await openPlanGroups(alex);
      await alex.locator('#biz').uncheck();
      const changed = await snap();
      if (JSON.stringify(changed) === JSON.stringify(before)) throw new Error('nothing changed');
      // Reset: the standard settings.
      await alex.locator('.plan-more > summary').click(); await alex.locator('[data-reset-whatif]').click();
      await openPlanGroups(alex);
      const std = await snap();
      const val = (k) => (std.controls.find((c) => c.startsWith(`${k}=`)) || '').split('=')[1];
      const ages = std.controls.filter((c) => c.startsWith('age:')).map((c) => Number(c.split('=')[1]));
      if (!ages.every((x) => x >= 66 && x <= 68)) throw new Error(`retire at State Pension age: ${ages}`);
      const expect = { targetIncome: '40000', growthOverride: '5', spendPattern: 'dwz', careCost: '0', lumpUse: 'savings', 'home-mode': 'keep', 'co-mode': 'needed', extraPct: '0' };
      for (const [k, v] of Object.entries(expect)) if (val(k) !== undefined && val(k) !== '' && val(k) !== v) throw new Error(`${k} should be ${v} after Reset, is ${val(k)}`);
      if (std.controls.some((c) => c.startsWith('lump:') && !c.endsWith('=0'))) throw new Error('tax-free cash should be 0%');
      // Back to our saved plan: exactly as before.
      await alex.locator('[data-undo-whatif]').click();
      await openPlanGroups(alex);
      const after = await snap();
      const diff = before.controls.filter((c, i) => after.controls[i] !== c).map((c) => `${c} -> ${after.controls.find((x) => x.split('=')[0] === c.split('=')[0])}`);
      if (diff.length || before.controls.length !== after.controls.length || JSON.stringify(before.tiles) !== JSON.stringify(after.tiles)) throw new Error(`not reset: ${diff.join('; ')} | tiles ${before.tiles.join(' / ')} -> ${after.tiles.join(' / ')} | ${before.controls.length} vs ${after.controls.length}: ${after.controls.join(', ')}`);
    });

    await check('several plans: save, switch, compare, share and delete', async () => {
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      const age = alex.locator('input[data-w^="age:"]').first();
      const saved = await age.inputValue();
      await age.fill('60');
      await alex.locator('.plan-more > summary').click(); await alex.locator('[data-plan-new]').click();
      await alex.locator('[data-plan-form] input').fill('Retire at 60');
      await alex.locator('[data-plan-form] button.primary').click();
      await alex.locator('select[data-plan-pick] option', { hasText: 'Retire at 60' }).waitFor({ state: 'attached' });
      await alex.locator('[data-save-plan]', { hasText: 'Save “Retire at 60”' }).waitFor();
      // Compare: our plan and the new one.
      const cmp = alex.locator('.compare-card');
      await cmp.locator('tbody tr', { hasText: 'Our plan' }).waitFor();
      await cmp.locator('tbody tr', { hasText: 'Retire at 60' }).waitFor();
      await shot(alex, 'retirement-plans');
      // Switch to our plan and back.
      await alex.locator('select[data-plan-pick]').selectOption('');
      if ((await alex.locator('input[data-w^="age:"]').first().inputValue()) !== saved) throw new Error('our plan should keep its retirement age');
      await cmp.locator('tbody tr', { hasText: 'Retire at 60' }).click();
      await alex.locator('input[data-w^="age:"]').first().evaluate((e, v) => { if (e.value !== v) throw new Error(`age ${e.value}`); }, '60');
      // Changes show as not saved, until saved.
      await alex.locator('input[data-w=targetIncome]').fill('45000');
      await cmp.locator('tbody tr', { hasText: 'On screen now (not saved)' }).waitFor();
      await alex.locator('[data-save-plan]').click();
      await cmp.locator('tbody tr', { hasText: 'On screen now' }).waitFor({ state: 'detached' });
      // Shared: the phone sees it.
      await sam.goto(`${BASE}#/retire/overview`);
      await sam.locator('select[data-plan-pick] option', { hasText: 'Retire at 60' }).waitFor({ state: 'attached' });
      // Delete.
      await alex.locator('.plan-more > summary').click(); await alex.locator('[data-plan-del]').click();
      await alex.locator('select[data-plan-pick]').waitFor({ state: 'detached' });
      await alex.locator('.compare-card').waitFor({ state: 'detached' });
    });

    await check('the Home page agrees with the planner (saved plan)', async () => {
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      await alex.locator('[data-undo-whatif]').click();
      const planner = await alex.locator('.tile', { hasText: 'Will it last?' }).locator('.tv').textContent();
      await alex.goto(`${BASE}#/home`);
      const card = alex.locator('a.card', { hasText: 'Retirement' });
      await card.getByText('Our saved plan').waitFor();
      const text = await card.textContent();
      const lasts = /To age/.test(planner);
      if (lasts !== /Lasts to age/.test(text)) throw new Error(`planner says "${planner}", home says "${text}"`);
      if (!lasts && !text.includes(`Enough until ${Number(planner.match(/\d{4}/)[0]) - 1}`)) throw new Error(`years differ: "${planner}" vs "${text}"`);
      if (/Estimated income/.test(text)) throw new Error('the rule-of-thumb income should be gone');
    });

    await check('life insurance: if one of us died, and the estate', async () => {
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      const card = alex.locator('.survivor-card');
      await card.locator('summary').click();
      await card.locator('label', { hasText: 'If Alex died' }).click();
      await card.locator('input[data-sv=age]').fill('55');
      await card.locator('.tile', { hasText: 'Paid out' }).getByText(/\(Alex 55, Sam 53\) · life cover £300,000/).waitFor();
      await card.locator('.tile', { hasText: 'Would Sam’s money last?' }).waitFor();
      await card.locator('.tile', { hasText: 'Sam could spend' }).waitFor();
      await card.getByText(/pass to Sam, tax-free/).waitFor();
      await shot(alex, 'retirement-survivor');
      // After the term ends there's no cover, and it says so.
      await card.locator('input[data-sv=age]').fill('70');
      await card.getByText('will have ended by then').waitFor();
      await alex.locator('[data-rtab=assets]').click();
      await alex.locator('.estate-card').getByText('In trust: Aviva').waitFor();
    });

    await check('simulations: living abroad (Thailand, Israel) and a UK base with travel', async () => {
      // A second saved plan, to base a scenario on.
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      await alex.locator('input[data-w^="age:"]').first().fill('58');
      await alex.locator('.plan-more > summary').click(); await alex.locator('[data-plan-new]').click();
      await alex.locator('[data-plan-form] input').fill('Early');
      await alex.locator('[data-plan-form] button.primary').click();
      await alex.locator('select[data-plan-pick] option', { hasText: 'Early' }).waitFor({ state: 'attached' });
      await alex.goto(`${BASE}#/sims`);
      await alex.locator('#sim-chart svg').waitFor();
      await alex.locator('[name=basePlan]').selectOption({ label: 'Early' });
      await alex.locator('.sim-base small', { hasText: 'Retiring at Alex 58' }).waitFor();
      await alex.locator('.sim-tax th', { hasText: 'Early (UK)' }).first().waitFor();
      await alex.locator('[name=basePlan]').selectOption({ label: 'Our plan' });
      await alex.locator('.sim-tax th', { hasText: 'Our plan (UK)' }).first().waitFor();
      // A new country redraws the page without going back to the top.
      const country = alex.locator('[name=country]');
      await alex.waitForTimeout(800); // let the redraw for the plan choice finish
      await country.scrollIntoViewIfNeeded();
      await alex.mouse.wheel(0, 120);
      await alex.waitForTimeout(200);
      const cBefore = (await country.boundingBox()).y;
      await country.selectOption('th');
      await alex.locator('.card', { hasText: 'Thailand: visas and how long you can stay' }).getByText(/30 days visa-free/).waitFor();
      const cAfter = (await alex.locator('[name=country]').boundingBox()).y;
      if (Math.abs(cAfter - cBefore) > 2) throw new Error(`choosing a country moved the page (${cBefore} -> ${cAfter})`);
      await alex.locator('.tile', { hasText: 'UK State Pension' }).getByText('Frozen').waitFor();
      await alex.locator('.tile', { hasText: 'Will it last?' }).waitFor();
      await alex.locator('[name=country]').selectOption('il');
      for (const st of await alex.locator('select[name^="status-"]').all()) await st.selectOption('veteran');
      await alex.locator('.tile', { hasText: 'UK State Pension' }).getByText('Rises each year').waitFor();
      await alex.getByText(/Toshav Chozer/).first().waitFor();
      await shot(alex, 'sims-israel');
      // With a company: what comes out of it, and taking more in Israel's tax-free years.
      await setHeldBy('company');
      await alex.goto(`${BASE}#/sims`);
      const co = alex.locator('.card', { hasText: 'Money from the company' });
      await co.locator('th', { hasText: 'Taking more in the low-tax years' }).waitFor();
      await co.locator('tr', { hasText: 'Tax on the dividends' }).waitFor();
      await alex.locator('[name=coWindow]').check();
      await co.getByText('This scenario does it.').waitFor();
      await alex.locator('.legend span', { hasText: 'Cash kept in the company' }).first().waitFor({ state: 'attached' });
      await shot(alex, 'sims-company');
      await setHeldBy('joint');
      await alex.goto(`${BASE}#/sims`);
      await alex.locator('.card', { hasText: 'Money from the company' }).waitFor({ state: 'detached' });
      await alex.locator('[data-sim-save]').click(); // the name prompt is accepted with its suggestion
      await alex.locator('[data-sim-open]', { hasText: /Move to Israel in \d{4}/ }).waitFor();
      // Shared: the phone sees the saved scenario.
      await sam.goto(`${BASE}#/sims`);
      await sam.locator('[data-sim-open]', { hasText: /Move to Israel/ }).click();
      await sam.locator('select[name^="status-"]').first().evaluate((e) => { if (e.value !== 'veteran') throw new Error(`status ${e.value}`); });
      await shot(sam, 'sims-phone');
      // UK base + travel.
      await alex.locator('[data-sim-kind=travel]').click();
      await alex.locator('.tile', { hasText: 'Days in the UK' }).waitFor();
      await alex.getByText(/you stay UK tax resident/).first().waitFor();
      await alex.locator('.tile', { hasText: 'Your year' }).waitFor();
      await alex.locator('.sim-year tr.total', { hasText: 'The whole year' }).waitFor();
      await alex.locator('.sim-year td', { hasText: /At home in the UK: \d+ months/ }).waitFor();
      await shot(alex, 'sims-travel');
      // Tidy up.
      await alex.locator('[data-sim-open]', { hasText: /Move to Israel/ }).click();
      await alex.locator('[data-sim-del]').click();
      await alex.locator('[data-sim-open]').waitFor({ state: 'detached' });
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('select[data-plan-pick]').selectOption({ label: 'Early' });
      await alex.locator('.plan-more > summary').click(); await alex.locator('[data-plan-del]').click();
      await alex.locator('select[data-plan-pick]').waitFor({ state: 'detached' });
    });

    await check('encrypt with a passphrase: Firebase holds only scrambled figures', async () => {
      assert.match(await rawDb(`households/${hid()}/records`), /Aviva/);
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('#storage').getByText('Not encrypted').waitFor();
      await alex.locator('[data-pass=on]').click();
      const f = alex.locator('#pass-form');
      await f.locator('[name=pass]').fill('blue kettle river');
      await f.locator('[name=pass2]').fill('blue kettle rivers');
      await f.locator('[name=ok]').check();
      await f.locator('button.primary').click();
      await f.getByText('The two passphrases are different.').waitFor();
      await f.locator('[name=pass2]').fill('blue kettle river');
      await f.locator('button.primary').click();
      await alex.locator('.lock-on').waitFor({ timeout: 20000 });
      await rawHas(`households/${hid()}/records`, /Aviva/, false);
      await shot(alex, 'settings-encrypted');
      const recs = await rawDb(`households/${hid()}/records`);
      const meta = await rawDb(`households/${hid()}`);
      for (const plain of ['Aviva', 'Mill Lane', 'Northern Lights']) assert.ok(!recs.includes(plain), `records hide ${plain}`);
      assert.ok(recs.includes('"enc"') && recs.includes('e1:'));
      for (const plain of ['Alex', 'targetIncome']) assert.ok(!meta.includes(plain), `household hides ${plain}`);
      assert.ok(meta.includes('"lock"'));
      // This device still reads it all.
      await alex.goto(`${BASE}#/business`);
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor();
      // The phone asks for the passphrase once.
      await sam.goto(`${BASE}#/home`);
      await sam.reload();
      await sam.getByText('Enter your household passphrase').waitFor({ timeout: 15000 });
      await shot(sam, 'locked-phone');
      await sam.fill('#unlock [name=pass]', 'blue kettle');
      await sam.click('#unlock button');
      await sam.getByText('That passphrase isn’t right.').waitFor({ timeout: 15000 });
      await sam.fill('#unlock [name=pass]', 'blue kettle river');
      await sam.click('#unlock button');
      await sam.getByText('Hi Sam').waitFor({ timeout: 15000 });
      await sam.reload();
      await sam.getByText('Hi Sam').waitFor({ timeout: 15000 });
      // A change saved encrypted on the phone reaches the laptop: turn the AI adviser off.
      await sam.goto(`${BASE}#/settings`);
      await sam.locator('#ai-on').uncheck();
      await alex.goto(`${BASE}#/home`);
      await alex.locator('.tabbar a[data-tab=ask]').waitFor({ state: 'hidden', timeout: 10000 });
      assert.ok(!(await rawDb(`households/${hid()}`)).includes('aiOff":{"booleanValue'), 'the setting is sealed too');
      const calls = aiCalls.length;
      await alex.goto(`${BASE}#/ask`);
      await alex.getByText('The AI adviser is turned off').waitFor();
      assert.equal(aiCalls.length, calls);
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('#ai-on').check();
      await sam.locator('.tabbar a[data-tab=ask]').waitFor({ state: 'visible', timeout: 10000 });
      // Turn it off again: plain text in Firebase, and the phone carries on without asking.
      await alex.locator('[data-pass-off]').click();
      await alex.locator('[data-pass=on]').waitFor({ timeout: 20000 });
      await rawHas(`households/${hid()}/records`, /Aviva/);
      await sam.reload();
      await sam.locator('#storage').getByText('Not encrypted').waitFor({ timeout: 15000 });
    });

    await check('Face ID lock on this device', async () => {
      // A stand-in for Face ID: a virtual authenticator built into the "device".
      const cdp = await alex.context().newCDPSession(alex);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await alex.goto(`${BASE}#/home`);
      await alex.reload();
      // Home recommends it; "Not now" hides it for a week.
      await alex.locator('#lock-banner').getByText('Sensitive figures').waitFor({ timeout: 10000 });
      await alex.goto(`${BASE}#/business`);
      await alex.locator('#lock-banner').waitFor();
      await shot(alex, 'lock-banner');
      await alex.locator('[data-lock-later]').click();
      await alex.locator('#lock-banner').waitFor({ state: 'hidden' });
      await alex.reload();
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor();
      await alex.waitForTimeout(500);
      assert.equal(await alex.locator('#lock-banner').isVisible(), false);
      await alex.evaluate(() => localStorage.removeItem('ff:applock-snooze'));
      await alex.reload();
      await alex.locator('[data-lock-on]').click();
      await alex.locator('#lock-banner').waitFor({ state: 'hidden', timeout: 10000 });
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('#applock-after').waitFor({ timeout: 10000 });
      assert.equal((await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials.length, 1);
      await alex.locator('#lock-now').waitFor();
      // Opening the app asks first; a face that doesn't match keeps it locked.
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
      await alex.reload();
      await alex.getByText('Family Finance is locked').waitFor();
      assert.ok(await alex.locator('main').evaluate((m) => m.inert));
      await alex.locator('#applock-go').click();
      await alex.getByText('didn’t confirm it’s you').waitFor({ timeout: 15000 });
      await shot(alex, 'applock');
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
      await alex.locator('#applock-go').click();
      await alex.locator('#applock').waitFor({ state: 'hidden', timeout: 15000 });
      await alex.getByRole('heading', { name: 'Settings' }).waitFor();
      // Lock now, then unlock.
      await alex.locator('#lock-now').click();
      await alex.getByText('Family Finance is locked').waitFor();
      await alex.locator('#applock-go').click();
      await alex.locator('#applock').waitFor({ state: 'hidden', timeout: 15000 });
      // Turning it off needs Face ID too; the phone was never asked.
      await alex.locator('#applock-on').uncheck();
      await alex.locator('#applock-after').waitFor({ state: 'detached', timeout: 10000 });
      await alex.locator('#lock-now').waitFor({ state: 'hidden' });
      assert.equal(await sam.locator('#applock').isVisible(), false);
      assert.equal(await sam.locator('#lock-banner').isVisible(), false, 'no banner where there is no Face ID');
      await alex.reload();
      await alex.getByRole('heading', { name: 'Settings' }).waitFor();
      assert.equal(await alex.locator('#applock').isVisible(), false);
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    });

    await check('encrypt this device: figures sealed in the browser, locked until the passphrase', async () => {
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('#vault-on').click();
      const f = alex.locator('#vault-form');
      await f.locator('[name=p1]').fill('device pass 123');
      await f.locator('[name=p2]').fill('device pass 12');
      await f.locator('button.primary').click();
      await f.getByText('The two don’t match.').waitFor();
      await f.locator('[name=p2]').fill('device pass 123');
      await f.locator('button.primary').click();
      // A synced household restarts to drop the browser's old copy, then asks.
      await alex.getByText('Your figures on this device are encrypted.').waitFor({ timeout: 20000 });
      await shot(alex, 'device-locked');
      assert.ok(!/Mill Lane|Aviva/.test(await alex.evaluate(() => document.body.innerText)), 'nothing shown while locked');
      const stored = await alex.evaluate(() => Object.keys(localStorage).filter((k) => /^ff:(house|snap|key|chat):/.test(k)).map((k) => localStorage.getItem(k)));
      assert.ok(stored.length && stored.every((v) => v.startsWith('e1:')), 'figures kept sealed on the device');
      assert.ok(!stored.join(' ').includes('Aviva'));
      const dbs = await alex.evaluate(async () => ((await indexedDB.databases?.()) || []).map((d) => d.name));
      assert.ok(!dbs.some((n) => n.startsWith('firestore/')), `no readable sync copy: ${dbs}`);
      await alex.fill('#vault-unlock input', 'wrong one');
      await alex.click('#vault-unlock button');
      await alex.getByText('That passphrase isn’t right.').waitFor({ timeout: 15000 });
      await alex.fill('#vault-unlock input', 'device pass 123');
      await alex.click('#vault-unlock button');
      await alex.locator('#applock').waitFor({ state: 'hidden', timeout: 15000 });
      // Sync still works (Firebase's copy is in memory only).
      await alex.goto(`${BASE}#/business`);
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor({ timeout: 15000 });
      // Lock now clears the screen; the passphrase opens it again.
      await alex.locator('#lock-now').click();
      await alex.getByText('Your figures on this device are encrypted.').waitFor();
      assert.ok(!(await alex.evaluate(() => document.body.innerText)).includes('Mill Lane'));
      await alex.fill('#vault-unlock input', 'device pass 123');
      await alex.click('#vault-unlock button');
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor({ timeout: 15000 });
      // Turn it off: plain storage again, no lock on opening.
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('[data-vault-off]').click();
      await alex.locator('#vault-on').waitFor({ timeout: 20000 });
      assert.equal(await alex.evaluate(() => localStorage.getItem('ff:vault')), null);
      await alex.goto(`${BASE}#/business`);
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor({ timeout: 15000 });
      assert.equal(await alex.locator('#applock').isVisible(), false);
    });

    await check('a big computer screen uses the whole window', async () => {
      await alex.setViewportSize({ width: 1920, height: 1080 });
      await alex.goto(`${BASE}#/home`);
      await alex.locator('main.dash').waitFor();
      await shot(alex, 'wide-home');
      await alex.goto(`${BASE}#/personal`);
      await alex.locator('main.dash .card').first().waitFor();
      await shot(alex, 'wide-personal');
      await alex.goto(`${BASE}#/business`);
      await alex.locator('main.dash .card').first().waitFor();
      await shot(alex, 'wide-business');
      await alex.goto(`${BASE}#/retire/overview`);
      await alex.locator('#chart svg').waitFor();
      const vb = await alex.locator('#chart svg').getAttribute('viewBox');
      assert.ok(Number(vb.split(' ')[2]) > 1000, `chart drawn at full width: ${vb}`);
      const mainBox = await alex.locator('main').boundingBox();
      // The adviser sits beside the page: the page takes the rest of the window.
      const dockBox = await alex.locator('#dock .dock-panel').boundingBox();
      assert.ok(dockBox && dockBox.x + dockBox.width >= 1915, 'adviser docked on the right');
      assert.ok(mainBox.width > 1400 && mainBox.x + mainBox.width <= dockBox.x + 1, `main uses the rest of the window: ${mainBox.width}`);
      // Asking from the panel: the answer comes in beside the page, and the box empties.
      const bots = await alex.locator('#dock .msg.bot').count();
      await alex.locator('#dock textarea').fill('What am I looking at?');
      await alex.locator('#dock textarea').press('Enter');
      await alex.locator('#dock .msg.bot').nth(bots).waitFor();
      await alex.locator('#dock #chat-send', { hasText: /^Ask$/ }).waitFor();
      assert.equal(await alex.locator('#dock textarea').inputValue(), '', 'question box empties after asking');
      await shot(alex, 'wide-retire');
      await alex.locator('[data-rtab=tax]').click();
      await shot(alex, 'wide-tax');
      await alex.locator('[data-rtab=adviser]').click();
      await alex.locator('.adv').first().waitFor();
      await shot(alex, 'wide-adviser');
      await alex.locator('[data-rtab=overview]').click();
      await alex.setViewportSize({ width: 1280, height: 900 });
    });
    await check('keep on this device only, deleting the shared copy, and back again', async () => {
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('[data-to-device]').click();
      await shot(alex, 'to-device');
      await alex.locator('#to-device button.primary').click();
      await alex.locator('#storage').getByText('This device only.').waitFor({ timeout: 20000 });
      assert.equal((await rawDb(`households/${hid()}/records`)).replace(/\s/g, ''), '{}', 'shared figures deleted');
      assert.ok(!(await rawDb(`households/${hid()}`)).includes('Alex'));
      await sam.reload();
      await sam.getByText('Not in this household').waitFor({ timeout: 15000 });
      // Everything is still here, with a reminder to back it up.
      await alex.goto(`${BASE}#/business`);
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor();
      await alex.goto(`${BASE}#/home`);
      await alex.locator('.backup-nag').getByText('You haven’t downloaded a backup yet.').waitFor();
      await shot(alex, 'backup-nag');
      const [dl] = await Promise.all([alex.waitForEvent('download'), alex.locator('[data-backup]').click()]);
      const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
      assert.ok(backup.records.some((r) => r.provider === 'Aviva'));
      assert.ok(!('owner' in backup.meta));
      await alex.locator('.backup-nag').waitFor({ state: 'detached' });
      // The adviser chat history came along; and back to shared sync.
      await alex.goto(`${BASE}#/settings`);
      await alex.locator('[data-move-cloud]').click();
      await alex.getByText('Devices in the household (1)').waitFor({ timeout: 15000 });
      await alex.goto(`${BASE}#/business`);
      await alex.getByRole('heading', { name: '14 Mill Lane' }).waitFor();
    });
  } finally {
    await browser.close();
    server.kill();
  }
  for (const r of results) console.log(r.join('  '));
  if (errors.length) console.log('Page errors:\n' + errors.join('\n'));
  if (results.some((r) => r[0] === 'FAIL') || errors.length) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
