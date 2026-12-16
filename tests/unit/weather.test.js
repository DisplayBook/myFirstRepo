import { test } from 'node:test';
import assert from 'node:assert/strict';

// A tiny localStorage for the cache.
const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };

const { wmo, weatherPlaces, forecastRequests, forecastUrl, parseForecast, weatherBits, snowBits, snowAmount, temp, cachedWeather, refreshWeather, STALE_MS, slopeGrid, slopeEnds, elevationUrl } = await import('../../travel-planner/js/weather.js');

const ridge = { id: 'h', type: 'hotel', title: 'LE RIDGE', place: { name: 'Le Ridge, Les Arcs', lat: 45.5712, lon: 6.8301 }, start: '2026-12-19T16:00', end: '2026-12-26T10:00' };
const flight = { id: 'f', type: 'flight', from: { name: 'LGW', lat: 51.15, lon: -0.19 }, to: { name: 'LYS', lat: 45.72, lon: 5.08 }, start: '2026-12-19T07:20' };
const days = ['2026-12-19', '2026-12-20', '2026-12-26'];

test('weather: codes', () => {
  assert.deepEqual(wmo(0), { icon: '☀️', label: 'Sunny' });
  assert.equal(wmo(73).label, 'Snow');
  assert.equal(wmo(86).label, 'Snow showers');
  assert.equal(wmo(63).icon, '🌧️');
  assert.equal(wmo(96).label, 'Thunderstorms');
});

test('weather: where each day is (night\'s stay, last night, main stay, arrival)', () => {
  const p = weatherPlaces([ridge, flight], days);
  assert.deepEqual(p['2026-12-19'], { lat: 45.57, lon: 6.83, name: 'Les Arcs' }, 'named by its town');
  assert.equal(weatherPlaces([ridge], days, 'Les Arcs, France')['2026-12-20'].name, 'Les Arcs, France', 'the main stay takes the trip\'s destination');
  assert.equal(p['2026-12-26'].lat, 45.57, 'last day: where you slept');
  assert.equal(weatherPlaces([flight], days)['2026-12-20'].lat, 45.72, 'no stay: where you arrive');
  assert.deepEqual(weatherPlaces([], days), {});
});

test('weather: requests cover only the forecast window, grouped by place', () => {
  const p = weatherPlaces([ridge], ['2026-12-19', '2026-12-20', '2026-12-21']);
  assert.deepEqual(forecastRequests(p, '2026-12-16').map((r) => [r.start, r.end]), [['2026-12-19', '2026-12-21']]);
  assert.deepEqual(forecastRequests(p, '2026-12-20').map((r) => [r.start, r.end]), [['2026-12-20', '2026-12-21']], 'not the past');
  assert.deepEqual(forecastRequests(p, '2026-12-01'), [], 'too far ahead (16 days)');
  const url = forecastUrl({ lat: 45.57, lon: 6.83, start: '2026-12-19', end: '2026-12-21' }, true);
  assert.match(url, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=45\.57&longitude=6\.83&timezone=auto&start_date=2026-12-19&end_date=2026-12-21&daily=/);
  assert.match(url, /hourly=snow_depth/);
  assert.doesNotMatch(forecastUrl({ lat: 1, lon: 2, start: 'a', end: 'b' }, false), /hourly/);
  const three = new URL(forecastUrl({ lat: 45.57, lon: 6.83, start: 'a', end: 'b' }, true, { top: { lat: 45.53, lon: 6.85 }, valley: { lat: 45.6, lon: 6.77 } }));
  assert.equal(three.searchParams.get('latitude'), '45.57,45.53,45.6', 'stay, top and valley in one request');
  assert.equal(three.searchParams.get('longitude'), '6.83,6.85,6.77');
});

test('weather: top and valley are the highest and lowest ground nearby', () => {
  const pts = slopeGrid(45.57, 6.83);
  assert.equal(pts.length, 100);
  const lats = pts.map((p) => p.lat);
  assert.ok(Math.abs(Math.max(...lats) - 45.57 - 5 / 111) < 0.001 && Math.abs(45.57 - Math.min(...lats) - 5 / 111) < 0.001, 'about 5 km each way');
  assert.match(elevationUrl(pts.slice(0, 2)), /^https:\/\/api\.open-meteo\.com\/v1\/elevation\?latitude=[\d.]+,[\d.]+&longitude=[\d.]+,[\d.]+$/);
  const el = pts.map((_, i) => 1500 + (i % 7) * 10);
  el[42] = 3226.4; el[7] = 812;
  assert.deepEqual(slopeEnds(pts, el), { top: { ...pts[42], elevation: 3226 }, valley: { ...pts[7], elevation: 812 } });
  assert.equal(slopeEnds(pts, pts.map(() => 20)), null, 'flat: no top or valley');
  assert.equal(slopeEnds(pts, []), null);
});

const json = {
  elevation: 1950,
  daily: { time: ['2026-12-19', '2026-12-20'], weather_code: [73, 0], temperature_2m_max: [-2.4, 1.6], temperature_2m_min: [-8.9, -6], precipitation_probability_max: [90, 0], snowfall_sum: [14.7, 0], wind_speed_10m_max: [45, 12] },
  hourly: { time: ['2026-12-19T00:00', '2026-12-19T12:00', '2026-12-20T00:00', '2026-12-20T13:00'], snow_depth: [0.95, 1.08, 1.1, 1.12] },
};

test('weather: parsing, and the day line for ski and summer trips', () => {
  const f = parseForecast(json);
  assert.equal(f.elevation, 1950);
  assert.deepEqual(f.days['2026-12-19'], { code: 73, tmax: -2.4, tmin: -8.9, rain: 90, snow: 14.7, depth: 108, wind: 45 });
  assert.equal(f.days['2026-12-20'].depth, 112, 'no midday value: the day\'s highest');
  assert.deepEqual(weatherBits(f.days['2026-12-19'], { ski: true }), ['🌨️ Snow', '-2° / -9°', '💨 45 km/h']);
  assert.deepEqual(snowBits(f.days['2026-12-19']), ['❄️ 15 cm new snow', '🏔️ 1.1 m deep'], 'no top/valley: depth where you stay');
  assert.deepEqual(snowBits({ ...f.days['2026-12-19'], top: 210, valley: 0 }), ['❄️ 15 cm new snow', '⛰️ Top 2.1 m', '🏘️ Valley no snow']);
  assert.deepEqual(snowBits({ ...f.days['2026-12-20'], top: 215, valley: 18 }), ['⛰️ Top 2.2 m', '🏘️ Valley 18 cm']);
  assert.deepEqual(snowBits({ ...f.days['2026-12-20'], top: 215, valley: 18 }, { imperial: true }), ['⛰️ Top 85 in', '🏘️ Valley 7 in']);
  assert.deepEqual(weatherBits({ code: 61, tmax: 24, tmin: 15, rain: 60, snow: 0, depth: null, wind: 10 }), ['🌧️ Rain', '24° / 15°', '💧 60%']);
  assert.deepEqual(weatherBits({ code: 0, tmax: 24, tmin: 15, rain: 0, snow: 0, depth: null, wind: 10 }, { imperial: true }), ['☀️ Sunny', '75° / 59°']);
  assert.equal(snowAmount(85), '85 cm');
  assert.equal(snowAmount(100), '1 m');
  assert.equal(snowAmount(25.4, true), '10 in');
  assert.equal(temp(null), '–');
  assert.deepEqual(weatherBits(null), []);
});

test('weather: fetches once, then serves the saved forecast until it is stale', async () => {
  mem.clear();
  const places = weatherPlaces([ridge], ['2026-12-19', '2026-12-20']);
  const urls = [];
  const deep = (m) => ({ ...json, hourly: { ...json.hourly, snow_depth: json.hourly.snow_depth.map(() => m) } });
  const fetchFn = async (u) => {
    urls.push(u);
    if (u.includes('/elevation')) {
      const n = new URL(u).searchParams.get('latitude').split(',').length;
      return { ok: true, json: async () => ({ elevation: Array.from({ length: n }, (_, i) => (i === 99 ? 3226 : i === 0 ? 810 : 1900)) }) };
    }
    return { ok: true, json: async () => (new URL(u).searchParams.get('latitude').includes(',') ? [json, deep(2.1), deep(0.05)] : json) };
  };
  assert.equal(await refreshWeather(places, { today: '2026-12-16', ski: true, now: 1000, fetchFn }), true);
  assert.equal(urls.length, 2, 'elevation lookup, then one forecast for stay, top and valley');
  assert.match(urls[0], /\/v1\/elevation\?/);
  assert.equal(new URL(urls[1]).searchParams.get('latitude').split(',').length, 3);
  const c = cachedWeather(places);
  assert.equal(c.days['2026-12-19'].depth, 108);
  assert.equal(c.days['2026-12-19'].top, 210);
  assert.equal(c.days['2026-12-19'].valley, 5);
  assert.equal(c.days['2026-12-19'].place, 'Les Arcs');
  assert.equal(c.place, 'Les Arcs');
  assert.deepEqual([c.ends.top.elevation, c.ends.valley.elevation], [3226, 810]);
  assert.equal(c.elevation, 1950);
  assert.equal(await refreshWeather(places, { today: '2026-12-16', ski: true, now: 2000, fetchFn }), false, 'fresh: no new request');
  assert.equal(urls.length, 2);
  assert.equal(await refreshWeather(places, { today: '2026-12-16', ski: true, now: 1000 + STALE_MS, fetchFn }), true, 'stale: fetched again');
  assert.equal(urls.length, 3, 'the top and valley are remembered');
  await assert.rejects(refreshWeather(places, { today: '2026-12-16', ski: true, now: 9e12, fetchFn: async () => ({ ok: false, status: 429 }) }), /unavailable \(429\)/);
  assert.equal(cachedWeather(places).days['2026-12-19'].snow, 14.7, 'a failed refresh keeps the saved forecast');
});
