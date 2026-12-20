/**
 * End-to-end check of Trip Planner in headless Chromium at iPhone size.
 * Place search, routing and map tiles are mocked, so no network is needed.
 *
 *   node tests/e2e/travel.cjs            # run checks
 *   SHOTS=dir node tests/e2e/travel.cjs  # also save screenshots into dir
 */
const { chromium, devices } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');

const PORT = 8766;
const BASE = `http://localhost:${PORT}/travel-planner/`;
const SHOTS = process.env.SHOTS;

const PLACES = {
  'hotel penn': { name: 'Hotel Pennsylvania', display_name: 'Hotel Pennsylvania, 401 7th Avenue, Manhattan, New York, USA', lat: '40.7496', lon: '-73.9911' },
  moma: { name: 'Museum of Modern Art', display_name: 'Museum of Modern Art, 11 West 53rd Street, Manhattan, New York, USA', lat: '40.7614', lon: '-73.9776' },
  boston: { name: 'Boston', display_name: 'Boston, Suffolk County, Massachusetts, USA', lat: '42.3601', lon: '-71.0589' },
  heathrow: { name: 'Heathrow Airport', display_name: 'Heathrow Airport, London, England, UK', lat: '51.47', lon: '-0.4543' },
  'le ridge': { name: 'Le Ridge', display_name: 'Le Ridge, Arc 1950, Bourg-Saint-Maurice, Savoie, France', lat: '45.5712', lon: '6.8301' },
  jfk: { name: 'John F. Kennedy International Airport', display_name: 'John F. Kennedy International Airport, Queens, New York, USA', lat: '40.6413', lon: '-73.7781' },
};

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');

function encode(points) {
  let out = '', pl = 0, pn = 0;
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lon] of points) {
    const a = Math.round(lat * 1e5), b = Math.round(lon * 1e5);
    out += enc(a - pl) + enc(b - pn); pl = a; pn = b;
  }
  return out;
}
function km(a, b) {
  const r = Math.PI / 180;
  const s = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(s));
}

async function main() {
  const server = spawn(process.execPath, [path.join(__dirname, '../../scripts/serve.mjs'), String(PORT)], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 600));
  const browser = await chromium.launch();
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push(['PASS', name]); } catch (e) { results.push(['FAIL', name, e.message.split('\n').slice(0, process.env.VERBOSE ? 12 : 1).join(' | ')]); }
  };
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const shot = async (page, name) => SHOTS && page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
  let routeCalls = 0;
  const wxCalls = [];
  const calls = []; // requests to the (mocked) Claude API

  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
    // These checks cover device-only trips, so run without shared sync.
    await context.route('**/travel-planner/js/config.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const firebaseConfig = null; export const aiProxyUrl = null;' }));
    await context.route('https://nominatim.openstreetmap.org/**', (route) => {
      const q = new URL(route.request().url()).searchParams.get('q').toLowerCase();
      const hit = Object.entries(PLACES).find(([k]) => q.includes(k));
      route.fulfill({ json: hit ? [hit[1]] : [] });
    });
    await context.route('https://router.project-osrm.org/**', (route) => {
      routeCalls++;
      const coords = new URL(route.request().url()).pathname.split('/').pop().split(';').map((c) => c.split(',').map(Number).reverse());
      const d = km(coords[0], coords[1]) * 1.3; // road km
      route.fulfill({ json: { code: 'Ok', routes: [{ duration: d * 60 + 300, distance: d * 1000, geometry: encode(coords) }] } });
    });
    // Open-Meteo forecast: snowy at altitude, otherwise a showery day.
    await context.route('https://api.open-meteo.com/**', (route) => {
      const u = new URL(route.request().url());
      wxCalls.push(u.pathname + u.search);
      const lats = u.searchParams.get('latitude').split(',');
      // Elevation lookup: the top of the slopes is the 43rd point, the valley the 8th.
      if (u.pathname.endsWith('/elevation')) return route.fulfill({ json: { elevation: lats.map((_, i) => (i === 42 ? 3226 : i === 7 ? 810 : 1900)) } });
      const days = [];
      for (let d = new Date(`${u.searchParams.get('start_date')}T12:00Z`); d <= new Date(`${u.searchParams.get('end_date')}T12:00Z`); d.setUTCDate(d.getUTCDate() + 1)) days.push(d.toISOString().slice(0, 10));
      const alps = Number(lats[0]) > 45 && Number(u.searchParams.get('longitude').split(',')[0]) > 6;
      const fill = (v) => days.map(() => v);
      const json = {
        elevation: alps ? 1950 : 12,
        daily: { time: days, weather_code: fill(alps ? 73 : 61), temperature_2m_max: fill(alps ? -3 : 4), temperature_2m_min: fill(alps ? -9 : -1), precipitation_probability_max: fill(70), snowfall_sum: fill(alps ? 12 : 0), wind_speed_10m_max: fill(15) },
      };
      const depth = (m) => ({ ...json, hourly: { time: days.map((d) => `${d}T12:00`), snow_depth: days.map((_, i) => m + i * 0.1) } });
      if (u.searchParams.get('hourly') !== 'snow_depth') return route.fulfill({ json });
      // Stay, top and valley in one request.
      route.fulfill({ json: lats.length === 3 ? [depth(1.2), depth(2.1), depth(0.1)] : depth(1.2) });
    });
    await context.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));

    // Most checks read tile details, so start phones with tiles expanded (compact is tested separately).
    await context.addInitScript(() => { if (!localStorage.getItem('tp:settings')) localStorage.setItem('tp:settings', JSON.stringify({ tiles: 'full' })); });
    await context.addInitScript(() => {
      window.__say = '';
      class FakeRecognition {
        start() {
          setTimeout(() => {
            this.onresult?.({ results: [Object.assign([{ transcript: window.__say.slice(0, 12) }], { isFinal: false })] });
            setTimeout(() => {
              this.onresult?.({ results: [Object.assign([{ transcript: window.__say }], { isFinal: true })] });
              this.onend?.();
            }, 60);
          }, 60);
        }
        stop() {}
      }
      window.SpeechRecognition = FakeRecognition;
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('favicon') && errors.push(m.text()));
    await page.clock.install({ time: new Date(2026, 11, 2, 9, 0, 0) });
    await page.goto(BASE);

    const pickPlace = async (label, query, chip) => {
      const field = page.locator('.place-field', { has: page.locator('.lbl', { hasText: label }) }).first();
      if (chip) { await field.getByRole('button', { name: chip }).click(); return; }
      await field.getByRole('searchbox').fill(query);
      await field.getByRole('button', { name: 'Search' }).click();
      await field.locator('.place-results button').first().click();
      await field.locator('.place-chosen').waitFor();
    };
    const add = async (typeLabel) => {
      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.locator('.typegrid').getByRole('button', { name: typeLabel, exact: true }).click();
      await page.locator('#item-form').waitFor();
    };
    const save = async () => {
      await page.locator('#save-item').click();
      await page.locator('#sheet').waitFor({ state: 'hidden' });
    };
    // Today tiles open the booking's details; Edit opens the form, and saving goes back to the details.
    const editFromDetails = async () => {
      await page.locator('.item-view').waitFor();
      await page.getByRole('button', { name: '✏️ Edit' }).click();
      await page.locator('#item-form').waitFor();
    };
    const saveToDetails = async () => {
      await page.locator('#save-item').click();
      await page.locator('.item-view').waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
      await page.locator('#sheet').waitFor({ state: 'hidden' });
    };

    await check('first run shows the trips screen and creates a trip', async () => {
      await page.getByRole('heading', { name: 'Your trips' }).waitFor();
      await shot(page, '01-trips');
      await page.getByLabel('Trip name').fill('New York');
      await page.getByLabel('First day').fill('2026-12-01');
      await page.getByLabel('Last day').fill('2026-12-05');
      await page.getByRole('button', { name: 'Create trip' }).click();
      await page.getByRole('heading', { name: 'Today', level: 1 }).waitFor();
      await page.getByText('Day 2 of 5').waitFor();
      await page.locator('#day-2026-12-02').getByText('Nothing planned for this day.').waitFor();
      assert.equal(await page.locator('section.day').count(), 5, 'all trip days, one after another');
      assert.equal(await page.locator('#sync').textContent(), 'This device only');
    });

    await check('add a hotel with place search', async () => {
      await add('Lodging');
      await page.getByLabel('Hotel / apartment name').fill('Hotel Penn');
      await pickPlace('Address', 'Hotel Penn NYC');
      await page.getByLabel('Check-in').fill('2026-12-01T15:00');
      await page.getByLabel('Check-out').fill('2026-12-04T11:00');
      await page.getByLabel('Booking reference').fill('HP-778');
      await shot(page, '02-hotel-form');
      await save();
      // Jumps to the check-in day.
      await page.locator('#day-label', { hasText: 'Tue 1 Dec' }).waitFor();
      await page.getByText('Check in · Hotel Penn').waitFor();
      assert.equal(await page.getByText('Tonight: Hotel Penn').count(), 0, 'no Tonight box');
      await page.getByRole('link', { name: /Day 2/ }).click();
      await page.locator('.daystrip a.sel', { hasText: 'Day 2' }).waitFor();
      assert.equal(await page.locator('.ctx').count(), 0, 'no carried-over chips (Staying at…)');
    });

    await check('weather: each day on Today shows the forecast where you are staying (regular weather for a city)', async () => {
      await page.goto(`${BASE}#/today/2026-12-02`);
      const line = page.locator('#day-2026-12-02 .wx');
      await line.getByText('🌧️ Rain').waitFor();
      assert.deepEqual(await line.locator('span').allTextContents(), ['📍 Manhattan, New York', '🌧️ Rain', '4° / -1°', '💧 70%'], 'says where the forecast is for');
      assert.equal(await page.locator('#day-2026-12-01 .wx').count(), 0, 'no forecast for days already gone');
      await page.locator('#day-2026-12-05 .wx').waitFor();
      assert.equal(await page.locator('.wx', { hasText: /deep|new/ }).count(), 0, 'no ski details for a city trip');
      await page.locator('.wx-note', { hasText: 'Weather from Open-Meteo' }).waitFor();
      assert.equal(await page.locator('.wx-note', { hasText: 'snow depth' }).count(), 0);
      const q = new URLSearchParams(wxCalls.at(-1).split('?')[1]);
      assert.deepEqual([q.get('latitude'), q.get('longitude'), q.get('start_date'), q.get('end_date'), q.get('hourly')], ['40.75', '-73.99', '2026-12-02', '2026-12-05', null]);
      assert.equal(wxCalls.filter((c) => c.includes('/elevation')).length, 0, 'no top/valley lookup for a city trip');
      // Saved: another visit doesn't fetch again.
      const before = wxCalls.length;
      await page.reload();
      await page.locator('#day-2026-12-03 .wx').waitFor();
      await page.waitForTimeout(300);
      assert.equal(wxCalls.length, before, 'served from the saved forecast');
    });

    await check('add an activity and a car hire; no drive times are worked out between plans', async () => {
      await add('Activity');
      await page.getByLabel('What').fill('MoMA');
      await pickPlace('Where', 'MoMA');
      await page.getByLabel('Starts').fill('2026-12-02T10:00');
      await page.getByLabel('Ends').fill('2026-12-02T12:30');
      await save();
      await add('Car rental');
      await page.getByLabel('Company').fill('Hertz');
      await pickPlace('Pick-up location', null, 'Hotel Pennsylvania');
      await page.getByLabel('Pick-up time').fill('2026-12-02T14:00');
      await page.getByLabel('Drop-off time').fill('2026-12-05T10:00');
      await save();
      const ev = page.locator('#day-2026-12-02 .timeline .ev');
      assert.equal(await ev.count(), 2);
      assert.equal(await page.locator('.leg').count(), 0, 'no drive rows between plans');
      assert.equal(await page.locator('.hint').count(), 0, 'no drive-time note without a drive');
      // Each tile with a place has Directions from the phone's current location (no origin).
      const go = page.locator('.ev', { hasText: 'MoMA' }).locator('.ev-go a');
      assert.equal(await go.textContent(), '🧭 Directions to Museum of Modern Art');
      assert.equal(await go.getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=40.7614%2C-73.9776');
      // The Now panel: nothing on yet (09:00), MoMA next, with directions (no drive time).
      const nowcard = page.locator('.nowcard');
      await nowcard.getByText('Now · 09:00').waitFor();
      await nowcard.getByText('Free time').waitFor();
      await nowcard.locator('.now-next').getByText('Next · in 1 h').waitFor();
      await nowcard.locator('.now-next', { hasText: 'MoMA' }).waitFor();
      assert.equal(await nowcard.locator('.now-leave').count(), 0);
      assert.equal(await nowcard.locator('.now-go').getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=40.7614%2C-73.9776');
      // "Now" is said once, in the panel: no Now line or badges in the timeline.
      assert.equal(await page.locator('.now-line, .now-badge').count(), 0);
      await shot(page, '03-today');
    });

    await check('Now: during a plan it shows time left; finished plans fade; it updates by itself', async () => {
      await page.clock.setFixedTime(new Date(2026, 11, 2, 11, 0, 0));
      await page.goto(`${BASE}#/today`);
      const nowcard = page.locator('.nowcard');
      await nowcard.getByText('Now · 11:00').waitFor();
      const cur = nowcard.locator('.now-item', { hasText: 'MoMA' });
      await cur.getByText('until 12:30 · 1 h 30 min left').waitFor();
      assert.equal(await cur.locator('[role=progressbar]').getAttribute('aria-valuenow'), '40');
      await page.locator('.ev.now', { hasText: 'MoMA' }).waitFor(); // outlined, no extra badge
      assert.equal(await page.locator('.now-badge').count(), 0);
      await shot(page, '25-now');
      // Later in the day: MoMA is done (faded); the line moves on; no reload needed.
      await page.clock.setFixedTime(new Date(2026, 11, 2, 13, 0, 0));
      await page.clock.runFor(11000);
      await nowcard.getByText('Now · 13:00').waitFor();
      await page.locator('.ev.past', { hasText: 'MoMA' }).waitFor();
      assert.equal(await page.locator('.ev.now').count(), 0);
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 0, 0));
      await page.clock.resume();
    });

    await check('attach documents to a booking, view them, add and remove more', async () => {
      // A new booking keeps picked files until Save.
      await add('Activity');
      await page.getByLabel('What').fill('Broadway show');
      await page.getByLabel('Starts').fill('2026-12-02T19:30');
      await page.locator('#docs input[type=file]:not([data-camera])').setInputFiles([
        { name: 'tickets.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fake ticket') },
        { name: 'seat-map.png', mimeType: 'image/png', buffer: PNG },
      ]);
      await page.locator('#docs').getByText('uploads when you save').first().waitFor();
      assert.equal(await page.locator('#docs .doc').count(), 2);
      await save();
      const ev = page.locator('.ev', { hasText: 'Broadway show' });
      await ev.getByText('📎 2 documents').waitFor();
      // Open the booking (details, read only): view the image there.
      await ev.click();
      await page.locator('.item-view').waitFor();
      await page.getByRole('button', { name: 'View seat-map.png' }).click();
      await page.locator('.doc-view img').waitFor();
      assert.match(await page.locator('.doc-view a', { hasText: 'Open' }).getAttribute('href'), /^blob:/);
      await shot(page, '03b-docs');
      // Edit: add one more, remove the PDF.
      await page.getByRole('button', { name: '✏️ Edit' }).click();
      await page.locator('#docs input[type=file]:not([data-camera])').setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.from('paid') });
      await page.locator('#docs').getByText('receipt.txt').waitFor();
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: 'Remove tickets.pdf' }).click();
      await page.getByRole('button', { name: 'Remove tickets.pdf' }).waitFor({ state: 'detached' });
      assert.equal(await page.locator('#docs .doc').count(), 2);
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      await page.locator('.item-view').waitFor(); // back to the details
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
      await ev.getByText('📎 2 documents').waitFor();
      // Files over the limit are refused.
      await ev.click();
      await page.getByRole('button', { name: '✏️ Edit' }).click();
      await page.locator('#docs input[type=file]:not([data-camera])').setInputFiles({ name: 'huge.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(11 * 1024 * 1024) });
      await page.getByText(/The limit is 10 MB/).waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
    });

    await check('add a flight on day 1 and see it in the plan', async () => {
      await add('Flight');
      await page.getByLabel('Airline').fill('BA');
      await page.getByLabel('Flight number').fill('117');
      await pickPlace('From airport', 'Heathrow');
      await pickPlace('To airport', 'JFK');
      await page.getByLabel('Departs').fill('2026-12-01T08:25');
      await page.getByLabel('Arrives').fill('2026-12-01T11:20');
      await save();
      await page.getByRole('link', { name: 'Plan' }).click();
      await page.getByRole('heading', { name: 'Plan', exact: true }).waitFor();
      // Booked, so the row is folded: open it to see the flight.
      const travelRow = page.locator('.plan-sec', { hasText: 'Getting there & back' });
      await travelRow.locator('.plan-warn', { hasText: 'No way back yet' }).waitFor();
      if (!(await travelRow.evaluate((d) => d.open))) await travelRow.locator('summary').click();
      await travelRow.getByRole('button', { name: /BA 117 · .+ → / }).waitFor();
      assert.equal(await page.locator('.plan-day').count(), 0, 'no day-by-day list on Plan (that is Today)');
      await shot(page, '05-plan');
      await page.getByRole('link', { name: 'Today' }).last().click();
      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.locator('#day-label', { hasText: 'Tue 1 Dec' }).waitFor();
      await page.locator('#day-2026-12-01').getByText('Fly Heathrow Airport → John F. Kennedy International Airport').waitFor();
      assert.equal(await page.locator('.leg').count(), 0, 'no drive worked out from the airport to the hotel');
    });

    await check('drive time calculator, then save as a drive with arrival time', async () => {
      await page.goto(`${BASE}#/today/2026-12-04`);
      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.getByRole('button', { name: 'Drive time calculator' }).click();
      await pickPlace('From', null, 'Hotel Pennsylvania');
      await pickPlace('To', 'Boston');
      await page.locator('#calc-start').fill('2026-12-04T12:00');
      await page.locator('#calc-start').dispatchEvent('change');
      await page.locator('#calc-out').getByText(/arrive about/).waitFor();
      await shot(page, '06-calc');
      await page.getByRole('button', { name: 'Add this drive to the plan' }).click();
      await page.locator('#routebox').getByText(/arrive about/).waitFor();
      await save();
      const drive = page.locator('.ev', { hasText: 'Drive to Boston' });
      await drive.waitFor();
      await drive.getByText(/arrive ~\d\d:\d\d/).waitFor();
    });

    await check('map shows places, flight arc and routes', async () => {
      await page.getByRole('link', { name: 'Map' }).click();
      await page.locator('.leaflet-marker-icon').first().waitFor();
      const markers = await page.locator('.leaflet-marker-icon').count();
      assert.ok(markers >= 5, `markers: ${markers}`);
      await page.waitForFunction(() => document.querySelectorAll('.leaflet-overlay-pane path').length >= 3);
      await shot(page, '07-map');
      await page.getByRole('link', { name: /Day 2/ }).click();
      await page.waitForFunction((n) => {
        const c = document.querySelectorAll('.leaflet-marker-icon').length;
        return c > 0 && c < n;
      }, markers);
      await shot(page, '08-map-day2');
      // A booking saved with a place name but no map location is listed, and can be opened to fix.
      await page.goto(`${BASE}#/today/2026-12-03`);
      await add('Activity');
      await page.getByLabel('What').fill('Secret jazz club');
      const field = page.locator('.place-field', { has: page.locator('.lbl', { hasText: 'Where' }) }).first();
      await field.getByRole('searchbox').fill('Smalls Jazz');
      await field.getByRole('button', { name: 'Search' }).click();
      await field.getByRole('button', { name: /without a map location/ }).click();
      await page.getByLabel('Starts').fill('2026-12-03T21:00');
      await save();
      await page.goto(`${BASE}#/map`);
      const missing = page.locator('.map-missing');
      await missing.getByText('Not on the map').waitFor();
      await missing.getByRole('button', { name: /Secret jazz club/ }).click();
      await page.locator('#item-form').waitFor();
      page.once('dialog', (d) => d.accept());
      await page.locator('#del-item').click();
      await page.locator('#sheet').waitFor({ state: 'hidden' });
    });

    await check('costs on bookings and the budget screen', async () => {
      // Hotel in GBP (paid), MoMA in USD (needs a rate).
      await page.goto(`${BASE}#/today/2026-12-02`);
      await page.getByRole('button', { name: /Staying at|Pick up car/ }).first().waitFor().catch(() => {});
      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.getByRole('button', { name: /Check in · Hotel Penn/ }).click();
      await editFromDetails();
      await page.getByLabel('Cost', { exact: true }).fill('600');
      await page.getByLabel('Currency').selectOption('GBP');
      await page.getByLabel('Payment').selectOption('full');
      await saveToDetails();
      await page.getByRole('button', { name: /MoMA/ }).first().click();
      await editFromDetails();
      await page.getByLabel('Cost', { exact: true }).fill('50');
      await page.getByLabel('Currency').selectOption('USD');
      // A deposit: the extra fields appear, the balance is shown, too-large deposits are refused.
      assert.equal(await page.getByRole('textbox', { name: 'Deposit paid' }).isVisible(), false);
      await page.getByLabel('Payment').selectOption('deposit');
      await page.getByRole('textbox', { name: 'Deposit paid' }).fill('80');
      await page.locator('#save-item').click();
      await page.getByText('The deposit is more than the cost').waitFor();
      await page.getByRole('textbox', { name: 'Deposit paid' }).fill('20');
      await page.getByText('Balance to pay: $30.00').waitFor();
      await page.getByLabel('Balance due by').fill('2026-11-30');
      await saveToDetails();
      await page.getByText('£600.00 · paid').first().waitFor();
      await page.getByText('$50.00 · $20.00 deposit paid').first().waitFor();
      await page.getByRole('link', { name: 'Budget' }).click();
      await page.getByRole('heading', { name: 'Budget', level: 1 }).waitFor();
      // The trip's home currency was set when it was created (USD on this test phone).
      assert.equal(await page.getByLabel('Home currency').inputValue(), 'USD');
      await page.getByLabel('Home currency').selectOption('GBP');
      await page.getByLabel('Total budget').fill('1000');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Not counted yet: costs in USD').waitFor();
      await page.getByLabel('GBP for 1 USD').fill('0.8');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Budget saved').waitFor();
      await page.locator('.kpi', { hasText: '£640.00' }).waitFor();
      await page.locator('.kpi', { hasText: '£360.00' }).waitFor();
      assert.equal(await page.getByText('Not counted yet').count(), 0);
      await page.getByText('64% of £1,000.00 budget').waitFor();
      await page.getByText(/bookings? without a cost/).waitFor();
      // Paid = hotel £600 + $20 deposit × 0.8 = £616; still to pay = $30 × 0.8 = £24.
      await page.locator('.small-kpis', { hasText: '£616.00' }).waitFor();
      await page.locator('.small-kpis', { hasText: '£24.00' }).waitFor();
      const upcoming = page.locator('.card', { has: page.getByRole('heading', { name: 'Upcoming payments' }) });
      await upcoming.getByText(/Overdue · Balance due Mon 30 Nov · \$20\.00 deposit paid/).waitFor();
      await upcoming.getByText('$30.00').waitFor();
      await page.locator('.cost-row', { hasText: 'MoMA' }).last().getByText('Deposit $20.00').waitFor();
      await shot(page, '08b-budget');
      // Tapping a row opens the booking.
      await page.locator('.cost-row', { hasText: 'MoMA' }).first().click();
      await page.locator('#item-form').waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
    });

    await check('spending not tied to a booking: add, edit, delete', async () => {
      const card = page.locator('#spending');
      await card.getByText(/anything that isn't a booking/).waitFor();
      await card.getByRole('button', { name: '＋ Add spending' }).click();
      const form = page.locator('#spend-form');
      // Defaults: home currency and today's date.
      assert.equal(await form.getByLabel('Currency').inputValue(), 'GBP');
      assert.equal(await form.getByLabel('Date').inputValue(), '2026-12-02');
      await form.getByLabel('Amount').fill('30');
      await form.getByLabel('What for').fill('Lunch at Chelsea Market');
      await form.getByLabel('Category').selectOption('food');
      await form.getByLabel('Who paid').fill('Alex');
      await form.getByRole('button', { name: 'Save' }).click();
      await page.getByText('Added £30.00').waitFor();
      await card.locator('.cost-row', { hasText: 'Lunch at Chelsea Market' }).getByText('Food & drink · Alex paid').waitFor();
      // It counts in the totals: £640 bookings + £30 spent.
      await page.locator('.kpi-label', { hasText: 'Total spend' }).waitFor();
      await page.locator('.kpi', { hasText: '£670.00' }).waitFor();
      await page.locator('.small-kpis', { hasText: 'Spent on the trip' }).getByText('£30.00').waitFor();
      await page.locator('.small-kpis', { hasText: '£646.00' }).waitFor();
      await page.locator('.bars li', { hasText: 'Food & drink' }).getByText('£30.00').waitFor();
      await shot(page, '08c-spending');
      // Edit the amount, then delete it.
      await card.locator('.cost-row', { hasText: 'Lunch at Chelsea Market' }).click();
      assert.equal(await form.getByLabel('Amount').inputValue(), '30');
      await form.getByLabel('Amount').fill('42.50');
      await form.getByRole('button', { name: 'Save' }).click();
      await card.getByText('£42.50').first().waitFor();
      await page.locator('.kpi', { hasText: '£682.50' }).waitFor();
      page.once('dialog', (d) => d.accept());
      await card.locator('.cost-row', { hasText: 'Lunch at Chelsea Market' }).click();
      await form.getByRole('button', { name: 'Delete' }).click();
      await card.getByText(/anything that isn't a booking/).waitFor();
      await page.locator('.kpi-label', { hasText: 'Planned spend' }).waitFor();
      await page.locator('.kpi', { hasText: '£640.00' }).waitFor();
    });

    await check('trip settings: local-only sharing note, buffer change, calendar export', async () => {
      await page.getByRole('link', { name: 'Settings', exact: true }).click();
      await page.getByText('This trip is only on this device.').first().waitFor();
      await page.getByRole('heading', { name: /Broadway show/ }).waitFor();
      await page.getByRole('button', { name: 'View receipt.txt' }).click();
      await page.locator('.doc-view a', { hasText: 'Open' }).waitFor();
      await page.getByLabel('Extra time added to drive estimates').selectOption('30');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await page.getByText('Trip saved').waitFor();
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /calendar/ }).click()]);
      const ics = fs.readFileSync(await dl.path(), 'utf8');
      assert.match(ics, /SUMMARY:Check in: Hotel Penn/);
      assert.match(ics, /SUMMARY:Drive to Boston/);
      await shot(page, '09-trip');
    });

    await check('data persists after reload; a saved drive keeps its route', async () => {
      const before = routeCalls;
      await page.goto(`${BASE}#/today`);
      await page.reload();
      await page.locator('.ev', { hasText: 'Broadway show' }).getByText('📎 2 documents').waitFor();
      await page.goto(`${BASE}#/today/2026-12-04`);
      await page.locator('.ev', { hasText: 'Drive to Boston' }).waitFor();
      assert.match(await page.locator('.hint').textContent(), /30% buffer/, 'the note shows on days with a drive');
      assert.equal(routeCalls, before, 'no route requests');
    });

    await check('scan a pasted email with Claude: review, add, attach, get text from a photo', async () => {
      calls.length = 0;
      const blank = { title: '', provider: '', number: '', ref: '', seat: '', start: '', end: '', place: { name: '', search: '' }, from: { name: '', search: '' }, to: { name: '', search: '' }, cost: '', currency: '', paid: false, notes: '' };
      await context.route('https://api.anthropic.com/**', async (route) => {
        const req = route.request();
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
        if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers: cors }); return; }
        const body = req.postDataJSON();
        calls.push({ body, headers: await req.allHeaders() });
        const msg = (content, stop) => route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json', 'request-id': 'req_test' }, json: {
          id: `msg_${calls.length}`, type: 'message', role: 'assistant', model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
        } });
        if (body.stream) {
          // Trip chat: stream the answer as server-sent events, like the real API.
          const n = calls.filter((c) => c.body.stream).length;
          const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
          const asksTodo = /to-?do|still need to/i.test(JSON.stringify(body.messages.at(-1).content));
          const planning = /travel planner chatting/.test(JSON.stringify(body.system));
          const answer = planning ? 'Here is a plan:\n\n- Wed 2 Dec: MoMA, then sunset at the top of Rockefeller Center.'
            : asksTodo ? 'Two things to sort out before you go:'
            : n === 1 ? 'Your hotel booking reference is **HP-778**.\n\n- Check-in from 15:00'
            : n === 2 ? 'It should be sunny.' : 'Two good options near your hotel:\n\n- **Katz\'s Delicatessen** for lunch\n- **Top of the Rock** at sunset';
          // The third answer recommends places and reports them through report_places.
          const placesJson = JSON.stringify({ places: [
            { name: 'Katz\'s Delicatessen', category: 'restaurant', why: 'Famous pastrami sandwiches.', when: 'Lunch', address: '205 E Houston St, New York' },
            { name: 'Top of the Rock', category: 'attraction', why: 'Best skyline views at sunset.', when: 'Sunset', address: '30 Rockefeller Plaza, New York' },
          ] });
          const todosJson = JSON.stringify({ todos: [
            { text: 'Book the airport transfer', due: '2026-11-28', note: 'JFK to Hotel Penn on Tue 1 Dec' },
            { text: 'Buy MoMA tickets online', due: '', note: '' },
          ] });
          const planBlocks = planning
            ? ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_pp', name: 'report_places', input: {} } })
              + ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ places: [{ name: 'Top of the Rock', category: 'attraction', why: 'Sunset views.', when: 'Wed evening', address: '30 Rockefeller Plaza, New York' }] }) } })
              + ev('content_block_stop', { index: 1 })
              + ev('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'toolu_pt', name: 'report_todos', input: {} } })
              + ev('content_block_delta', { index: 2, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ todos: [{ text: 'Book Top of the Rock sunset tickets', due: '2026-11-30', note: 'Sunset slots sell out' }] }) } })
              + ev('content_block_stop', { index: 2 })
              + ev('content_block_start', { index: 3, content_block: { type: 'tool_use', id: 'toolu_pr', name: 'report_replies', input: {} } })
              + ev('content_block_delta', { index: 3, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ replies: ['Relaxed pace', 'Kids are 8 and 11', 'Show me restaurants'] }) } })
              + ev('content_block_stop', { index: 3 })
            : '';
          const toolBlock = planning ? planBlocks : asksTodo
            ? ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_todos', name: 'report_todos', input: {} } })
              + ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: todosJson } })
              + ev('content_block_stop', { index: 1 })
            : n === 3
            ? ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_places', name: 'report_places', input: {} } })
              + placesJson.match(/.{1,40}/gs).map((t) => ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: t } })).join('')
              + ev('content_block_stop', { index: 1 })
            : '';
          const sse = ev('message_start', { message: { id: `msg_${n}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } })
            + ev('content_block_start', { index: 0, content_block: { type: 'text', text: '', citations: [] } })
            + answer.match(/.{1,12}/gs).map((t) => ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } })).join('')
            + (n === 2 ? ev('content_block_delta', { index: 0, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', url: 'https://weather.example/nyc', title: 'NYC weather', cited_text: 'sunny', encrypted_index: 'x' } } }) : '')
            + ev('content_block_stop', { index: 0 })
            + toolBlock
            + ev('message_delta', { delta: { stop_reason: n === 3 || asksTodo || planning ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } })
            + ev('message_stop', {});
          await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream', 'request-id': 'req_chat' }, body: sse });
          return;
        }
        const report = body.tools?.find((t) => t.name?.startsWith('report_'))?.name;
        if (report) {
          const search = [
            { type: 'server_tool_use', id: `srvtoolu_${calls.length}`, name: 'web_search', input: { query: 'status' } },
            { type: 'web_search_tool_result', tool_use_id: `srvtoolu_${calls.length}`, content: [] },
          ];
          // The road check first pauses (server-side loop limit), then reports.
          if (report === 'report_road_conditions' && body.messages.length === 1) { await msg(search, 'pause_turn'); return; }
          const inputs = {
            report_flight_status: { found: true, status: 'delayed', delayMinutes: 45, depScheduled: '08:25', depEstimated: '09:10', arrScheduled: '11:20', arrEstimated: '12:00', depTerminal: '5', depGate: 'B32', arrTerminal: '7', baggage: '', note: 'Late inbound aircraft.', source: 'FlightAware' },
            report_flight_details: { found: true, airline: 'British Airways', flightNumber: 'BA 178',
              from: { name: 'New York JFK (JFK)', search: 'JFK Airport, New York', terminal: 'Terminal 8', time: '19:00', date: '2026-12-05' },
              to: { name: 'London Heathrow (LHR)', search: 'Heathrow Airport, London', terminal: 'T5', time: '07:05', date: '' },
              aircraft: 'Boeing 777-300ER', note: '', source: 'FlightAware' },
            report_packing_list: { summary: 'New York, 1–6 Dec: 0–5°C, chance of snow; Type A/B plugs.', items: [
              { name: 'Après-ski boots', category: 'clothes', who: 'each', qty: 1 },
              { name: 'Kids ski gloves', category: 'kids', who: 'Mia', qty: 1 },
              { name: 'US plug adapter', category: 'electronics', who: 'shared', qty: 2 },
            ] },
            report_travel_safety: { country: 'United States', level: 'caution', headline: 'Most visits are trouble-free; take normal care with belongings in busy areas.', advice: ['Pickpocketing happens on the subway and in Times Square.'], entry: ['You need an ESTA before you travel.'], health: ['Medical care is expensive: get travel insurance.'], emergency: [{ label: 'All emergencies', number: '911' }], source: 'UK Foreign Office (FCDO)', sourceUrl: 'https://www.gov.uk/foreign-travel-advice/usa', updated: '2 December 2026' },
            report_road_conditions: { level: 'minor', extraMinutes: 15, summary: 'Lane closures on I-95 near New Haven.', issues: [{ road: 'I-95', issue: 'Lane closures near New Haven', when: '10:00–15:00' }] },
          };
          let input = inputs[report];
          // A date far ahead: the lookup falls back to the flight's usual schedule.
          if (report === 'report_flight_details' && /2027-08-21/.test(JSON.stringify(body.messages))) {
            input = { ...input, basis: 'regular_schedule', airline: 'Lufthansa', flightNumber: 'LH 2485',
              from: { name: 'Munich (MUC)', search: 'Munich Airport', terminal: '2', time: '21:40', date: '2026-11-24' },
              to: { name: 'London Heathrow (LHR)', search: 'Heathrow Airport, London', terminal: '2', time: '22:45', date: '2026-11-24' } };
          }
          await msg([...search, { type: 'tool_use', id: `toolu_${calls.length}`, name: report, input }], 'tool_use');
          return;
        }
        const text = body.output_config?.format
          ? JSON.stringify({ text: '', bookings: [
            { ...blank, type: 'flight', provider: 'British Airways', number: 'BA 178', ref: 'XK9P2L', start: '2026-12-05T19:00', end: '2026-12-06T07:05',
              from: { name: 'JFK Airport (JFK)', search: 'JFK Airport, New York' }, to: { name: 'Heathrow Airport (LHR)', search: 'Heathrow Airport, London' }, cost: '480', currency: 'GBP', paid: true },
            { ...blank, type: 'activity', title: 'Top of the Rock', place: { name: 'Top of the Rock', search: 'Rockefeller Plaza, New York' }, ref: 'TR-55' },
          ] })
          : 'SEAT MAP\nRow G seats 12-13';
        await route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json', 'request-id': 'req_test' }, json: {
          id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }],
          stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 },
        } });
      });

      // Without a key the scan button explains how to set it up.
      await page.goto(`${BASE}#/today`);
      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.getByRole('button', { name: /Scan a booking/ }).click();
      await page.getByRole('link', { name: 'Set up scanning' }).click();
      await page.getByRole('heading', { name: 'AI features' }).waitFor();
      await page.getByLabel('API key').fill('not-a-key');
      await page.getByRole('button', { name: 'Turn on scanning' }).click();
      await page.getByText(/doesn't look like an Anthropic API key/).waitFor();
      await page.getByLabel('API key').fill('sk-ant-api03-testkey0123456789');
      await page.getByRole('button', { name: 'Turn on scanning' }).click();
      await page.getByText(/On for this phone with its own key/).waitFor();

      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.getByRole('button', { name: /Scan a booking/ }).click();
      await page.getByLabel('Paste a confirmation email').fill('Your British Airways booking XK9P2L. BA178 New York JFK to London Heathrow 5 Dec 19:00. Top of the Rock tickets TR-55.');
      await page.getByRole('button', { name: 'Read booking' }).click();
      await page.getByRole('heading', { name: 'Found 2 bookings' }).waitFor();
      await shot(page, '10-scan-results');

      const c = calls[0];
      assert.equal(c.body.model, 'claude-opus-5-5');
      assert.equal(c.body.output_config.format.type, 'json_schema');
      assert.equal(c.body.fallbacks, 'default');
      assert.match(c.headers['anthropic-beta'] || '', /server-side-fallback-2026-07-01/);
      assert.equal(c.headers.authorization, 'Bearer sk-ant-api03-testkey0123456789');
      assert.equal(c.headers['anthropic-dangerous-direct-browser-access'], 'true');
      assert.match(JSON.stringify(c.body.messages), /BA178 New York JFK/);
      assert.match(JSON.stringify(c.body.messages), /New York/, 'trip context is included');

      // The activity has no date: review it, set one, save.
      await page.locator('.scan-list li', { hasText: 'Top of the Rock' }).getByText(/Missing starts — tap Review/).waitFor();
      await page.locator('.scan-list li', { hasText: 'Top of the Rock' }).getByRole('button', { name: 'Review' }).click();
      assert.equal(await page.getByLabel('What').inputValue(), 'Top of the Rock');
      assert.equal(await page.getByLabel('Booking reference').inputValue(), 'TR-55');
      await page.locator('#docs').getByText('Confirmation email.txt').waitFor();
      await page.getByLabel('Starts').fill('2026-12-03T17:00');
      await page.locator('#save-item').click();
      // Back to the results; add the flight.
      await page.locator('.scan-list li.done', { hasText: 'Top of the Rock' }).waitFor();
      await page.getByRole('button', { name: 'Add booking' }).click();
      await page.getByText('1 booking added').waitFor();
      await page.locator('#sheet').waitFor({ state: 'hidden' });

      await page.goto(`${BASE}#/today`);
      const fl = page.locator('.ev', { hasText: 'Fly JFK Airport (JFK) → Heathrow Airport (LHR)' }).first();
      await fl.getByText('📎 1 document').waitFor();
      await fl.getByText(/£480\.00 · paid/).waitFor();
      await fl.getByText('Ref XK9P2L').waitFor();
      await fl.click();
      await page.getByRole('button', { name: 'View Confirmation email.txt' }).click();
      await page.getByText('Text in this document').click();
      await page.locator('.doc-text pre', { hasText: 'BA178' }).waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();

      // Get text from a photo already attached to a booking.
      await page.getByRole('button', { name: /Broadway show/ }).first().click();
      await page.getByRole('button', { name: 'View seat-map.png' }).click();
      await page.getByRole('button', { name: /Get the text from this document/ }).click();
      await page.locator('.doc-text pre', { hasText: 'Row G seats 12-13' }).waitFor();
      assert.ok(!calls.at(-1).body.output_config.format, 'transcription asks for plain text');
      await shot(page, '11-doc-text');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
    });

    await check('Today: live flight status and road delays', async () => {
      const before = calls.length;
      // Flight status (flight was yesterday: still checkable).
      await page.goto(`${BASE}#/today/2026-12-01`);
      const fl = page.locator('.ev', { hasText: 'Fly Heathrow Airport' });
      await fl.getByRole('button', { name: /Check flight status/ }).click();
      await fl.getByText('🟠 Delayed 45 min · departs 09:10').waitFor();
      await fl.getByText('Terminal 5 · Gate B32 · Arrives 12:00 (T7)').waitFor();
      const colors = await fl.locator('.live').evaluate((el) => [getComputedStyle(el.querySelector('strong')).color, getComputedStyle(el.querySelector('span.small')).color]);
      assert.notEqual(colors[0], colors[1], 'only the status heading is coloured');
      await fl.getByText(/FlightAware · checked just now/).waitFor();
      const fc = calls[before].body;
      assert.ok(fc.tools.some((t) => t.type === 'web_search_20260209'), 'uses web search');
      assert.ok(fc.tools.some((t) => t.name === 'report_flight_status' && t.strict), 'strict report tool');
      assert.equal(fc.tool_choice.type, 'auto');
      assert.match(JSON.stringify(fc.messages), /Flight BA 117/);
      await shot(page, '12-flight-status');

      // Road disruptions for a planned drive.
      await page.goto(`${BASE}#/today/2026-12-04`);
      const dr = page.locator('.ev', { hasText: 'Drive to Boston' });
      await dr.getByRole('button', { name: /Check for delays/ }).click();
      await dr.getByText('🟠 Some delays possible · allow ~15 min extra').waitFor();
      await dr.getByText('Lane closures near New Haven').waitFor();

      const road = calls.filter((c) => c.body.tools?.some((t) => t.name === 'report_road_conditions'));
      assert.equal(road.length, 2, 'resumed after pause_turn');
      assert.equal(road[1].body.messages.length, 2, 'resent with the paused assistant turn');
      // No AI day summary on Today.
      await page.goto(`${BASE}#/today/2026-12-02`);
      assert.equal(await page.getByRole('button', { name: /Day summary/ }).count(), 0);

      // Results are kept on the phone.
      await page.reload();
      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.getByText('🟠 Delayed 45 min · departs 09:10').waitFor();
      // A flight more than 2 days away says when it will be checked, with no button.
      const ret = page.locator('#day-2026-12-05 .ev', { hasText: 'Fly JFK Airport' });
      await page.goto(`${BASE}#/today/2026-12-05`);
      await ret.getByText('Live status is checked automatically from Thu 3 Dec.').waitFor();
      assert.equal(await ret.getByRole('button', { name: /Check flight status/ }).count(), 0);
      // From 2 days before, it's checked by itself (no tap), and not again straight away.
      const flightCalls = () => calls.filter((c) => c.body.tools?.some((t) => t.name === 'report_flight_status')).length;
      const n0 = flightCalls();
      await page.clock.setFixedTime(new Date(2026, 11, 3, 10, 0, 0));
      await page.reload();
      await ret.getByText('🟠 Delayed 45 min').waitFor();
      assert.equal(flightCalls(), n0 + 1, 'checked once, automatically');
      await page.reload();
      await ret.getByText('🟠 Delayed 45 min').waitFor();
      await page.waitForTimeout(500);
      assert.equal(flightCalls(), n0 + 1, 'not again within 12 hours');
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 0, 0));
      await page.clock.resume();
    });

    await check('trip chat: answers from the trip data, keeps history, shows sources', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      await page.getByRole('heading', { name: '💬 Ask about this trip' }).waitFor();
      await page.locator('#chat-starters').getByRole('button', { name: 'What\'s our hotel booking reference?' }).click();
      await page.locator('.msg.bot strong', { hasText: 'HP-778' }).waitFor();
      await page.locator('.msg.bot li', { hasText: 'Check-in from 15:00' }).waitFor();
      const first = calls.filter((c) => c.body.stream)[0].body;
      assert.equal(first.model, 'claude-opus-5-5');
      assert.ok(first.tools.some((t) => t.type === 'web_search_20260209'));
      const sys = JSON.stringify(first.system);
      assert.match(sys, /booking ref HP-778/, 'trip data is sent');
      assert.match(sys, /ephemeral/, 'trip data is cached');
      assert.equal(first.messages.length, 1);
      await shot(page, '14-chat');
      // A follow-up sends the earlier turns too.
      await page.getByLabel('Your question').fill('What will the weather be like?');
      await page.getByLabel('Your question').press('Enter');
      await page.locator('.msg.bot', { hasText: 'It should be sunny.' }).waitFor();
      await page.locator('.sources a', { hasText: 'NYC weather' }).waitFor();
      const second = calls.filter((c) => c.body.stream)[1].body;
      assert.equal(second.messages.length, 3);
      assert.match(second.messages[1].content, /HP-778/);
      // The conversation is kept; New chat clears it.
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      assert.equal(await page.locator('.msg').count(), 4);
      await page.getByRole('button', { name: 'New chat' }).click();
      assert.equal(await page.locator('.msg').count(), 0);
      await page.locator('#chat-starters .chip').first().waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
    });

    await check('chat: place cards → save to Ideas or add to the plan; Ideas list on Plan', async () => {
      await page.goto(`${BASE}#/today/2026-12-03`);
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      await page.getByLabel('Your question').fill('Where should we go today?');
      await page.getByLabel('Your question').press('Enter');
      const cards = page.locator('.place-card');
      await cards.filter({ hasText: 'Top of the Rock' }).waitFor();
      assert.equal(await cards.count(), 2);
      const req = calls.filter((c) => c.body.stream).at(-1).body;
      const tool = req.tools.find((t) => t.name === 'report_places');
      assert.ok(tool && tool.strict && tool.eager_input_streaming, 'places tool is offered');
      // Layout: the conversation ends above the input box, never behind it.
      const logBox = await page.locator('#chat-log').boundingBox();
      const formBox = await page.locator('#chat-form').boundingBox();
      assert.ok(logBox.y + logBox.height <= formBox.y + 1, `log bottom ${logBox.y + logBox.height} > input top ${formBox.y}`);
      await shot(page, '15-chat-places');
      // Save one as an idea.
      await cards.filter({ hasText: 'Katz' }).getByRole('button', { name: /Save idea/ }).click();
      await cards.filter({ hasText: 'Katz' }).getByText('✓ In Ideas').waitFor();
      // Add the other straight to the plan, then return to the chat.
      await cards.filter({ hasText: 'Top of the Rock' }).getByRole('button', { name: /Add to plan/ }).click();
      await page.locator('#item-form').waitFor();
      assert.equal(await page.getByLabel('What').inputValue(), 'Top of the Rock');
      assert.equal(await page.getByLabel('Starts').inputValue(), '2026-12-03T18:00');
      await page.locator('#save-item').click();
      await page.getByRole('heading', { name: '💬 Ask about this trip' }).waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      await page.goto(`${BASE}#/today/2026-12-03`);
      await page.locator('.ev', { hasText: 'Best skyline views at sunset.' }).getByText('18:00').waitFor();

      // Plan → Ideas: add one to the plan (it leaves Ideas).
      await page.goto(`${BASE}#/plan`);
      await page.locator('.ideas-link', { hasText: /\d+ saved/ }).click();
      await page.getByRole('heading', { name: '💡 Ideas' }).waitFor();
      const ideas = page.locator('#ideas');
      await ideas.getByText('Katz\'s Delicatessen').waitFor();
      await shot(page, '16-ideas');
      await ideas.getByRole('button', { name: /Add to plan/ }).click();
      await page.locator('#item-form').waitFor();
      await page.getByLabel('Reservation time').fill('2026-12-04T12:30');
      await page.locator('#save-item').click();
      await page.getByText('Added to the plan and removed from Ideas').waitFor();
      await page.locator('#ideas-empty').waitFor();

    });

    await check('voice: ask by voice; the question is sent as typed text, answers aren\'t read aloud', async () => {
      await page.goto(`${BASE}#/today/2026-12-02`);
      await page.evaluate(() => { window.__say = 'Where can we eat near the hotel'; });
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      await page.getByRole('button', { name: 'New chat' }).click();
      const before = calls.filter((c) => c.body.stream).length;
      await page.getByRole('button', { name: 'Ask by voice' }).click();
      await page.locator('.msg.me', { hasText: 'Where can we eat near the hotel' }).waitFor();
      await page.locator('.msg.bot', { hasText: 'Katz' }).first().waitFor();
      const req = calls.filter((c) => c.body.stream)[before].body;
      assert.equal(req.messages.at(-1).content, 'Where can we eat near the hotel');
      assert.equal(await page.getByRole('button', { name: /Read this answer aloud/ }).count(), 0);
      await shot(page, '17-voice');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
    });

    await check('to-do list: add, tick, edit, remove; due ones show on Today; shared with the chat', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.locator('.todo-card').click();
      await page.getByRole('heading', { name: '✅ To do' }).waitFor();
      const add = async (text, due) => {
        await page.getByLabel('What to do').fill(text);
        if (due) await page.getByLabel('Do by (optional)').fill(due);
        await page.getByRole('button', { name: 'Add', exact: true }).click();
        await page.locator('.todo', { hasText: text }).waitFor();
      };
      await add('Renew Mia\'s passport', '2026-11-30');
      await add('Order dollars', '2026-12-02');
      await page.getByLabel('What to do').fill('order DOLLARS');
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await page.getByText('That\'s already on the to-do list').waitFor();
      // Soonest due first.
      assert.deepEqual(await page.locator('.todo .pk-name').allTextContents(), ['Renew Mia\'s passport', 'Order dollars']);
      await page.locator('.todo', { hasText: 'Order dollars' }).locator('.due', { hasText: 'Due today' }).waitFor();
      // Today shows what's due.
      await page.goto(`${BASE}#/today`);
      await page.locator('.todo-due', { hasText: '2 to-dos due' }).waitFor();
      await page.goto(`${BASE}#/todo`);
      // Tick one: it moves to Done.
      await page.locator('.todo', { hasText: 'Renew' }).getByRole('checkbox').check();
      await page.locator('.todo.done', { hasText: 'Renew' }).waitFor();
      await page.getByText('1 of 2 done').waitFor();
      // Edit.
      await page.getByRole('button', { name: 'Edit Order dollars' }).click();
      await page.locator('#todo-edit').getByLabel('Notes').fill('About $300');
      await page.locator('#todo-edit').getByRole('button', { name: 'Save' }).click();
      await page.locator('.todo', { hasText: 'About $300' }).waitFor();
      // From the chat: suggested to-dos come with Add buttons.
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      await page.getByLabel('Your question').fill('What do we still need to sort out?');
      await page.getByLabel('Your question').press('Enter');
      const card = page.locator('.todo-card-chat', { hasText: 'Book the airport transfer' });
      await card.waitFor();
      const req = calls.filter((c) => c.body.stream).at(-1).body;
      assert.ok(req.tools.some((t) => t.name === 'report_todos'), 'chat can suggest to-dos');
      const sys = JSON.stringify(req.system);
      assert.match(sys, /To-do list/, 'the chat knows the list');
      assert.match(sys, /\[ \] Order dollars \(by 2026-12-02\)/);
      assert.match(sys, /\[x\] Renew Mia's passport/);
      await card.getByRole('button', { name: /Add to to-do/ }).click();
      await card.getByText('✓ On the to-do list').waitFor();
      await shot(page, '22-chat-todo');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      const added = page.locator('.todo', { hasText: 'Book the airport transfer' });
      await added.waitFor();
      await added.getByText('💬 from the chat').waitFor();
      await added.getByText('JFK to Hotel Penn').waitFor();
      await shot(page, '23-todo');
      // Remove.
      await page.getByRole('button', { name: 'Remove Order dollars' }).click();
      await page.locator('.todo', { hasText: 'Order dollars' }).waitFor({ state: 'detached' });
      await page.goto(`${BASE}#/plan`);
      await page.locator('.todo-card', { hasText: '1 of 2 done' }).waitFor();
    });

    await check('ideas: their own screen (like To do); add one by hand', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.locator('.ideas-link').click();
      await page.getByRole('heading', { name: '💡 Ideas' }).waitFor();
      const form = page.locator('#idea-add');
      await form.getByLabel('Name').fill('Joe\'s Pizza');
      await form.getByLabel('Kind').selectOption('restaurant');
      await form.getByLabel('When (optional)').fill('Late night');
      await form.getByText('Address and notes').click();
      await form.getByLabel('Address or area').fill('1435 Broadway');
      await form.getByRole('button', { name: 'Add', exact: true }).click();
      const idea = page.locator('#ideas li', { hasText: 'Joe\'s Pizza' });
      await idea.waitFor();
      await idea.getByText('Late night').waitFor();
      await idea.getByText('1435 Broadway').waitFor();
      assert.equal(await form.getByLabel('Name').inputValue(), '', 'form clears for the next one');
      await shot(page, '24-ideas');
      await page.getByRole('link', { name: 'Back to Plan' }).click();
      await page.locator('.ideas-link', { hasText: /\d+ saved/ }).waitFor();
    });

    await check('add a flight from just the flight number and date', async () => {
      await page.goto(`${BASE}#/today/2026-12-05`);
      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.locator('.typegrid').getByRole('button', { name: 'Flight', exact: true }).click();
      await page.locator('#fl-number').fill('ba178');
      assert.equal(await page.locator('#fl-date').inputValue(), '2026-12-05', 'date defaults to the day being viewed');
      await page.getByRole('button', { name: /Find flight/ }).click();
      await page.getByText('✓ Filled in from FlightAware').waitFor();
      const lookupCall = calls.at(-1).body;
      assert.ok(lookupCall.tools.some((t) => t.name === 'report_flight_details'));
      assert.match(JSON.stringify(lookupCall.messages), /Flight BA 178 on 2026-12-05/);
      assert.equal(await page.getByLabel('Airline').inputValue(), 'British Airways');
      assert.equal(await page.getByLabel('Flight number', { exact: true }).inputValue(), 'BA 178');
      assert.equal(await page.getByLabel('Departs').inputValue(), '2026-12-05T19:00');
      assert.equal(await page.getByLabel('Arrives').inputValue(), '2026-12-06T07:05', 'lands the next day');
      assert.equal(await page.getByLabel('Departure terminal').inputValue(), '8');
      assert.equal(await page.getByLabel('Arrival terminal').inputValue(), '5');
      await page.locator('.place-field', { hasText: 'From airport' }).getByText('New York JFK (JFK)').waitFor();
      await page.locator('.place-field', { hasText: 'To airport' }).getByText('London Heathrow (LHR)').waitFor();
      assert.match(await page.getByLabel('Notes').inputValue(), /Boeing 777-300ER/);
      await shot(page, '17-flight-lookup');
      await page.locator('#save-item').click();
      await page.locator('#sheet').waitFor({ state: 'hidden' });
      const tile = page.locator('.ev', { hasText: 'Fly New York JFK' });
      await tile.getByText('Terminal 8').waitFor();
      assert.equal(await tile.locator('.ev-icon').textContent(), '🛫', 'take-off icon on departure');
      await page.goto(`${BASE}#/today/2026-12-06`);
      await page.locator('.ev', { hasText: 'Arrive London Heathrow' }).getByText('Terminal 5').waitFor();
      // Far-ahead dates use the usual schedule, clearly flagged.
      await page.getByRole('button', { name: 'Add to the plan' }).click();
      await page.locator('.typegrid').getByRole('button', { name: 'Flight', exact: true }).click();
      await page.locator('#fl-number').fill('lh2485');
      await page.locator('#fl-date').fill('2027-08-21');
      await page.getByRole('button', { name: /Find flight/ }).click();
      await page.getByText(/Filled in from the flight's usual schedule \(FlightAware\)\. Sat 21 Aug is too far ahead/).waitFor();
      assert.equal(await page.getByLabel('Departs').inputValue(), '2027-08-21T21:40');
      assert.equal(await page.getByLabel('Arrives').inputValue(), '2027-08-21T22:45');
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await page.locator('.ev', { hasText: 'Arrive London Heathrow' }).locator('.ev-icon').textContent(), '🛬', 'landing icon on arrival');
    });

    await check('swipe left to delete a plan (asks first, with undo); a short swipe shows Delete', async () => {
      await page.goto(`${BASE}#/today/2026-12-05`);
      const tile = page.locator('.ev', { hasText: 'Fly New York JFK' });
      await tile.waitFor();
      const swipeLeft = async (fraction) => {
        await tile.locator('.ev-btn').evaluate((el) => el.scrollIntoView({ block: 'center' })); // clear of the floating + button
        const box = await tile.locator('.ev-btn').boundingBox();
        const y = box.y + box.height / 2;
        await page.mouse.move(box.x + box.width - 20, y);
        await page.mouse.down();
        for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width - 20 - (box.width * fraction * i) / 8, y);
        await page.mouse.up();
      };
      // Short swipe: Delete button shows; tapping the tile closes it without opening the booking.
      await swipeLeft(0.3);
      await tile.locator('.swipe-del').waitFor();
      await shot(page, '18-swipe');
      await tile.locator('.ev-btn').dispatchEvent('click');
      assert.equal(await page.locator('#sheet').evaluate((d) => d.open), false, 'tap closes Delete, not opens the booking');
      await tile.locator('.swipe-del').waitFor({ state: 'hidden' });
      // Short swipe, then tap Delete: it asks first. Cancel keeps it (and slides back).
      const asked = [];
      await swipeLeft(0.3);
      await tile.locator('.swipe-del').waitFor();
      page.once('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
      await tile.locator('.swipe-del').dispatchEvent('click');
      await tile.locator('.swipe-del').waitFor({ state: 'hidden' });
      assert.match(asked[0], /^Delete "British Airways BA 178/);
      assert.match(asked[0], /whole booking, on every day/, 'a flight arriving the next day');
      assert.equal(await tile.count(), 1, 'not deleted');
      // Confirm: deleted; Undo brings it back.
      await swipeLeft(0.3);
      await tile.locator('.swipe-del').waitFor();
      page.once('dialog', (d) => d.accept());
      await tile.locator('.swipe-del').dispatchEvent('click');
      await page.getByText('Deleted BA 178').waitFor();
      await tile.waitFor({ state: 'detached' });
      await page.getByRole('button', { name: 'Undo' }).click();
      await tile.waitFor();
      // Long swipe asks too, then deletes the whole booking (the arrival goes too).
      page.once('dialog', (d) => { asked.push(d.message()); d.accept(); });
      await swipeLeft(0.8);
      await page.getByText('Deleted BA 178').waitFor();
      await tile.waitFor({ state: 'detached' });
      await page.goto(`${BASE}#/today/2026-12-06`);
      assert.equal(await page.locator('.ev', { hasText: 'Arrive London Heathrow (LHR)' }).count(), 0);
      // A plain tap opens the booking's details.
      await page.goto(`${BASE}#/today/2026-12-02`);
      await page.locator('.ev .ev-btn').first().click();
      await page.locator('.item-view').waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
    });

    await check('directions: Google Maps by default, Apple Maps as a setting; in booking forms too', async () => {
      await page.goto(`${BASE}#/today/2026-12-01`);
      // No directions for an arrival; the hotel check-in has them.
      assert.equal(await page.locator('.ev', { hasText: 'Arrive John F. Kennedy' }).locator('.ev-go').count(), 0);
      const hotel = page.locator('.ev', { hasText: 'Check in · Hotel Penn' });
      assert.equal(await hotel.locator('.ev-go a').getAttribute('href'), 'https://www.google.com/maps/dir/?api=1&destination=40.7496%2C-73.9911');
      // In the booking's details and the form, next to the address.
      await hotel.locator('.ev-btn').click();
      assert.equal(await page.locator('.view-row', { hasText: 'Address' }).getByRole('link', { name: /Directions/ }).getAttribute('href'),
        'https://www.google.com/maps/dir/?api=1&destination=40.7496%2C-73.9911');
      await page.getByRole('button', { name: '✏️ Edit' }).click();
      assert.equal(await page.locator('.place-field', { hasText: 'Address' }).getByRole('link', { name: /Directions/ }).getAttribute('href'),
        'https://www.google.com/maps/dir/?api=1&destination=40.7496%2C-73.9911');
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
      // Switch to Apple Maps.
      await page.goto(`${BASE}#/trip`);
      await page.getByLabel('Directions open in').selectOption('apple');
      await page.goto(`${BASE}#/today/2026-12-01`);
      assert.equal(await hotel.locator('.ev-go a').getAttribute('href'), 'https://maps.apple.com/?daddr=40.7496%2C-73.9911');
      await shot(page, '19-directions');
      await page.goto(`${BASE}#/trip`);
      await page.getByLabel('Directions open in').selectOption('google');
    });

    await check('tapping a tile shows the booking read only; Edit changes it and comes back to the details', async () => {
      // The page behind an open sheet doesn't scroll, and is where it was after closing.
      await page.goto(`${BASE}#/today/2026-12-03`);
      await page.locator('#day-2026-12-03').waitFor();
      await page.waitForTimeout(300);
      const tile3 = page.locator('#day-2026-12-03 .ev').first();
      const y0 = await page.evaluate(() => window.scrollY);
      assert.ok(y0 > 100, `scrolled down to day 3 (${y0})`);
      const top0 = await tile3.evaluate((el) => el.getBoundingClientRect().top);
      await tile3.locator('.ev-btn').click();
      await page.locator('.item-view').waitFor();
      await page.mouse.move(200, 120); // over the dimmed page
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(300);
      assert.equal(await tile3.evaluate((el) => el.getBoundingClientRect().top), top0, 'the page behind stays put');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => window.scrollY), y0, 'back where it was');
      assert.equal(await page.locator('.daystrip a.sel').getAttribute('data-day'), '2026-12-03', 'still on day 3');

      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.locator('.ev', { hasText: 'Check in · Hotel Penn' }).locator('.ev-btn').click();
      const v = page.locator('.item-view');
      await v.waitFor();
      assert.equal(await page.locator('#item-form').count(), 0, 'no form until Edit');
      assert.equal(await v.locator('input, textarea, select').count(), 0, 'nothing to type in');
      await v.getByRole('heading', { name: /Hotel Penn/ }).waitFor();
      const row = (label) => v.locator('.view-row', { has: page.locator('dt', { hasText: label }) }).locator('dd');
      assert.equal(await row('Check-in').textContent(), 'Tue 1 Dec 2026, 15:00');
      assert.equal(await row('Booking reference').textContent(), 'HP-778');
      assert.equal(await row('Cost').textContent(), '£600.00 · paid in full');
      assert.equal(await v.locator('dt', { hasText: 'Hotel / apartment name' }).count(), 0, 'the name is the heading');
      await shot(page, '36-booking-details');
      await v.getByRole('button', { name: '✏️ Edit' }).click();
      await page.getByLabel('Booking reference').fill('HP-779');
      await page.locator('#save-item').click(); // back on the details
      await v.waitFor();
      await page.getByText('Saved').first().waitFor();
      assert.equal(await row('Booking reference').textContent(), 'HP-779');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).first().click();
      await page.locator('.ev', { hasText: 'Check in · Hotel Penn' }).getByText('Ref HP-779').waitFor();
    });

    await check('compact tiles: essentials only, ⌄ expands one, Expand all / Collapse all', async () => {
      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.getByRole('button', { name: '⌃ Collapse all' }).click();
      const fl = page.locator('.ev', { hasText: 'Fly Heathrow Airport' });
      await fl.locator('.ev-chip', { hasText: 'Delayed 45 min' }).waitFor();
      assert.equal(await fl.locator('.ev-meta').count(), 1, 'one key line');
      assert.equal(await fl.locator('.ev-go').count(), 0, 'directions hidden');
      assert.equal(await fl.locator('.live').count(), 0, 'live box hidden');
      await shot(page, '20-compact');
      await fl.getByRole('button', { name: 'Show more details' }).click();
      await fl.locator('.live').getByText('Terminal 5 · Gate B32').waitFor();
      await fl.locator('.ev-go').getByText('Directions to Heathrow Airport').waitFor();
      await page.reload();
      await page.locator('.ev', { hasText: 'Fly Heathrow Airport' }).locator('.live').waitFor(); // remembered
      await page.getByRole('button', { name: '⌄ Expand all' }).click();
      await page.locator('.ev', { hasText: 'Check in · Hotel Penn' }).locator('.ev-go').waitFor();
      // A tall tile (long notes) shows only a few lines of notes, and has Show less at the bottom too.
      await page.getByRole('button', { name: '⌃ Collapse all' }).click();
      await add('Parking');
      await page.getByLabel('Car park').fill('Gatwick - Meet and Greet');
      await page.getByLabel('Park from').fill('2026-12-01T04:30');
      await page.getByLabel('Collect by').fill('2026-12-05T14:30');
      await page.getByLabel('Notes').fill(Array.from({ length: 8 }, (_, i) => `Line ${i + 1}: call 01293 824221 option 1 when you are 10 minutes from the terminal and follow the signs.`).join('\n'));
      await save();
      await page.goto(`${BASE}#/today/2026-12-01`);
      const park = page.locator('.ev', { hasText: 'Park · Gatwick' });
      await park.getByRole('button', { name: 'Show more details' }).click();
      await park.locator('.ev-notes.clamp').waitFor();
      await park.getByText('Tap to see all notes').waitFor();
      const h = await park.locator('.ev-notes').evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(h < 120, `notes trimmed to a few lines (${h}px)`);
      await shot(page, '26-long-notes');
      await park.locator('.ev-less').click();
      await park.getByRole('button', { name: 'Show more details' }).waitFor();
      assert.equal(await park.locator('.ev-notes').count(), 0, 'collapsed');
    });

    await check('pull down on Today refreshes live checks', async () => {
      await page.goto(`${BASE}#/today/2026-12-01`);
      await page.locator('.ev', { hasText: 'Fly Heathrow Airport' }).waitFor();
      const before = calls.filter((c) => c.body.tools?.some((t) => t.name === 'report_flight_status')).length;
      await page.evaluate(async () => {
        const t = (y) => new Touch({ identifier: 1, target: document.body, clientX: 150, clientY: y });
        document.body.dispatchEvent(new TouchEvent('touchstart', { touches: [t(120)], bubbles: true }));
        for (const y of [150, 180, 210, 240]) document.body.dispatchEvent(new TouchEvent('touchmove', { touches: [t(y)], bubbles: true }));
        document.body.dispatchEvent(new TouchEvent('touchend', { touches: [], bubbles: true }));
      });
      await page.getByText(/Updated · 1 live check refreshed/).waitFor();
      const after = calls.filter((c) => c.body.tools?.some((t) => t.name === 'report_flight_status')).length;
      assert.equal(after, before + 1, 'flight status was re-checked');
      // The ↻ Refresh link does the same.
      await page.getByRole('button', { name: '↻ Refresh' }).click();
      await page.getByText(/Updated · 1 live check refreshed/).waitFor();
    });

    await check('packing list: people, items for each/shared, tick, hide packed, templates, AI suggestions', async () => {
      // Lists re-render after each change: wait for the expected count rather than reading it once.
      const countIs = async (locator, n, what) => {
        for (let i = 0; i < 50 && await locator.count() !== n; i++) await page.waitForTimeout(100);
        assert.equal(await locator.count(), n, what);
      };
      await page.goto(`${BASE}#/plan`);
      await page.locator('a.pack-card[href="#/packing"]').click();
      await page.getByRole('heading', { name: '🎒 Packing' }).waitFor();
      for (const name of ['Alex', 'Mia']) {
        if (await page.locator('#pk-person-form').isHidden()) await page.getByRole('button', { name: '＋ Add person' }).click();
        await page.getByLabel('Person\'s name').fill(name);
        await page.getByLabel('Person\'s name').press('Enter');
        await page.locator('.pk-people').getByRole('button', { name: new RegExp(`^${name}`) }).waitFor();
      }
      // One item for each person.
      await page.getByLabel('What to take').fill('Ski jacket');
      assert.equal(await page.getByLabel('For').inputValue(), 'each');
      await page.getByLabel('Category').selectOption('clothes');
      await page.getByRole('button', { name: 'Add', exact: true }).last().click();
      await page.getByText('Added for 2 people').waitFor();
      await countIs(page.locator('.pk', { hasText: 'Ski jacket' }), 2);
      // A shared item with a quantity.
      await page.getByLabel('What to take').fill('Sun cream');
      await page.getByLabel('How many').fill('2');
      await page.getByLabel('For').selectOption('shared');
      await page.getByLabel('Category').selectOption('toiletries');
      await page.getByLabel('What to take').press('Enter');
      await page.locator('.pk-section', { hasText: 'Shared' }).getByText('Sun cream').waitFor();
      // Tick Alex's jacket.
      const alex = page.locator('.pk-section', { hasText: '🙂 Alex' });
      await alex.locator('.pk', { hasText: 'Ski jacket' }).getByRole('checkbox').check();
      await alex.getByText('1/1').waitFor();
      await page.getByText('1 of 3 packed').waitFor();
      // Hide packed.
      await page.getByLabel('Hide packed').check();
      await alex.getByText('All packed ✓').waitFor();
      await page.getByLabel('Hide packed').uncheck();
      // Ready-made ski list for everyone (minus duplicates).
      page.once('dialog', (d) => { assert.match(d.message(), /Ski trip/); d.accept(); });
      await page.locator('#pk-template').selectOption('ski');
      await page.getByText(/items added/).waitFor();
      await page.locator('.pk', { hasText: 'Goggles' }).first().waitFor();
      await countIs(page.locator('.pk', { hasText: 'Ski jacket' }), 2, 'no duplicate jackets');
      // AI suggestions: review and add.
      await page.getByRole('button', { name: '✨ Suggest a list' }).click();
      await page.getByRole('heading', { name: /Suggested: 4 items/ }).waitFor();
      const sreq = calls.at(-1).body;
      assert.ok(sreq.tools.some((t) => t.name === 'report_packing_list'));
      assert.match(JSON.stringify(sreq.messages), /People: Alex, Mia/);
      assert.match(JSON.stringify(sreq.messages), /Dates: Tue 1 Dec 2026 to Sun 6 Dec 2026/, 'trip dates are sent');
      assert.match(JSON.stringify(sreq.messages), /Day by day/);
      assert.match(JSON.stringify(sreq.messages), /Destinations to check the weather for: .*Hotel Pennsylvania/);
      await page.locator('.pk-basis', { hasText: 'New York, 1–6 Dec: 0–5°C' }).waitFor();
      await page.locator('#pk-suggest .pk', { hasText: 'US plug adapter' }).getByRole('checkbox').uncheck();
      await page.getByRole('button', { name: 'Add selected' }).click();
      await page.getByText('3 items added').waitFor();
      // The suggestions sheet is emptied just after it closes; then only the packing list is left.
      await page.locator('#pk-suggest').waitFor({ state: 'detached' });
      await page.locator('.pk-section', { hasText: '🙂 Mia' }).getByText('Kids ski gloves').waitFor();
      await countIs(page.locator('.pk', { hasText: 'US plug adapter' }), 0, 'the unticked suggestion is not added');
      await shot(page, '21-packing');
      // Filter to one person, then remove them.
      await page.locator('.pk-people').getByRole('button', { name: /^Mia/ }).click();
      await countIs(page.locator('.pk-section'), 1);
      page.once('dialog', (d) => d.accept());
      await page.getByRole('button', { name: 'Remove Mia and their list' }).click();
      await page.locator('.pk-people').getByRole('button', { name: /^Mia/ }).waitFor({ state: 'detached' });
      // Progress shows on the Plan card; persists after reload.
      await page.goto(`${BASE}#/plan`);
      await page.locator('a.pack-card[href="#/packing"]').getByText(/1 of \d+ packed/).waitFor();
    });

    await check('Today scrolls through every day; the sticky day strip follows, and tapping a day goes there', async () => {
      const size = page.viewportSize();
      await page.setViewportSize({ width: 300, height: size.height });
      const inView = async () => page.evaluate(() => {
        const strip = document.querySelector('.daystrip');
        const sel = strip.querySelector('a.sel').getBoundingClientRect();
        const box = strip.getBoundingClientRect();
        return sel.left >= box.left - 1 && sel.right <= box.right + 1;
      });
      const sel = () => page.locator('.daystrip a.sel').getAttribute('data-day');
      await page.goto(`${BASE}#/today/2026-12-01`);
      assert.ok(await page.evaluate(() => document.querySelector('.daystrip').scrollWidth > document.querySelector('.daystrip').clientWidth), 'strip overflows');
      // Scrolling down: the strip, the label and the address follow the day being read.
      for (const d of ['2026-12-03', '2026-12-05']) {
        await page.locator(`#day-${d}`).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - document.querySelector('.topbar').offsetHeight - document.querySelector('.today-head').offsetHeight));
        await page.waitForFunction((x) => document.querySelector('.daystrip a.sel')?.dataset.day === x, d);
        for (let i = 0; i < 30 && !(await inView()); i++) await page.waitForTimeout(100); // the strip glides along
        assert.ok(await inView(), `${d} visible in the strip`);
        assert.match(await page.locator('#day-label').textContent(), new RegExp(d === '2026-12-03' ? 'Thu 3 Dec' : 'Sat 5 Dec'));
        assert.equal(await page.evaluate(() => location.hash), `#/today/${d}`);
      }
      // The strip stays on screen while scrolling.
      const top = await page.locator('.daystrip').evaluate((el) => el.getBoundingClientRect().top);
      assert.ok(top >= 0 && top < 200, `strip sticks near the top (${top})`);
      // Tapping a day glides to it.
      await page.locator('.daystrip a[data-day="2026-12-02"]').click();
      await page.waitForFunction(() => {
        const h = document.querySelector('#day-2026-12-02').getBoundingClientRect().top;
        const line = document.querySelector('.topbar').offsetHeight + document.querySelector('.today-head').offsetHeight;
        return Math.abs(h - line) < 40;
      });
      assert.equal(await sel(), '2026-12-02');
      await shot(page, '27-scroll-today');
      await page.setViewportSize(size);
      // Back in the app after a while: Today goes to today, not the day last read.
      const visibility = (state) => page.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
      await page.goto(`${BASE}#/today/2026-12-04`);
      await page.waitForFunction(() => document.querySelector('.daystrip a.sel')?.dataset.day === '2026-12-04');
      await visibility('hidden');
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 5, 0));
      await visibility('visible');
      await page.waitForTimeout(300);
      assert.notEqual(await sel(), '2026-12-02', 'a short break: still where you were');
      assert.notEqual(await page.evaluate(() => location.hash), '#/today');
      await visibility('hidden');
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 40, 0));
      await visibility('visible');
      await page.waitForFunction(() => location.hash === '#/today' || location.hash === '#/today/2026-12-02');
      await page.waitForFunction(() => document.querySelector('.daystrip a.sel')?.dataset.day === '2026-12-02');
      await page.evaluate(() => { delete document.visibilityState; });
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 0, 0));
      await page.clock.resume();
    });

    await check('Plan: a checklist of what\'s booked and missing, with booking links using the trip basics', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.getByRole('heading', { name: 'Checklist' }).waitFor();
      const sec = (t) => page.locator('.plan-sec', { has: page.locator('.plan-sec-h', { hasText: t }) });
      const isOpen = (t) => sec(t).evaluate((d) => d.open);
      const openRow = async (t) => { if (!(await isOpen(t))) await sec(t).locator('summary').click(); };
      // One tidy list: rows needing something open by themselves; the rest are folded.
      await sec('Getting there & back').locator('.plan-ok').waitFor();
      await openRow('Getting there & back');
      await sec('Getting there & back').getByRole('button', { name: /BA 117/ }).waitFor();
      // Nights after the hotel have no booking: say so, with links for those dates.
      const stay = sec('Where you\'re staying');
      await stay.locator('.plan-warn', { hasText: /of \d+ nights/ }).waitFor();
      assert.equal(await isOpen('Where you\'re staying'), true, 'a row that needs something is open');
      assert.equal(await isOpen('Eating out'), false, 'others are folded');
      const gapLink = await stay.locator('.plan-gap a', { hasText: 'Booking.com' }).first().getAttribute('href');
      assert.match(gapLink, /checkin=2026-12-04&checkout=2026-12-0[5-6]/);
      // Trip basics feed every link.
      await page.getByRole('button', { name: 'Edit' }).first().click();
      await page.locator('#plan-basics').getByLabel('Destination').fill('New York, USA');
      await page.locator('#plan-basics').getByLabel('Travellers').fill('3');
      await page.locator('#plan-basics').getByRole('button', { name: 'Save' }).click();
      await page.locator('.plan-basics', { hasText: 'New York, USA' }).waitFor();
      await page.locator('.plan-basics', { hasText: '3 travellers' }).waitFor();
      const gyg = await sec('Things to do').locator('a', { hasText: 'GetYourGuide' }).getAttribute('href');
      assert.match(gyg, /q=New%20York%2C%20USA/);
      assert.match(await stay.locator('.plan-gap a', { hasText: 'Booking.com' }).first().getAttribute('href'), /group_adults=3/);
      assert.equal(await sec('Things to do').locator('a', { hasText: 'GetYourGuide' }).getAttribute('target'), '_blank');
      // Add straight from a section; the day-by-day overview is still there.
      await openRow('Eating out');
      await sec('Eating out').getByRole('button', { name: '＋ Add restaurant' }).click();
      await page.locator('#item-form').waitFor();
      await page.locator('#sheet').getByRole('button', { name: 'Cancel' }).click();
      await page.locator('.plan-to-today').getByRole('link', { name: 'Today' }).waitFor();
      // Rows stay as you left them.
      await sec('Where you\'re staying').locator('summary').click();
      await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('tp:planopen:') && /"stay":false/.test(localStorage.getItem(k))));
      await page.reload();
      await sec('Eating out').waitFor();
      assert.equal(await isOpen('Eating out'), true, 'still open after a reload');
      assert.equal(await isOpen('Where you\'re staying'), false, 'still closed after a reload');
      // The lists sit in a 2 × 2 grid.
      const tiles = await page.locator('.plan-lists > a').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
      assert.equal(tiles.length, 4);
      assert.equal(tiles[0], tiles[1], 'two tiles a row');
      assert.equal(tiles[2], tiles[3], 'two tiles a row');
      await shot(page, '28-plan');
    });

    await check('Plan with AI: a planning chat on the Plan tab, separate from the trip chat', async () => {
      await page.goto(`${BASE}#/plan`);
      const card = page.locator('.plan-ai');
      await card.getByRole('heading', { name: '✨ Plan with AI' }).waitFor();
      const tripChatBefore = await page.evaluate(() => (JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => k.startsWith('tp:chat:'))) || '[]')).length);
      await card.getByRole('button', { name: 'Suggest a day-by-day plan for the trip' }).click();
      await page.getByRole('heading', { name: '✨ Plan with AI' }).last().waitFor();
      const place = page.locator('#chat-log .place-card:not(.todo-card-chat)', { hasText: 'Top of the Rock' });
      await place.waitFor();
      const req = calls.filter((c) => c.body.stream).at(-1).body;
      assert.match(JSON.stringify(req.system), /travel planner chatting/);
      assert.ok(req.tools.some((t) => t.name === 'report_replies'), 'planning chat offers quick replies');
      assert.match(JSON.stringify(req.system), /## Planning status[\s\S]*Destination: New York, USA[\s\S]*Travellers: 3/, 'knows what is still to plan');
      assert.ok(req.tools.some((t) => t.name === 'report_todos') && req.tools.some((t) => t.name === 'report_places'));
      assert.match(await place.getByRole('link', { name: 'Find tickets ↗' }).getAttribute('href'), /getyourguide\.com\/s\/\?q=Top%20of%20the%20Rock%20New%20York/);
      const todo = page.locator('#chat-log .todo-card-chat', { hasText: 'Book Top of the Rock sunset tickets' });
      await todo.getByRole('button', { name: /Add to to-do/ }).click();
      await todo.getByText('✓ On the to-do list').waitFor();
      await shot(page, '29-plan-ai');
      // Quick replies under the latest answer: tap one to carry on the conversation.
      const replies = page.locator('#chat-log .quick-replies');
      await replies.getByRole('button', { name: 'Kids are 8 and 11' }).click();
      await page.locator('#chat-log .msg.me', { hasText: 'Kids are 8 and 11' }).waitFor();
      await page.locator('#chat-send:not([disabled])').waitFor();
      assert.equal(await page.locator('#chat-log .quick-replies').count(), 1, 'only under the latest answer');
      const follow = calls.filter((c) => c.body.stream).at(-1).body;
      assert.equal(follow.messages.at(-1).content, 'Kids are 8 and 11');
      assert.equal(follow.messages.length, 3, 'earlier turns sent too');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      // The trip chat (💬) keeps its own conversation.
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      await page.getByRole('heading', { name: '💬 Ask about this trip' }).waitFor();
      assert.equal(await page.locator('#chat-log .msg').count(), tripChatBefore);
      assert.equal(await page.locator('#chat-log', { hasText: 'Here is a plan' }).count(), 0);
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      await page.locator('.plan-ai').getByRole('button', { name: 'Continue planning (2 questions)' }).waitFor();
    });

    await check('safety & documents: emergency numbers, travel advice, insurance with a document, contacts', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.locator('a.safety-link').click();
      await page.getByRole('heading', { name: '🛟 Safety & documents' }).waitFor();
      // Emergency number for the trip's country (from the hotel address).
      const sos = page.locator('#sos');
      await sos.getByRole('heading', { name: /United States/ }).waitFor();
      assert.equal(await sos.locator('a.sos-call').getAttribute('href'), 'tel:911');
      // Phones on bookings are listed too.
      // Travel advice (AI summary of the official advice).
      await page.getByRole('button', { name: '🧭 Check current travel advice' }).click();
      await page.getByText('Take extra care').waitFor();
      await page.getByText('You need an ESTA before you travel.').waitFor();
      const req = calls.filter((c) => c.body.tools?.some((t) => t.name === 'report_travel_safety')).at(-1).body;
      assert.match(JSON.stringify(req.messages), /New York/);
      assert.match(JSON.stringify(req.messages), /FCDO|Foreign Office|State Department|official/);
      assert.equal(await page.locator('#safety-advice a[href="https://www.gov.uk/foreign-travel-advice/usa"]').count() >= 1, true);
      // The advice tile folds away to its level, and stays folded.
      const advice = page.locator('#safety-advice');
      await advice.locator('summary .safety-badge', { hasText: 'Take extra care' }).waitFor();
      await advice.locator('summary').click();
      await page.getByText('You need an ESTA before you travel.').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => localStorage.getItem('tp:adviceOpen') === '0');
      await page.reload();
      await advice.locator('summary .safety-badge').waitFor();
      assert.equal(await advice.evaluate((d) => d.open), false, 'still folded after a reload');
      await advice.locator('summary').click();
      await page.getByText('You need an ESTA before you travel.').waitFor();
      // Travel insurance with a policy number, a phone and an attached PDF.
      await page.getByRole('button', { name: '＋ Travel insurance' }).click();
      await page.getByLabel('Name').fill('Allianz Travel');
      await page.getByLabel('Policy number').fill('POL-778899');
      await page.getByLabel('24-hour emergency line').fill('+44 (0)20 7946 0000');
      // "Take photo" comes first and opens the camera on a phone.
      const cam = page.locator('#ess-docs-box input[data-camera]');
      assert.equal(await cam.getAttribute('capture'), 'environment');
      assert.equal(await cam.getAttribute('accept'), 'image/*');
      await page.locator('#ess-docs-box').getByText('Attach the policy document, or take a photo of the certificate.').waitFor();
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      await cam.setInputFiles({ name: 'image.jpg', mimeType: 'image/png', buffer: png });
      await page.locator('#ess-docs-box').getByText('Allianz Travel 2026-12-02.jpg').waitFor();
      await page.locator('#ess-docs-box input[type=file]:not([data-camera])').setInputFiles({ name: 'policy.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 policy') });
      await page.locator('#ess-docs-box').getByText('policy.pdf').waitFor();
      await page.locator('#ess-form').getByRole('button', { name: 'Save' }).click();
      await page.locator('#sheet').waitFor({ state: 'hidden' });
      const ins = page.locator('#ess-docs .ess', { hasText: 'Allianz Travel' });
      await ins.getByText('POL-778899').waitFor();
      assert.equal(await ins.getByRole('link', { name: /7946/ }).getAttribute('href'), 'tel:+442079460000');
      await ins.getByText('📎 2 attached').waitFor();
      await ins.locator('.ess-thumb img').waitFor();
      assert.equal(await page.getByRole('button', { name: '＋ Travel insurance' }).count(), 0, 'offered only until there is one');
      // A contact.
      await page.getByRole('button', { name: '＋ Add contact' }).click();
      await page.getByLabel('Name').fill('Grandma');
      await page.getByLabel('Phone', { exact: true }).fill('01234 567890');
      await page.locator('#ess-form').getByRole('button', { name: 'Save' }).click();
      await page.locator('#ess-contacts .ess', { hasText: 'Grandma' }).getByRole('link', { name: /01234/ }).waitFor();
      await shot(page, '32-safety');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, '33-safety-top');
      // Choosing another country changes the numbers; back to automatic.
      await page.locator('#sos-country').selectOption('FR');
      await page.locator('#sos a.sos-call[href="tel:112"]').waitFor();
      await page.locator('#sos li', { hasText: 'Ambulance (SAMU)' }).waitFor();
      await page.locator('#sos-country').selectOption('');
      await page.locator('#sos a.sos-call[href="tel:911"]').waitFor();
      // Edit, then delete the contact.
      await page.locator('#ess-contacts .ess', { hasText: 'Grandma' }).getByRole('button', { name: /Edit|Open/ }).click();
      page.once('dialog', (d) => d.accept());
      await page.locator('#ess-form').getByRole('button', { name: 'Delete' }).click();
      await page.locator('#ess-contacts .ess', { hasText: 'Grandma' }).waitFor({ state: 'detached' });
      // Today shows the emergency number during the trip; the plan card sums it up.
      await page.goto(`${BASE}#/today`);
      await page.locator('#day-2026-12-02 .sos-line a[href="tel:911"]').waitFor();
      await page.goto(`${BASE}#/plan`);
      await page.locator('a.safety-link', { hasText: 'Emergency 911 · 1 document' }).waitFor();
      // Kept after a reload, and the insurance document is listed in Settings.
      await page.reload();
      await page.goto(`${BASE}#/trip`);
      await page.locator('#all-docs h3', { hasText: 'Allianz Travel' }).waitFor();
      await page.locator('#all-docs').getByText('Allianz Travel 2026-12-02.jpg').waitFor();
    });

    await check('offline: the AI chat says so plainly and takes no questions', async () => {
      await page.goto(`${BASE}#/plan`);
      await page.context().setOffline(true);
      await page.locator('.plan-ai .chat-offline', { hasText: 'You\'re offline' }).waitFor();
      await page.getByRole('button', { name: 'Ask about this trip' }).click();
      const banner = page.locator('#chat-offline');
      await banner.waitFor();
      assert.match(await banner.textContent(), /You're offline/);
      assert.ok(await page.locator('#chat-q').isDisabled(), 'question box is disabled');
      assert.ok(await page.locator('#chat-send').isDisabled(), 'send is disabled');
      await shot(page, '30-chat-offline');
      await page.context().setOffline(false);
      await banner.waitFor({ state: 'hidden' });
      assert.ok(await page.locator('#chat-q').isEnabled(), 'question box is back');
      await page.locator('#sheet').getByRole('button', { name: 'Close' }).click();
      await page.locator('.plan-ai .chat-offline').waitFor({ state: 'detached' });
    });

    await check('new trip asks who is going; names become packing people and to-do owners', async () => {
      await page.goto(`${BASE}#/trips`);
      await page.getByLabel('Trip name').fill('Ski week');
      await page.getByLabel('First day').fill('2026-12-19');
      await page.getByLabel('Last day').fill('2026-12-26');
      await page.getByLabel('How many people').selectOption('3');
      assert.equal(await page.locator('#nt-names input').count(), 3);
      await page.getByLabel('Person 1\'s name').fill('Alex');
      await page.getByLabel('Person 2\'s name').fill('Sam');
      await page.getByLabel('Person 3\'s name').fill('Ella');
      await shot(page, '31-new-trip-people');
      await page.getByRole('button', { name: 'Create trip' }).click();
      await page.locator('#day-2026-12-19').waitFor();
      // A live countdown to the trip (2 Dec 09:00 → 19 Dec 00:00, no bookings yet).
      const cd = page.locator('.countdown');
      await cd.getByText('Ski week starts in').waitFor();
      assert.equal(await cd.locator('[data-u=d]').textContent(), '16');
      assert.equal(await cd.locator('[data-l=d]').textContent(), 'days');
      assert.equal(await cd.locator('[data-u=h]').textContent(), '15');
      assert.match(await cd.locator('[data-u=s]').textContent(), /^\d\d$/);
      await shot(page, '34-countdown');
      await page.goto(`${BASE}#/packing`);
      for (const n of ['Alex', 'Sam', 'Ella']) await page.locator('.pk-people').getByRole('button', { name: new RegExp(`^${n}`) }).waitFor();
      await page.goto(`${BASE}#/todo`);
      await page.getByRole('heading', { name: '✅ To do' }).waitFor();
      const who = await page.evaluate(() => [...document.querySelectorAll('#todo-people option')].map((o) => o.value));
      assert.deepEqual(who.sort(), ['Alex', 'Ella', 'Sam'], 'names offered as to-do owners');
    });

    await check('weather on a ski trip: new snow and snow depth at the resort', async () => {
      // A few days before: the Ski week is inside the 16-day forecast.
      await page.clock.setFixedTime(new Date(2026, 11, 17, 9, 0, 0));
      await page.goto(`${BASE}#/today`);
      await add('Lodging');
      await page.getByLabel('Hotel / apartment name').fill('Le Ridge');
      await pickPlace('Address', 'Le Ridge Les Arcs');
      await page.getByLabel('Check-in').fill('2026-12-19T16:00');
      await page.getByLabel('Check-out').fill('2026-12-26T10:00');
      await save();
      // The trip's destination names the place.
      await page.goto(`${BASE}#/plan`);
      await page.getByRole('button', { name: 'Edit' }).first().click();
      await page.locator('#plan-basics').getByLabel('Destination').fill('Les Arcs');
      await page.locator('#plan-basics').getByRole('button', { name: 'Save' }).click();
      await page.locator('.plan-basics', { hasText: 'Les Arcs' }).waitFor();
      await page.goto(`${BASE}#/today/2026-12-20`);
      const day = page.locator('#day-2026-12-20 .wx');
      await day.locator('.wx-snow').waitFor();
      assert.deepEqual(await day.locator('.wx-main span').allTextContents(), ['📍 Les Arcs', '🌨️ Snow', '-3° / -9°']);
      assert.deepEqual(await day.locator('.wx-snow span').allTextContents(), ['❄️ 12 cm new snow', '⛰️ Top 2.2 m', '🏘️ Valley 20 cm']);
      await page.locator('#day-2026-12-26 .wx-snow', { hasText: '⛰️ Top 2.8 m' }).waitFor();
      await page.locator('.wx-note', { hasText: 'top is the highest ground within 5 km of Les Arcs (3,226 m), valley the lowest (810 m)' }).waitFor();
      const elev = wxCalls.filter((c) => c.includes('/elevation?latitude=45.'));
      assert.equal(elev.length, 1, 'top and valley looked up once');
      assert.equal(new URLSearchParams(elev[0].split('?')[1]).get('latitude').split(',').length, 100);
      const q = new URLSearchParams(wxCalls.at(-1).split('?')[1]);
      assert.equal(q.get('hourly'), 'snow_depth');
      assert.equal(q.get('latitude').split(',').length, 3, 'stay, top and valley');
      assert.equal(q.get('start_date'), '2026-12-19');
      await shot(page, '35-ski-weather');
      await page.clock.setFixedTime(new Date(2026, 11, 2, 9, 0, 0));
      await page.clock.resume();
    });

    await check('app lock: Face ID (passkey) to open the app, re-lock after leaving, turn off', async () => {
      // A virtual Face ID: a built-in authenticator that verifies the user.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('WebAuthn.enable');
      const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
        protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      await page.goto(`${BASE}#/trip`);
      const card = page.locator('#lock-card');
      await card.getByRole('button', { name: /Turn on .* lock/ }).waitFor();
      await card.getByLabel('Lock').selectOption('0');
      await card.getByRole('button', { name: /Turn on .* lock/ }).click();
      await card.getByText(/✅ On for this phone/).waitFor();
      const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
      assert.equal(credentials.length, 1, 'a passkey was made on this device');
      // Opening the app: locked, nothing of the trip visible; Face ID opens it.
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
      await page.reload();
      const lockScreen = page.locator('#lock');
      await lockScreen.getByRole('heading', { name: 'Trip Planner is locked' }).waitFor();
      assert.equal(await page.locator('main').evaluate((m) => getComputedStyle(m).visibility), 'hidden', 'trip hidden behind the lock');
      await shot(page, '35-locked');
      // A failed check keeps it locked.
      await lockScreen.getByRole('button', { name: /Unlock with/ }).click();
      await lockScreen.getByText('Not unlocked. Tap to try again.').waitFor();
      assert.ok(await lockScreen.evaluate((d) => d.open));
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
      await lockScreen.getByRole('button', { name: /Unlock with/ }).click();
      await lockScreen.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('main').evaluate((m) => getComputedStyle(m).visibility), 'visible');
      // Leaving the app ("straight away") locks it again.
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
      await page.evaluate(() => {
        let state = 'hidden';
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
        document.dispatchEvent(new Event('visibilitychange'));
        state = 'visible';
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await lockScreen.getByRole('heading', { name: 'Trip Planner is locked' }).waitFor();
      await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true });
      await lockScreen.getByRole('button', { name: /Unlock with/ }).click();
      await lockScreen.waitFor({ state: 'hidden' });
      await page.evaluate(() => { delete document.visibilityState; });
      // Turning it off needs Face ID too.
      await page.goto(`${BASE}#/trip`);
      await card.getByRole('button', { name: 'Turn off' }).click();
      await card.getByRole('button', { name: /Turn on .* lock/ }).waitFor();
      await page.reload();
      await page.locator('#day-label, h1').first().waitFor();
      assert.equal(await lockScreen.evaluate((d) => d.open), false, 'no lock once turned off');
      await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    });

    await check('layout fits a phone screen (no sideways scroll)', async () => {
      for (const h of ['#/today', '#/plan', '#/safety', '#/trip', '#/trips']) {
        await page.goto(BASE + h);
        await page.waitForTimeout(150);
        const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(w <= 0, `${h} overflows by ${w}px`);
      }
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
