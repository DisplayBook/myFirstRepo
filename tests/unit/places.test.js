import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from '../worker-loader.mjs';
import { googlePlace, placeToSave } from '../../travel-planner/js/geo.js';

const ORIGIN = 'https://displaybook.github.io';
const TRIP = 'Trip0123456789abcdefABCD';
const kv = () => { const m = new Map(); return { m, async get(k) { return m.get(k) ?? null; }, async put(k, v) { m.set(k, String(v)); }, async delete(k) { m.delete(k); } }; };

function setup(google) {
  const calls = [];
  const handle = makeHandler({
    verifyToken: async () => 'phone-1',
    fetch: async (url, init = {}) => {
      if (String(url).includes('firestore')) return Response.json({ name: 'trip' });
      if (String(url).startsWith('https://places.googleapis.com/')) { calls.push({ url: String(url), init, body: JSON.parse(init.body) }); return google(); }
      throw new Error(`unexpected ${url}`);
    },
  });
  const search = (body, env) => handle(new Request('https://w.example/v1/places', {
    method: 'POST', headers: { origin: ORIGIN, authorization: 'Bearer t', 'x-trip-id': TRIP, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  return { calls, search };
}

test('places: Google Text Search through the trip server', async () => {
  const { calls, search } = setup(() => Response.json({ places: [
    { id: 'ChIJ1', displayName: { text: 'Dishoom Covent Garden' }, formattedAddress: '12 Upper St Martin\'s Ln, London WC2H 9FB, UK', location: { latitude: 51.5124, longitude: -0.1269 } },
    { id: 'ChIJ2', displayName: { text: 'Broken' }, formattedAddress: 'Nowhere' },
  ] }));
  const env = { USAGE: kv(), GOOGLE_MAPS_API_KEY: 'gkey' };
  const res = await search({ q: '  dishoom  covent garden ', near: { lat: 51.5, lon: -0.12 }, lang: 'en-GB' }, env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  assert.deepEqual((await res.json()).places, [
    { name: 'Dishoom Covent Garden', address: '12 Upper St Martin\'s Ln, London WC2H 9FB, UK', lat: 51.5124, lon: -0.1269, gid: 'ChIJ1' },
  ], 'results without a location are dropped');
  const c = calls[0];
  assert.equal(c.url, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(c.init.headers['x-goog-api-key'], 'gkey');
  assert.equal(c.init.headers['x-goog-fieldmask'], 'places.id,places.displayName,places.formattedAddress,places.location');
  assert.deepEqual(c.body, { textQuery: 'dishoom covent garden', maxResultCount: 6, languageCode: 'en-GB',
    locationBias: { circle: { center: { latitude: 51.5, longitude: -0.12 }, radius: 50000 } } });
  // No Anthropic key needed; no bias without a valid point; nonsense language ignored.
  await search({ q: 'Eiffel Tower', near: { lat: 'x' }, lang: '<script>' }, env);
  assert.deepEqual(calls.at(-1).body, { textQuery: 'Eiffel Tower', maxResultCount: 6 });
});

test('places: not set up, limits and Google errors', async () => {
  const ok = setup(() => Response.json({ places: [] }));
  assert.equal((await ok.search({ q: 'x y' }, { USAGE: kv() })).status, 501, 'no Google key on the server');
  const env = { USAGE: kv(), GOOGLE_MAPS_API_KEY: 'k', PLACES_DAILY_LIMIT: '2' };
  assert.deepEqual(await (await ok.search({ q: 'a' }, env)).json(), { places: [] }, 'too short: no Google call');
  assert.equal(ok.calls.length, 0);
  await ok.search({ q: 'one' }, env);
  await ok.search({ q: 'two' }, env);
  const limited = await ok.search({ q: 'three' }, env);
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error.message, /place searches/);
  const denied = setup(() => Response.json({ error: { message: 'Places API (New) has not been used in project 123 before or it is disabled.' } }, { status: 403 }));
  const res = await denied.search({ q: 'Big Ben' }, { USAGE: kv(), GOOGLE_MAPS_API_KEY: 'k' });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error.message, /Places API \(New\) has not been used/);
});

test('places: Google results become places named "Name, address", keeping the place id', () => {
  const p = googlePlace({ name: 'Dishoom Covent Garden', address: '12 Upper St Martin\'s Ln, London', lat: 51.51241234, lon: -0.1269, gid: 'ChIJ1' });
  assert.deepEqual(p, { name: 'Dishoom Covent Garden, 12 Upper St Martin\'s Ln, London', lat: 51.512412, lon: -0.1269, gid: 'ChIJ1', title: 'Dishoom Covent Garden', sub: '12 Upper St Martin\'s Ln, London' });
  assert.equal(googlePlace({ name: '10 Downing St', address: '10 Downing St, London SW1A 2AA, UK', lat: 1, lon: 2 }).name, '10 Downing St, London SW1A 2AA, UK');
  assert.deepEqual(placeToSave(p), { name: p.name, lat: 51.512412, lon: -0.1269, gid: 'ChIJ1' });
  assert.deepEqual(placeToSave({ name: 'Somewhere', lat: 1, lon: 2 }), { name: 'Somewhere', lat: 1, lon: 2 });
});
