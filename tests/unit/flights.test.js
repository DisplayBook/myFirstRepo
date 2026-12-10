import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from '../worker-loader.mjs';
import { flightFromSchedule } from '../../travel-planner/js/logic.js';

const ORIGIN = 'https://displaybook.github.io';
const TRIP = 'Trip0123456789abcdefABCD';
const kv = () => { const m = new Map(); return { async get(k) { return m.get(k) ?? null; }, async put(k, v) { m.set(k, String(v)); }, async delete(k) { m.delete(k); } }; };

// The shape AeroDataBox returns for /flights/number/{number}/{date}.
const ADB = [
  { number: 'IB 7311', codeshareStatus: 'IsCodeshared', status: 'Expected', airline: { name: 'Iberia' },
    departure: { airport: { iata: 'LGW', name: 'London Gatwick' }, scheduledTime: { utc: '2026-12-19 07:20Z', local: '2026-12-19 07:20+00:00' } },
    arrival: { airport: { iata: 'INN', name: 'Innsbruck' }, scheduledTime: { local: '2026-12-19 10:25+01:00' } } },
  { number: 'BA 2582', codeshareStatus: 'IsOperator', status: 'Expected', airline: { name: 'British Airways', iata: 'BA' }, aircraft: { model: 'Airbus A320' },
    departure: { airport: { icao: 'EGKK', iata: 'LGW', name: 'London Gatwick', municipalityName: 'London', countryCode: 'GB', timeZone: 'Europe/London', location: { lat: 51.1481, lon: -0.1903 } },
      scheduledTime: { utc: '2026-12-19 07:20Z', local: '2026-12-19 07:20+00:00' }, terminal: 'S', quality: ['Basic'] },
    arrival: { airport: { icao: 'LOWI', iata: 'INN', name: 'Innsbruck', municipalityName: 'Innsbruck', timeZone: 'Europe/Vienna', location: { lat: 47.2602, lon: 11.344 } },
      scheduledTime: { utc: '2026-12-19 09:25Z', local: '2026-12-19 10:25+01:00' } } },
];

function setup(adb) {
  const calls = [];
  const handle = makeHandler({
    verifyToken: async () => 'phone-1',
    fetch: async (url, init = {}) => {
      if (String(url).includes('firestore')) return Response.json({ name: 'trip' });
      if (/aerodatabox/.test(String(url))) { calls.push({ url: String(url), headers: init.headers }); return adb(); }
      throw new Error(`unexpected ${url}`);
    },
  });
  const look = (body, env) => handle(new Request('https://w.example/v1/flight', {
    method: 'POST', headers: { origin: ORIGIN, authorization: 'Bearer t', 'x-trip-id': TRIP, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env);
  return { calls, look };
}

test('flight: schedule by number and date from AeroDataBox, operating flight first', async () => {
  const { calls, look } = setup(() => Response.json(ADB));
  const res = await look({ number: 'ba 2582', date: '2026-12-19' }, { USAGE: kv(), AERODATABOX_API_KEY: 'adb-key' });
  assert.equal(res.status, 200);
  const { flights } = await res.json();
  assert.equal(calls[0].url, 'https://aerodatabox.p.rapidapi.com/flights/number/BA2582/2026-12-19?dateLocalRole=Departure&withAircraftImage=false&withLocation=false');
  assert.equal(calls[0].headers['x-rapidapi-key'], 'adb-key');
  assert.equal(calls[0].headers['x-rapidapi-host'], 'aerodatabox.p.rapidapi.com');
  assert.deepEqual(flights[0], {
    number: 'BA 2582', airline: 'British Airways', status: 'Expected', operator: true, aircraft: 'Airbus A320',
    from: { iata: 'LGW', icao: 'EGKK', name: 'London Gatwick', city: 'London', country: 'GB', tz: 'Europe/London', lat: 51.1481, lon: -0.1903, terminal: 'S', gate: '', scheduled: '2026-12-19T07:20', revised: '' },
    to: { iata: 'INN', icao: 'LOWI', name: 'Innsbruck', city: 'Innsbruck', country: '', tz: 'Europe/Vienna', lat: 47.2602, lon: 11.344, terminal: '', gate: '', scheduled: '2026-12-19T10:25', revised: '' },
  });
  assert.equal(flights[1].number, 'IB 7311', 'codeshare after the operating flight');
  // Direct gateway.
  const d = setup(() => Response.json(ADB));
  await d.look({ number: 'BA2582', date: '2026-12-19' }, { USAGE: kv(), AERODATABOX_API_KEY: 'k', AERODATABOX_GATEWAY: 'direct' });
  assert.match(d.calls[0].url, /^https:\/\/api\.aerodatabox\.com\/flights\/number\/BA2582\/2026-12-19\?/);
  assert.equal(d.calls[0].headers['x-api-key'], 'k');
});

test('flight: not found, not set up, bad input, limits, errors', async () => {
  const none = setup(() => new Response(null, { status: 204 }));
  assert.deepEqual(await (await none.look({ number: 'BA9999', date: '2026-12-19' }, { USAGE: kv(), AERODATABOX_API_KEY: 'k' })).json(), { flights: [] });
  assert.equal((await none.look({ number: 'BA1', date: '2026-12-19' }, { USAGE: kv() })).status, 501, 'no key on the server');
  assert.equal((await none.look({ number: 'hello', date: '2026-12-19' }, { USAGE: kv(), AERODATABOX_API_KEY: 'k' })).status, 400);
  assert.equal((await none.look({ number: 'BA1', date: '19/12/2026' }, { USAGE: kv(), AERODATABOX_API_KEY: 'k' })).status, 400);
  const env = { USAGE: kv(), AERODATABOX_API_KEY: 'k', FLIGHT_DAILY_LIMIT: '1' };
  await none.look({ number: 'BA1', date: '2026-12-19' }, env);
  assert.equal((await none.look({ number: 'BA1', date: '2026-12-19' }, env)).status, 429);
  const bad = setup(() => Response.json({ message: 'You are not subscribed to this API.' }, { status: 403 }));
  const res = await bad.look({ number: 'BA1', date: '2026-12-19' }, { USAGE: kv(), AERODATABOX_API_KEY: 'k' });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error.message, /not subscribed/);
});

test('flight: a schedule becomes the flight form, with airports on the map', () => {
  const f = { number: 'BA 2582', airline: 'British Airways', aircraft: 'Airbus A320',
    from: { iata: 'LGW', name: 'London Gatwick', city: 'London', lat: 51.1481, lon: -0.1903, terminal: 'S', scheduled: '2026-12-19T07:20' },
    to: { iata: 'INN', name: 'Innsbruck', city: 'Innsbruck', terminal: '', scheduled: '2026-12-19T10:25' } };
  assert.deepEqual(flightFromSchedule(f, 'ba2582'), {
    provider: 'British Airways', number: 'BA 2582',
    from: { name: 'London Gatwick (LGW)', lat: 51.1481, lon: -0.1903 },
    to: { name: 'Innsbruck (INN)', search: 'Innsbruck airport, Innsbruck' },
    start: '2026-12-19T07:20', end: '2026-12-19T10:25', terminal: 'S', notes: 'Aircraft: Airbus A320',
  });
  // Overnight: the arrival date comes from the schedule.
  const night = flightFromSchedule({ number: 'BA 117', from: { iata: 'LHR', scheduled: '2026-12-19T22:00' }, to: { iata: 'JFK', name: 'John F Kennedy', city: 'New York', scheduled: '2026-12-20T01:05' } });
  assert.equal(night.end, '2026-12-20T01:05');
  assert.equal(night.to.name, 'John F Kennedy (JFK), New York');
});
