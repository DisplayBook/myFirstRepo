import { test } from 'node:test';
import assert from 'node:assert/strict';
import { townOf, tripDestination, travellers, stayCoverage, travelCoverage, isSkiTrip, bookingLinks } from '../../travel-planner/js/plan.js';

const LGW = { name: 'London Gatwick (LGW)', lat: 51.15, lon: -0.19 };
const LYS = { name: 'Lyon Saint-Exupéry (LYS)', lat: 45.73, lon: 5.08 };
const ridge = { id: 'h', type: 'hotel', title: 'LE RIDGE', place: { name: 'Résidence Le Ridge - Les Arcs - Location Vacances', lat: 45.57, lon: 6.83 }, start: '2026-12-19T16:00', end: '2026-12-24T10:00' };
const out = { id: 'f1', type: 'flight', number: 'BA 2582', from: LGW, to: LYS, start: '2026-12-19T07:20', end: '2026-12-19T10:25' };
const back = { id: 'f2', type: 'flight', number: 'BA 2583', from: LYS, to: LGW, start: '2026-12-26T11:15', end: '2026-12-26T12:20' };
const meta = { name: 'Family ski Dec 2026', start: '2026-12-19', end: '2026-12-26' };

test('plan: destination, travellers, ski trips', () => {
  assert.equal(townOf('Hotel Pennsylvania, 401 7th Ave, New York, NY 10001, USA'), 'New York');
  assert.equal(townOf('X, 1 Rue Y, 73700 Bourg-Saint-Maurice, France'), 'Bourg-Saint-Maurice, France');
  assert.equal(townOf('Résidence Le Ridge - Les Arcs - Location Vacances'), 'Les Arcs');
  assert.equal(tripDestination(meta, [out, ridge]), 'Les Arcs', 'town of the longest stay');
  assert.equal(tripDestination({ ...meta, destination: ' Les Arcs, France ' }, [ridge]), 'Les Arcs, France', 'set on the trip wins');
  assert.equal(tripDestination(meta, [out]), 'Lyon Saint-Exupéry', 'else the first arrival');
  assert.equal(travellers({}, [{ kind: 'person' }, { kind: 'person' }, { kind: 'person' }, { kind: 'item' }]), 3);
  assert.equal(travellers({ travellers: 4 }, []), 4);
  assert.equal(travellers({}, []), 2);
  assert.ok(isSkiTrip(meta, [], []));
  assert.ok(!isSkiTrip({ name: 'New York' }, [ridge], [{ name: 'Passport' }]));
});

test('plan: nights without a booking, and a missing way back', () => {
  const sc = stayCoverage(meta, [out, ridge, back]);
  assert.deepEqual(sc, { nights: 7, covered: 5, gaps: [{ from: '2026-12-24', to: '2026-12-26', nights: 2 }] });
  assert.deepEqual(stayCoverage({}, []), { nights: 0, covered: 0, gaps: [] });
  let tv = travelCoverage(meta, [out, ridge]);
  assert.equal(tv.out, out);
  assert.equal(tv.back, null);
  assert.ok(tv.needBack);
  tv = travelCoverage(meta, [out, ridge, back]);
  assert.equal(tv.back, back);
  assert.ok(!tv.needBack && !tv.needOut);
  assert.ok(travelCoverage(meta, [ridge]).needOut);
});

test('plan: booking links carry the destination, dates and travellers', () => {
  const ctx = { dest: 'Les Arcs, France', start: '2026-12-19', end: '2026-12-26', people: 4 };
  const [booking, airbnb] = bookingLinks('stay', ctx);
  assert.equal(booking.url, 'https://www.booking.com/searchresults.html?ss=Les%20Arcs%2C%20France&checkin=2026-12-19&checkout=2026-12-26&group_adults=4&no_rooms=1');
  assert.equal(airbnb.url, 'https://www.airbnb.com/s/Les%20Arcs%2C%20France/homes?checkin=2026-12-19&checkout=2026-12-26&adults=4');
  const flights = bookingLinks('flight', { ...ctx, from: LYS, to: LGW, start: '2026-12-26', end: '' });
  assert.equal(flights[0].label, 'Google Flights');
  assert.equal(decodeURIComponent(flights[0].url.split('q=')[1]), 'Flights from LYS to LGW on 2026-12-26');
  assert.equal(flights[1].url, 'https://www.skyscanner.net/transport/flights/lys/lgw/261226/?adultsv2=4');
  assert.match(bookingLinks('activity', ctx)[0].url, /getyourguide\.com\/s\/\?q=Les%20Arcs%2C%20France&date_from=2026-12-19&date_to=2026-12-26/);
  assert.match(bookingLinks('car', ctx)[0].url, /kayak\.co\.uk\/cars\/Les%20Arcs%2C%20France\/2026-12-19\/2026-12-26$/);
  assert.equal(bookingLinks('ski', ctx).length, 3);
  assert.deepEqual(bookingLinks('stay', { ...ctx, dest: '' }), [], 'no destination: no search links');
  assert.ok(bookingLinks('insurance', ctx)[0].url.startsWith('https://'));
});

test('planning chat: conversational prompt and quick replies', async () => {
  const { PLAN_SYSTEM, repliesFrom } = await import('../../travel-planner/js/chat.js');
  const { REPLIES_TOOL } = await import('../../travel-planner/js/ai.js');
  assert.match(PLAN_SYSTEM, /Ask before you assume/);
  assert.match(PLAN_SYSTEM, /report_replies/);
  assert.equal(REPLIES_TOOL.name, 'report_replies');
  assert.deepEqual(repliesFrom([{ type: 'tool_use', name: 'report_replies', input: { replies: ['Relaxed pace', ' relaxed  pace ', '', 'Kids are 8 and 11', 'Show me restaurants', 'Make a day plan', 'One too many'] } }]),
    ['Relaxed pace', 'Kids are 8 and 11', 'Show me restaurants', 'Make a day plan']);
  assert.deepEqual(repliesFrom([{ type: 'text', text: 'hi' }]), []);
});
