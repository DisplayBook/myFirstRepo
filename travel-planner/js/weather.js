// Weather for each trip day from Open-Meteo (free, no key; forecasts up to 16
// days ahead). Ski trips also get new snowfall and the modelled snow depth at
// the place you stay. Pure helpers here; fetching and caching take a fetch
// function so they can be tested. Data: Open-Meteo.com (CC BY 4.0).

import { addDays, hotelForNight, datePart, hasCoords } from './logic.js';

export const FORECAST_DAYS = 16;
export const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';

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
 * Returns { [day]: { lat, lon, name } }.
 */
export function weatherPlaces(items, days) {
  const main = mainStay(items);
  const arrival = items.filter((i) => i.to && hasCoords(i.to) && i.start).sort((a, b) => a.start.localeCompare(b.start))[0];
  const fallback = main?.place || arrival?.to || null;
  const out = {};
  for (const d of days) {
    const h = hotelForNight(items, d) || hotelForNight(items, addDays(d, -1));
    const p = h && hasCoords(h.place) ? h.place : fallback;
    if (p) out[d] = { lat: Math.round(p.lat * 100) / 100, lon: Math.round(p.lon * 100) / 100, name: p.name || '' };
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

export function forecastUrl({ lat, lon, start, end }, ski) {
  const q = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: 'auto', start_date: start, end_date: end,
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,snowfall_sum,wind_speed_10m_max',
  });
  if (ski) q.set('hourly', 'snow_depth');
  return `${WEATHER_URL}?${q}`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Open-Meteo JSON → { elevation, days: { [date]: { code, tmax, tmin, rain, snow, depth, wind } } } (°C, %, cm, km/h). */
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
  return cm >= 100 ? `${(cm / 100).toFixed(1).replace(/\.0$/, '')} m` : `${Math.round(cm)} cm`;
}

/** The bits of a day's weather line, e.g. ["🌨️ Snow", "-3° / -9°", "❄️ 12 cm new", "🏔️ 1.1 m deep"]. */
export function weatherBits(w, { ski = false, imperial = false } = {}) {
  if (!w) return [];
  const k = wmo(w.code);
  const bits = [`${k.icon} ${k.label}`.trim(), `${temp(w.tmax, imperial)} / ${temp(w.tmin, imperial)}`];
  if (ski) {
    if (w.snow !== null && w.snow >= 1) bits.push(`❄️ ${snowAmount(w.snow, imperial)} new`);
    if (w.depth !== null) bits.push(`🏔️ ${snowAmount(w.depth, imperial)} deep`);
  } else {
    if (w.rain !== null && w.rain >= 20) bits.push(`💧 ${Math.round(w.rain)}%`);
    if (w.snow !== null && w.snow >= 1) bits.push(`❄️ ${snowAmount(w.snow, imperial)}`);
  }
  if (w.wind !== null && w.wind >= 40) bits.push(`💨 ${imperial ? `${Math.round(w.wind / 1.609)} mph` : `${Math.round(w.wind)} km/h`}`);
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

/** Saved forecasts for these places: { days: { [date]: w }, elevation, at, name } merged across places. */
export function cachedWeather(places) {
  const c = readCache();
  const days = {};
  let at = 0;
  const elevations = [];
  for (const [d, p] of Object.entries(places)) {
    const e = c[`${p.lat},${p.lon}`];
    if (!e) continue;
    if (e.days?.[d]) days[d] = { ...e.days[d], place: p.name };
    at = Math.max(at, e.at || 0);
    if (e.elevation !== null && e.elevation !== undefined) elevations.push(e.elevation);
  }
  return { days, at, elevation: elevations.length ? Math.round(elevations[0]) : null };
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
    if (e && now - (e.at || 0) < STALE_MS && covered && (!ski || e.ski)) continue;
    const res = await fetchFn(forecastUrl(r, ski));
    if (!res.ok) throw new Error(`Weather forecast unavailable (${res.status})`);
    const parsed = parseForecast(await res.json());
    c[r.key] = { at: now, ski, elevation: parsed.elevation, days: { ...(e?.days || {}), ...parsed.days } };
    changed = true;
  }
  if (changed) writeCache(c);
  return changed;
}
