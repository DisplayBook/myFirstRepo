/**
 * End-to-end check of the My Apps dashboard in headless Chromium at computer size.
 *
 *   node tests/e2e/launcher.cjs            # run checks
 *   SHOTS=dir node tests/e2e/launcher.cjs  # also save screenshots into dir
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const assert = require('assert/strict');

const PORT = 8769;
const BASE = `http://localhost:${PORT}/launcher/`;
const SHOTS = process.env.SHOTS;

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  let browser;
  try {
    await new Promise((r) => setTimeout(r, 600));
    browser = await chromium.launch();
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-GB' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
    // The page changes just after the click, once the address has.
    const go = async (id) => { await page.click(`.rail [data-app="${id}"]`); await page.waitForSelector(`.rail [data-app="${id}"][aria-current]`); };
    const home = () => go('');
    const open = go;

    await page.goto(BASE);
    assert.equal(await page.locator('.tile').count(), 6);
    assert.ok(await page.evaluate(() => [...document.images].every((i) => i.complete && i.naturalWidth)), 'every icon loads');
    await shot('home');

    // Every app opens from its tile, inside the dashboard.
    const apps = { trips: 'Trip Planner', finance: 'Family Finance', lease: 'Lease Compare', landlord: 'Landlord Hub', fluid: 'Fluid Log', calf: 'Calf Care' };
    for (const [id, name] of Object.entries(apps)) {
      await home();
      await page.click(`.tile[href="#/${id}"]`);
      const frame = page.frameLocator(`iframe[title="${name}"]`);
      await frame.locator('body :visible').first().waitFor();
      await page.waitForFunction((n) => {
        const d = document.querySelector(`iframe[title="${n}"]`).contentDocument;
        return d.readyState === 'complete' && d.body.innerText.trim().length > 40;
      }, name);
      assert.equal(await page.title(), name);
      assert.equal(await page.locator('iframe.on').count(), 1, 'one app shows at a time');
      await page.waitForTimeout(400);
      await shot(id);
    }

    // Switching away keeps the app as it was, and tells it that it's hidden.
    await open('fluid');
    const inFluid = (fn) => page.evaluate(`(${fn})(document.querySelector('iframe[title="Fluid Log"]').contentWindow)`);
    await inFluid((w) => { w.seen = []; w.kept = true; w.document.addEventListener('visibilitychange', () => w.seen.push(w.document.visibilityState)); });
    await open('lease');
    assert.equal(await inFluid((w) => w.document.hidden), true);
    await page.goBack();
    await page.waitForSelector('.rail [data-app=fluid][aria-current]');
    assert.equal(await page.title(), 'Fluid Log', 'Back returns to the previous app');
    assert.deepEqual(await inFluid((w) => [w.kept, w.document.hidden, w.seen]), [true, false, ['hidden', 'visible']]);

    // A locked app locks when you switch to another one: same as leaving its tab.
    await page.evaluate(() => localStorage.setItem('tp:lock', JSON.stringify({ credId: 'AAAA', after: 0 })));
    const trip = page.frameLocator('iframe[title="Trip Planner"]');
    await open('trips');
    await open('lease');
    await open('trips');
    await trip.locator('dialog[open]').waitFor();
    await shot('locked');
    await page.evaluate(() => localStorage.removeItem('tp:lock'));

    // Reloading keeps your place.
    await page.reload();
    assert.equal(await page.title(), 'Trip Planner');

    // Links: add, refuse nonsense, edit, remove.
    await home();
    await page.click('#add-link');
    await page.fill('#link-name', '<b>News</b>');
    await page.fill('#link-url', 'javascript:alert(1)');
    await page.click('#link-form [type=submit]');
    assert.match(await page.innerText('#link-error'), /web address/);
    await page.fill('#link-url', 'example.com/news');
    await page.click('#link-form [type=submit]');
    await page.reload();
    const link = page.locator('#links a');
    assert.equal(await link.getAttribute('href'), 'https://example.com/news');
    assert.equal(await link.locator('strong').innerText(), '<b>News</b>');
    await page.click('#links button');
    await page.fill('#link-name', 'News');
    await page.click('#link-form [type=submit]');
    assert.equal(await link.locator('strong').innerText(), 'News');
    await shot('links');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('dark');
    await page.click('#links button');
    await page.click('#link-remove');
    assert.equal(await page.locator('#links li').count(), 0);

    for (const width of [1920, 1024, 700]) {
      await page.setViewportSize({ width, height: 768 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sideways scroll at ${width}`);
      await shot(`w${width}`);
    }

    // Opens offline.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await ctx.setOffline(true);
    await page.reload();
    assert.equal(await page.locator('.tile').count(), 6);
    assert.ok(await page.evaluate(() => [...document.images].every((i) => i.naturalWidth)), 'icons load offline');

    assert.deepEqual(errors, []);
    console.log('Launcher: all checks passed');
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
