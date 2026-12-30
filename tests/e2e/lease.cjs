/**
 * End-to-end check of Lease Compare in headless Chromium at phone size.
 *
 *   node tests/e2e/lease.cjs            # run checks
 *   SHOTS=dir node tests/e2e/lease.cjs  # also save screenshots into dir
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert/strict');

const PORT = 8768;
const BASE = `http://localhost:${PORT}/lease-compare/`;
const SHOTS = process.env.SHOTS;

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'en-GB', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Stand in for the review server: reviews for one car, an error for the other.
  const asked = [];
  await ctx.route('https://trip-ai.ybk9dngrdm.workers.dev/**', (route) => {
    const body = route.request().postDataJSON();
    asked.push(`${body.make} ${body.model}`);
    if (body.model === 'Broken') return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    const one = (site, url, rating) => ({ site, url, rating, covers: 'Kia Big, 2026', summary: 'Made-up <i>test</i> verdict.', good: ['Roomy', 'Comfortable'], bad: ['Dull to drive'] });
    return route.fulfill({ json: { checked: new Date().toISOString().slice(0, 10), reviews: [
      one('What Car?', 'https://www.whatcar.com/kia/big', '4/5'), one('Auto Express', 'https://www.autoexpress.co.uk/kia/big', '4.5/5'), one('Parkers', 'https://www.parkers.co.uk/kia/big', ''),
    ] }, headers: { 'access-control-allow-origin': '*' } });
  });
  const shot = async (name, fullPage = true) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
  const text = (sel) => page.locator(sel).innerText();
  const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
  const CAR = ['make', 'model', 'value', 'insurance', 'tax', 'service', 'fuel', 'efficiency'];
  /** Fill in the open form (the last quote in it, unless told which) without saving. */
  const fill = async (values, quote = page.locator('.quote').last()) => {
    for (const [k, v] of Object.entries(values)) {
      const el = CAR.includes(k) ? page.locator(`#f-${k}`) : quote.locator(`[name=${k}]`);
      if (k === 'fuel' || k === 'firstIncluded') await el.selectOption(v); else await el.fill(v);
    }
  };
  const addCar = async (values) => { await fill(values); await page.click('#car-save'); };
  let failed = 0;
  const check = async (name, fn) => {
    try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message.split('\n').slice(0, 3).join(' ')); }
  };

  await page.goto(BASE);
  await check('opens with examples ranked by value', async () => {
    assert.match(await text('#headline'), /Electric hatchback is the best value/);
    assert.equal(await page.locator('#cars > li').count(), 3);
    // Cheapest of its four quotes: 957 + 35 × 319 = 12,122, over 36 months of a £32,000 car
    assert.match(await text('.deal >> nth=0'), /Good deal\. The lease alone costs £12,122, or 37\.9% .*1\.05% a month.*£13,440 in that time, £1,318 more than/);
    assert.match(await text('#table'), /Is it a good deal\?\s+Good deal\s+Fair deal\s+Fair deal/);
    await noOverflow();
    await shot('1-examples');
  });
  await check('lowest cost picks a different car', async () => {
    await page.check('#rank-cost', { force: true });
    assert.match(await text('#headline'), /Petrol city car costs the least/);
    await page.check('#rank-value', { force: true });
  });
  await check('starting afresh clears examples, and the form checks required fields', async () => {
    await page.click('#clear-examples');
    assert.equal(await page.locator('#cars > li:visible').count(), 0);
    await page.click('#car-save');
    assert.equal(await page.locator('.err:visible').count(), 3);
    await shot('2-form', false);
  });
  await check('adds two cars and compares them', async () => {
    await addCar({ model: '<b>Small</b>', value: '15000', term: '24', monthly: '200', deposit: '1200' });
    assert.match(await text('#headline'), /<b>Small<\/b> costs £250 a month/);
    await page.click('#add');
    await addCar({ make: 'Kia', model: 'Big', lender: 'Alpha Leasing', value: '40000', term: '36', monthly: '400', deposit: '3600', firstIncluded: 'yes', insurance: '600' });
    // 3600 + 35 × 400 + 3 × 600 = 19,400
    assert.match(await text('#headline'), /Kia Big is the best value/);
    assert.match(await text('tr.sum'), /£19,400\s+£6,000/);
    assert.match(await text('#cars > li:first-child .nums'), /£6,467 a year\s+16\.2% of car value/);
    assert.match(await text('#table'), /Average per year\s+£6,467\s+£3,000/);
    assert.match(await text('#gaps'), /Small<\/b>: add insurance/);
    await noOverflow();
  });
  await check('everything is still there after a reload', async () => {
    await page.reload();
    assert.match(await text('#headline'), /Kia Big is the best value/);
  });
  await check('leasing company and reviews', async () => {
    assert.match(await text('#cars > li:first-child'), /From Alpha Leasing/);
    assert.match(await text('#table'), /Leasing company\s+Alpha Leasing\s+Not given/);
    assert.match(await text('.reviews summary'), /What Car\? 4\/5, Auto Express 4\.5\/5, Parkers no score/);
    await page.click('.reviews summary');
    assert.match(await text('.review-list'), /Made-up <i>test<\/i> verdict/);
    assert.equal(await page.getAttribute('.review-list a', 'href'), 'https://www.whatcar.com/kia/big');
    assert.match(await text('#cars > li:last-child .reviews'), /Add the make and model/);
    assert.deepEqual(asked, ['Kia Big'], 'saved reviews are not fetched again');
    await noOverflow();
    await shot('5-reviews');
  });
  await check('links to the review sites when the server can\'t help, and same-car quotes are told apart', async () => {
    await page.click('#add');
    await addCar({ make: 'Kia', model: 'Broken', lender: 'Beta', value: '20000', term: '24', monthly: '300' });
    await page.waitForSelector('text=Reviews couldn’t be loaded');
    assert.equal(await page.locator('.reviews a[href*="site%3Aparkers.co.uk"]').count(), 1);
    await page.click('[aria-label="Remove Kia Broken"]');
    await page.click('[aria-label="Duplicate Kia Big"]');
    await page.click('[aria-label^="Edit Kia Big"] >> nth=1');
    await addCar({ lender: 'Gamma' });
    assert.match(await text('#table thead'), /Kia Big \(1\)[\s\S]*Kia Big \(2\)/);
    await page.click('[aria-label="Remove Kia Big (2)"]');
  });
  await check('edit, remove and undo', async () => {
    await page.click('[aria-label="Edit Kia Big"]');
    assert.equal(await page.inputValue('.quote [name=firstIncluded]'), 'yes');
    await addCar({ monthly: '900' });
    assert.match(await text('#headline'), /Small<\/b> is the best value/);
    await page.click('[aria-label="Remove Kia Big"]');
    assert.equal(await page.locator('#cars > li').count(), 1);
    await page.click('#toast-undo');
    assert.equal(await page.locator('#cars > li').count(), 2);
  });
  await check('several quotes for one car: the cheapest is used unless another is chosen', async () => {
    await page.click('[aria-label="Add a quote for Kia Big"]');
    assert.equal(await page.locator('.quote').count(), 2);
    assert.equal(await page.inputValue('.quote >> nth=1 >> [name=lender]'), 'Alpha Leasing', 'copied from the quote before');
    await fill({ term: '48', monthly: '380', deposit: '1000', firstIncluded: 'no' });
    await page.click('#add-quote');
    await fill({ lender: 'Delta', term: '24', monthly: '' });
    await page.click('#car-save');
    assert.equal(await page.locator('.err:visible').count(), 1, 'every quote is checked');
    await shot('6-quotes-form', false);
    await fill({ monthly: '450', deposit: '0', firstIncluded: 'no' });
    await page.click('#car-save');
    const big = page.locator('#cars > li', { hasText: 'Kia Big' });
    assert.equal(await big.locator('.quotes label').count(), 3);
    // (1,000 + 48 × 380) ÷ 48, plus £50 a month insurance
    assert.match(await big.locator('.fig').innerText(), /£451/);
    await big.locator('.quotes label', { hasText: 'Delta' }).click();
    assert.match(await big.locator('.fig').innerText(), /£500/);
    assert.match(await text('#table'), /Leasing company\s+(Not given\s+)?Delta/);
    assert.ok(await page.evaluate(() => document.activeElement.dataset.pick), 'keyboard focus stays on the choice');
    await page.reload();
    assert.match(await big.locator('.fig').innerText(), /£500/, 'the choice is remembered');
    await big.locator('.quotes label').first().click();
    assert.match(await big.locator('.fig').innerText(), /£451/);
    await page.click('[aria-label="Edit Kia Big"]');
    await page.locator('.quote >> nth=2 >> [data-drop]').click();
    await page.click('#car-save');
    assert.equal(await big.locator('.quotes label').count(), 2);
    await noOverflow();
  });
  await check('ticking 2 or 3 cars compares just those', async () => {
    for (const [model, monthly] of [['Two', '300'], ['Three', '310']]) {
      await page.click('#add');
      await addCar({ model, value: '20000', term: '36', monthly });
    }
    const heads = () => page.locator('#table thead th').count();
    assert.equal(await heads(), 5);
    await page.check('[aria-label="Compare Two"]');
    assert.match(await text('#picker-text'), /Tick one or two more cars to compare with Two/);
    assert.equal(await heads(), 5);
    await page.check('[aria-label="Compare Three"]');
    assert.equal(await heads(), 3);
    assert.match(await text('#headline'), /Two is the best value/);
    assert.equal(await page.locator('#others > li').count(), 2);
    assert.equal(await page.locator('#others .tag').count(), 0);
    await page.check('[aria-label="Compare Kia Big"]');
    assert.equal(await heads(), 4);
    assert.ok(await page.isDisabled('[aria-label="Compare <b>Small</b>"]'), 'no more than three');
    await noOverflow();
    await shot('7-compare');
    await page.click('[aria-label="Remove Kia Big"]');
    assert.ok(await page.isEnabled('[aria-label="Compare <b>Small</b>"]'));
    await page.click('#toast-undo');
    await page.click('#compare-all');
    assert.equal(await heads(), 5);
  });
  await check('settings: mileage and units', async () => {
    await page.fill('#s-distance', '10000');
    await page.selectOption('#s-unit', 'km');
    assert.equal(await page.inputValue('#s-distance'), '16093');
    assert.match(await text('#table'), /Cost per km/);
  });
  await check('cars saved by the version before are kept, and quotes for the same car are joined', async () => {
    const old = (id, lender, term, monthly) => ({ id, make: 'Kia', model: 'Old', name: 'Kia Old', fuel: 'petrol', lender, value: 30000, term, monthly, deposit: 900, firstIncluded: false, refund: null, fees: null, endFees: null, allowance: 8000, excessRate: 0.1, insurance: 600, tax: null, service: null, efficiency: null });
    await page.evaluate((cars) => localStorage.setItem('leasecompare-v1', JSON.stringify({ cars, rank: 'cost', settings: { distance: 8000 }, reviews: {} })), [old('a', 'Alpha', 36, 300), old('b', 'Beta', 24, 350)]);
    await page.reload();
    assert.equal(await page.locator('#cars > li').count(), 1);
    assert.equal(await page.locator('.quotes label').count(), 2);
    // (900 + 36 × 300) ÷ 36, plus £50 insurance
    assert.match(await text('.fig'), /£375/);
    assert.match(await text('.quotes'), /Alpha[\s\S]*£375[\s\S]*Beta[\s\S]*£438/);
  });
  await check('no errors in the console', async () => assert.deepEqual(errors.filter((e) => !/status of 404/.test(e)), []));

  if (SHOTS) {
    for (const [name, colorScheme, width] of [['3-desktop', 'light', 1100], ['4-dark', 'dark', 720]]) {
      const p = await browser.newPage({ colorScheme, locale: 'en-GB', viewport: { width, height: 900 } });
      await p.goto(BASE);
      await p.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
    }
  }
  await browser.close();
  server.kill();
  process.exitCode = failed ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exit(1); });
