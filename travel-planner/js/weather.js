// Weather for each trip day from Open-Meteo (free, no key; forecasts up to 16
// days ahead). Ski trips also get new snowfall and the modelled snow depth at
// the top and in the valley (the highest and lowest ground near where you
// stay). Pure helpers here; fetching and caching take a fetch
// function so they can be tested. Data: Open-Meteo.com (CC BY 4.0).

import { addDays, hotelForNight, datePart, hasCoords } from './logic.js';
import { townOf } from './plan.js';

export const FORECAST_DAYS = 16;
export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
export const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
/** How far around the stay to look for the top and the valley (km). */
export const SLOPES_KM = 5;

/** WMO weather codes → icon and words. */
export function wmo(code) {
  const c = Number(code);
  if (c === 0) return { icon: '☀️', label: 'Sunny' };
  if (c === 1) return { icon: '🌤️', label: 'Mostly sunny' };
  if (c === 2) return { icon: '⛅', label: 'Partly cloudy' };
  if (c === 3) return { icon: '☁️', label: 'Cloudy' };
  if (c === 45 || c === 48) return { icon: '🌫️', label: 'Fog' };
  if (c >= 51 && c <= 57) return { icon: '🌦️', label: 'Drizzle' };
  if (c >= 61 && c <= 67) return { icon: '🌧️', label: c >= 66 ? 'Freezing rain' : 'Rain' };
  if (c >= 71 && c <= 77) return { icon: '🌨️', label: c >= 75 ? 'Heavy snow' : 'Snow' };
  if (c >= 80 && c <= 82) return { icon: '🌦️', label: 'Showers' };
  if (c === 85 || c === 86) return { icon: '🌨️', label: 'Snow showers' };
  if (c >= 95) return { icon: '⛈️', label: 'Thunderstorms' };
  return { icon: '🌡️', label: '' };
}

/** The longest stay with a location, for days without one of their own. */
function mainStay(items) {
  const n = (h) => (h.start && h.end ? new Date(datePart(h.end)) - new Date(datePart(h.start)) : 0);
  return items.filter((i) => i.type === 'hotel' && hasCoords(i.place)).sort((a, b) => n(b) - n(a))[0] || null;
}

/**
 * Where to get each day's weather: where you sleep that night, else the night
 * before (the last day), else the main stay, else where you first arrive.
 * `destination` (the trip's) names the main stay; other places are named by
 * their town. Returns { [day]: { lat, lon, name } }.
 */
export function weatherPlaces(items, days, destination = '') {
  const main = mainStay(items);
  const arrival = items.filter((i) => i.to && hasCoords(i.to) && i.start).sort((a, b) => a.start.localeCompare(b.start))[0];
  const fallback = main?.place || arrival?.to || null;
  const nameOf = (p) => (p === main?.place && destination ? destination : townOf(p.name) || p.name || '');
  const out = {};
  for (const d of days) {
    const h = hotelForNight(items, d) || hotelForNight(items, addDays(d, -1));
    const p = h && hasCoords(h.place) ? h.place : fallback;
    if (p) out[d] = { lat: Math.round(p.lat * 100) / 100, lon: Math.round(p.lon * 100) / 100, name: nameOf(p) };
  }
  return out;
}

/** Group days by place, limited to what the forecast covers (today … +15 days). */
export function forecastRequests(places, today) {
  const last = addDays(today, FORECAST_DAYS - 1);
  const groups = new Map();
  for (const [d, p] of Object.entries(places)) {
    if (d < today || d > last) continue;
    const key = `${p.lat},${p.lon}`;
    const g = groups.get(key) || { key, lat: p.lat, lon: p.lon, name: p.name, start: d, end: d };
    if (d < g.start) g.start = d;
    if (d > g.end) g.end = d;
    groups.set(key, g);
  }
  return [...groups.values()];
}

/**
 * A grid of points (10 × 10, up to SLOPES_KM away) around a place, for the
 * elevation lookup: the highest is taken as the top, the lowest as the valley.
 */
export function slopeGrid(lat, lon, km = SLOPES_KM) {
  const n = 10;
  const dLat = km / 111;
  const dLon = km / (111 * Math.cos(lat * Math.PI / 180));
  const pts = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      pts.push({ lat: +(lat - dLat + (2 * dLat * i) / (n - 1)).toFixed(4), lon: +(lon - dLon + (2 * dLon * j) / (n - 1)).toFixed(4) });
    }
  }
  return pts;
}
export const elevationUrl = (pts) => `${ELEVATION_URL}?latitude=${pts.map((p) => p.lat).join(',')}&longitude=${pts.map((p) => p.lon).join(',')}`;

/** Highest and lowest of the grid: { top, valley } ({ lat, lon, elevation }), or null if it isn't hilly (under 300 m apart). */
export function slopeEnds(pts, elevations) {
  let top = null;
  let valley = null;
  pts.forEach((p, i) => {
    const e = num(elevations?.[i]);
    if (e === null) return;
    if (!top || e > top.elevation) top = { ...p, elevation: Math.round(e) };
    if (!valley || e < valley.elevation) valley = { ...p, elevation: Math.round(e) };
  });
  return top && top.elevation - valley.elevation >= 300 ? { top, valley } : null;
}

/** Forecast URL for a place; with `ends`, the top and valley are asked for too (one request, three places). */
export function forecastUrl({ lat, lon, start, end }, ski, ends = null) {
  const pts = [{ lat, lon }, ...(ends ? [ends.top, ends.valley] : [])];
  const q = new URLSearchParams({
    latitude: pts.map((p) => p.lat).join(','), longitude: pts.map((p) => p.lon).join(','), timezone: 'auto', start_date: start, end_date: end,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,snowfall_sum,wind_speed_10m_max',
  });
  if (ski) q.set('hourly', 'snow_depth');
  return `${WEATHER_URL}?${q}`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Open-Meteo JSON (one place) → { elevation, days: { [date]: { code, tmax, tmin, rain, snow, depth, wind } } } (°C, %, cm, km/h). */
export function parseForecast(json) {
  const d = json?.daily;
  const days = {};
  if (!d?.time) return { elevation: num(json?.elevation), days };
  // Snow depth is hourly (metres): use midday, else the day's highest.
  const noon = {};
  const most = {};
  const h = json.hourly;
  if (h?.time && h.snow_depth) {
    h.time.forEach((t, i) => {
      const v = num(h.snow_depth[i]);
      if (v === null) return;
      const day = t.slice(0, 10);
      if (t.slice(11, 13) === '12') noon[day] = v;
      most[day] = Math.max(most[day] ?? 0, v);
    });
  }
  d.time.forEach((day, i) => {
    const dep = noon[day] ?? most[day];
    days[day] = {
      code: num(d.weather_code?.[i]),
      tmax: num(d.temperature_2m_max?.[i]),
      tmin: num(d.temperature_2m_min?.[i]),
      rain: num(d.precipitation_probability_max?.[i]),
      snow: num(d.snowfall_sum?.[i]),
      depth: dep === undefined ? null : Math.round(dep * 100),
      wind: num(d.wind_speed_10m_max?.[i]),
    };
  });
  return { elevation: num(json.elevation), days };
}

/** "24°" in °C, or °F with imperial units. */
export const temp = (c, imperial) => (c === null ? '–' : `${Math.round(imperial ? c * 9 / 5 + 32 : c)}°`);
/** Snow in cm, or inches with imperial units; a metre or more as "1.2 m". */
export function snowAmount(cm, imperial) {
  if (imperial) return `${Math.round(cm / 2.54)} in`;
  return cm >= 100 ? `${Math.round(cm / 10) / 10} m` : `${Math.round(cm)} cm`;
}

/** The bits of a day's weather line, e.g. ["🌨️ Snow", "-3° / -9°", "💧 70%"]. */
export function weatherBits(w, { ski = false, imperial = false } = {}) {
  if (!w) return [];
  const k = wmo(w.code);
  const bits = [`${k.icon} ${k.label}`.trim(), `${temp(w.tmax, imperial)} / ${temp(w.tmin, imperial)}`];
  if (!ski) {
    if (w.rain !== null && w.rain >= 20) bits.push(`💧 ${Math.round(w.rain)}%`);
    if (w.snow !== null && w.snow >= 1) bits.push(`❄️ ${snowAmount(w.snow, imperial)}`);
  }
  if (w.wind !== null && w.wind >= 40) bits.push(`💨 ${imperial ? `${Math.round(w.wind / 1.609)} mph` : `${Math.round(w.wind)} km/h`}`);
  return bits;
}

/** The snow line on ski trips, e.g. ["❄️ 12 cm new snow", "⛰️ Top 2.1 m", "🏘️ Valley 15 cm"]. */
export function snowBits(w, { imperial = false } = {}) {
  if (!w) return [];
  const bits = [];
  if (w.snow !== null && w.snow >= 1) bits.push(`❄️ ${snowAmount(w.snow, imperial)} new snow`);
  if (w.top !== undefined && w.top !== null) {
    bits.push(`⛰️ Top ${snowAmount(w.top, imperial)}`);
    if (w.valley !== null && w.valley !== undefined) bits.push(`🏘️ Valley ${w.valley >= 1 ? snowAmount(w.valley, imperial) : 'no snow'}`);
  } else if (w.depth !== null && w.depth !== undefined) bits.push(`🏔️ ${snowAmount(w.depth, imperial)} deep`);
  return bits;
}

const CACHE = 'tp:wx';
export const STALE_MS = 2 * 60 * 60 * 1000;

function readCache() { try { return JSON.parse(localStorage.getItem(CACHE)) || {}; } catch { return {}; } }
function writeCache(c) {
  // Keep the 12 most recent places.
  const keep = Object.entries(c).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 12);
  try { localStorage.setItem(CACHE, JSON.stringify(Object.fromEntries(keep))); } catch { /* full: skip */ }
}

/** Saved forecasts for these places: { days: { [date]: w }, at, elevation, ends, place } (the first place's elevation and top/valley). */
export function cachedWeather(places) {
  const c = readCache();
  const days = {};
  let at = 0;
  let first = null;
  for (const [d, p] of Object.entries(places)) {
    const e = c[`${p.lat},${p.lon}`];
    if (!e) continue;
    if (e.days?.[d]) days[d] = { ...e.days[d], place: p.name };
    at = Math.max(at, e.at || 0);
    if (!first) first = { e, name: p.name };
  }
  const el = first?.e.elevation;
  return { days, at, elevation: el === null || el === undefined ? null : Math.round(el), ends: first?.e.ends || null, place: first?.name || '' };
}

/**
 * Fetch forecasts that are missing or older than STALE_MS. Returns true if
 * anything new was saved. `fetchFn` defaults to fetch.
 */
export async function refreshWeather(places, { today, ski, now = Date.now(), fetchFn = fetch }) {
  const c = readCache();
  let changed = false;
  for (const r of forecastRequests(places, today)) {
    const e = c[r.key];
    const covered = e && e.days && Object.keys(places).filter((d) => d >= r.start && d <= r.end).every((d) => e.days[d]);
    if (e && now - (e.at || 0) < STALE_MS && covered && (!ski || (e.ski && e.ends !== undefined))) continue;
    // Ski: find the top and the valley once per place (the ground doesn't move).
    let ends = e?.ends;
    if (ski && ends === undefined) {
      const pts = slopeGrid(r.lat, r.lon);
      const er = await fetchFn(elevationUrl(pts));
      if (!er.ok) throw new Error(`Elevation lookup unavailable (${er.status})`);
      ends = slopeEnds(pts, (await er.json())?.elevation);
      c[r.key] = { ...(e || { at: 0, days: {} }), ends };
      writeCache(c); // kept even if the forecast doesn't arrive
    }
    const res = await fetchFn(forecastUrl(r, ski, ski ? ends : null));
    if (!res.ok) throw new Error(`Weather forecast unavailable (${res.status})`);
    const json = await res.json();
    const all = Array.isArray(json) ? json : [json];
    const parsed = parseForecast(all[0]);
    if (ski && ends && all.length >= 3) {
      const top = parseForecast(all[1]).days;
      const valley = parseForecast(all[2]).days;
      for (const [d, w] of Object.entries(parsed.days)) {
        w.top = top[d]?.depth ?? null;
        w.valley = valley[d]?.depth ?? null;
      }
    }
    c[r.key] = { at: now, ski, elevation: parsed.elevation, ...(ski ? { ends: ends || null } : {}), days: { ...(e?.days || {}), ...parsed.days } };
    changed = true;
  }
  if (changed) writeCache(c);
  return changed;
}
