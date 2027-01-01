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
  const details = [];
  const chats = [];
  await ctx.route('https://trip-ai.ybk9dngrdm.workers.dev/**', (route) => {
    const body = route.request().postDataJSON();
    const kind = route.request().url().split('/').pop();
    if (kind === 'car-chat') {
      chats.push(body);
      const say = (...events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
      if (/fail/.test(body.messages.at(-1).text)) return route.fulfill({ status: 502, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
      return route.fulfill({ headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' }, body: say(
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Choose the **Petrol** <i>city</i> car.\n\n- Cheapest\n- Small' } },
        { type: 'content_block_delta', delta: { type: 'citations_delta', citation: { url: 'https://www.parkers.co.uk/x', title: 'Parkers' } } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' } }) });
    }
    if (kind !== 'car-review') details.push(`${kind} ${body.model}`);
    if (kind !== 'car-review' && body.model === 'Broken') return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    if (route.request().url().endsWith('/car-details')) {
      return route.fulfill({ json: { specs: { length: 4515, boot: 560 }, comfort: 'Quiet <i>and</i> soft.', sources: ['https://www.parkers.co.uk/x'], checked: '2026-01-01' }, headers: { 'access-control-allow-origin': '*' } });
    }
    if (route.request().url().endsWith('/car-features')) {
      return route.fulfill({ json: { features: { heatedSeats: 'yes', heatedWheel: 'some', camera: 'no' }, sources: ['https://www.parkers.co.uk/x'], checked: '2026-01-01' }, headers: { 'access-control-allow-origin': '*' } });
    }
    if (route.request().url().endsWith('/car-prices')) {
      return route.fulfill({ json: { newPrice: 30000, usedLow: 17000, usedHigh: 19500, sources: ['https://prices.example/a'], checked: '2026-01-01' }, headers: { 'access-control-allow-origin': '*' } });
    }
    asked.push([body.make, body.model, body.year].filter(Boolean).join(' '));
    if (body.model === 'Broken') return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
    const one = (site, url, rating) => ({ site, url, rating, covers: 'Kia Big, 2026', summary: 'Made-up <i>test</i> verdict.', good: ['Roomy', 'Comfortable'], bad: ['Dull to drive'] });
    return route.fulfill({ json: { checked: new Date().toISOString().slice(0, 10), reviews: [
      one('What Car?', 'https://www.whatcar.com/kia/big', '4/5'), one('Auto Express', 'https://www.autoexpress.co.uk/kia/big', '4.5/5'), one('Parkers', 'https://www.parkers.co.uk/kia/big', ''),
    ] }, headers: { 'access-control-allow-origin': '*' } });
  });
  const shot = async (name, fullPage = true) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
  const text = (sel) => page.locator(sel).innerText();
  const noOverflow = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page scrolls sideways');
  const go = (name) => page.click(`[data-go=${name}]`);
  const openAll = async () => { await go('cars'); await page.evaluate(() => document.querySelectorAll('.car').forEach((d) => { d.open = true; })); };
  const QUOTE = ['lender', 'term', 'monthly', 'deposit', 'firstIncluded', 'allowance', 'excessRate', 'fees', 'endFees', 'refund'];
  /** Fill in the open form (the last quote in it, unless told which) without saving. */
  const fill = async (values, quote = page.locator('.quote').last()) => {
    for (const [k, v] of Object.entries(values)) {
      const el = QUOTE.includes(k) ? quote.locator(`[name=${k}]`) : page.locator(`#f-${k}`);
      if (['fuel', 'firstIncluded', 'heatedSeats', 'camera', 'keyless'].includes(k)) await el.selectOption(v); else await el.fill(v);
    }
  };
  const addCar = async (values) => { await fill(values); await page.click('#car-save'); };
  let failed = 0;
  const check = async (name, fn) => {
    try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message.split('\n').slice(0, 3).join(' ')); }
  };

  await page.goto(BASE);
  await check('opens with examples: best value, and leasing against buying', async () => {
    assert.match(await text('#headline'), /Leasing the new Electric hatchback is the best value/);
    assert.equal(await page.locator('#cars li').count(), 4);
    assert.deepEqual(await page.locator('#cars h3 .type').allInnerTexts(), ['Lease new', 'Lease used', 'Buy used']);
    assert.deepEqual(await page.locator('#table thead .type').allInnerTexts(), ['Lease new', 'Lease new', 'Lease used', 'Buy used']);
    assert.match(await text('#duel'), /Lease new\s+Petrol city car, cheapest of 2\s+£399[\s\S]*Lease used\s+\d+ Diesel estate[\s\S]*Buy used\s+\d+ Family SUV[\s\S]*Leasing new is £\d+ a month cheaper than buying used and £\d+ a month cheaper than leasing used/);
    assert.match(await text('#table'), /Is it a good deal\?\s+Good deal\s+1\.05% of list price a month\s+Fair deal\s+\S+% of list price a month\s+Fair deal\s+\d+% of its likely loss in value\s+Fair price\s+£700 below the typical price/);
    await noOverflow();
    await shot('1-examples');
    await openAll();
    // Cheapest of its four quotes: 957 + 35 × 319 = 12,122, over 36 months of a £32,000 car
    assert.match(await text('.deal >> nth=0'), /Good deal\. The lease alone costs £12,122, or 37\.9% .*1\.05% a month.*£13,440 in that time, £1,318 more than/);
    // 12,122 over 36 months is £337; great is up to 1% of £32,000, plus rounding
    assert.match(await text('.why >> nth=0'), /Why a good deal\?\s+Payments, deposit and fees average £337 a month, which is 1\.05% of the £32,000 list price[\s\S]*Great deal\s+Up to £321 a month\s+Good deal\s+Up to £401 a month\s+This one: £337[\s\S]*great deal if it averaged £16 a month less/);
    await noOverflow();
    await go('features');
    assert.match(await text('#moves'), /\+ You’d gain\s+Heated front seats[\s\S]*− You’d lose\s+Heated windscreen[\s\S]*24 cm longer/);
    await noOverflow();
    await go('compare');
  });
  await check('lowest cost picks a different car', async () => {
    await page.check('#rank-cost', { force: true });
    assert.match(await text('#headline'), /Leasing the new Petrol city car costs the least/);
    await page.check('#rank-value', { force: true });
  });
  await check('asking about the cars', async () => {
    await go('features');
    await page.click('#go-ask');
    assert.ok(await page.evaluate(() => document.querySelector('#main').inert), 'the page behind is out of reach on a phone');
    await noOverflow();
    await shot('9-ask', false);
    await page.click('#ideas button >> nth=0');
    await page.waitForSelector('.a .small a');
    assert.match(chats[0].cars, /^They are looking at the app's Features screen[\s\S]*Petrol city car \(Lease new\)[\s\S]*Family SUV \(Buy used\)/);
    assert.equal(chats[0].messages.length, 1);
    assert.match(await text('#chat'), /Which of these would you choose[\s\S]*Choose the Petrol <i>city<\/i> car\.\s+Cheapest\s+Small\s+Sources: parkers\.co\.uk/);
    await page.fill('#question', 'Please fail');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => /isn’t available/.test(document.querySelector('#ask-says').textContent));
    assert.equal(await page.inputValue('#question'), 'Please fail', 'the question is kept');
    await page.reload();
    await page.click('#go-ask');
    await page.fill('#question', 'And then?');
    await page.click('#ask-send');
    await page.waitForFunction(() => document.querySelectorAll('.a').length === 2);
    assert.deepEqual(chats.at(-1).messages.map((m) => m.role), ['user', 'assistant', 'user'], 'the saved chat carries on');
    await noOverflow();
    await shot('9-chat', false);
    await page.click('#chat-new');
    assert.equal(await page.locator('.a').count(), 0);
    await page.click('#toast-undo');
    assert.equal(await page.locator('.a').count(), 2);
    await page.keyboard.press('Escape');
    assert.ok(await page.isHidden('#ask'));
    await openAll();
    await page.click('[data-act=ask] >> nth=0');
    assert.match(await page.inputValue('#question'), /^About the .+: $/);
    await page.click('#ask-close');
    await page.setViewportSize({ width: 1100, height: 850 });
    await go('compare');
    await page.click('#go-ask');
    await page.click('[data-go=cars]'); // the page beside it still works
    assert.ok(await page.isVisible('#ask'));
    for (const name of ['compare', 'cars', 'features', 'settings']) { await go(name); await noOverflow(); }
    await page.click('#go-ask');
    assert.ok(await page.isHidden('#ask'));
    await page.setViewportSize({ width: 390, height: 664 });
    await go('compare');
  });
  await check('starting afresh clears examples, and the form checks required fields', async () => {
    await page.click('#clear-examples');
    assert.equal(await page.locator('#cars li:visible').count(), 0);
    await go('features');
    assert.match(await text('#now'), /Set our car now/);
    await go('compare');
    await page.click('#add');
    await page.click('#car-save');
    assert.equal(await page.locator('.err:visible').count(), 3);
    await shot('2-form', false);
  });
  await check('adds two leases and compares them', async () => {
    await addCar({ model: '<b>Small</b>', value: '15000', term: '24', monthly: '200', deposit: '1200' });
    assert.match(await text('#headline'), /Leasing the new <b>Small<\/b> costs £250 a month/);
    assert.match(await text('#duel'), /Add another type to see[\s\S]*Lease used\s+Buy used/);
    await page.click('#add');
    await addCar({ make: 'Kia', model: 'Big', lender: 'Alpha Leasing', value: '40000', term: '36', monthly: '400', deposit: '3600', firstIncluded: 'yes', insurance: '600' });
    // 3600 + 35 × 400 + 3 × 600 = 19,400
    assert.match(await text('#headline'), /^Leasing the new Kia Big is the best value/);
    assert.match(await text('tr.sum'), /£19,400\s+£6,000/);
    assert.match(await text('#table'), /Average per year\s+£6,467\s+£3,000/);
    assert.match(await text('#gaps'), /Small<\/b>: add insurance/);
    await noOverflow();
    await page.reload();
    assert.match(await text('#headline'), /Kia Big is the best value/, 'still there after a reload');
  });
  await check('details open from the comparison, with reviews', async () => {
    await page.click('[aria-label="Details of Kia Big"]');
    assert.equal(await page.locator('.car[open]').count(), 1);
    assert.match(await text('.car[open]'), /From Alpha Leasing/);
    assert.match(await text('.car[open] .reviews summary'), /What Car\? 4\/5, Auto Express 4\.5\/5, Parkers no score/);
    await page.click('.car[open] .reviews summary');
    assert.match(await text('.review-list'), /Made-up <i>test<\/i> verdict/);
    assert.equal(await page.getAttribute('.review-list a', 'href'), 'https://www.whatcar.com/kia/big');
    assert.deepEqual(asked, ['Kia Big'], 'saved reviews are not fetched again');
    assert.deepEqual(details.toSorted(), ['car-details Big', 'car-features Big'], 'size and features are looked up once, on saving');
    await go('features');
    const big = await page.locator('#moves article', { hasText: 'Kia Big' }).innerText();
    assert.match(big, /Comfort\s+Quiet/);
    assert.match(await text('#ftable'), /Length\s+4,515 mm[\s\S]*Heated front seats\s+Yes/);
    await openAll();
    assert.match(await text('.car .reviews >> nth=-1'), /Add the make and model/);
    await noOverflow();
  });
  await check('links to the review sites when the server can\'t help, and same-car entries are told apart', async () => {
    await page.click('[data-view=cars] [data-act=add]');
    await addCar({ make: 'Kia', model: 'Broken', lender: 'Beta', value: '20000', term: '24', monthly: '300' });
    await page.waitForSelector('text=Reviews couldn’t be loaded');
    assert.equal(await page.locator('.reviews a[href*="site%3Aparkers.co.uk"]').count(), 1);
    await go('features');
    const broken = page.locator('#moves article', { hasText: 'Broken' });
    assert.match(await broken.innerText(), /Features couldn’t be looked up just now[\s\S]*Look them up or\s+type them in/);
    const before = details.length;
    await broken.locator('[data-act=look]').click();
    await page.waitForFunction(() => /couldn’t be looked up/.test(document.querySelector('#moves').textContent));
    assert.equal(details.length, before + 2, 'and can be tried again');
    await noOverflow();
    await go('cars');
    await page.click('[aria-label="Remove Kia Broken"]');
    await page.click('[aria-label="Duplicate Kia Big"]');
    await openAll();
    assert.match(await text('#garage'), /Kia Big \(1\)[\s\S]*Kia Big \(2\)/);
    await page.click('[aria-label="Remove Kia Big (2)"]');
  });
  await check('edit, remove and undo', async () => {
    await page.click('[aria-label="Edit Kia Big"]');
    assert.equal(await page.inputValue('.quote [name=firstIncluded]'), 'yes');
    await addCar({ monthly: '900' });
    assert.match(await page.locator('#headline').textContent(), /Small<\/b> is the best value/);
    await page.click('[aria-label="Remove Kia Big"]');
    assert.equal(await page.locator('.car').count(), 1);
    await page.click('#toast-undo');
    assert.equal(await page.locator('.car').count(), 2);
  });
  await check('several quotes for one car: the cheapest is used unless another is chosen', async () => {
    await openAll();
    await page.click('[aria-label="Add a quote for Kia Big"]');
    assert.equal(await page.inputValue('.quote >> nth=1 >> [name=lender]'), 'Alpha Leasing', 'copied from the quote before');
    await fill({ term: '48', monthly: '380', deposit: '1000', firstIncluded: 'no' });
    await page.click('#add-quote');
    await fill({ lender: 'Delta', term: '24', monthly: '' });
    await page.click('#car-save');
    assert.equal(await page.locator('.err:visible').count(), 1, 'every quote is checked');
    await fill({ monthly: '450', deposit: '0', firstIncluded: 'no' });
    await page.click('#car-save');
    const big = page.locator('.car', { hasText: 'Kia Big' });
    assert.equal(await big.locator('.quotes label').count(), 3);
    // (1,000 + 48 × 380) ÷ 48, plus £50 a month insurance
    assert.match(await big.locator('.fig').innerText(), /£451/);
    await big.locator('.quotes label', { hasText: 'Delta' }).click();
    assert.match(await big.locator('.fig').innerText(), /£500/);
    assert.ok(await page.evaluate(() => document.activeElement.dataset.pick), 'keyboard focus stays on the choice');
    await page.reload();
    await openAll();
    assert.match(await big.locator('.fig').innerText(), /£500/, 'the choice is remembered');
    await big.locator('.quotes label').first().click();
    assert.match(await big.locator('.fig').innerText(), /£451/);
    await page.click('[aria-label="Edit Kia Big"]');
    await page.locator('.quote >> nth=2 >> [data-drop]').click();
    await page.click('#car-save');
    assert.equal(await big.locator('.quotes label').count(), 2);
    await noOverflow();
  });
  const YEAR = new Date().getFullYear() - 3;
  const suv = page.locator('.car', { hasText: 'Sportage' });
  await check('a used car: look-up fills in only the blanks', async () => {
    await page.click('[data-view=cars] [data-act=add]');
    await page.check('#kind-used');
    await page.click('#look-up');
    assert.match(await text('#look-up-says'), /Enter the make, model and year first/);
    await fill({ make: 'Kia', model: 'Sportage', year: String(YEAR), price: '17000', boot: '600' }).catch(async () => {
      await page.click('#about > summary');
      await fill({ boot: '600' });
    });
    await page.click('#look-up');
    await page.waitForFunction(() => /still blank/.test(document.querySelector('#look-up-says').textContent));
    assert.match(await text('#look-up-says'), /Filled in 7 blanks\. Typical price £17,000 to £19,500\. 19 size and feature boxes are still blank.*(prices\.example.*parkers\.co\.uk|parkers\.co\.uk.*prices\.example)/);
    assert.deepEqual([await page.inputValue('#f-newPrice'), await page.inputValue('#f-market'), await page.inputValue('#f-boot'), await page.inputValue('#f-length'), await page.inputValue('#f-heatedWheel')], ['30000', '18300', '600', '4515', 'some']);
    await shot('6-used-form', false);
    await page.click('#car-save');
    await page.waitForSelector('.car[open] .ladder');
    assert.match(await suv.innerText(), /Good price\. At £17,000, it’s £1,300 below the typical price of £18,300\. It has lost 39\.0% of its new price/);
    assert.equal(await suv.locator('.ladder li').count(), 5);
    assert.ok(asked.includes(`Kia Sportage ${YEAR}`), 'reviews are for the right year');
    assert.equal(details.filter((d) => d.endsWith('Sportage')).length, 3, 'what the form looked up is not looked up again on saving');
  });
  await check('a used car: choosing how long to keep it changes the comparison', async () => {
    assert.ok(await suv.locator('input[value=y3]').isChecked());
    await suv.locator('.quotes label', { hasText: 'Sell after 4 years' }).click();
    assert.match(await page.locator('#duel').textContent(), /For4 years/);
    await page.reload();
    assert.match(await text('#duel'), /For\s+4 years/);
    assert.match(await text('#duel'), /(Buying used|Leasing new) is £\d+ a month cheaper/);
    await openAll();
    await suv.locator('.quotes label', { hasText: 'Sell after 3 years' }).click();
    await noOverflow();
    await shot('5-cars');
  });
  await check('our car now: what each car adds, loses and measures', async () => {
    await go('features');
    await page.click('#edit-current');
    await fill({ make: 'Ford', model: '', year: '2018', length: '4378', boot: '375', heatedSeats: 'no', camera: 'yes' });
    await page.click('#car-save');
    assert.match(await text('#now'), /2018 Ford/);
    const one = await page.locator('#moves article', { hasText: 'Sportage' }).innerText();
    assert.match(one, /\+ You’d gain\s+Heated front seats\s+− You’d lose\s+Reversing camera\s+Size\s+13\.7 cm longer and 225 litres more boot space\s+Comfort\s+Quiet <i>and<\/i> soft/);
    assert.match(await page.locator('#ftable tr', { hasText: 'Reversing camera' }).locator('.lose').first().innerText(), /− No/);
    assert.match(await page.locator('#ftable tr', { hasText: 'Heated front seats' }).locator('.gain').first().innerText(), /\+ Yes/);
    assert.match(await text('#ftable'), /Length\s+4,378 mm\s+4,515 mm\s+\+137/);
    await page.reload();
    await go('features');
    assert.match(await text('#now'), /2018 Ford/);
    await page.click('[data-act=remove-current]');
    assert.match(await text('#now'), /Set our car now/);
    await page.click('#toast-undo');
    assert.match(await text('#now'), /2018 Ford/);
    await noOverflow();
    await shot('7-features');
  });
  await check('a lease on a used car, switched from another type without losing what was typed', async () => {
    await go('cars');
    await page.click('[data-act=add][data-kind=used]');
    assert.ok(await page.isChecked('#kind-used'));
    await fill({ model: 'Nearly new', year: String(YEAR), newPrice: '30000', market: '18000' });
    await page.check('#kind-lease-used');
    assert.deepEqual([await page.inputValue('#f-model'), await page.inputValue('#f-value'), await page.inputValue('#f-newPrice')], ['Nearly new', '18000', '30000']);
    await page.fill('.quote [name=term]', '24');
    await page.fill('.quote [name=monthly]', '250');
    await page.check('#kind-used');
    await page.check('#kind-lease-used');
    assert.equal(await page.inputValue('.quote [name=monthly]'), '250', 'quotes survive a switch');
    await shot('8-type', false);
    await page.click('#car-save');
    const group = page.locator('#garage .group', { hasText: 'Lease used' });
    assert.match(await group.innerText(), /Nearly new[\s\S]*The lease alone costs £6,000, or 33\.3%[\s\S]*It cost £30,000 new, so it has lost 40\.0% already/);
    await noOverflow();
    await go('compare');
    assert.match(await text('#duel'), /Lease new[\s\S]*Lease used[\s\S]*Nearly new[\s\S]*Buy used/);
    await noOverflow();
    await go('cars');
    await group.locator('[data-act=remove]').click();
  });
  await check('ticking 2 or 3 cars compares just those', async () => {
    await go('cars');
    await page.click('[data-view=cars] [data-act=add]');
    await addCar({ model: 'Two', value: '20000', term: '36', monthly: '300' });
    await go('compare');
    const heads = () => page.locator('#table thead th').count();
    assert.equal(await heads(), 5);
    await page.check('[aria-label="Compare Two"]');
    assert.match(await text('#picker-text'), /Tick one or two more cars to compare with Two/);
    await page.check('[aria-label="Compare Kia Big"]');
    assert.equal(await heads(), 3);
    assert.equal(await page.locator('#others > li').count(), 2);
    assert.match(await text('#duel'), /Add another type to see/, 'only what is ticked counts');
    await page.check(`[aria-label="Compare ${YEAR} Kia Sportage"]`);
    assert.ok(await page.isDisabled('[aria-label="Compare <b>Small</b>"]'), 'no more than three');
    await noOverflow();
    await page.click('#compare-all');
    assert.equal(await heads(), 5);
  });
  await check('settings: mileage, selling gap and units', async () => {
    const before = await text('#duel');
    await go('settings');
    await page.fill('#s-sellGap', '30');
    await page.fill('#s-distance', '10000');
    await page.selectOption('#s-unit', 'km');
    assert.equal(await page.inputValue('#s-distance'), '16093');
    await noOverflow();
    await go('compare');
    assert.match(await text('#table'), /Cost per km/);
    assert.notEqual(await text('#duel'), before);
  });
  await check('cars saved by the version before are kept, and quotes for the same car are joined', async () => {
    const old = (id, lender, term, monthly) => ({ id, make: 'Kia', model: 'Old', name: 'Kia Old', fuel: 'petrol', lender, value: 30000, term, monthly, deposit: 900, firstIncluded: false, refund: null, fees: null, endFees: null, allowance: 8000, excessRate: 0.1, insurance: 600, tax: null, service: null, efficiency: null });
    const flat = [old('a', 'Alpha', 36, 300), old('b', 'Beta', 24, 350)];
    const { lender, term, monthly, deposit, ...car } = old('c', 'Gamma', 36, 310);
    const live = { ...car, name: 'Kia Newer', model: 'Newer', pick: '', quotes: [{ id: 'cq', lender, term, monthly, deposit, firstIncluded: false }] };
    await page.evaluate((cars) => localStorage.setItem('leasecompare-v1', JSON.stringify({ cars, rank: 'cost', settings: { distance: 8000 }, reviews: {} })), [...flat, live]);
    await page.reload();
    assert.equal(await page.locator('#cars li').count(), 2);
    // (900 + 36 × 300) ÷ 36, plus £50 insurance
    assert.match(await text('#cars .fig >> nth=0'), /£375/);
    await openAll();
    assert.match(await text('.quotes'), /Alpha[\s\S]*£375[\s\S]*Beta[\s\S]*£438/);
    assert.match(await text('#garage'), /Kia Newer/);
    await go('features');
    assert.match(await text('#moves'), /aren’t filled in yet/);
  });
  await check('no errors in the console', async () => assert.deepEqual(errors.filter((e) => !/status of (404|502)/.test(e)), []));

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
