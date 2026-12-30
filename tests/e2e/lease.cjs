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
  const shot = async (name, fullPage = true) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
  const text = (sel) => page.locator(sel).innerText();
  const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
  const addCar = async (values) => {
    for (const [k, v] of Object.entries(values)) {
      if (k === 'fuel' || k === 'firstIncluded') await page.selectOption(`#f-${k}`, v); else await page.fill(`#f-${k}`, v);
    }
    await page.click('#car-save');
  };
  let failed = 0;
  const check = async (name, fn) => {
    try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message.split('\n').slice(0, 3).join(' ')); }
  };

  await page.goto(BASE);
  await check('opens with examples ranked by value', async () => {
    assert.match(await text('#headline'), /Electric hatchback is the best value/);
    assert.equal(await page.locator('#cars > li').count(), 3);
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
    await addCar({ name: '<b>Small</b>', value: '15000', term: '24', monthly: '200', deposit: '1200' });
    assert.match(await text('#headline'), /<b>Small<\/b> costs £250 a month/);
    await page.click('#add');
    await addCar({ name: 'Big', value: '40000', term: '36', monthly: '400', deposit: '3600', firstIncluded: 'yes', insurance: '600' });
    // 3600 + 35 × 400 + 3 × 600 = 19,400
    assert.match(await text('#headline'), /Big is the best value/);
    assert.match(await text('tr.sum'), /£19,400\s+£6,000/);
    assert.match(await text('#cars > li:first-child .nums'), /£6,467 a year\s+16\.2% of car value/);
    assert.match(await text('#table'), /Average per year\s+£6,467\s+£3,000/);
    assert.match(await text('#gaps'), /Small<\/b>: add insurance/);
    await noOverflow();
  });
  await check('everything is still there after a reload', async () => {
    await page.reload();
    assert.match(await text('#headline'), /Big is the best value/);
  });
  await check('edit, remove and undo', async () => {
    await page.click('[aria-label="Edit Big"]');
    assert.equal(await page.inputValue('#f-firstIncluded'), 'yes');
    await addCar({ monthly: '900' });
    assert.match(await text('#headline'), /Small<\/b> is the best value/);
    await page.click('[aria-label="Remove Big"]');
    assert.equal(await page.locator('#cars > li').count(), 1);
    await page.click('#toast-undo');
    assert.equal(await page.locator('#cars > li').count(), 2);
  });
  await check('settings: mileage and units', async () => {
    await page.fill('#s-distance', '10000');
    await page.selectOption('#s-unit', 'km');
    assert.equal(await page.inputValue('#s-distance'), '16093');
    assert.match(await text('#table'), /Cost per km/);
  });
  await check('no errors in the console', async () => assert.deepEqual(errors, []));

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
