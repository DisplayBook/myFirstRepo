// Trip Planner: screens, forms and wiring.
import {
  TYPES, TYPE_GROUPS, shapeOf, uid, isTripId, datePart, timePart, addDays, daysBetween, dateRange, localDate, localDateTime,
  fmtDate, fmtTime, fmtDuration, fmtDistance, fmtUntil, diffMinutes, addMinutes, hasCoords, shortName,
  haversineKm, greatCircle, decodePolyline, knownPlaces, itemTitle, countdownTarget, splitDuration, driveMinutes, itemEnd, validateItem,
  cleanItem, eventsForItem, dayAgenda, tripSpan, defaultDay, driveLegs, hotelForNight, toICS, formatFlightNo, eventSpan, nowAndNext, flightFromSchedule, bendLine, placesOffMap,
  flightCheckDue, LIVE_FLIGHT_DAYS, statusFromSchedule, journeyMs, journeyMinutes,
} from './logic.js';
import * as store from './store.js';
import { aiProxyUrl } from './config.js';
import { weatherPlaces, cachedWeather, refreshWeather, weatherBits, snowBits, SLOPES_KM } from './weather.js';
import { searchPlaces, setPlaceProvider, placeToSave, driveRoute, cachedRoute, currentPosition, routeRoads } from './geo.js';
import { showMap, destroyMap } from './map.js';
import { ACCEPT, prepareFile, fmtBytes, fileIcon, isImage, safeName } from './files.js';
import { EMERGENCY, tripCountry, fcdoUrl, STATE_DEPT_URL, DOC_KINDS, telHref, bookingPhones, SAFETY_LEVELS } from './essentials.js';
import { CURRENCIES, homeCurrency, fmtMoney, hasCost, budgetSummary, parseAmount, payment, SPEND_CATS, spendCat } from './budget.js';
import { REPLIES_TOOL, extractBookings, transcribe, normalizeBookings, placesToLocate, friendlyError, flightStatus, roadConditions, travelSafety, guessTime, askTrip, flightDetails, normalizeFlightLookup, suggestPacking } from './ai.js';
import { SHARED, PACK_CATEGORIES, TEMPLATES, categoryLabel, splitPacking, expandItems, templateItems, progress as packProgress, groupByCategory, resolveWho, packingTripContext } from './packing.js';
import { REMINDER_KINDS, ALL_KINDS, buildReminders, remindersHash } from './reminders.js';
import * as notify from './notify.js';
import { tripDestination, travellers, stayCoverage, travelCoverage, isSkiTrip, bookingLinks } from './plan.js';
import { buildTripContext, CHAT_SYSTEM, PLAN_SYSTEM, renderMarkdown, sourcesFrom, answerText, placesFrom, todosFrom, repliesFrom, isSavedIdea } from './chat.js';
import { sortTodos, todoProgress, dueInfo, hasTodo } from './todos.js';
import * as voice from './voice.js';
import * as lock from './lock.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const main = $('#main');
const sheet = $('#sheet');
const sheetBody = $('#sheet-body');

const S = {
  settings: store.getSettings(),
  trip: null, // {id, kind}
  meta: {},
  items: [],
  files: [], // attached documents (metadata only)
  packing: [], // packing list: people and items
  todos: [], // to-do list
  expenses: [], // spending not tied to a booking
  role: 'admin', // 'admin' can edit; 'viewer' opened a view-only link
  exists: null,
  status: { state: 'idle' },
  close: null,
  viewDay: '',
  sig: '',
};

const bufferPct = () => Number(S.meta.bufferPct ?? 10);
const t12 = (t) => fmtTime(t, S.settings.h12);
const dist = (km) => fmtDistance(km, S.settings.unit);
const isApple = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);

/** Which maps app links open (Settings → On this device). Google Maps by default. */
const useApple = () => S.settings.maps === 'apple';
const placeQuery = (p) => (hasCoords(p) ? `${p.lat},${p.lon}` : String(p?.name || ''));

/**
 * Directions to a place. With no `from`, the maps app starts from the phone's
 * current location (it uses its own live location, so the app doesn't need
 * location permission). `mode` 'driving' for drive legs; none lets Maps choose.
 */
function directionsUrl(from, to, { mode = from ? 'driving' : '' } = {}) {
  const dest = encodeURIComponent(placeQuery(to));
  if (useApple()) {
    return `https://maps.apple.com/?${from ? `saddr=${encodeURIComponent(placeQuery(from))}&` : ''}daddr=${dest}${mode === 'driving' ? '&dirflg=d' : ''}`;
  }
  return `https://www.google.com/maps/dir/?api=1${from ? `&origin=${encodeURIComponent(placeQuery(from))}${from.gid ? `&origin_place_id=${encodeURIComponent(from.gid)}` : ''}` : ''}&destination=${dest}${to?.gid ? `&destination_place_id=${encodeURIComponent(to.gid)}` : ''}${mode ? `&travelmode=${mode}` : ''}`;
}

// ---------- toast ----------

let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="link">${esc(action.label)}</button>` : ''}`;
  el.hidden = false;
  if (action) $('button', el).onclick = () => { el.hidden = true; action.run(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? 6000 : 2600);
}

// ---------- routing ----------

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [name = '', arg = '', arg2 = '', arg3 = ''] = h.split('/');
  return { name, arg: decodeURIComponent(arg), arg2: decodeURIComponent(arg2), arg3: decodeURIComponent(arg3) };
}
const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };
window.addEventListener('hashchange', () => {
  // Moving to another screen closes any open form or sheet.
  if (sheet.open) sheet.close();
  render();
});

// ---------- trips ----------

const prefetched = new Set();

function openTrip(id, kind) {
  if (S.close) S.close();
  S.trip = { id, kind };
  S.meta = {}; S.items = []; S.files = []; S.packing = []; S.todos = []; S.expenses = []; S.exists = null; S.sig = ''; S.role = kind === 'cloud' ? 'viewer' : 'admin';
  S.settings = store.setSettings({ currentTrip: id });
  S.close = store.backendFor(kind).open(id, (data) => {
    const roleChanged = S.role !== (data.role || 'admin');
    S.meta = data.meta; S.items = data.items; S.files = data.files || []; S.packing = data.packing || []; S.todos = data.todos || []; S.expenses = data.expenses || []; S.exists = data.exists;
    S.role = data.role || 'admin';
    S.onFiles?.();
    if (kind === 'cloud' && navigator.onLine && S.files.length && !prefetched.has(id)) {
      prefetched.add(id);
      setTimeout(() => store.backendFor('cloud').prefetch(id, S.files).catch(() => {}), 3000);
    }
    if (data.meta.name) store.rememberTrip({ id, name: data.meta.name, kind });
    const sig = JSON.stringify([data.meta, data.items, S.files.map((f) => [f.id, f.itemId]), S.packing, S.todos, S.expenses]);
    if (sig !== S.sig || roleChanged) { S.sig = sig; render({ fromData: true }); queueReminderSync(); }
  }, (st) => {
    const lockChanged = (st.state === 'locked') !== (S.status.state === 'locked');
    S.status = st; renderStatus();
    if (lockChanged) render({ fromData: true });
  });
  renderStatus();
}

function backend() { return store.backendFor(S.trip.kind); }

/** Admin devices can change the trip; view-only devices can't. */
const canEdit = () => S.role !== 'viewer';

/**
 * AI features: a key saved on this phone wins; otherwise shared trips use the
 * trip's AI server (workers/trip-ai), which holds the key for everyone.
 */
const sharedAi = () => !!(aiProxyUrl && S.trip?.kind === 'cloud');
const aiOn = () => !!S.settings.aiKey || sharedAi();
async function aiAuth() {
  if (S.settings.aiKey) return { apiKey: S.settings.aiKey };
  if (sharedAi()) return { baseURL: aiProxyUrl, apiKey: await store.idToken(), headers: { 'x-trip-id': S.trip.id } };
  throw new Error('AI features aren\'t set up on this phone');
}

// ---------- reminders ----------
// Any phone on a shared trip keeps the trip server's reminder list up to date
// (it's only stored if some phone has reminders on); the server sends them.

const remindersAvailable = () => !!(aiProxyUrl && S.trip?.kind === 'cloud');
const remAuth = async () => ({ base: aiProxyUrl, token: await store.idToken(), tripId: S.trip.id });
let tzlookup = null;
async function tripReminders() {
  tzlookup = tzlookup || (await import('../vendor/tz-lookup/tz.js')).default;
  return buildReminders({ meta: S.meta, items: S.items, packing: S.packing, todos: S.todos }, {
    tzlookup, deviceTz: Intl.DateTimeFormat().resolvedOptions().timeZone, bufferPct: bufferPct(),
    routeFor: cachedRoute, currency: homeCurrency(S.meta),
  });
}
let remTimer;
function queueReminderSync(delay = 4000) {
  if (!remindersAvailable() || !S.exists || !navigator.onLine) return;
  const tripId = S.trip.id;
  clearTimeout(remTimer);
  remTimer = setTimeout(async () => {
    if (S.trip?.id !== tripId) return;
    try {
      const list = await tripReminders();
      const key = store.tripKeyOf(tripId);
      if (key) await notify.savePushKey(tripId, key);
      // Encrypted trips: the trip server gets the reminder text sealed (each phone unlocks it).
      const out = key ? await notify.sealReminders(list, key, tripId) : list;
      await notify.syncSchedule(await remAuth(), out, `${remindersHash(list)}${key ? 'e' : ''}`);
    } catch { /* tried again on the next change */ }
  }, delay);
}

// ---------- place search with Google Maps ----------
// Shared trips search with Google through the trip server (it holds the key);
// device-only trips, or a server without Google set up, use OpenStreetMap.

setPlaceProvider(async (q, { near }) => {
  if (!(aiProxyUrl && S.trip?.kind === 'cloud')) throw Object.assign(new Error('not a shared trip'), { status: 0 });
  const res = await fetch(`${aiProxyUrl}/v1/places`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await store.idToken()}`, 'x-trip-id': S.trip.id },
    body: JSON.stringify({ q, near, lang: navigator.language || 'en' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(String(data.error?.message || `Place search failed (${res.status})`).replace(/^Trip AI: /, '')), { status: res.status });
  return Array.isArray(data.places) ? data.places : [];
});

/** Airline schedules (AeroDataBox) through the trip server: shared trips only. */
const flightDataOn = () => !!(aiProxyUrl && S.trip?.kind === 'cloud');
async function fetchFlightSchedule(number, date) {
  const res = await fetch(`${aiProxyUrl}/v1/flight`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await store.idToken()}`, 'x-trip-id': S.trip.id },
    body: JSON.stringify({ number, date }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(String(data.error?.message || `Flight look-up failed (${res.status})`).replace(/^Trip AI: /, '')), { status: res.status });
  return Array.isArray(data.flights) ? data.flights : [];
}

/** Where searches should look first: tonight's or last night's hotel on the day being viewed, else any trip place. */
function searchNear() {
  const ag = dayAgenda(S.items, S.viewDay || localDate(), bufferPct());
  return [ag.tonight?.place, ag.lastNight?.place, ...ag.events.map((e) => e.place)].find(hasCoords) || knownPlaces(S.items)[0] || null;
}

/** Showing the saved copy because sync couldn't start: changes can't be saved yet. */
const OFFLINE_COPY_MSG = 'You\'re offline and the app couldn\'t connect yet, so changes can\'t be saved. They\'ll work again as soon as you\'re back online.';
const onOfflineCopy = () => S.trip?.kind === 'cloud' && S.status.state === 'copy';
/** For actions that say "added" when done: stop (and say why) while on the offline copy. */
const blockedOffline = () => { if (!onOfflineCopy()) return false; toast(OFFLINE_COPY_MSG); return true; };

/** Run a write. Local writes are awaited; cloud writes are optimistic (they also work offline). */
async function write(fn) {
  if (!canEdit()) { toast('This trip is view only on this device'); throw new Error('view only'); }
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); throw new Error('offline copy'); }
  const p = fn(backend(), S.trip.id);
  if (S.trip.kind === 'cloud') { p.catch((e) => toast(`Not saved: ${e.message}`)); return; }
  try { await p; } catch (e) { toast(e.message); throw e; }
}

async function createTrip({ name, start, end, count = 0, people = [] }) {
  const id = uid(22);
  const kind = store.cloudConfigured() ? 'cloud' : 'local';
  // Shared trips are encrypted end to end: the key stays on this phone and in the trip's links.
  if (kind === 'cloud') store.rememberTrip({ id, kind, key: store.newKey() });
  const meta = cleanItem({ name: name || 'My trip', start, end, bufferPct: 10, currency: homeCurrency({}), createdAt: new Date().toISOString(), travellers: count || undefined });
  store.rememberTrip({ id, name: meta.name, kind });
  const backendNew = store.backendFor(kind);
  // The people going become the packing list's people (used by to-dos too).
  const who = people.map((n, i) => ({ ...newEntry({ kind: 'person', name: n.slice(0, 40) }), at: new Date(Date.now() + i).toISOString() }));
  const p = backendNew.create(id, meta).then(() => (who.length ? backendNew.savePack(id, who) : null));
  if (kind === 'local') await p; else p.catch((e) => toast(`Not saved: ${e.message}`));
  openTrip(id, kind);
  go('#/today');
}

function joinTrip(id, code = '', key = '') {
  // Don't leave the admin code or the key in the address bar or browser history.
  history.replaceState(null, '', `${location.pathname}#/today`);
  const known = store.myTrips().find((t) => t.id === id);
  // The link's key unlocks the trip (a newer link replaces an older key).
  if (store.isKey(key) && known?.kind !== 'local') store.rememberTrip({ id, name: known?.name || 'Shared trip', kind: 'cloud', key });
  if (known?.kind === 'local') { openTrip(known.id, 'local'); render(); return; }
  if (!store.cloudConfigured()) {
    go('#/trips');
    toast('This link is for a shared trip, but this copy of the app is not connected to shared sync.');
    return;
  }
  if (!known) store.rememberTrip({ id, name: 'Shared trip', kind: 'cloud' });
  openTrip(id, 'cloud');
  render();
  if (!code) { if (!known) toast('Trip added (view only)'); return; }
  store.backendFor('cloud').joinAsAdmin(id, code, S.settings.name)
    .then(() => toast('You can now edit this trip'))
    .catch((e) => toast(e.code === 'permission-denied'
      ? 'This admin link is no longer valid. You can still view the trip.'
      : `Couldn't add you as an admin: ${e.message}`));
}

// The key goes after the "#", so it's never sent to any server.
const tripKey = () => store.tripKeyOf(S.trip.id);
const viewLink = () => `${location.origin}${location.pathname}#/join/${S.trip.id}${tripKey() ? `/v/${tripKey()}` : ''}`;
const adminLink = (code) => `${location.origin}${location.pathname}#/join/${S.trip.id}/${code}${tripKey() ? `/${tripKey()}` : ''}`;
/** Shared and encrypted end to end (or being encrypted). */
const tripEncrypted = () => S.trip?.kind === 'cloud' && !!tripKey() && !!S.meta.enc;

// ---------- status pill ----------

function renderStatus() {
  const el = $('#sync');
  const name = $('#trip-name');
  name.textContent = S.trip ? (S.meta.name || store.myTrips().find((t) => t.id === S.trip.id)?.name || 'Trip') : 'Trip Planner';
  if (!S.trip) { el.hidden = true; return; }
  const map = {
    local: ['This device only', 'muted'],
    connecting: ['Connecting…', 'muted'],
    synced: ['Shared · synced', 'ok'],
    pending: ['Syncing…', 'muted'],
    offline: ['Offline · saved', 'warn'],
    copy: [`Offline copy · ${S.status.at ? new Date(S.status.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}`, 'warn'],
    error: [S.status.message || 'Sync error', 'bad'],
    locked: ['🔒 Locked', 'bad'],
    idle: ['', 'muted'],
  };
  let [text, cls] = map[S.status.state] || map.idle;
  if (S.trip.kind === 'cloud' && !canEdit() && !['error', 'copy', 'locked'].includes(S.status.state)) [text, cls] = ['👁 View only', 'muted'];
  el.hidden = !text;
  el.className = `sync ${cls}`;
  el.textContent = text;
}

// ---------- render ----------

// If Today opened while the trip was loading, it goes to its day once the days appear (unless you've touched the screen).
let todayAutoFocus = false;
for (const ev of ['touchstart', 'wheel', 'keydown', 'mousedown']) window.addEventListener(ev, () => { todayAutoFocus = false; }, { passive: true, capture: true });

function render({ fromData = false } = {}) {
  const r = parseRoute();
  if (r.name === 'join') { if (isTripId(r.arg)) joinTrip(r.arg, /^[0-9A-Za-z]{20,40}$/.test(r.arg2) ? r.arg2 : '', r.arg3); else go('#/trips'); return; }
  if (isTripId(r.arg2) && r.arg2 !== S.trip?.id && (r.name === 'today' || r.name === 'trip')) {
    const t = store.myTrips().find((x) => x.id === r.arg2);
    if (t) openTrip(t.id, t.kind);
  }
  if (!S.trip && r.name !== 'trips') { go('#/trips'); return; }
  const name = r.name || 'today';
  // Don't rebuild the map for status-only updates while you're looking at it.
  if (fromData && name === 'map' && sheet.open) return;
  $$('.tabbar a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.tab === name));
  $('#fab').hidden = name === 'trips' || name === 'packing' || name === 'todo' || name === 'ideas' || name === 'safety' || !S.trip || !canEdit();
  $('#chat-btn').hidden = name === 'trips' || !S.trip;
  document.body.dataset.view = name;
  if (name !== 'map') destroyMap();
  const keepScroll = fromData ? window.scrollY : 0;
  // Today: keep the day being read where it is on screen (bookings above it may change height).
  const anchorSec = fromData && name === 'today' && !pageLocked() && S.viewDay ? $(`#day-${S.viewDay}`, main) : null;
  const anchor = anchorSec ? { day: S.viewDay, top: anchorSec.getBoundingClientRect().top } : null;
  switch (name) {
    case 'trips': renderTrips(); break;
    case 'plan': renderPlan(); break;
    case 'map': renderMap(r.arg); break;
    case 'trip': renderTripSettings(); break;
    case 'budget': renderBudget(); break;
    case 'packing': renderPacking(); break;
    case 'todo': renderTodos(); break;
    case 'ideas': renderIdeas(); break;
    case 'safety': renderSafety(); break;
    default: renderToday(r.arg);
  }
  renderStatus();
  if (name !== 'today' && daySpy) { window.removeEventListener('scroll', daySpy); daySpy = null; }
  const focusDay = () => {
    // Before the trip, Today opens at the top so the countdown is the first thing you see.
    if (name === 'today' && S.viewDay && !(!r.arg && $('.countdown', main))) scrollToDay(S.viewDay); else window.scrollTo(0, 0);
  };
  const daysShown = () => !!$('section.day', main);
  if (!fromData) todayAutoFocus = name === 'today' && !daysShown();
  if (fromData && todayAutoFocus && name === 'today' && !sheet.open) {
    // The trip was still loading when Today opened: go to the day once it's here.
    focusDay();
    todayAutoFocus = !daysShown();
  } else if (fromData) {
    const sec = anchor && $(`#day-${anchor.day}`, main);
    if (sec) window.scrollTo(0, window.scrollY + sec.getBoundingClientRect().top - anchor.top);
    else window.scrollTo(0, keepScroll);
    if (daySpy) daySpy();
  } else if (!sheet.open) focusDay();
}

function loadingOrMissing() {
  if (S.trip?.kind === 'cloud' && S.status.state === 'locked') {
    main.innerHTML = `<section class="card"><h1>🔒 This trip is locked</h1>
      <p>${esc(S.status.message || 'This trip is encrypted and this device doesn\'t have its key.')}</p>
      <p class="muted small">Shared trips are encrypted end to end: only phones that opened the trip's link can read it. Ask whoever shared it to send you the link again from <strong>Settings → Share</strong>, then open it on this phone (or paste it in <strong>Trips → Join a shared trip</strong>).</p>
      <p class="row"><a class="btn" href="#/trips">Your trips</a><button type="button" class="btn ghost" id="forget-locked">Remove from this device</button></p></section>`;
    $('#forget-locked').onclick = () => {
      const { id } = S.trip;
      if (S.close) S.close();
      store.forgetTrip(id);
      S.trip = null;
      store.setSettings({ currentTrip: '' });
      go('#/trips');
    };
    return true;
  }
  if (S.exists === null) { main.innerHTML = '<p class="empty">Loading trip…</p>'; return true; }
  if (S.exists === false && S.trip.kind === 'cloud' && !S.items.length) {
    main.innerHTML = `<section class="card"><h1>Trip not found yet</h1>
      <p>If you just opened a share link, it may still be loading. Otherwise the link may be wrong, or the trip was deleted.</p>
      <p><a class="btn" href="#/trips">Your trips</a></p></section>`;
    return true;
  }
  return false;
}

// ---------- Today ----------

function eventMeta(ev) {
  const it = ev.item;
  const bits = [];
  const placeName = shortName(ev.place);
  if (ev.kind === 'drive') {
    const m = driveMinutes(it, bufferPct());
    if (m != null) bits.push(`${fmtDuration(m)}${it.route?.distanceKm ? ` · ${dist(it.route.distanceKm)}` : ''}`);
    if (ev.endAt) bits.push(`arrive ~${t12(timePart(ev.endAt))}`);
    if (shortName(it.from)) bits.push(`from ${shortName(it.from)}`);
  } else if (placeName && !ev.label.includes(placeName)) bits.push(placeName);
  if (ev.kind === 'depart' && it.end) {
    const sameDay = datePart(it.end) === datePart(it.start);
    const long = journeyMinutes(withZones(it)); // allows for the time difference
    bits.push(`arrives ${t12(timePart(it.end))}${sameDay ? '' : ` (${fmtDate(datePart(it.end))})`}${long ? ` · ${fmtDuration(long)} flight` : ''}`);
  }
  if (ev.kind === 'checkin' && it.end) {
    const n = daysBetween(datePart(it.start), datePart(it.end));
    if (n > 0) bits.push(`${n} night${n === 1 ? '' : 's'} · check out ${fmtDate(datePart(it.end))}`);
  }
  if (ev.kind === 'activity' && ev.endAt) bits.push(fmtDuration(diffMinutes(ev.at, ev.endAt)));
  if (ev.kind === 'pickup' && it.end) {
    const back = it.to?.name ? shortName(it.to) : shortName(it.from);
    bits.push(`return ${fmtDate(datePart(it.end))} ${t12(timePart(it.end))}${back ? ` at ${back}` : ''}`);
  }
  if (it.ref && ['depart', 'checkin', 'pickup', 'activity'].includes(ev.kind)) bits.push(`Ref ${it.ref}`);
  if (it.terminal && ev.kind === 'depart') bits.push(`Terminal ${it.terminal}`);
  if (it.arrTerminal && ev.kind === 'arrive') bits.push(`Terminal ${it.arrTerminal}`);
  if (it.seat && (ev.kind === 'depart' || ev.kind === 'activity')) bits.push(`Seats ${it.seat}`);
  if (['depart', 'checkin', 'pickup', 'activity'].includes(ev.kind)) {
    for (const [k, label] of EXTRA_DETAILS) if (it[k]) bits.push(label(it[k]));
  }
  if (hasCost(it) && ['depart', 'checkin', 'pickup', 'activity', 'drive'].includes(ev.kind)) {
    const cur = it.currency || homeCurrency(S.meta);
    const pay = payment(it);
    bits.push(`${fmtMoney(Number(it.cost), cur)}${pay.status === 'full' ? ' · paid' : pay.status === 'deposit' ? ` · ${fmtMoney(pay.paid, cur)} deposit paid` : ''}`);
  }
  return bits;
}

/** Extra booking details shown on an expanded tile. */
const EXTRA_DETAILS = [
  ['platform', (v) => `Platform ${v}`], ['coach', (v) => `Coach ${v}`], ['deck', (v) => `Deck ${v}`],
  ['cabin', (v) => `Cabin ${v}`], ['room', (v) => v], ['guests', (v) => `For ${v}`], ['doors', (v) => `Doors ${v}`],
  ['spot', (v) => `Space ${v}`], ['vehicle', (v) => `🚗 ${v}`], ['attendees', (v) => `With ${v}`], ['guide', (v) => `Guide ${v}`],
  ['phone', (v) => `☎ ${v}`], ['link', (v) => v], ['website', (v) => v],
];

/** Icon for a timeline event: flights show taking off 🛫 and landing 🛬. */
function evIcon(ev) {
  if (ev.item.type === 'flight') return ev.kind === 'arrive' ? '🛬' : '🛫';
  return TYPES[ev.item.type].icon;
}

const tilesToggle = ({ refresh = false } = {}) => `<div class="tiles-toggle">
  ${refresh ? '<button type="button" class="link small" data-refresh>↻ Refresh</button>' : ''}
  <button type="button" class="link small" data-tiles="${tilesFull() ? 'compact' : 'full'}">${tilesFull() ? '⌃ Collapse all' : '⌄ Expand all'}</button></div>`;

const docCount = (itemId) => S.files.filter((f) => f.itemId === itemId).length;

/** Where to go for an event (none for arrivals: you get there by the flight/train). */
function eventDestination(ev) {
  if (ev.kind === 'arrive') return null;
  const p = ev.kind === 'drive' ? ev.endPlace : ev.place;
  return p && (hasCoords(p) || p.name) ? p : null;
}

// ---------- compact / expanded tiles ----------
// Tiles show the essentials; ⌄ expands one, "Expand all" switches the mode.
// The mode is a per-phone setting; single tiles opened the other way are
// remembered in `tp:flipped` until the mode changes.
const FLIP_KEY = 'tp:flipped';
const flipped = new Set((() => { try { return JSON.parse(localStorage.getItem(FLIP_KEY)) || []; } catch { return []; } })());
const saveFlipped = () => { try { localStorage.setItem(FLIP_KEY, JSON.stringify([...flipped].slice(-300))); } catch { /* ignore */ } };
const tilesFull = () => S.settings.tiles === 'full';
const evKey = (ev) => `${ev.item.id}:${ev.kind}`;
const isExpanded = (ev) => tilesFull() !== flipped.has(evKey(ev));

/** One-line live headline for a compact tile, if a check has been run. */
function liveChip(ev) {
  const it = ev.item;
  const kind = it.type === 'flight' && ev.kind === 'depart' ? 'flight' : it.type === 'drive' ? 'road' : '';
  if (!kind) return '';
  const k = liveKey(kind, it);
  const c = liveGet(k);
  // Flights: always say where the live check is, so it's clear it's working.
  if (kind === 'flight' && liveBusy.has(k)) return '<span class="ev-chip">⏳ Checking flight status…</span>';
  if (kind === 'flight' && liveErr.has(k) && (!c || Date.now() - c.at > 3 * 3600 * 1000)) return `<span class="ev-chip bad">⚠️ Couldn't check status${c ? ` · last checked ${esc(ago(c.at))}` : ''}</span>`;
  if (!c) return '';
  const d = c.data;
  if (kind === 'flight') {
    if (!d.found) return `<span class="ev-chip">⚪ No live status yet · checked ${esc(ago(c.at))}</span>`;
    const late = d.delayMinutes >= 15 || d.status === 'delayed';
    const map = { cancelled: ['🔴', 'Cancelled', 'bad'], diverted: ['🔴', 'Diverted', 'bad'], departed: ['🔵', 'Departed', ''], in_air: ['🔵', 'In the air', ''], landed: ['🔵', 'Landed', ''], boarding: ['🟢', 'Boarding', 'ok'] };
    const [dot, text, cls] = map[d.status] || (late ? ['🟠', `Delayed${d.delayMinutes ? ` ${fmtDuration(d.delayMinutes)}` : ''}`, 'warn'] : ['🟢', 'On time', 'ok']);
    return `<span class="ev-chip ${cls}">${dot} ${esc(text)}${d.depGate ? ` · Gate ${esc(d.depGate)}` : ''}</span>`;
  }
  const lv = { none: ['🟢', 'No known delays', 'ok'], minor: ['🟠', 'Some delays possible', 'warn'], major: ['🔴', 'Major disruption', 'bad'] }[d.level];
  return lv ? `<span class="ev-chip ${lv[2]}">${lv[0]} ${esc(lv[1])}</span>` : '';
}

function eventRow(ev, { live = false, state = '' } = {}) {
  const def = TYPES[ev.item.type];
  const open = isExpanded(ev);
  const dest = live && open ? eventDestination(ev) : null;
  const goBox = dest ? `<div class="ev-go"><a href="${esc(directionsUrl(null, dest))}" target="_blank" rel="noopener" aria-label="Directions to ${esc(dest.name || 'this place')}">🧭 Directions${shortName(dest) ? ` to ${esc(shortName(dest))}` : ''}</a></div>` : '';
  const liveBox = live && open ? liveHtml(ev) : '';
  const time = timePart(ev.at);
  const meta = eventMeta(ev);
  const isMain = ['depart', 'checkin', 'pickup', 'activity', 'drive'].includes(ev.kind);
  const hasMore = meta.length > 1 || docCount(ev.item.id) || (ev.item.notes && isMain) || (live && (eventDestination(ev) || liveHtml(ev)));
  const endT = ev.endAt && ev.kind === 'activity' ? `–${t12(timePart(ev.endAt))}` : '';
  // Long notes are trimmed on the tile (the full text is in the booking); tall tiles get a Show less at the bottom.
  const notes = open && isMain ? String(ev.item.notes || '') : '';
  const longNotes = notes.length > 240 || notes.split('\n').length > 5;
  const tall = open && (longNotes || !!liveBox || meta.length > 4);
  return `<li class="ev ${open ? 'open' : 'compact'} ${state}" style="--c:${def.color}" data-item="${esc(ev.item.id)}">
    ${canEdit() ? `<button type="button" class="swipe-del" data-item="${esc(ev.item.id)}" tabindex="-1" aria-label="Delete ${esc(itemTitle(ev.item))}">Delete</button>` : ''}
    <button type="button" class="ev-btn" data-details="${esc(ev.item.id)}" aria-label="${esc(`${t12(time)} ${ev.label}. Details`)}">
      <span class="ev-time">${esc(t12(time))}<small>${esc(endT)}</small></span>
      <span class="ev-icon" aria-hidden="true">${evIcon(ev)}</span>
      <span class="ev-body"><strong>${esc(ev.label)}</strong>
        ${(open ? meta : meta.slice(0, 1)).map((b) => `<span class="ev-meta">${esc(b)}</span>`).join('')}
        ${!open ? liveChip(ev) : ''}
        ${open && docCount(ev.item.id) && isMain ? `<span class="ev-docs">📎 ${docCount(ev.item.id)} document${docCount(ev.item.id) === 1 ? '' : 's'}</span>` : ''}
        ${notes ? `<span class="ev-notes${longNotes ? ' clamp' : ''}">${esc(notes)}</span>${longNotes ? '<span class="ev-notes-more small">Tap to see all notes</span>' : ''}` : ''}
      </span>
    </button>
    ${hasMore ? `<button type="button" class="ev-more" data-expand="${esc(evKey(ev))}" aria-expanded="${open}" aria-label="${open ? 'Show less' : 'Show more details'}">${open ? '⌃' : '⌄'}${!open && docCount(ev.item.id) && isMain ? '<small>📎</small>' : ''}</button>` : ''}
    ${goBox}${liveBox}
    ${tall && hasMore ? `<button type="button" class="ev-less" data-expand="${esc(evKey(ev))}" aria-label="Show less">⌃ Show less</button>` : ''}</li>`;
}

/** Today's "Now" panel: what's on now (with time left), and what's next. */
function nowPanel(nn, now, today, ag) {
  const time = (at) => `${datePart(at) !== today ? `${fmtDate(datePart(at))} ` : ''}${t12(timePart(at))}`;
  const current = nn.current.map((c) => {
    const ends = c.ev.kind === 'depart' ? `arrives ${time(c.end)}` : `until ${time(c.end)}`;
    return `<div class="now-item" style="--c:${TYPES[c.ev.item.type].color}">
      <strong>${evIcon(c.ev)} ${esc(c.ev.label)}</strong>
      <span class="small">${esc(ends)} · ${esc(fmtDuration(c.left))} left</span>
      <span class="meter now-meter" role="progressbar" aria-valuenow="${c.pct}" aria-valuemin="0" aria-valuemax="100" aria-label="How far through"><span style="width:${c.pct}%"></span></span></div>`;
  }).join('');
  const nx = nn.next;
  let nextHtml = '';
  if (nx) {
    const until = diffMinutes(now, nx.at);
    const where = shortName(nx.place);
    const dest = eventDestination(nx);
    nextHtml = `<div class="now-next" style="--c:${TYPES[nx.item.type].color}">
      <span class="next-label">Next · ${esc(fmtUntil(until))}</span>
      <strong>${evIcon(nx)} ${esc(nx.label)}</strong>
      <span class="small">${esc(time(nx.at))}${where && !nx.label.includes(where) ? ` · ${esc(where)}` : ''}</span>
      ${dest ? `<a class="small now-go" href="${esc(directionsUrl(null, dest))}" target="_blank" rel="noopener">🧭 Directions${shortName(dest) ? ` to ${esc(shortName(dest))}` : ''}</a>` : ''}</div>`;
  }
  const idle = nx && datePart(nx.at) === today ? 'Free time' : 'Nothing more planned today';
  return `<section class="nowcard" aria-label="Now">
    <div class="now-head"><span class="now-dot" aria-hidden="true"></span>Now · ${esc(t12(timePart(now)))}</div>
    ${current || `<p class="now-free">${idle}</p>`}
    ${nextHtml}
  </section>`;
}

// ---------- Today: the whole trip, one day after another ----------
// The day strip stays at the top; it follows the day you're reading as you
// scroll, and tapping a day glides there. The address (#/today/<day>) and
// S.viewDay follow along, so new bookings default to the day in view.

const dayLabel = (d, days, today) => `${d === today ? 'Today · ' : ''}${fmtDate(d)}${days.includes(d) ? ` · Day ${days.indexOf(d) + 1} of ${days.length}` : ''}`;

/** One day of the trip: its plans, and for today the Now panel (the plan on now is outlined, finished ones faded). */
function daySection(d, { today, now, nn, days, wx, ski }) {
  const ag = dayAgenda(S.items, d, bufferPct());
  const isToday = d === today;
  const nowKeys = new Set((isToday ? nn?.current || [] : []).map((c) => evKey(c.ev)));
  let rows = '';
  for (const ev of ag.events) {
    const exact = ev.kind === 'depart' ? journeyMs(withZones(ev.item)) : null;
    const over = exact ? Date.now() >= exact[1] : eventSpan(ev)[1] <= now;
    const state = d < today ? 'past' : !isToday ? '' : nowKeys.has(evKey(ev)) ? 'now' : over ? 'past' : '';
    rows += eventRow(ev, { live: true, state });
  }
  return `<section class="day ${isToday ? 'is-today' : ''} ${d < today ? 'is-past' : ''}" id="day-${d}" data-day="${d}">
    <h2 class="day-h"><span>${isToday ? '<span class="day-today">Today</span> ' : ''}${esc(fmtDate(d))}</span>${days.includes(d) ? `<span class="muted small">Day ${days.indexOf(d) + 1}</span>` : ''}</h2>
    ${wxLine(wx?.days[d], ski)}
    ${isToday ? nowPanel(nn, now, today, ag) : ''}
    ${isToday ? todosDueHtml(today) : ''}
    ${isToday ? sosLine() : ''}
    ${ag.events.length ? `<ol class="timeline">${rows}</ol>`
      : `<div class="empty day-empty"><p>Nothing planned for this day.</p>${canEdit() ? `<button type="button" class="btn small ghost" data-add data-add-day="${d}">Add something</button>` : ''}</div>`}
    ${ag.events.some((e) => e.kind === 'drive') ? `<p class="hint muted">Drive times are estimates without live traffic, plus ${bufferPct()}% buffer (change in Settings).</p>` : ''}
  </section>`;
}

// ---------- countdown to the trip ----------

const CD_UNITS = [['d', 'day', 'days'], ['h', 'hour', 'hours'], ['m', 'min', 'mins'], ['s', 'sec', 'secs']];
const cdValue = (u, v) => (u === 'd' ? String(v) : String(v).padStart(2, '0'));
function countdownHtml({ at, item }) {
  const t = TYPES[item?.type];
  const parts = splitDuration(new Date(at).getTime() - Date.now());
  const what = item ? `${t?.icon || '📌'} ${esc(itemTitle(item))} · ${esc(fmtDate(datePart(at)))}, ${esc(timePart(at))}` : `${esc(fmtDate(datePart(at)))}`;
  return `<section class="countdown" data-countdown="${esc(at)}" role="timer" aria-live="off">
    <p class="cd-label">${esc(S.meta.name || 'Your trip')} starts in</p>
    <div class="cd-units${parts.d === 0 ? ' no-days' : ''}">${CD_UNITS.map(([u, one, many]) => `<span class="cd-unit"><b data-u="${u}">${cdValue(u, parts[u])}</b><small data-l="${u}">${parts[u] === 1 ? one : many}</small></span>`).join('')}</div>
    <p class="cd-sub small">${what}</p>
  </section>`;
}
/** Update the numbers in place every second (no re-render). */
function tickCountdown() {
  const box = $('[data-countdown]', main);
  if (!box) return;
  const left = new Date(box.dataset.countdown).getTime() - Date.now();
  if (left <= 0) { render({ fromData: true }); return; }
  const parts = splitDuration(left);
  $('.cd-units', box).classList.toggle('no-days', parts.d === 0);
  for (const [u, one, many] of CD_UNITS) {
    const b = $(`[data-u="${u}"]`, box);
    const v = cdValue(u, parts[u]);
    if (b.textContent !== v) b.textContent = v;
    $(`[data-l="${u}"]`, box).textContent = parts[u] === 1 ? one : many;
  }
  box.setAttribute('aria-label', `${parts.d} days, ${parts.h} hours, ${parts.m} minutes to go`);
}
setInterval(tickCountdown, 1000);

function renderToday(arg) {
  if (loadingOrMissing()) return;
  const span = tripSpan(S.meta, S.items);
  const today = localDate();
  const days = dateRange(span.start, span.end);
  const focus = /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : defaultDay(span, today);
  // Days shown: the trip, plus a day you asked for outside it.
  const shown = days.includes(focus) || !focus ? days : [...days, focus].sort();
  S.viewDay = focus;
  const now = localDateTime();
  const nn = shown.includes(today) ? nowAndNext(S.items.map(withZones), now, bufferPct(), Date.now()) : null;
  const ski = isSkiTrip(S.meta, S.items, S.packing);
  const wxPlaces = weatherPlaces(S.items, shown, tripDestination(S.meta, S.items));
  const wx = cachedWeather(wxPlaces);

  let banner = '';
  const cd = span.start && today <= span.start ? countdownTarget(S.meta, S.items) : null;
  if (cd && new Date(cd.at).getTime() > Date.now()) {
    banner = countdownHtml(cd);
  } else if (span.start && today < span.start) {
    const n = daysBetween(today, span.start);
    banner = `<p class="banner">Trip starts in ${n} day${n === 1 ? '' : 's'}.</p>`;
  } else if (span.end && today > span.end) {
    banner = '<p class="banner">This trip is over.</p>';
  }

  const strip = shown.length > 1 && shown.length <= 90 ? `<nav class="daystrip" aria-label="Trip days">${shown.map((d) => `
      <a href="#/today/${d}" data-day="${d}" class="${d === focus ? 'sel' : ''} ${d === today ? 'today' : ''}" ${d === focus ? 'aria-current="date"' : ''}>
        <small>${esc(fmtDate(d).split(' ')[0])}</small><b>${Number(d.slice(8))}</b><small>${days.includes(d) ? `Day ${days.indexOf(d) + 1}` : '&nbsp;'}</small></a>`).join('')}</nav>` : '';

  main.innerHTML = `
    <div class="today-head">
      <h1 class="day-label" id="day-label">${esc(dayLabel(focus, days, today))}</h1>
      ${strip}
    </div>
    ${banner}
    ${S.items.length ? tilesToggle({ refresh: true }) : ''}
    ${shown.length ? shown.map((d) => daySection(d, { today, now, nn, days, wx, ski })).join('')
      : `<div class="empty"><p>Nothing planned yet.</p>${canEdit() ? '<button type="button" class="btn" data-add>Add something</button>' : ''}</div>`}
    ${wxNote(wx, ski)}
    <div class="days-end" aria-hidden="true"></div>`;
  wireDayScroll(days, today);
  loadWeather(wxPlaces, ski, today);
  autoCheckFlights();
}

// ---------- weather (Open-Meteo) ----------

const imperial = () => S.settings.unit === 'mi';
function wxLine(w, ski) {
  const bits = weatherBits(w, { ski, imperial: imperial() });
  if (!bits.length) return '';
  const spans = (list) => list.map((b) => `<span>${esc(b)}</span>`).join('');
  const snow = ski ? snowBits(w, { imperial: imperial() }) : [];
  return `<div class="wx small">
    <p class="wx-main">${w.place ? `<span class="wx-place">📍 ${esc(w.place)}</span>` : ''}${spans(bits)}</p>
    ${snow.length ? `<p class="wx-snow">${spans(snow)}</p>` : ''}
  </div>`;
}
function wxNote(wx, ski) {
  if (!wx || !Object.keys(wx.days).length) return '';
  const m = (n) => `${n.toLocaleString()} m`;
  const depth = !ski ? ''
    : wx.ends ? ` · Snow depth: top is the highest ground within ${SLOPES_KM} km of ${esc(wx.place || 'where you stay')} (${m(wx.ends.top.elevation)}), valley the lowest (${m(wx.ends.valley.elevation)}). Weather-model estimates, not the resort's snow report`
      : ` · Snow depth is a model estimate${wx.elevation ? ` at ${m(wx.elevation)}` : ''}, not the resort's snow report`;
  return `<p class="wx-note muted small">Weather from <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>${depth} · updated ${esc(ago(wx.at))}</p>`;
}
let wxBusy = false;
const wxTried = new Map(); // places → last attempt
/** Fetch missing or stale forecasts in the background; redraw Today when new ones arrive. */
async function loadWeather(places, ski, today) {
  const key = JSON.stringify(places);
  if (wxBusy || !navigator.onLine || !Object.keys(places).length || Date.now() - (wxTried.get(key) || 0) < 5 * 60 * 1000) return;
  wxBusy = true;
  wxTried.set(key, Date.now());
  try {
    const changed = await refreshWeather(places, { today, ski });
    if (changed && S.trip && (parseRoute().name || 'today') === 'today' && !sheet.open) render({ fromData: true });
  } catch { /* no forecast right now: try again later */ } finally {
    wxBusy = false;
  }
}

let daySpy = null;
const headerBottom = () => ($('.topbar')?.offsetHeight || 0) + ($('.today-head', main)?.offsetHeight || 0);

/** Scroll so a day's heading sits just under the sticky day strip. */
function scrollToDay(d, smooth = false) {
  const sec = $(`#day-${d}`, main);
  if (!sec) return;
  const y = sec.getBoundingClientRect().top + window.scrollY - headerBottom() - 6;
  window.scrollTo({ top: Math.max(0, y), behavior: smooth ? 'smooth' : 'auto' });
}

/** The day strip follows the day being read; tapping a day glides to it. */
function wireDayScroll(days, today) {
  // The day strip sticks just under the app's top bar.
  const head = $('.today-head', main);
  if (head) head.style.setProperty('--head-top', `${$('.topbar')?.offsetHeight || 0}px`);
  const strip = $('.daystrip', main);
  const label = $('#day-label', main);
  const select = (d) => {
    if (!d) return;
    S.viewDay = d;
    if (label) label.textContent = dayLabel(d, days, today);
    if (strip) {
      const cur = $('a.sel', strip);
      if (cur?.dataset.day !== d) {
        cur?.classList.remove('sel'); cur?.removeAttribute('aria-current');
        const next = $(`a[data-day="${d}"]`, strip);
        next?.classList.add('sel'); next?.setAttribute('aria-current', 'date');
        centerDayStrip(strip, { smooth: true });
      }
    }
    const hash = `#/today/${d}`;
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  };
  const spy = () => {
    if ((parseRoute().name || 'today') !== 'today') return;
    const sections = $$('.day', main);
    if (!sections.length) return;
    const line = headerBottom() + 12;
    let cur = sections[0];
    for (const sec of sections) { if (sec.getBoundingClientRect().top <= line) cur = sec; else break; }
    select(cur.dataset.day);
  };
  if (daySpy) window.removeEventListener('scroll', daySpy);
  let ticking = false;
  daySpy = () => { if (!ticking && !pageLocked()) { ticking = true; requestAnimationFrame(() => { ticking = false; spy(); }); } };
  window.addEventListener('scroll', daySpy, { passive: true });
  if (strip) {
    centerDayStrip(strip);
    strip.onclick = (e) => {
      const a = e.target.closest('a[data-day]');
      if (!a) return;
      e.preventDefault();
      scrollToDay(a.dataset.day, true);
      select(a.dataset.day);
    };
  }
}

/** Keep the selected day in view in the day strip (centred), and let a mouse wheel scroll it sideways. */
function centerDayStrip(strip, { smooth = false } = {}) {
  if (!strip) return;
  const sel = $('a.sel', strip);
  if (sel) {
    const offset = sel.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    const left = Math.max(0, strip.scrollLeft + offset - (strip.clientWidth - sel.offsetWidth) / 2);
    if (smooth && strip.scrollTo) strip.scrollTo({ left, behavior: 'smooth' }); else strip.scrollLeft = left;
  }
  if (strip.dataset.wheel) return;
  strip.dataset.wheel = '1';
  strip.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || strip.scrollWidth <= strip.clientWidth) return;
    const max = strip.scrollWidth - strip.clientWidth;
    if ((e.deltaY < 0 && strip.scrollLeft <= 0) || (e.deltaY > 0 && strip.scrollLeft >= max)) return; // let the page scroll at the ends
    e.preventDefault();
    strip.scrollLeft += e.deltaY;
  }, { passive: false });
}

// ---------- live checks (Claude + web search) ----------

const LIVE_KEY = 'tp:live';
const liveBusy = new Set();
const liveErr = new Map();
function liveGet(k) {
  try { return JSON.parse(localStorage.getItem(LIVE_KEY))?.[k] || null; } catch { return null; }
}
function liveSet(k, data) {
  try {
    const all = JSON.parse(localStorage.getItem(LIVE_KEY)) || {};
    all[k] = { data, at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 120) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 120).forEach((x) => delete all[x]);
    localStorage.setItem(LIVE_KEY, JSON.stringify(all));
  } catch { /* storage full: results just aren't kept */ }
}
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const liveKey = (kind, it) => (kind === 'flight'
  ? `flight:${it.id}:${it.number}:${it.start}`
  : `road:${it.id}:${it.start}:${it.from?.lat},${it.from?.lon}>${it.to?.lat},${it.to?.lon}`);

/**
 * A flight with its airports' time zones: saved on the booking (Find flight,
 * or added by a live check), else from the last airline-schedule status.
 */
function withZones(it) {
  if (it.type !== 'flight' || (it.from?.tz && it.to?.tz)) return it;
  const d = liveGet(liveKey('flight', it))?.data;
  if (!d?.depTz || !d?.arrTz) return it;
  return { ...it, from: { ...it.from, tz: it.from?.tz || d.depTz }, to: { ...it.to, tz: it.to?.tz || d.arrTz } };
}

/** Live box under a flight or drive tile on the Today screen. */
function liveHtml(ev) {
  const it = ev.item;
  const kind = it.type === 'flight' && ev.kind === 'depart' ? 'flight' : it.type === 'drive' ? 'road' : '';
  if (!kind) return '';
  const today = localDate();
  const date = datePart(it.start);
  const daysAway = daysBetween(today, date);
  if (daysAway < -1) return '';
  const wrap = (inner, cls = '') => `<div class="live ${cls}" data-live="${kind}" data-item="${esc(it.id)}">${inner}</div>`;
  if (kind === 'flight' && !it.number) return wrap('<span class="muted small">Add the flight number to check its live status.</span>');
  if (!aiOn()) {
    return wrap(`<span class="muted small">${kind === 'flight' ? 'Live flight status' : 'Road disruption checks'} need AI features. <a href="#/trip">Set up</a></span>`);
  }
  const k = liveKey(kind, it);
  if (liveBusy.has(k)) return wrap(`<span class="small" role="status">⏳ Checking ${kind === 'flight' ? 'flight status' : 'the route'}… (up to a minute)</span>`);
  const err = liveErr.get(k);
  const cached = liveGet(k);
  const btn = (label) => `<button type="button" class="link small" data-live-check="${kind}" data-item="${esc(it.id)}">${label}</button>`;
  if (kind === 'flight' && daysAway > LIVE_FLIGHT_DAYS && !cached) {
    return wrap(`<span class="muted small">Live status is checked automatically from ${esc(fmtDate(addDays(date, -LIVE_FLIGHT_DAYS)))}.</span>`);
  }
  if (!cached) {
    return wrap(`${err ? `<span class="error small">${esc(err)}</span>` : ''}${btn(kind === 'flight' ? '✈️ Check flight status' : '🚧 Check for delays on the route')}`);
  }
  const d = cached.data;
  const foot = `<span class="live-foot">${d.source ? `${esc(d.source)} · ` : ''}checked ${esc(ago(cached.at))} · ${btn('Refresh')}</span>`;
  if (kind === 'flight') {
    if (!d.found) return wrap(`<span class="small">No live status found yet. It usually appears closer to departure.</span>${foot}`);
    const map = {
      scheduled: ['🟢', 'Scheduled', 'ok'], on_time: ['🟢', 'On time', 'ok'], delayed: ['🟠', 'Delayed', 'warn'],
      boarding: ['🟢', 'Boarding', 'ok'], departed: ['🔵', 'Departed', 'info'], in_air: ['🔵', 'In the air', 'info'],
      landed: ['🔵', 'Landed', 'info'], cancelled: ['🔴', 'Cancelled', 'bad'], diverted: ['🔴', 'Diverted', 'bad'], unknown: ['⚪', 'Status unknown', ''],
    };
    let [dot, label, cls] = map[d.status] || map.unknown;
    if (d.status !== 'delayed' && d.delayMinutes >= 15 && ['scheduled', 'on_time', 'boarding'].includes(d.status)) [dot, label, cls] = ['🟠', 'Delayed', 'warn'];
    const head = `${label}${d.delayMinutes > 0 && cls === 'warn' ? ` ${fmtDuration(d.delayMinutes)}` : ''}${d.depEstimated && d.depEstimated !== d.depScheduled ? ` · departs ${t12(d.depEstimated)}` : ''}`;
    const details = [
      d.depTerminal && `Terminal ${d.depTerminal}`, d.depGate && `Gate ${d.depGate}`,
      (d.arrEstimated || d.arrScheduled) && `Arrives ${t12(d.arrEstimated || d.arrScheduled)}${d.arrTerminal ? ` (T${d.arrTerminal.replace(/^T(erminal)?\s*/i, '')})` : ''}`,
      d.baggage && `Baggage ${d.baggage}`,
    ].filter(Boolean).join(' · ');
    return wrap(`<strong class="small">${dot} ${esc(head)}</strong>${details ? `<span class="small">${esc(details)}</span>` : ''}${d.note ? `<span class="muted small">${esc(d.note)}</span>` : ''}${foot}`, cls);
  }
  const lv = { none: ['🟢', 'No known disruptions', 'ok'], minor: ['🟠', 'Some delays possible', 'warn'], major: ['🔴', 'Major disruption', 'bad'], unknown: ['⚪', 'Couldn\'t check', ''] }[d.level] || ['⚪', 'Unknown', ''];
  return wrap(`<strong class="small">${lv[0]} ${esc(lv[1])}${d.extraMinutes > 0 ? ` · allow ~${esc(fmtDuration(d.extraMinutes))} extra` : ''}</strong>
    ${d.summary ? `<span class="small">${esc(d.summary)}</span>` : ''}
    ${(d.issues || []).length ? `<ul class="live-issues">${d.issues.slice(0, 5).map((x) => `<li><b>${esc(x.road)}</b> ${esc(x.issue)}${x.when ? ` <span class="muted">(${esc(x.when)})</span>` : ''}</li>`).join('')}</ul>` : ''}
    ${d.roads?.length ? `<span class="muted small">Checked: ${esc(d.roads.join(', '))}. Live traffic: use Directions in Maps.</span>` : ''}${foot}`, lv[2]);
}

function refreshLive(kind, itemId) {
  const el = main.querySelector(`.live[data-live="${kind}"][data-item="${CSS.escape(itemId)}"]`);
  const it = S.items.find((i) => i.id === itemId);
  if (!it) return;
  if (!el) {
    // A compact tile: redraw Today so its status chip changes (not while a sheet is open).
    if (main.querySelector(`.ev[data-item="${CSS.escape(itemId)}"]`) && !sheet.open) render({ fromData: true });
    return;
  }
  const ev = eventsForItem(it, bufferPct()).find((e) => (kind === 'flight' ? e.kind === 'depart' : e.kind === 'drive'));
  if (ev) el.outerHTML = liveHtml(ev);
}

// ---------- refresh (pull down on Today, or ↻ Refresh) ----------

let refreshing = false;
const ptr = document.createElement('div');
ptr.className = 'ptr';
ptr.setAttribute('role', 'status');
ptr.setAttribute('aria-live', 'polite');
document.body.append(ptr);

/** Re-check what can change: live statuses already checked for this day, times, and app updates. */
async function refreshToday() {
  if (refreshing || !S.trip) return;
  refreshing = true;
  ptr.textContent = '↻ Refreshing…';
  ptr.className = 'ptr show busy';
  navigator.serviceWorker?.getRegistration?.().then((r) => r?.update()).catch(() => {});
  const tasks = [];
  if (aiOn()) {
    for (const ev of dayAgenda(S.items, S.viewDay || localDate(), bufferPct()).events) {
      const kind = ev.item.type === 'flight' && ev.kind === 'depart' ? 'flight' : ev.item.type === 'drive' ? 'road' : '';
      if (kind && liveGet(liveKey(kind, ev.item))) tasks.push(checkLive(kind, ev.item.id));
    }
  }
  render({ fromData: true });
  await Promise.allSettled(tasks);
  refreshing = false;
  ptr.className = 'ptr';
  render({ fromData: true });
  toast(tasks.length ? `Updated · ${tasks.length} live check${tasks.length === 1 ? '' : 's'} refreshed` : 'Up to date');
}

// To do: ticking a checkbox saves at once.
main.addEventListener('change', (e) => {
  const t = e.target.closest('[data-todo-toggle]');
  if (!t) return;
  const it = S.todos.find((x) => x.id === t.dataset.todoToggle);
  if (!it) return;
  const { doneAt, doneBy, ...rest } = it;
  writeTodo((b, id) => b.saveTodo(id, t.checked ? { ...rest, done: true, doneAt: new Date().toISOString(), ...(S.settings.name ? { doneBy: S.settings.name } : {}) } : { ...rest, done: false }));
});

// Packing: ticking a checkbox saves at once.
main.addEventListener('change', (e) => {
  const t = e.target.closest('[data-pk-toggle]');
  if (!t) return;
  const it = S.packing.find((x) => x.id === t.dataset.pkToggle);
  if (it) writePack((b, id) => b.savePack(id, { ...it, done: t.checked }));
});

// Pull down from the top of Today to refresh (iPhone home-screen apps have no built-in pull-to-refresh).
const PULL = 70;
let pull = null;
window.addEventListener('touchstart', (e) => {
  if (refreshing || sheet.open || (parseRoute().name || 'today') !== 'today' || window.scrollY > 0 || e.touches.length !== 1) { pull = null; return; }
  pull = { y0: e.touches[0].clientY, x0: e.touches[0].clientX, dy: 0 };
}, { passive: true });
window.addEventListener('touchmove', (e) => {
  if (!pull) return;
  const dy = e.touches[0].clientY - pull.y0;
  const dx = e.touches[0].clientX - pull.x0;
  if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || window.scrollY > 0) { pull.dy = 0; ptr.className = 'ptr'; return; }
  pull.dy = dy;
  ptr.style.setProperty('--pull', `${Math.min(dy, PULL * 1.6)}px`);
  ptr.textContent = dy >= PULL ? '↑ Release to refresh' : '↓ Pull to refresh';
  ptr.className = `ptr show pulling${dy >= PULL ? ' ready' : ''}`;
}, { passive: true });
window.addEventListener('touchend', () => {
  if (!pull) return;
  const go = pull.dy >= PULL;
  pull = null;
  if (go) refreshToday(); else ptr.className = 'ptr';
});

/**
 * Check live flight status automatically while the app is open: from
 * LIVE_FLIGHT_DAYS before departure until the flight lands, more often as
 * departure nears (see flightCheckDue). One at a time; after a failure,
 * waits 30 minutes before trying that flight again.
 */
const autoFailed = new Map();
let autoBusy = false;
async function autoCheckFlights() {
  if (autoBusy || !aiOn() || !navigator.onLine || document.visibilityState !== 'visible') return;
  const now = localDateTime();
  const due = S.items.filter((it) => {
    if (it.type !== 'flight' || !it.number || !it.start) return false;
    const k = liveKey('flight', it);
    if (liveBusy.has(k) || Date.now() - (autoFailed.get(k) || 0) < 30 * 60 * 1000) return false;
    const c = liveGet(k);
    return flightCheckDue(it.start, now, c && { at: c.at, status: c.data?.status });
  });
  if (!due.length) return;
  autoBusy = true;
  try {
    for (const it of due) {
      const k = liveKey('flight', it);
      await checkLive('flight', it.id);
      if (liveErr.has(k)) autoFailed.set(k, Date.now());
    }
  } finally {
    autoBusy = false;
  }
}

async function checkLive(kind, itemId) {
  const it = S.items.find((i) => i.id === itemId);
  if (!it || !aiOn()) return;
  const k = liveKey(kind, it);
  if (liveBusy.has(k)) return;
  liveBusy.add(k); liveErr.delete(k);
  refreshLive(kind, itemId);
  try {
    if (kind === 'flight') {
      // Airline schedule data first (real status, cheap); the AI web search if that can't say.
      if (flightDataOn() && /[A-Za-z]/.test(it.number)) {
        const fromSchedule = await fetchFlightSchedule(it.number, datePart(it.start))
          .then((list) => list.map((f) => statusFromSchedule(f, datePart(it.start))).find(Boolean))
          .catch(() => null);
        // Keep the airports' time zones on the booking, so flight times allow for the time difference.
        if (fromSchedule?.depTz && fromSchedule.arrTz && (!it.from?.tz || !it.to?.tz) && canEdit() && it.from && it.to) {
          const withTz = cleanItem({ ...it, from: { ...it.from, tz: it.from.tz || fromSchedule.depTz }, to: { ...it.to, tz: it.to.tz || fromSchedule.arrTz } });
          write((b, id) => b.saveItem(id, withTz)).catch(() => {});
        }
        if (fromSchedule && fromSchedule.status !== 'unknown') { liveSet(k, fromSchedule); return; }
      }
      const data = await flightStatus(await aiAuth(), {
        // "117" + airline "BA" → "BA 117", so the search finds the right flight.
        number: /[A-Za-z]/.test(it.number) ? it.number : `${it.provider || ''} ${it.number}`.trim(),
        airline: it.provider, from: it.from?.name, to: it.to?.name,
        date: datePart(it.start), depTime: timePart(it.start), now: localDateTime(),
      });
      liveSet(k, data);
    } else {
      const roads = await routeRoads(it.from, it.to).catch(() => []);
      const data = await roadConditions(await aiAuth(), {
        from: it.from?.name, to: it.to?.name, date: datePart(it.start), time: timePart(it.start), roads, now: localDateTime(),
      });
      liveSet(k, { ...data, roads });
    }
  } catch (err) {
    liveErr.set(k, friendlyError(err));
  } finally {
    liveBusy.delete(k);
    refreshLive(kind, itemId);
  }
}

// ---------- ideas (places to maybe do) ----------

const PLACE_ICON = { attraction: '🏛️', restaurant: '🍽️', cafe: '☕', bar: '🍸', shopping: '🛍️', event: '🎟️', outdoors: '🌳', other: '📍' };
function mapSearchUrl(q) {
  return useApple() ? `https://maps.apple.com/?q=${encodeURIComponent(q)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
const ideasList = () => (Array.isArray(S.meta.ideas) ? S.meta.ideas : []);

/** Save a suggested place to the trip's shared Ideas list. */
async function saveIdea(p, source) {
  if (isSavedIdea(ideasList(), p.name)) { toast('Already in Ideas'); return false; }
  const idea = cleanItem({
    id: uid(12), name: p.name, category: p.category, why: p.why, when: p.when, address: p.address,
    source, addedBy: S.settings.name, addedAt: new Date().toISOString(),
  });
  try { await write((b, id) => b.addIdea(id, idea)); } catch { return false; }
  toast('Saved to Ideas (Plan → 💡 Ideas)');
  return true;
}

/** Open a new activity pre-filled from a suggested place (found on the map if possible). */
async function placeToPlan(x, { day, onSaved } = {}) {
  toast('Finding it on the map…');
  const label = x.address ? `${x.name}, ${x.address}` : x.name;
  let place = { name: label.slice(0, 200) };
  try {
    const [hit] = await searchPlaces(label, { near: searchNear() });
    const hit2 = hit || (x.address ? (await searchPlaces(x.address, { near: searchNear() }))[0] : null);
    if (hit2) place = { ...placeToSave(hit2), name: (hit2.title && hit2.sub ? hit2.name : `${x.name}, ${x.address || hit2.name}`).slice(0, 200) };
  } catch { /* keep the name only */ }
  const d = day || S.viewDay || defaultDay(tripSpan(S.meta, S.items), localDate());
  const type = ['restaurant', 'cafe', 'bar'].includes(x.category) ? 'restaurant' : 'activity';
  openItemForm(type, null, { title: x.name, place, start: `${d}T${guessTime(x.when)}`, notes: x.why }, { onSaved });
}

/** On Plan: a card that opens the Ideas screen. */
function ideasCard() {
  const n = ideasList().length;
  return `<a class="card pack-card ideas-link" href="#/ideas">
    <span class="pack-card-title"><strong>💡 Ideas</strong>
      <span class="muted small">${n ? `${n} saved` : 'Places you might go'}</span></span>
    <span aria-hidden="true" class="chev">›</span></a>`;
}

const IDEA_KINDS = { attraction: 'Attraction', restaurant: 'Restaurant', cafe: 'Café', bar: 'Bar', shopping: 'Shopping', event: 'Event', outdoors: 'Outdoors', other: 'Other' };

function renderIdeas() {
  if (loadingOrMissing()) return;
  const ideas = ideasList();
  main.innerHTML = `<div class="pk-top"><a class="iconbtn" href="#/plan" aria-label="Back to Plan">‹</a><h1>💡 Ideas</h1></div>
    <p class="muted">${ideas.length ? `${ideas.length} saved` : 'Restaurants, activities and places you might do. Everyone on the trip sees them.'}</p>
    ${canEdit() ? `<form class="card form pk-add" id="idea-add">
      <h2>Add an idea</h2>
      <input name="name" placeholder="e.g. Dishoom, sunset boat trip" autocomplete="off" aria-label="Name" maxlength="120" required>
      <div class="two">
        <label>Kind<select name="category">${Object.entries(IDEA_KINDS).map(([k, l]) => `<option value="${k}">${PLACE_ICON[k]} ${l}</option>`).join('')}</select></label>
        <label>When (optional)<input name="when" maxlength="60" autocomplete="off" placeholder="e.g. Thu lunch"></label>
      </div>
      <details class="small idea-more"><summary>Address and notes</summary>
        <label>Address or area<input name="address" maxlength="200" autocomplete="off"></label>
        <label>Why / notes<textarea name="why" rows="2" maxlength="300"></textarea></label>
      </details>
      <button class="btn">Add</button>
    </form>` : ''}
    ${aiOn() ? '<p class="muted small">Tip: ask in the 💬 chat, e.g. "where should we eat near the hotel?", then tap ☆ Save idea.</p>' : ''}
    ${ideas.length ? `<section class="card ideas-card" id="ideas"><ul class="ideas-list">${ideas.map((x) => `<li>
      <span class="idea-icon" aria-hidden="true">${PLACE_ICON[x.category] || '📍'}</span>
      <span class="idea-body"><strong>${esc(x.name)}</strong>${x.when ? ` <span class="muted small">· ${esc(x.when)}</span>` : ''}
        ${x.why ? `<span class="small">${esc(x.why)}</span>` : ''}
        ${x.address ? `<span class="muted small">${esc(x.address)}</span>` : ''}
        ${x.addedBy ? `<span class="muted small">Saved by ${esc(x.addedBy)}</span>` : ''}
        <span class="idea-actions"><a class="small" href="${esc(mapSearchUrl(x.address ? `${x.name}, ${x.address}` : x.name))}" target="_blank" rel="noopener">Map</a>
        ${canEdit() ? `<button type="button" class="link small" data-idea-plan="${esc(x.id)}">＋ Add to plan</button>
        <button type="button" class="link small danger-link" data-idea-remove="${esc(x.id)}">Remove</button>` : ''}</span></span></li>`).join('')}</ul></section>`
      : '<p class="empty" id="ideas-empty">No ideas yet.</p>'}`;
  const form = $('#idea-add');
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const p = Object.fromEntries(['name', 'category', 'when', 'address', 'why'].map((k) => [k, String(fd.get(k) || '').trim()]));
    if (!p.name) return;
    if (await saveIdea(p, 'manual')) { form.reset(); form.elements.name.focus(); }
  };
}

// ---------- To do ----------

/** To-do writes are open to everyone on the trip (view link included), like packing. */
async function writeTodo(fn) {
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); return; }
  const p = fn(backend(), S.trip.id);
  if (S.trip.kind === 'cloud') {
    p.catch((e) => toast(e.code === 'permission-denied'
      ? 'The to-do list needs the updated database rules (see README: paste firestore.rules again).'
      : `Not saved: ${e.message}`));
    return;
  }
  try { await p; } catch (e) { toast(e.message); throw e; }
}

/** Add a to-do ({text, due, who, note}); returns false if it's already there. */
function addTodo(t, source = 'manual') {
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); return false; }
  if (hasTodo(S.todos, t.text)) { toast('That\'s already on the to-do list'); return false; }
  const todo = cleanItem({ id: uid(16), text: String(t.text).trim().slice(0, 200), due: t.due, who: t.who, note: t.note, done: false, source, at: new Date().toISOString(), by: S.settings.name });
  writeTodo((b, id) => b.saveTodo(id, todo));
  return true;
}

function todoCard() {
  const pr = todoProgress(S.todos);
  const today = localDate();
  const due = S.todos.filter((t) => !t.done && t.due && t.due <= today).length;
  return `<a class="card pack-card todo-card" href="#/todo">
    <span class="pack-card-title"><strong>✅ To do</strong>
      <span class="muted small">${pr.total ? `${pr.done} of ${pr.total} done${due ? ` · <span class="warn-text">${due} due</span>` : ''}` : 'Things to sort out'}</span></span>
    ${pr.total ? `<span class="meter small-meter"><span style="width:${Math.round((pr.done / pr.total) * 100)}%"></span></span>` : ''}
    <span aria-hidden="true" class="chev">›</span></a>`;
}

/** On Today: to-dos that are due or overdue. */
function todosDueHtml(today) {
  const due = sortTodos(S.todos).open.filter((t) => t.due && t.due <= today);
  if (!due.length) return '';
  return `<a class="todo-due" href="#/todo">✅ <strong>${due.length} to-do${due.length === 1 ? '' : 's'} due</strong>
    <span class="muted small">${esc(due.slice(0, 2).map((t) => t.text).join(' · '))}${due.length > 2 ? ' …' : ''}</span></a>`;
}

const todoPrefKey = () => `tp:todo:${S.trip?.id}`;
const todoShowDone = () => { try { return localStorage.getItem(todoPrefKey()) !== 'hide'; } catch { return true; } };

function renderTodos() {
  if (loadingOrMissing()) return;
  const today = localDate();
  const { open, done } = sortTodos(S.todos);
  const pr = todoProgress(S.todos);
  const showDone = todoShowDone();
  const people = splitPacking(S.packing).people.map((p) => p.name);
  const row = (t) => {
    const d = t.done ? { text: '', cls: '' } : dueInfo(t.due, today);
    const meta = [d.text && `<span class="due ${d.cls}">${esc(d.text)}</span>`, t.who && `👤 ${esc(t.who)}`,
      t.source === 'chat' && '💬 from the chat', t.done && t.doneBy && `done by ${esc(t.doneBy)}`].filter(Boolean);
    return `<li class="pk todo ${t.done ? 'done' : ''}">
      <label><input type="checkbox" data-todo-toggle="${esc(t.id)}" ${t.done ? 'checked' : ''}>
        <span class="todo-body"><span class="pk-name">${esc(t.text)}</span>
          ${t.note ? `<span class="muted small">${esc(t.note)}</span>` : ''}
          ${meta.length ? `<span class="todo-meta small">${meta.join(' · ')}</span>` : ''}</span></label>
      <button type="button" class="iconbtn small pk-del" data-todo-edit="${esc(t.id)}" aria-label="Edit ${esc(t.text)}">✎</button>
      <button type="button" class="iconbtn small pk-del" data-todo-del="${esc(t.id)}" aria-label="Remove ${esc(t.text)}">✕</button></li>`;
  };
  main.innerHTML = `<div class="pk-top"><a class="iconbtn" href="#/plan" aria-label="Back to Plan">‹</a><h1>✅ To do</h1></div>
    <p class="muted">${pr.total ? `${pr.done} of ${pr.total} done` : 'Things to book, buy or sort out. Everyone on the trip shares this list.'}</p>
    ${pr.total ? `<div class="meter"><span style="width:${Math.round((pr.done / pr.total) * 100)}%"></span></div>` : ''}
    <form class="card form pk-add" id="todo-add">
      <h2>Add a to-do</h2>
      <input name="text" placeholder="e.g. Book the airport transfer" autocomplete="off" aria-label="What to do" maxlength="200" required>
      <div class="two">
        <label>Do by (optional)<input type="date" name="due"></label>
        <label>Who (optional)<input name="who" list="todo-people" autocomplete="off" maxlength="40" placeholder="Anyone"></label>
      </div>
      <datalist id="todo-people">${people.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <button class="btn">Add</button>
    </form>
    ${aiOn() ? '<p class="muted small">Tip: ask in the 💬 chat, e.g. "what do we still need to book?" or "add renewing the passports to the to-do list".</p>' : ''}
    ${open.length ? `<section class="card"><h2>To do <span class="muted small">${open.length}</span></h2><ul class="pk-list">${open.map(row).join('')}</ul></section>`
      : pr.total ? '<p class="empty">All done ✓</p>' : ''}
    ${done.length ? `<section class="card"><h2 class="todo-done-head">Done <span class="muted small">${done.length}</span>
      <button type="button" class="link small" data-todo-showdone>${showDone ? 'Hide' : 'Show'}</button></h2>
      ${showDone ? `<ul class="pk-list">${done.map(row).join('')}</ul>
      <p class="small"><button type="button" class="link small danger-link" data-todo-cleardone>Remove done items</button></p>` : ''}</section>` : ''}`;
  $('#todo-add').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const text = String(fd.get('text') || '').trim();
    if (!text) return;
    if (addTodo({ text, due: fd.get('due'), who: String(fd.get('who') || '').trim() })) {
      e.target.reset();
      e.target.elements.text.focus();
      toast('Added to the to-do list');
    }
  };
}

function openTodoEdit(t) {
  const people = splitPacking(S.packing).people.map((p) => p.name);
  openSheet(`<form class="form" id="todo-edit">
    <div class="sheet-head"><h2>✎ Edit to-do</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <label>What to do<input name="text" value="${esc(t.text)}" maxlength="200" required autocomplete="off"></label>
    <div class="two">
      <label>Do by<input type="date" name="due" value="${esc(t.due || '')}"></label>
      <label>Who<input name="who" list="todo-people-edit" value="${esc(t.who || '')}" maxlength="40" autocomplete="off"></label>
    </div>
    <datalist id="todo-people-edit">${people.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <label>Notes<textarea name="note" rows="3" maxlength="500">${esc(t.note || '')}</textarea></label>
    <div class="row"><span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div>
  </form>`, 'Edit to-do');
  $('#todo-edit').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const text = String(fd.get('text') || '').trim();
    if (!text) return;
    const { due, who, note, ...rest } = t;
    writeTodo((b, id) => b.saveTodo(id, cleanItem({ ...rest, text, due: fd.get('due'), who: String(fd.get('who') || '').trim(), note: String(fd.get('note') || '').trim() })));
    closeSheet();
  };
}

// ---------- Safety & documents ----------
// Emergency numbers, travel advice, insurance and other documents. Kept in
// the trip itself (and its attachments), so it's there offline too.

const essentialsList = () => (Array.isArray(S.meta.essentials) ? S.meta.essentials : []);
const SAFETY_KEY = () => `safety:${S.trip?.id}`;
const safetyPlace = () => tripDestination(S.meta, S.items) || EMERGENCY[tripCountry(S.meta, S.items)]?.name || '';
/** The latest advice check: shared on the trip when you can edit, else on this phone. */
function safetySaved() {
  const a = S.meta.safety?.data ? S.meta.safety : null;
  const b = liveGet(SAFETY_KEY());
  return [a, b].filter(Boolean).sort((x, y) => (y.at || 0) - (x.at || 0))[0] || null;
}

/** For the chat: insurance and contacts (no passport or licence numbers). */
function essentialsContext() {
  const c = EMERGENCY[tripCountry(S.meta, S.items)];
  const lines = essentialsList().filter((x) => ['insurance', 'contact', 'medical', 'other', 'health'].includes(x.kind)).map((x) => {
    const k = DOC_KINDS[x.kind] || DOC_KINDS.other;
    return `- ${k.label}: ${x.title}${x.kind === 'insurance' && x.ref ? `, policy ${x.ref}` : ''}${x.phone ? `, phone ${x.phone}` : ''}${x.notes ? ` (${x.notes.slice(0, 200)})` : ''}`;
  });
  const out = [];
  if (c) out.push(`Emergency number in ${c.name}: ${c.main}${(c.more || []).length ? ` (${c.more.map(([l, n]) => `${l} ${n}`).join(', ')})` : ''}.`);
  if (lines.length) out.push('Safety & documents saved on the trip:', ...lines);
  const sv = safetySaved();
  if (sv?.data?.headline) out.push(`Travel advice (checked ${new Date(sv.at).toISOString().slice(0, 10)}): ${sv.data.headline}`);
  return out.length ? `\n\n${out.join('\n')}` : '';
}

function safetyCard() {
  const docs = essentialsList().filter((x) => x.kind !== 'contact').length;
  const c = EMERGENCY[tripCountry(S.meta, S.items)];
  const bits = [c && `Emergency ${c.main}`, docs && `${docs} document${docs === 1 ? '' : 's'}`].filter(Boolean);
  return `<a class="card pack-card safety-link" href="#/safety">
    <span class="pack-card-title"><strong>🛟 Safety &amp; docs</strong>
      <span class="muted small">${bits.length ? esc(bits.join(' · ')) : 'Insurance &amp; emergency numbers'}</span></span>
    <span aria-hidden="true" class="chev">›</span></a>`;
}

function sosLine() {
  const c = EMERGENCY[tripCountry(S.meta, S.items)];
  return `<p class="sos-line small">🛟 ${c ? `Emergency in ${esc(c.name)}: <a href="tel:${esc(c.main)}"><strong>${esc(c.main)}</strong></a> · ` : ''}<a href="#/safety">Safety &amp; documents</a></p>`;
}

const SAFETY_ADVISOR = () => {
  const cur = homeCurrency(S.meta);
  if (cur === 'USD') return 'US State Department travel advisories';
  return cur === 'GBP' ? 'UK Foreign Office (FCDO) travel advice' : 'their own government\'s official travel advice (use the UK FCDO and US State Department if unsure)';
};

const ADVICE_OPEN_KEY = 'tp:adviceOpen';
/** Open by default until there's advice to read; after that, as you left it. */
function adviceOpen() {
  try { const v = localStorage.getItem(ADVICE_OPEN_KEY); if (v) return v === '1'; } catch { /* ignore */ }
  return !safetySaved();
}
function setAdviceOpen(on) { try { localStorage.setItem(ADVICE_OPEN_KEY, on ? '1' : '0'); } catch { /* ignore */ } }

function safetyHtml(code) {
  const c = EMERGENCY[code];
  const links = `<p class="small safety-links">Official advice: <a href="${esc(fcdoUrl(code))}" target="_blank" rel="noopener">UK Foreign Office${c ? ` – ${esc(c.name)}` : ''}</a> · <a href="${esc(STATE_DEPT_URL)}" target="_blank" rel="noopener">US State Department</a></p>`;
  const sv = safetySaved();
  const lvl = sv ? SAFETY_LEVELS[sv.data.level] || SAFETY_LEVELS.unknown : null;
  const head = `<summary><h2>🧭 Travel advice</h2>${lvl ? `<span class="safety-badge ${lvl.cls}"><span aria-hidden="true">${lvl.icon}</span> ${esc(lvl.label)}</span>` : ''}<span class="chev" aria-hidden="true">⌄</span></summary>`;
  if (!aiOn()) return `${head}<p class="muted small">Check the official advice before you go and again shortly before you travel. With AI features on (<a href="#/trip">Settings</a>), the app can summarise the current advice for you.</p>${links}`;
  if (liveBusy.has(SAFETY_KEY())) return `${head}<p class="small" role="status">⏳ Reading the current official travel advice… (up to a minute)</p>${links}`;
  const err = liveErr.get(SAFETY_KEY());
  const saved = safetySaved();
  const btn = (label) => `<button type="button" class="${saved ? 'link small' : 'btn'}" data-safety-check ${navigator.onLine ? '' : 'disabled'}>${label}</button>`;
  if (!saved) {
    return `${head}<p class="muted small">Get a short summary of the current official advice for ${esc(safetyPlace() || 'your destination')}: safety level, warnings, entry rules and health.</p>
      ${err ? `<p class="error small">${esc(err)}</p>` : ''}
      ${navigator.onLine ? '' : '<p class="muted small">📵 Needs an internet connection.</p>'}
      ${btn('🧭 Check current travel advice')}${links}`;
  }
  const d = saved.data;
  const lv = SAFETY_LEVELS[d.level] || SAFETY_LEVELS.unknown;
  const list = (title, xs) => ((xs || []).length ? `<h3>${title}</h3><ul class="safety-list">${xs.slice(0, 6).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '');
  const nums = !c && (d.emergency || []).length ? `<h3>Emergency numbers (from the advice)</h3><ul class="sos-list">${d.emergency.slice(0, 6).map((x) => `<li><span>${esc(x.label)}</span>${telHref(x.number) ? `<a href="${esc(telHref(x.number))}">${esc(x.number)}</a>` : esc(x.number)}</li>`).join('')}</ul>` : '';
  return `${head}
    ${d.country ? `<p class="muted small">For ${esc(d.country)}</p>` : ''}
    ${d.headline ? `<p>${esc(d.headline)}</p>` : ''}
    ${list('Safety', d.advice)}${list('Entry requirements', d.entry)}${list('Health', d.health)}${nums}
    ${err ? `<p class="error small">${esc(err)}</p>` : ''}
    <p class="muted small">AI summary of ${d.sourceUrl && /^https:\/\//.test(d.sourceUrl) ? `<a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener">${esc(d.source || 'official advice')}</a>` : esc(d.source || 'official advice')}${d.updated ? ` (updated ${esc(d.updated)})` : ''}. Always check the official page before you travel. Checked ${esc(ago(saved.at))} · ${btn('Refresh')}</p>
    ${links}`;
}

async function checkSafety() {
  const k = SAFETY_KEY();
  if (liveBusy.has(k) || !aiOn()) return;
  if (!navigator.onLine) { toast('Checking travel advice needs an internet connection'); return; }
  liveBusy.add(k); liveErr.delete(k);
  setAdviceOpen(true);
  const paint = () => { const el = $('#safety-advice', main); if (el) el.innerHTML = safetyHtml(tripCountry(S.meta, S.items)); };
  paint();
  try {
    const span = tripSpan(S.meta, S.items);
    const data = await travelSafety(await aiAuth(), {
      place: safetyPlace(), country: EMERGENCY[tripCountry(S.meta, S.items)]?.name || '',
      dates: span.start ? `${fmtDate(span.start)} – ${fmtDate(span.end || span.start)}` : '', advisor: SAFETY_ADVISOR(), now: localDateTime(),
    });
    const rec = { data, at: Date.now(), place: safetyPlace() };
    liveSet(k, data);
    if (canEdit() && !onOfflineCopy()) write((b, id) => b.saveMeta(id, { safety: rec })).catch(() => {});
  } catch (err) {
    liveErr.set(k, friendlyError(err));
  } finally {
    liveBusy.delete(k);
    paint();
  }
}

function essentialRow(x) {
  const k = DOC_KINDS[x.kind] || DOC_KINDS.other;
  const files = S.files.filter((f) => f.itemId === x.id).length;
  const tel = telHref(x.phone);
  return `<li class="ess">
    <span class="ess-icon" aria-hidden="true">${k.icon}</span>
    <span class="ess-body"><strong>${esc(x.title || k.label)}</strong>
      ${x.title && x.title !== k.label && x.kind !== 'contact' ? `<span class="muted small">${esc(k.label)}</span>` : ''}
      ${x.ref ? `<span class="small">${esc(k.ref)}: <span class="ess-ref">${esc(x.ref)}</span></span>` : ''}
      ${x.phone ? `<span class="small">${tel ? `<a href="${esc(tel)}">📞 ${esc(x.phone)}</a>` : esc(x.phone)}${k.phone && x.kind !== 'contact' ? ` <span class="muted">· ${esc(k.phone)}</span>` : ''}</span>` : ''}
      ${x.notes ? `<span class="small ess-notes">${esc(x.notes)}</span>` : ''}
      ${files ? `<span class="small muted">📎 ${files} attached</span>` : ''}
      ${S.files.some((f) => f.itemId === x.id && isImage(f.type)) ? `<span class="ess-thumbs" data-thumbs="${esc(x.id)}"></span>` : ''}</span>
    <button type="button" class="btn small ghost" data-ess-open="${esc(x.id)}" aria-label="Open ${esc(x.title || k.label)}">${canEdit() ? 'Edit' : 'Open'}</button></li>`;
}

function renderSafety() {
  if (loadingOrMissing()) return;
  const code = tripCountry(S.meta, S.items);
  const c = EMERGENCY[code];
  const all = essentialsList();
  const docs = all.filter((x) => x.kind !== 'contact');
  const contacts = all.filter((x) => x.kind === 'contact');
  const fromBookings = bookingPhones(S.items);
  const mainLabel = c ? (c.more || []).find(([, n]) => n === c.main)?.[0] || 'All emergencies' : '';
  const others = c ? (c.more || []).filter(([, n]) => n !== c.main) : [];
  const countries = Object.entries(EMERGENCY).sort((a, b) => a[1].name.localeCompare(b[1].name));
  const hasInsurance = docs.some((x) => x.kind === 'insurance');
  main.innerHTML = `<div class="pk-top"><a class="iconbtn" href="#/plan" aria-label="Back to Plan">‹</a><h1>🛟 Safety &amp; documents</h1></div>
    <p class="muted">Emergency numbers, travel advice, insurance and important documents. Saved with the trip, so they're on your phone without signal too.</p>
    <section class="card sos" id="sos">
      <h2>🚨 Emergency numbers${c ? ` · ${esc(c.name)}` : ''}</h2>
      ${c ? `<a class="btn sos-call" href="tel:${esc(c.main)}">📞 Call ${esc(c.main)} <small>${esc(mainLabel)}</small></a>
        ${others.length ? `<ul class="sos-list">${others.map(([l, n]) => `<li><span>${esc(l)}</span><a href="tel:${esc(n)}">${esc(n)}</a></li>`).join('')}</ul>` : ''}`
      : '<p class="muted small">Choose the country to see its emergency numbers.</p>'}
      ${canEdit() ? `<label class="small sos-country">Country<select id="sos-country">
        <option value="">${S.meta.country ? 'Work it out from the bookings' : `From the bookings${c ? ` (${esc(c.name)})` : ''}`}</option>
        ${countries.map(([k, v]) => `<option value="${k}" ${S.meta.country === k ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : ''}
      <p class="muted small">From the app's built-in list: check locally when you arrive. In Europe, 112 works from any mobile, even without a SIM.</p>
    </section>
    <details class="card safety" id="safety-advice" ${adviceOpen() ? 'open' : ''}>${safetyHtml(code)}</details>
    <section class="card ess-card" id="ess-docs">
      <h2>📄 Documents</h2>
      ${docs.length ? `<ul class="ess-list">${docs.map(essentialRow).join('')}</ul>` : '<p class="muted small">Travel insurance, passports, health cards (GHIC / EHIC), visas, driving licences… Add the numbers and attach a photo or PDF.</p>'}
      ${canEdit() ? `<div class="row wrap">${hasInsurance ? '' : '<button type="button" class="btn small" data-ess-add="insurance">＋ Travel insurance</button>'}
        <button type="button" class="btn small ghost" data-ess-add="${hasInsurance ? 'passport' : 'other'}">＋ Add document</button></div>` : ''}
    </section>
    <section class="card ess-card" id="ess-contacts">
      <h2>☎️ Contacts</h2>
      ${contacts.length ? `<ul class="ess-list">${contacts.map(essentialRow).join('')}</ul>` : '<p class="muted small">Insurer helpline, embassy or consulate, family at home, the chalet host…</p>'}
      ${fromBookings.length ? `<h3>From your bookings</h3><ul class="sos-list">${fromBookings.map((b) => `<li><span>${TYPES[b.type]?.icon || '📌'} ${esc(b.title)}</span><a href="${esc(telHref(b.phone))}">${esc(b.phone)}</a></li>`).join('')}</ul>` : ''}
      ${canEdit() ? '<button type="button" class="btn small ghost" data-ess-add="contact">＋ Add contact</button>' : ''}
    </section>`;
  // Small previews of photos (passport page, cards…); tap to open the document.
  $$('[data-thumbs]', main).forEach(async (box) => {
    const id = box.dataset.thumbs;
    for (const f of S.files.filter((y) => y.itemId === id && isImage(y.type)).slice(0, 3)) {
      try {
        const url = urlFor(f, await loadDoc(f));
        if (!box.isConnected) return;
        box.insertAdjacentHTML('beforeend', `<button type="button" class="ess-thumb" data-ess-open="${esc(id)}" aria-label="Open ${esc(f.name)}"><img src="${url}" alt=""></button>`);
      } catch { /* not on this phone yet */ }
    }
  });
  const adv = $('#safety-advice');
  adv.ontoggle = () => setAdviceOpen(adv.open);
  const sel = $('#sos-country');
  if (sel) sel.onchange = () => write((b, id) => b.saveMeta(id, { country: sel.value })).catch(() => {});
}

function openEssential(existing, kind = 'other') {
  const x = existing || { id: uid(16), kind };
  const editable = canEdit();
  const k = () => DOC_KINDS[$('#ess-form [name=kind]')?.value || x.kind] || DOC_KINDS.other;
  const pending = existing ? null : [];
  const ro = editable ? '' : 'disabled';
  openSheet(`<form class="form" id="ess-form">
    <div class="sheet-head"><h2>${(DOC_KINDS[x.kind] || DOC_KINDS.other).icon} ${existing ? esc(x.title || DOC_KINDS[x.kind]?.label || 'Document') : x.kind === 'contact' ? 'New contact' : 'New document'}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <fieldset class="plain" ${ro}>
      <label>Kind<select name="kind">${Object.entries(DOC_KINDS).map(([v, d]) => `<option value="${v}" ${v === x.kind ? 'selected' : ''}>${d.icon} ${esc(d.label)}</option>`).join('')}</select></label>
      <label>Name<input name="title" value="${esc(x.title || '')}" maxlength="80" autocomplete="off" placeholder=""></label>
      <label><span data-lbl="ref"></span><input name="ref" value="${esc(x.ref || '')}" maxlength="80" autocomplete="off"></label>
      <label><span data-lbl="phone"></span><input name="phone" type="tel" value="${esc(x.phone || '')}" maxlength="40" autocomplete="off"></label>
      <label>Notes<textarea name="notes" rows="3" maxlength="600" placeholder="e.g. what's covered, excess, who to call first">${esc(x.notes || '')}</textarea></label>
    </fieldset>
    ${x.phone && telHref(x.phone) ? `<a class="btn ghost" href="${esc(telHref(x.phone))}">📞 Call ${esc(x.phone)}</a>` : ''}
    <div id="ess-docs-box" class="docs"></div>
    ${editable ? '<p class="muted small">Everyone with the trip link can see these. Think twice before saving full passport numbers on a widely shared trip.</p>' : ''}
    ${editable ? `<div class="row">${existing ? '<button type="button" class="btn ghost danger" data-ess-del>Delete</button>' : ''}<span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div>` : ''}
  </form>`, existing ? 'Edit document' : 'New document');
  const form = $('#ess-form');
  const labels = () => {
    const d = k();
    $('[data-lbl=ref]', form).textContent = d.ref;
    $('[data-lbl=phone]', form).textContent = d.phone || 'Phone';
    form.title.placeholder = d.label;
  };
  labels();
  form.kind.onchange = labels;
  mountDocs($('#ess-docs-box'), {
    itemId: x.id, pending, photoFirst: x.kind !== 'contact',
    photoName: () => form.title.value.trim() || k().label,
    hint: { passport: 'Take a photo of the photo page (and any visa pages).', licence: 'Take a photo of the front and back.', health: 'Take a photo of the front of the card.', insurance: 'Attach the policy document, or take a photo of the certificate.', visa: 'Attach the approval, or take a photo of it.' }[x.kind] || 'Take a photo or attach a PDF.',
  });
  if (!editable) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const kind = DOC_KINDS[fd.get('kind')] ? fd.get('kind') : 'other';
    const entry = cleanItem({
      id: x.id, kind,
      title: String(fd.get('title') || '').trim() || DOC_KINDS[kind].label, ref: String(fd.get('ref') || '').trim(),
      phone: String(fd.get('phone') || '').trim(), notes: String(fd.get('notes') || '').trim(),
      by: x.by || S.settings.name, at: x.at || new Date().toISOString(),
    });
    const list = essentialsList();
    const next = existing ? list.map((y) => (y.id === x.id ? entry : y)) : [...list, entry];
    try { await write((b, id) => b.saveMeta(id, { essentials: next })); } catch { return; }
    for (const p of pending || []) uploadDoc(x.id, p);
    closeSheet();
    toast(existing ? 'Saved' : `Added ${entry.title}`);
  };
  const del = $('[data-ess-del]', form);
  if (del) {
    del.onclick = async () => {
      if (!confirm(`Delete ${x.title || 'this'}${S.files.some((f) => f.itemId === x.id) ? ' and its attachments' : ''}?`)) return;
      try { await write((b, id) => b.saveMeta(id, { essentials: essentialsList().filter((y) => y.id !== x.id) })); } catch { return; }
      for (const f of S.files.filter((y) => y.itemId === x.id)) write((b, id) => b.deleteFile(id, f)).catch(() => {});
      closeSheet();
      toast('Deleted');
    };
  }
}

// ---------- Packing ----------

const packPrefKey = () => `tp:pack:${S.trip?.id}`;
function packPrefs() { try { return { who: 'all', hide: false, ...JSON.parse(localStorage.getItem(packPrefKey())) }; } catch { return { who: 'all', hide: false }; } }
function setPackPrefs(p) { try { localStorage.setItem(packPrefKey(), JSON.stringify({ ...packPrefs(), ...p })); } catch { /* ignore */ } }

/** Packing writes are open to everyone on the trip (view link included). */
async function writePack(fn) {
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); return; }
  const p = fn(backend(), S.trip.id);
  if (S.trip.kind === 'cloud') {
    p.catch((e) => toast(e.code === 'permission-denied'
      ? 'Packing lists need the updated database rules (see README: paste firestore.rules again).'
      : `Not saved: ${e.message}`));
    return;
  }
  try { await p; } catch (e) { toast(e.message); throw e; }
}
const newEntry = (e) => cleanItem({ ...e, id: uid(16), at: new Date().toISOString(), by: S.settings.name });

function packingCard() {
  const { items } = splitPacking(S.packing);
  const pr = packProgress(items);
  return `<a class="card pack-card" href="#/packing">
    <span class="pack-card-title"><strong>🎒 Packing list</strong>
      <span class="muted small">${pr.total ? `${pr.done} of ${pr.total} packed` : 'Who takes what'}</span></span>
    ${pr.total ? `<span class="meter small-meter"><span style="width:${Math.round((pr.done / pr.total) * 100)}%"></span></span>` : ''}
    <span aria-hidden="true" class="chev">›</span></a>`;
}

function renderPacking() {
  if (loadingOrMissing()) return;
  const { people, items } = splitPacking(S.packing);
  const prefs = packPrefs();
  const who = prefs.who === 'all' || prefs.who === SHARED || people.some((p) => p.id === prefs.who) ? prefs.who : 'all';
  const all = packProgress(items);
  const nameOf = (id) => (id === SHARED ? 'Shared' : people.find((p) => p.id === id)?.name || 'Someone');
  const chip = (id, label) => {
    const pr = id === 'all' ? all : packProgress(items, id);
    return `<button type="button" class="chip ${who === id ? 'sel' : ''}" data-pk-who="${esc(id)}">${esc(label)}${pr.total ? ` <small>${pr.done}/${pr.total}</small>` : ''}</button>`;
  };
  const row = (i) => `<li class="pk ${i.done ? 'done' : ''}">
      <label><input type="checkbox" data-pk-toggle="${esc(i.id)}" ${i.done ? 'checked' : ''}>
        <span class="pk-name">${esc(i.name)}${i.qty > 1 ? ` <small>×${i.qty}</small>` : ''}</span></label>
      <button type="button" class="iconbtn small pk-del" data-pk-del="${esc(i.id)}" aria-label="Remove ${esc(i.name)}">✕</button></li>`;
  const listFor = (list) => groupByCategory(prefs.hide ? list.filter((i) => !i.done) : list)
    .map((g) => `<h3 class="pk-cat">${esc(g.label)}</h3><ul class="pk-list">${g.items.map(row).join('')}</ul>`).join('');
  const sections = who === 'all'
    ? [SHARED, ...people.map((p) => p.id)].map((id) => {
      const list = items.filter((i) => i.who === id);
      if (!list.length) return '';
      const pr = packProgress(items, id);
      const body = listFor(list);
      return `<section class="card pk-section"><h2>${id === SHARED ? '👥 Shared' : `🙂 ${esc(nameOf(id))}`} <span class="muted small">${pr.done}/${pr.total}</span></h2>${body || '<p class="muted small">All packed ✓</p>'}</section>`;
    }).join('')
    : `<section class="card pk-section">${listFor(items.filter((i) => i.who === who)) || `<p class="muted small">${items.some((i) => i.who === who) ? 'All packed ✓' : 'Nothing on this list yet.'}</p>`}
       ${who !== SHARED ? `<p class="small"><button type="button" class="link small danger-link" data-pk-remove-person="${esc(who)}">Remove ${esc(nameOf(who))} and their list</button></p>` : ''}</section>`;
  const whoOptions = [
    ...(people.length ? [['each', 'Each person']] : []),
    [SHARED, 'Shared (one for the group)'],
    ...people.map((p) => [p.id, p.name]),
  ];
  const defaultWho = who === 'all' ? (people.length ? 'each' : SHARED) : who;

  main.innerHTML = `<div class="pk-top"><a class="iconbtn" href="#/plan" aria-label="Back to Plan">‹</a><h1>🎒 Packing</h1></div>
    <p class="muted">${all.total ? `${all.done} of ${all.total} packed` : 'Add the people going, then what everyone needs to take.'}</p>
    ${all.total ? `<div class="meter"><span style="width:${Math.round((all.done / all.total) * 100)}%"></span></div>` : ''}

    <div class="pk-people" role="group" aria-label="Whose list">
      ${chip('all', 'Everyone')}${chip(SHARED, 'Shared')}${people.map((p) => chip(p.id, p.name)).join('')}
      <button type="button" class="chip add-chip" data-pk-add-person>＋ Add person</button>
    </div>
    <form class="pk-person-form" id="pk-person-form" hidden>
      <input name="name" placeholder="Name, e.g. Alex" autocomplete="off" aria-label="Person's name" maxlength="60">
      <button class="btn small">Add</button>
    </form>

    <form class="card form pk-add" id="pk-add">
      <h2>Add something to take</h2>
      <div class="pk-add-row">
        <input name="name" placeholder="e.g. Ski socks" autocomplete="off" aria-label="What to take" maxlength="120" required>
        <input name="qty" type="number" inputmode="numeric" min="1" max="99" value="1" aria-label="How many" class="pk-qty">
      </div>
      <div class="two">
        <label>For<select name="who">${whoOptions.map(([v, l]) => `<option value="${esc(v)}" ${v === defaultWho ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Category<select name="category">${PACK_CATEGORIES.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
      </div>
      <button class="btn">Add</button>
    </form>

    <div class="pk-tools">
      ${aiOn() ? '<button type="button" class="btn ghost small" data-pk-suggest>✨ Suggest a list</button>' : ''}
      <select id="pk-template" aria-label="Add a ready-made list"><option value="">＋ Ready-made list…</option>${Object.entries(TEMPLATES).map(([k, t]) => `<option value="${k}">${esc(t.label)}</option>`).join('')}</select>
      <label class="check small"><input type="checkbox" id="pk-hide" ${prefs.hide ? 'checked' : ''}> <span>Hide packed</span></label>
      ${all.done ? '<button type="button" class="link small" data-pk-untick>Untick all</button>' : ''}
    </div>

    ${sections || (items.length ? '' : '<p class="empty">Nothing on the list yet. Add items above, pick a ready-made list, or let ✨ suggest one.</p>')}`;

  $('#pk-add').onsubmit = (e) => {
    e.preventDefault();
    if (blockedOffline()) return;
    const fd = new FormData(e.target);
    const drafts = expandItems([{ name: fd.get('name'), category: fd.get('category'), who: fd.get('who'), qty: fd.get('qty') }], people, S.packing);
    if (!drafts.length) { toast('Already on the list'); return; }
    writePack((b, id) => b.savePack(id, drafts.map(newEntry)));
    e.target.elements.name.value = '';
    e.target.elements.qty.value = '1';
    e.target.elements.name.focus();
    toast(drafts.length > 1 ? `Added for ${drafts.length} people` : 'Added');
  };
  $('#pk-person-form').onsubmit = (e) => {
    e.preventDefault();
    if (blockedOffline()) return;
    const name = new FormData(e.target).get('name').trim();
    if (!name) return;
    if (people.some((p) => p.name.toLowerCase() === name.toLowerCase())) { toast(`${name} is already on the trip`); return; }
    writePack((b, id) => b.savePack(id, [newEntry({ kind: 'person', name })]));
    toast(`${name} added`);
  };
  $('#pk-hide').onchange = (e) => { setPackPrefs({ hide: e.target.checked }); renderPacking(); };
  $('#pk-template').onchange = (e) => {
    const key = e.target.value;
    e.target.value = '';
    if (!key || blockedOffline()) return;
    const drafts = expandItems(templateItems(key), people, S.packing);
    if (!drafts.length) { toast('Everything from that list is already there'); return; }
    if (!confirm(`Add ${drafts.length} item${drafts.length === 1 ? '' : 's'} from "${TEMPLATES[key].label}"${people.length ? ' for everyone' : ''}?`)) return;
    writePack((b, id) => b.savePack(id, drafts.map(newEntry)));
    toast(`${drafts.length} items added`);
  };
}


async function openPackSuggest() {
  const { people, items } = splitPacking(S.packing);
  openSheet(`<div class="sheet-head"><h2>✨ Suggest a packing list</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <p class="small" role="status">⏳ Checking your destinations, dates and the expected weather${people.length ? ` for ${people.length} ${people.length === 1 ? 'person' : 'people'}` : ''}… (up to a minute)</p>`, 'Suggest a packing list');
  try {
    const raw = await suggestPacking(await aiAuth(), packingTripContext({ meta: S.meta, items: S.items, packing: S.packing }));
    const list = (raw.items || []).map((x) => ({ ...x, who: resolveWho(x.who, people) }));
    const drafts = expandItems(list, people, S.packing);
    if (!sheet.open) return;
    if (!drafts.length) { sheetBody.querySelector('[role=status]').textContent = 'Nothing new to add: your list already covers it.'; return; }
    const whoName = (id) => (id === SHARED ? 'Shared' : people.find((p) => p.id === id)?.name || 'Shared');
    openSheet(`<form class="form" id="pk-suggest">
      <div class="sheet-head"><h2>✨ Suggested: ${drafts.length} items</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
      ${raw.summary ? `<p class="pk-basis">📍 ${esc(raw.summary)}</p>` : ''}
      <p class="muted small">Untick anything you don't need, then add the rest.</p>
      ${groupByCategory(drafts.map((d, i) => ({ ...d, id: String(i) }))).map((g) => `<h3 class="pk-cat">${esc(g.label)}</h3><ul class="pk-list">${g.items.map((d) => `<li class="pk"><label>
        <input type="checkbox" name="s" value="${d.id}" checked><span class="pk-name">${esc(d.name)}${d.qty > 1 ? ` <small>×${d.qty}</small>` : ''} <small class="muted">· ${esc(whoName(d.who))}</small></span></label></li>`).join('')}</ul>`).join('')}
      <div class="row sticky-actions"><span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" id="pk-suggest-add">Add selected</button></div>
    </form>`, 'Suggested packing list');
    $('#pk-suggest').onsubmit = (e) => {
      e.preventDefault();
      if (blockedOffline()) return;
      const chosen = new FormData(e.target).getAll('s').map(Number);
      const add = chosen.map((i) => drafts[i]).filter(Boolean);
      if (add.length) writePack((b, id) => b.savePack(id, add.map(newEntry)));
      closeSheet();
      toast(`${add.length} item${add.length === 1 ? '' : 's'} added`);
    };
  } catch (err) {
    const st = sheetBody.querySelector('[role=status]');
    if (st) { st.className = 'error small'; st.textContent = friendlyError(err); }
  }
}

// ---------- Plan (whole itinerary) ----------

// ---------- Plan: plan the trip (what's booked, what's missing, where to book) ----------

const linkRow = (links) => (links.length ? `<div class="plan-links">${links.map((l) => `<a class="chip plan-link" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join('')}</div>` : '');
/** "London Gatwick (LGW)" → "LGW"; otherwise the short place name. */
const placeCode = (p) => (/\(([A-Z]{3})\)/.exec(p?.name || '') || [])[1] || shortName(p);
/** The booking's usual title, with airport codes instead of long airport names. */
const bookedTitle = (it) => (it.from?.name && it.to?.name
  ? itemTitle(it).replace(`${shortName(it.from)} → ${shortName(it.to)}`, `${placeCode(it.from)} → ${placeCode(it.to)}`)
  : itemTitle(it));
/** "19 Dec", or "19–26 Dec" / "30 Dec – 2 Jan" for a stay or hire. */
function shortWhen(it, range) {
  const day = (d) => fmtDate(d).split(' ').slice(1).join(' ');
  const a = datePart(it.start);
  const b = range ? datePart(it.end) : '';
  if (!a) return '';
  if (!b || b === a) return day(a);
  return a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}–${day(b)}` : `${day(a)} – ${day(b)}`;
}
const bookedRow = (it, extra = '', range = false) => `<li><button type="button" class="link plan-booked" data-edit="${esc(it.id)}"><span aria-hidden="true">${TYPES[it.type].icon}</span> <span class="plan-booked-t">${esc(bookedTitle(it))}</span></button>
  <span class="muted small plan-when">${esc([shortWhen(it, range), extra].filter(Boolean).join(' · '))}</span></li>`;

// Which checklist rows you've opened or closed (per trip, on this phone).
const planOpenKey = () => `tp:planopen:${S.trip?.id}`;
function planOpenPrefs() { try { return JSON.parse(localStorage.getItem(planOpenKey())) || {}; } catch { return {}; } }
function setPlanOpen(key, on) {
  try { localStorage.setItem(planOpenKey(), JSON.stringify({ ...planOpenPrefs(), [key]: on })); } catch { /* ignore */ }
}

/** One row of the checklist: icon, title and status; tap to open what's booked, booking links and Add. */
function planSection({ key, icon, title, status = '', booked = [], note = '', links = [], add = '' }) {
  const pref = planOpenPrefs()[key];
  // Rows that need something open by themselves, until you close them.
  const open = pref ?? /plan-warn/.test(status);
  return `<details class="plan-sec" data-plan-sec="${esc(key)}" ${open ? 'open' : ''}>
    <summary class="plan-sec-h"><span class="plan-sec-t">${icon} ${esc(title)}</span>${status || '<span class="plan-none">Nothing yet</span>'}<span class="chev" aria-hidden="true">⌄</span></summary>
    <div class="plan-sec-body">
      ${booked.length ? `<ul class="plan-list">${booked.join('')}</ul>` : ''}
      ${note}
      ${linkRow(links)}
      ${add && canEdit() ? `<button type="button" class="link small plan-add" data-add-type="${add}">＋ Add ${esc(TYPES[add].label.toLowerCase())}</button>` : ''}
    </div>
  </details>`;
}

function renderPlan() {
  if (loadingOrMissing()) return;
  renderPlanPage();
  $$('details.plan-sec', main).forEach((d) => { d.ontoggle = () => setPlanOpen(d.dataset.planSec, d.open); });
}

function renderPlanPage() {
  const span = tripSpan(S.meta, S.items);
  const days = dateRange(span.start, span.end);
  const dest = tripDestination(S.meta, S.items);
  const people = travellers(S.meta, S.packing);
  const ctx = { dest, start: span.start, end: span.end, people };
  const ok = (t) => `<span class="plan-ok">✓ ${esc(t)}</span>`;
  const warn = (t) => `<span class="plan-warn">${esc(t)}</span>`;
  const of = (types) => S.items.filter((i) => types.includes(i.type)).sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));

  // Getting there & back
  const tv = travelCoverage(S.meta, S.items);
  const travelLinks = tv.needBack
    ? bookingLinks('flight', { ...ctx, from: tv.out.to, to: tv.out.from, start: span.end, end: '' })
    : tv.needOut ? bookingLinks('flight', { ...ctx, to: { name: dest } }) : [];
  const travel = planSection({
    key: 'travel', icon: '✈️', title: 'Getting there & back',
    status: tv.needOut ? warn('Nothing booked') : tv.needBack ? warn('No way back yet') : ok(`${tv.journeys.length} booked`),
    booked: tv.journeys.map((j) => bookedRow(j, j.type === 'flight' && j.terminal ? `Terminal ${j.terminal}` : '')),
    note: tv.needBack ? `<p class="small">Find a return from <strong>${esc(shortName(tv.out.to))}</strong> on ${esc(fmtDate(span.end))}:</p>` : '',
    links: travelLinks, add: 'flight',
  });

  // Where you're staying
  const sc = stayCoverage(S.meta, S.items);
  const stay = planSection({
    key: 'stay', icon: '🛏️', title: 'Where you\'re staying',
    status: !sc.nights ? '' : sc.covered === sc.nights ? ok(`All ${sc.nights} nights`) : warn(`${sc.covered} of ${sc.nights} nights`),
    booked: of(['hotel']).map((h) => bookedRow(h, '', true)),
    note: sc.gaps.map((g) => `<div class="plan-gap"><p class="small"><strong>${g.nights} night${g.nights === 1 ? '' : 's'} without a booking:</strong> ${esc(fmtDate(g.from))} – ${esc(fmtDate(g.to))}</p>
      ${linkRow(bookingLinks('stay', { ...ctx, start: g.from, end: g.to }))}</div>`).join(''),
    links: sc.gaps.length ? [] : bookingLinks('stay', ctx), add: 'hotel',
  });

  // Getting around
  const cars = of(['car', 'parking', 'rail', 'transport', 'ferry']).filter((c) => !tv.journeys.includes(c));
  const around = planSection({
    key: 'around', icon: '🚗', title: 'Getting around',
    status: cars.length ? ok(`${cars.length} booked`) : '',
    booked: cars.map((c) => bookedRow(c, '', true)),
    links: of(['car']).length ? [] : bookingLinks('car', ctx), add: 'car',
  });

  // Things to do, eating out
  const todo = of(['activity', 'tour', 'concert', 'theater']);
  const things = planSection({
    key: 'things', icon: '🎟️', title: 'Things to do',
    status: todo.length ? ok(`${todo.length} booked`) : '',
    booked: todo.map((t) => bookedRow(t)),
    note: ideasList().length ? `<p class="small"><a href="#/ideas">💡 ${ideasList().length} saved idea${ideasList().length === 1 ? '' : 's'}</a> to choose from</p>` : '',
    links: bookingLinks('activity', ctx), add: 'activity',
  });
  const eat = of(['restaurant']);
  const eating = planSection({
    key: 'eating', icon: '🍽️', title: 'Eating out',
    status: eat.length ? ok(`${eat.length} booked`) : '',
    booked: eat.map((r) => bookedRow(r, r.start ? t12(timePart(r.start)) : '')),
    links: bookingLinks('restaurant', ctx), add: 'restaurant',
  });
  const ski = isSkiTrip(S.meta, S.items, S.packing) ? planSection({
    key: 'ski', icon: '⛷️', title: 'Ski extras', status: '<span class="plan-none">Hire, passes, lessons</span>', note: '<p class="muted small">Ski or board hire, lift passes and lessons are cheaper booked ahead.</p>',
    links: bookingLinks('ski', ctx), add: 'activity',
  }) : '';
  const flying = S.items.some((i) => i.type === 'flight');
  const before = planSection({
    key: 'before', icon: '🧳', title: 'Before you go',
    status: essentialsList().some((x) => x.kind === 'insurance') ? ok('Insurance saved') : '<span class="plan-none">Insurance</span>',
    note: `<p class="muted small">Travel insurance, and airport parking if you're driving to the airport. Keep policy details in <a href="#/safety">🛟 Safety &amp; documents</a>.</p>`,
    links: [...bookingLinks('insurance', ctx), ...(flying && !of(['parking']).length ? bookingLinks('parking', ctx) : [])],
  });

  const basics = `<section class="card plan-basics">
    <div><strong>📍 ${esc(dest || 'Where to?')}</strong>
      <span class="muted small">${span.start ? `${esc(fmtDate(span.start))} – ${esc(fmtDate(span.end))} · ${days.length} day${days.length === 1 ? '' : 's'}` : 'No dates yet'} · ${people} traveller${people === 1 ? '' : 's'}</span></div>
    ${canEdit() ? '<button type="button" class="btn ghost small" data-plan-basics>Edit</button>' : ''}
  </section>`;

  const planChats = chatLoad('plan').filter((m) => m.role === 'user').length;
  const aiCard = `<section class="card plan-ai">
    <h2>✨ Plan with AI</h2>
    <p class="muted small">Ideas, a day-by-day plan, and what to book when.</p>
    ${navigator.onLine ? '' : '<p class="chat-offline">📵 <strong>You\'re offline.</strong> Planning with AI needs an internet connection.</p>'}
    <div class="plan-ai-starters">${planStarters().slice(0, 3).map((t) => `<button type="button" class="chip" data-plan-ask="${esc(t)}" ${navigator.onLine ? '' : 'disabled'}>${esc(t)}</button>`).join('')}</div>
    <button type="button" class="btn" data-plan-chat>${planChats ? `💬 Continue planning (${planChats} question${planChats === 1 ? '' : 's'})` : '💬 Open the planning chat'}</button>
  </section>`;
  main.innerHTML = `<h1>Plan</h1>
    ${basics}
    ${aiCard}
    <div class="plan-lists">${todoCard()}${packingCard()}${ideasCard()}${safetyCard()}</div>
    <h2 class="plan-h2">Checklist</h2>
    <p class="muted small">What's booked and what's missing. Open a row for booking links with your dates and travellers filled in.</p>
    <div class="card plan-checklist">${travel}${stay}${around}${things}${eating}${ski}${before}</div>
    ${days.length ? '<p class="muted small center plan-to-today">Your plans day by day are on <a href="#/today">Today</a>.</p>' : ''}`;
}

/** Destination and travellers used by the booking links. */
function openPlanBasics() {
  const dest = tripDestination(S.meta, S.items);
  openSheet(`<form class="form" id="plan-basics">
    <div class="sheet-head"><h2>📍 Trip basics</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <label>Destination<input name="destination" value="${esc(S.meta.destination || '')}" placeholder="${esc(dest || 'e.g. Les Arcs, France')}" maxlength="80" autocomplete="off"></label>
    <p class="muted small">Used to search booking sites. Leave empty to use the town of your longest stay${dest ? ` (${esc(dest)})` : ''}.</p>
    <label>Travellers<input name="travellers" type="number" inputmode="numeric" min="1" max="20" value="${esc(String(S.meta.travellers || travellers(S.meta, S.packing)))}"></label>
    <div class="row"><span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div>
  </form>`, 'Trip basics');
  $('#plan-basics').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const n = Math.round(Number(fd.get('travellers')));
    await write((b, id) => b.saveMeta(id, { destination: String(fd.get('destination') || '').trim().slice(0, 80), travellers: n >= 1 && n <= 20 ? n : '' }));
    closeSheet();
    toast('Saved');
  };
}

// ---------- Map ----------

function popupNode(title, lines, place) {
  const div = document.createElement('div');
  div.className = 'popup';
  const b = document.createElement('strong');
  b.textContent = title;
  div.append(b);
  for (const l of lines) { const p = document.createElement('div'); p.textContent = l; div.append(p); }
  if (hasCoords(place)) {
    const a = document.createElement('a');
    a.href = directionsUrl(null, place); a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Directions';
    div.append(a);
  }
  return div;
}

async function renderMap(arg) {
  if (loadingOrMissing()) return;
  const span = tripSpan(S.meta, S.items);
  const days = dateRange(span.start, span.end);
  const day = days.includes(arg) ? arg : '';
  main.innerHTML = `
    <div class="map-top">
      <nav class="chips" aria-label="Show on map">
        <a class="chip ${day ? '' : 'sel'}" href="#/map" ${day ? '' : 'aria-current="page"'}>Whole trip</a>
        ${days.map((d, i) => `<a class="chip ${d === day ? 'sel' : ''}" href="#/map/${d}" ${d === day ? 'aria-current="page"' : ''}>Day ${i + 1} · ${esc(fmtDate(d))}</a>`).join('')}
      </nav>
    </div>
    <div id="map" class="map" role="region" aria-label="Trip map"></div>
    <div class="map-bottom">
      <div class="legend">${['flight', 'rail', 'drive', 'hotel', 'activity', 'car'].map((k) => `<span><i style="--c:${TYPES[k].color}"></i>${esc(TYPES[k].label)}</span>`).join('')}<span><i class="dashed"></i>Drive between plans</span></div>
      <div id="map-missing"></div>
      <button type="button" class="btn" id="open-calc">🚗 Drive time calculator</button>
    </div>`;
  $('#open-calc').onclick = () => openDriveCalc();

  const onDay = (it) => !day || eventsForItem(it).some((e) => datePart(e.at) === day) || (it.type === 'hotel' && hotelForNight([it], day));
  const items = S.items.filter(onDay);
  const markers = new Map();
  const addMarker = (p, it, line, icon) => {
    if (!hasCoords(p)) return;
    const k = `${(+p.lat).toFixed(4)},${(+p.lon).toFixed(4)}`;
    const m = markers.get(k) || { lat: +p.lat, lon: +p.lon, color: TYPES[it.type].color, icon: icon || TYPES[it.type].icon, lines: [], title: p.name, place: p };
    m.lines.push(line);
    markers.set(k, m);
  };
  const lines = [];
  for (const it of items) {
    const when = (s) => (s ? `${fmtDate(datePart(s))} ${t12(timePart(s))}` : '');
    switch (shapeOf(it.type) === 'journey' ? 'journey' : it.type) {
      case 'journey':
        addMarker(it.from, it, `${itemTitle(it)} · departs ${when(it.start)}`, it.type === 'flight' ? '🛫' : '');
        addMarker(it.to, it, `${itemTitle(it)} · arrives ${when(it.end) || '?'}`, it.type === 'flight' ? '🛬' : '');
        if (hasCoords(it.from) && hasCoords(it.to)) {
          lines.push(it.type === 'flight'
            ? { points: bendLine(greatCircle(it.from, it.to)), color: TYPES.flight.color, dash: '8 8', weight: 3 }
            : { points: bendLine([[it.from.lat, it.from.lon], [(it.from.lat + it.to.lat) / 2, (it.from.lon + it.to.lon) / 2], [it.to.lat, it.to.lon]], 0.06), color: TYPES[it.type].color, dash: '2 8', weight: 4 });
        }
        break;
      case 'drive':
        addMarker(it.from, it, `${itemTitle(it)} · leave ${when(it.start)}`);
        addMarker(it.to, it, `${itemTitle(it)} · arrive ~${when(itemEnd(it, bufferPct()))}`);
        if (it.route?.geometry) lines.push({ points: decodePolyline(it.route.geometry), color: TYPES.drive.color, weight: 5 });
        else if (hasCoords(it.from) && hasCoords(it.to)) lines.push({ points: [[it.from.lat, it.from.lon], [it.to.lat, it.to.lon]], color: TYPES.drive.color, dash: '4 8' });
        break;
      case 'car':
        addMarker(it.from, it, `Pick up car · ${when(it.start)}`);
        if (it.to?.name) addMarker(it.to, it, `Return car · ${when(it.end)}`);
        break;
      case 'hotel':
        addMarker(it.place, it, `${it.title} · ${fmtDate(datePart(it.start))} – ${fmtDate(datePart(it.end))}`);
        break;
      default:
        addMarker(it.place, it, `${itemTitle(it)} · ${when(it.start)}`);
    }
  }
  const mk = [...markers.values()].map((m) => ({ ...m, popup: popupNode(shortName(m.place), m.lines, m.place) }));
  // Bookings with a place the map can't show (saved as a name only): say so, and let them be fixed.
  const off = items.filter((it) => placesOffMap(it).length).sort((a, b) => String(a.start || '').localeCompare(String(b.start || '')));
  if (off.length) {
    $('#map-missing').innerHTML = `<div class="map-missing"><strong>Not on the map</strong> <span class="muted small">— no map location for:</span>
      <ul>${off.map((it) => `<li><button type="button" class="link small" data-edit="${esc(it.id)}">${TYPES[it.type].icon} ${esc(itemTitle(it))}${it.start ? ` · ${esc(fmtDate(datePart(it.start)))}` : ''}</button>
        <span class="muted small">(${esc(placesOffMap(it).map((k) => shortName(it[k])).join(', '))})</span></li>`).join('')}</ul>
      ${canEdit() ? '<p class="muted small">Tap one, then use Change on the place to search for it.</p>' : ''}</div>`;
  }
  const el = $('#map');
  let ctl;
  try {
    ctl = await showMap(el, { markers: mk, lines });
  } catch (e) {
    el.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
    return;
  }
  if (!ctl) return;
  if (!mk.length) toast('Add places to your plans to see them on the map');

  // Road routes for the gaps between plans (e.g. hotel → museum), drawn as they arrive.
  const legDays = day ? [day] : days;
  const seen = new Set();
  for (const d of legDays) {
    for (const leg of driveLegs(dayAgenda(S.items, d, bufferPct()))) {
      const k = `${leg.from.lat},${leg.from.lon}>${leg.to.lat},${leg.to.lon}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const draw = (r) => { if (r?.geometry && el.isConnected) ctl.addLine({ points: decodePolyline(r.geometry), color: TYPES.drive.color, weight: 3, dash: '1 7' }); };
      const c = cachedRoute(leg.from, leg.to);
      if (c) draw(c); else driveRoute(leg.from, leg.to).then(draw).catch(() => {});
    }
  }
}

// ---------- Budget ----------

function renderBudget() {
  if (loadingOrMissing()) return;
  const b = budgetSummary(S.items, S.meta, localDate(), S.expenses);
  const home = b.home;
  const money = (n) => fmtMoney(n, home);
  const pct = b.budget ? Math.min(100, Math.round((b.total / b.budget) * 100)) : null;
  const over = b.budget !== null && b.total > b.budget;
  const maxType = Math.max(1, ...Object.values(b.byType), ...Object.values(b.byCat));
  const catBars = [
    ...Object.entries(b.byType).map(([k, v]) => ({ icon: TYPES[k].icon, label: TYPES[k].plural.replace(/^./, (c) => c.toUpperCase()), color: TYPES[k].color, v })),
    ...Object.entries(b.byCat).map(([k, v]) => ({ ...SPEND_CATS[k], v })),
  ].filter((x) => x.v > 0).sort((x, y) => y.v - x.v);
  const span = tripSpan(S.meta, S.items);
  const days = dateRange(span.start, span.end);
  const maxDay = Math.max(1, ...Object.values(b.byDay));
  const otherCurrencies = [...new Set([...b.rows.map((r) => r.currency), ...b.spending.map((r) => r.currency), ...Object.keys(S.meta.rates || {})])].filter((c) => c !== home).sort();

  main.innerHTML = `<h1>Budget</h1>
    <section class="card budget-top">
      <div class="kpis">
        <div><span class="kpi-label">${b.spent ? 'Total spend' : 'Planned spend'}</span><strong class="kpi">${esc(money(b.total))}</strong></div>
        ${b.budget !== null ? `<div><span class="kpi-label">${over ? 'Over budget' : 'Left in budget'}</span><strong class="kpi ${over ? 'bad' : 'ok'}">${esc(money(Math.abs(b.remaining)))}</strong></div>` : ''}
      </div>
      ${b.budget !== null ? `<div class="meter ${over ? 'over' : ''}" role="img" aria-label="${pct}% of the ${esc(money(b.budget))} budget planned"><span style="width:${pct}%"></span></div>
        <p class="muted small">${pct}% of ${esc(money(b.budget))} budget</p>` : '<p class="muted small">Set a total budget below to track what\'s left.</p>'}
      <div class="kpis small-kpis">
        <div><span class="kpi-label">Paid</span><strong>${esc(money(b.paid))}</strong></div>
        <div><span class="kpi-label">Still to pay</span><strong>${esc(money(b.unpaid))}</strong></div>
        ${b.spent ? `<div><span class="kpi-label">Spent on the trip</span><strong>${esc(money(b.spent))}</strong></div>` : ''}
      </div>
      ${b.missingRates.length ? `<p class="warn-box">Not counted yet: costs in ${b.missingRates.map(esc).join(', ')}. Add the exchange rate below.</p>` : ''}
    </section>

    ${spendingCardHtml(b)}

    ${b.total > 0 ? `<section class="card">
      <h2>By category</h2>
      <ul class="bars">${catBars.map((c) => `
        <li><span class="bar-label">${c.icon} ${esc(c.label)}</span>
          <span class="bar" style="--c:${c.color}"><span style="width:${Math.max(2, (c.v / maxType) * 100)}%"></span></span>
          <span class="bar-value">${esc(money(c.v))}</span></li>`).join('')}</ul>
    </section>
    <section class="card">
      <h2>By day</h2>
      <p class="muted small">Hotel and car hire costs are spread across the nights and days they cover.${b.spent ? ' Spending counts on the day it was logged.' : ''}</p>
      <ul class="bars days">${days.map((d, i) => `
        <li><a class="bar-label" href="#/today/${d}">Day ${i + 1} · ${esc(fmtDate(d))}</a>
          <span class="bar" style="--c:var(--accent)"><span style="width:${b.byDay[d] ? Math.max(2, (b.byDay[d] / maxDay) * 100) : 0}%"></span></span>
          <span class="bar-value">${b.byDay[d] ? esc(money(b.byDay[d])) : '—'}</span></li>`).join('')}</ul>
      ${b.budget !== null && days.length ? `<p class="muted small">Average ${esc(money(b.total / days.length))} a day · budget allows ${esc(money(b.budget / days.length))} a day</p>` : ''}
    </section>` : ''}

    ${b.upcoming.length ? `<section class="card">
      <h2>Upcoming payments</h2>
      <ul class="costs">${b.upcoming.map((r) => `<li>
        <button type="button" class="cost-row" data-edit="${esc(r.item.id)}">
          <span aria-hidden="true">${TYPES[r.item.type].icon}</span>
          <span class="cost-name"><strong>${esc(r.title)}</strong>
            <span class="small ${r.overdue ? 'error' : 'muted'}">${r.overdue ? 'Overdue · ' : ''}${r.balanceDue ? `Balance due ${esc(fmtDate(r.balanceDue))}` : r.by ? `Not paid · booking ${esc(fmtDate(r.by))}` : 'Not paid'}${r.status === 'deposit' ? ` · ${esc(fmtMoney(r.paidLocal, r.currency))} deposit paid` : ''}</span></span>
          <span class="cost-amt">${esc(fmtMoney(r.dueLocal, r.currency))}${r.currency !== home && r.dueValue !== null ? `<span class="muted small">≈ ${esc(money(r.dueValue))}</span>` : ''}</span>
        </button></li>`).join('')}</ul>
    </section>` : ''}

    <section class="card">
      <h2>Bookings</h2>
      ${b.rows.length ? `<ul class="costs">${b.rows.map((r) => `<li>
        <button type="button" class="cost-row" data-edit="${esc(r.item.id)}">
          <span aria-hidden="true">${TYPES[r.item.type].icon}</span>
          <span class="cost-name"><strong>${esc(r.title)}</strong><span class="muted small">${esc(fmtDate(datePart(r.item.start)))}${r.currency !== home ? ` · ${esc(fmtMoney(r.cost, r.currency))}` : ''}</span></span>
          <span class="cost-amt">${r.value === null ? `<span class="muted">${esc(fmtMoney(r.cost, r.currency))}</span>` : esc(money(r.value))}
            <span class="badge ${r.status === 'full' ? 'paidb' : r.status === 'deposit' ? 'depb' : ''}">${r.status === 'full' ? 'Paid' : r.status === 'deposit' ? `Deposit ${esc(fmtMoney(r.paidLocal, r.currency))}` : 'To pay'}</span></span>
        </button></li>`).join('')}</ul>` : '<p class="muted">No costs yet. Open a booking and fill in its cost.</p>'}
      ${b.uncosted.length ? `<details class="uncosted"><summary>${b.uncosted.length} booking${b.uncosted.length === 1 ? '' : 's'} without a cost</summary>
        <ul class="costs">${b.uncosted.map((it) => `<li><button type="button" class="cost-row" data-edit="${esc(it.id)}">
          <span aria-hidden="true">${TYPES[it.type].icon}</span><span class="cost-name"><strong>${esc(itemTitle(it))}</strong><span class="muted small">${esc(fmtDate(datePart(it.start)))}</span></span>
          <span class="cost-amt link">Add cost</span></button></li>`).join('')}</ul></details>` : ''}
    </section>

    <section class="card" ${canEdit() ? '' : 'hidden'}>
      <h2>Budget settings</h2>
      <form id="budget-form" class="form">
        <div class="two">
          <label>Home currency<select name="currency">${[...new Set([home, ...CURRENCIES])].map((c) => `<option ${c === home ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
          <label>Total budget<input name="budget" inputmode="decimal" placeholder="optional" value="${esc(b.budget ?? '')}"></label>
        </div>
        ${otherCurrencies.length ? `<fieldset class="rates"><legend>Exchange rates</legend>
          ${otherCurrencies.map((c) => `<label class="rate">1 ${esc(c)} =<input name="rate-${esc(c)}" inputmode="decimal" value="${esc(S.meta.rates?.[c] ?? '')}" placeholder="?" aria-label="${esc(home)} for 1 ${esc(c)}"> ${esc(home)}</label>`).join('')}
          <p class="muted small">Look up today's rate in your bank app or a search engine.</p></fieldset>` : ''}
        <button class="btn">Save</button>
        <p class="muted small">Shared with everyone on the trip.</p>
      </form>
    </section>`;

  $('#budget-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const budget = parseAmount(fd.get('budget'));
    if (String(fd.get('budget')).trim() && budget === null) { toast('Budget must be a number'); return; }
    const rates = {};
    for (const c of otherCurrencies) {
      const r = parseAmount(fd.get(`rate-${c}`));
      if (r !== null && r > 0) rates[c] = r;
    }
    const currency = fd.get('currency');
    if (currency !== home && Object.keys(rates).length) {
      if (!confirm(`Changing the home currency to ${currency} — remember to update the exchange rates to be in ${currency}.`)) return;
    }
    await write((bk, id) => bk.saveMeta(id, { currency, budget: budget ?? 0, rates }));
    toast('Budget saved');
  };
}

// ---------- Spending ----------
// Money spent that isn't a booking (meals, lift passes, fuel...). Like the
// to-do list, anyone on the trip can log it, view-only phones included.

const SPEND_CUR_KEY = () => `spendcur:${S.trip?.id}`;
function lastSpendCurrency() { try { return localStorage.getItem(SPEND_CUR_KEY()) || ''; } catch { return ''; } }

function spendingCardHtml(b) {
  const home = b.home;
  const groups = [];
  for (const r of b.spending) {
    const d = r.ex.date || '';
    if (!groups.length || groups[groups.length - 1].date !== d) groups.push({ date: d, rows: [], sum: 0, missing: false });
    const g = groups[groups.length - 1];
    g.rows.push(r);
    if (r.value === null) g.missing = true; else g.sum += r.value;
  }
  return `<section class="card spending" id="spending">
    <div class="row"><h2 class="grow">Spending</h2><button type="button" class="btn small" data-spend-add>＋ Add spending</button></div>
    ${groups.length ? groups.map((g) => `<h3 class="spend-day"><span>${g.date ? esc(fmtDate(g.date)) : 'No date'}</span><span class="muted">${esc(fmtMoney(g.sum, home))}${g.missing ? ' + uncounted' : ''}</span></h3>
      <ul class="costs">${g.rows.map((r) => {
        const c = spendCat(r.cat);
        return `<li><button type="button" class="cost-row" data-spend-edit="${esc(r.ex.id)}">
          <span aria-hidden="true">${c.icon}</span>
          <span class="cost-name"><strong>${esc(r.ex.text)}</strong><span class="muted small">${esc(c.label)}${r.ex.who ? ` · ${esc(r.ex.who)} paid` : ''}${r.ex.note ? ` · ${esc(r.ex.note.slice(0, 60))}` : ''}</span></span>
          <span class="cost-amt">${esc(fmtMoney(r.amount, r.currency))}${r.currency !== home && r.value !== null ? `<span class="muted small">≈ ${esc(fmtMoney(r.value, home))}</span>` : ''}</span>
        </button></li>`;
      }).join('')}</ul>`).join('')
    : '<p class="muted">Log meals, lift passes, fuel, souvenirs — anything that isn\'t a booking. Everyone on the trip can add to it.</p>'}
  </section>`;
}

/** For the chat: what's been spent so far (latest 40 entries). */
function spendingContext() {
  if (!S.expenses.length) return '';
  const b = budgetSummary(S.items, S.meta, localDate(), S.expenses);
  const lines = b.spending.slice(0, 40).map((r) => `- ${r.ex.date || 'no date'}: ${r.ex.text} ${fmtMoney(r.amount, r.currency)} (${spendCat(r.cat).label}${r.ex.who ? `, ${r.ex.who} paid` : ''})`);
  return `\n\nSpending logged on the trip (not bookings), total ${fmtMoney(b.spent, b.home)}:\n${lines.join('\n')}`;
}

async function writeExpense(fn) {
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); return; }
  const p = fn(backend(), S.trip.id);
  if (S.trip.kind === 'cloud') {
    p.catch((e) => toast(e.code === 'permission-denied'
      ? 'Spending needs the updated database rules (see README: paste firestore.rules again).'
      : `Not saved: ${e.message}`));
    return;
  }
  try { await p; } catch (e) { toast(e.message); throw e; }
}

function openSpend(ex) {
  if (onOfflineCopy()) { toast(OFFLINE_COPY_MSG); return; }
  const home = homeCurrency(S.meta);
  const cur = ex?.currency || lastSpendCurrency() || home;
  const curs = [...new Set([home, cur, ...Object.keys(S.meta.rates || {}), ...CURRENCIES])];
  const people = splitPacking(S.packing).people.map((p) => p.name);
  const span = tripSpan(S.meta, S.items);
  const today = localDate();
  const date = ex?.date || today;
  openSheet(`<form class="form" id="spend-form">
    <div class="sheet-head"><h2>${ex ? '✎ Edit spending' : '💳 Add spending'}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <div class="two">
      <label>Amount<input name="amount" inputmode="decimal" required autocomplete="off" value="${ex ? esc(ex.amount) : ''}" placeholder="0.00"></label>
      <label>Currency<select name="currency">${curs.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    </div>
    <label>What for<input name="text" maxlength="120" required autocomplete="off" value="${esc(ex?.text || '')}" placeholder="e.g. Lunch at the summit"></label>
    <div class="two">
      <label>Category<select name="cat">${Object.entries(SPEND_CATS).map(([k, c]) => `<option value="${k}" ${k === (ex?.cat || 'food') ? 'selected' : ''}>${c.icon} ${esc(c.label)}</option>`).join('')}</select></label>
      <label>Date<input type="date" name="date" value="${esc(date)}" ${span.start ? `min="${esc(addDays(span.start, -60))}"` : ''}></label>
    </div>
    <label>Who paid<input name="who" list="spend-people" maxlength="40" autocomplete="off" value="${esc(ex?.who ?? (ex ? '' : S.settings.name || ''))}"></label>
    <datalist id="spend-people">${people.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <label>Notes<textarea name="note" rows="2" maxlength="500">${esc(ex?.note || '')}</textarea></label>
    <div class="row">${ex ? '<button type="button" class="btn ghost danger" id="spend-del">Delete</button>' : ''}<span class="grow"></span><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Save</button></div>
  </form>`, ex ? 'Edit spending' : 'Add spending');
  if (!ex) $('#spend-form [name=amount]').focus();
  $('#spend-form').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const amount = parseAmount(fd.get('amount'));
    if (amount === null || amount < 0) { toast('Amount must be a number'); return; }
    const text = String(fd.get('text') || '').trim().slice(0, 120);
    if (!text) { toast('Say what it was for'); return; }
    const currency = String(fd.get('currency') || home);
    try { localStorage.setItem(SPEND_CUR_KEY(), currency); } catch { /* ignore */ }
    const entry = cleanItem({
      id: ex?.id || uid(16), text, amount, currency, cat: String(fd.get('cat') || 'other'), date: String(fd.get('date') || ''),
      who: String(fd.get('who') || '').trim().slice(0, 40), note: String(fd.get('note') || '').trim(),
      at: ex?.at || new Date().toISOString(), by: ex ? ex.by : S.settings.name,
    });
    writeExpense((b, id) => b.saveExpense(id, entry));
    closeSheet();
    const noRate = currency !== home && !(Number(S.meta.rates?.[currency]) > 0);
    if (noRate) toast(`${ex ? 'Saved' : 'Added'} ${fmtMoney(amount, currency)} · not in the totals until a ${currency} exchange rate is set${canEdit() ? ' (Budget settings, below)' : ' by a trip admin'}`);
    else if (!ex) toast(`Added ${fmtMoney(amount, currency)}`);
  };
  $('#spend-del')?.addEventListener('click', () => {
    if (!confirm(`Delete "${ex.text}"?`)) return;
    writeExpense((b, id) => b.deleteExpense(id, ex.id));
    closeSheet();
  });
}

// ---------- Trip settings ----------

// Choices made before turning reminders on survive live re-renders.
let remDraft = { trip: '', kinds: [] };

function remindersCardHtml() {
  const head = '<h2>🔔 Reminders</h2>';
  if (S.trip.kind !== 'cloud') return `${head}<p class="muted">Reminders work on shared trips. Move this trip to shared sync (above) to turn them on.</p>`;
  if (!aiProxyUrl) return `${head}<p class="muted">Reminders need the trip server (see "Shared AI key" in the README).</p>`;
  const sup = notify.support();
  if (sup === 'ios-home') {
    return `${head}<p>On iPhone, notifications work once the app is on your Home Screen:</p>
      <ol class="steps small"><li>In Safari, tap <strong>Share</strong> then <strong>Add to Home Screen</strong>.</li>
      <li>Open the app from the new icon, come back here and turn reminders on.</li></ol>`;
  }
  if (sup === 'unsupported') return `${head}<p class="muted">This browser can't show notifications. Try Safari on iPhone (from the Home Screen), or Chrome.</p>`;
  const kinds = notify.tripKinds(S.trip.id);
  const on = !!kinds && sup === 'ok';
  const chosen = new Set(kinds || (remDraft.trip === S.trip.id ? remDraft.kinds : ALL_KINDS));
  return `${head}
    ${sup === 'denied' ? '<p class="warn-text">Notifications are blocked for this app. Allow them in your phone&#39;s Settings (iPhone: Settings → Notifications → Trip Planner), then come back.</p>' : ''}
    <p>${on ? '✅ On for this phone. You&#39;ll get notifications even when the app is closed.' : 'Get a notification on this phone when it&#39;s time to leave, before flights, check-outs, payments and more.'}</p>
    <fieldset class="plain rem-kinds"><legend class="small muted">Remind me about</legend>
      ${REMINDER_KINDS.map(([k, label, hint]) => `<label class="check"><input type="checkbox" name="rem" value="${k}" ${chosen.has(k) ? 'checked' : ''}> <span>${esc(label)}<small class="muted">${esc(hint)}</small></span></label>`).join('')}
    </fieldset>
    <div class="row">${on ? `<button type="button" class="btn ghost" id="rem-test">Send a test</button>
      <button type="button" class="btn ghost danger" id="rem-off">Turn off</button>` : `<button type="button" class="btn" id="rem-on" ${sup === 'denied' ? 'disabled' : ''}>🔔 Turn on reminders</button>`}</div>
    <h3 class="mt">Coming up</h3>
    <ul class="rem-next" id="rem-next"><li class="muted small">Working out reminders…</li></ul>
    <p class="muted small">Times use the time zone of each place. Each phone chooses its own reminders; the trip's server sends them (they can arrive a few minutes late).</p>`;
}

function wireReminders() {
  const card = $('#reminders');
  if (!card || !remindersAvailable()) return;
  const chosen = () => $$('input[name="rem"]:checked', card).map((i) => i.value);
  const busy = (btn, label) => { if (btn) { btn.disabled = true; btn.textContent = label; } };
  const list = $('#rem-next', card);
  const showNext = () => {
    if (!list) return;
    tripReminders().then((all) => {
      if (!list.isConnected) return;
      const want = new Set(chosen());
      const next = all.filter((r) => want.has(r.kind)).slice(0, 6);
      list.innerHTML = next.length ? next.map((r) => `<li><span class="rem-when">${esc(new Date(r.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: S.settings.h12 }))}</span>
        <span><strong>${esc(r.title)}</strong><small class="muted">${esc(r.body)}</small></span></li>`).join('')
        : '<li class="muted small">Nothing coming up yet. Reminders appear here as you add plans with dates and times.</li>';
    }).catch(() => { if (list.isConnected) list.innerHTML = '<li class="muted small">Couldn&#39;t work out reminders.</li>'; });
  };
  showNext();
  card.onchange = async (e) => {
    if (e.target.name !== 'rem') return;
    remDraft = { trip: S.trip.id, kinds: chosen() };
    showNext();
    if (!notify.tripKinds(S.trip.id)) return;
    try { await notify.enable(await remAuth(), chosen(), tripKey() ? '' : S.settings.name); queueReminderSync(0); toast('Reminders updated'); } catch (x) { toast(x.message); }
  };
  const onBtn = $('#rem-on', card);
  if (onBtn) onBtn.onclick = async () => {
    busy(onBtn, 'Turning on…');
    try {
      const phones = await notify.enable(await remAuth(), chosen(), tripKey() ? '' : S.settings.name);
      queueReminderSync(0);
      toast(`Reminders on${phones > 1 ? ` (${phones} phones on this trip)` : ''}`);
    } catch (x) { toast(x.message); }
    render({ fromData: true });
  };
  const off = $('#rem-off', card);
  if (off) off.onclick = async () => {
    busy(off, 'Turning off…');
    try { await notify.disable(await remAuth()); toast('Reminders off for this phone'); } catch (x) { toast(x.message); }
    render({ fromData: true });
  };
  const test = $('#rem-test', card);
  if (test) test.onclick = async () => {
    busy(test, 'Sending…');
    try { await notify.sendTest(await remAuth()); toast('Test sent: it should arrive in a few seconds'); } catch (x) { toast(x.message); }
    test.disabled = false; test.textContent = 'Send a test';
  };
}

function renderTripSettings() {
  if (loadingOrMissing()) return;
  const m = S.meta;
  const cloud = S.trip.kind === 'cloud';
  const configured = store.cloudConfigured();
  const admin = canEdit();
  const enc = !cloud ? '' : tripEncrypted() ? `
      <div class="enc-box ok"><strong>🔒 End-to-end encrypted</strong>
        <p class="small">Everything on this trip is encrypted on the phone before it's uploaded. Only phones that opened one of its links can read it: the database (and whoever runs it) sees only scrambled text.</p>
        <details class="small"><summary>What else sees what</summary>
          <p>The key is part of the links below, after the "#", which is never sent to any server. So anyone with a link can read the trip: send links only to people you trust, privately.</p>
          <p>When you use them, the AI features (chat, scanning, live flight status), place search and flight look-up send what that request needs to Anthropic, Google or AeroDataBox; weather, the map and drive times use Open-Meteo and OpenStreetMap. Nothing is kept by the trip's server. Reminders are sent encrypted and only unlocked on each phone. The database still sees how many bookings and documents there are, document sizes, and when things change.</p>
        </details></div>` : admin ? `
      <div class="enc-box warn"><strong>⚠️ Not encrypted</strong>
        <p class="small">This trip was shared before encryption was added, so whoever runs the database could read it. Encrypt it so only phones with its links can.</p>
        <button type="button" class="btn" id="encrypt-trip">Encrypt this trip</button>
        <p class="muted small">After that, send everyone the new links below: old links won't open the trip any more.</p></div>` : `
      <div class="enc-box warn"><strong>⚠️ Not encrypted</strong>
        <p class="small">This trip was shared before encryption was added. An admin can encrypt it in Settings; you'll then need the new link.</p></div>`;
  const share = cloud ? `${enc}
      <h3>👁 View link</h3>
      <p>For family and friends. They see the whole plan, documents and budget, updated live, but can't change anything.</p>
      <div class="sharebox"><input id="view-link" readonly value="${esc(viewLink())}" aria-label="View link"></div>
      <div class="row"><button type="button" class="btn" data-share-link="view">Share view link</button><button type="button" class="btn ghost" data-copy-link="view">Copy</button></div>
      ${admin ? `<h3 class="mt">✏️ Admin link</h3>
      <p>Only for people who should edit the plan. Opening it makes that phone an admin of this trip.</p>
      <div id="admin-box"><button type="button" class="btn ghost" id="show-admin">Show admin link</button></div>
      <p class="muted small">If the admin link gets passed on by mistake, make a new one: the old link stops working (phones that are already admins stay admins).</p>`
      : `<p class="muted small mt">This phone can only view this trip. To edit, open the <strong>admin link</strong> from the person who manages it, from inside this app (Trips → Join a shared trip).</p>`}
      <p class="muted small">Anyone with either link can see the booking references and documents, so only send them to people you trust.</p>`
    : configured ? `
      <p>This trip is only on this device. Move it to shared sync to get a link you can send to others.</p>
      <button type="button" class="btn" id="move-cloud">Move to shared sync</button>`
      : `
      <p>This trip is only on this device. To share trips live with family or friends, connect the app to a free Firebase database once (about 5 minutes). See <strong>Turn on sharing</strong> in the README.</p>
      <p class="muted small">Until then you can send a backup file (below) and the other person can import it.</p>`;

  main.innerHTML = `<h1>Settings</h1>
    <section class="card">
      <h2>Details</h2>
      <form id="meta-form"><fieldset class="plain form" ${admin ? '' : 'disabled'}>
        <label>Trip name<input name="name" required value="${esc(m.name || '')}"></label>
        <div class="two">
          <label>First day<input type="date" name="start" value="${esc(m.start || '')}"></label>
          <label>Last day<input type="date" name="end" value="${esc(m.end || '')}"></label>
        </div>
        <label>Extra time added to drive estimates
          <select name="bufferPct">${[0, 10, 20, 30, 40].map((p) => `<option value="${p}" ${bufferPct() === p ? 'selected' : ''}>${p ? `+${p}%` : 'None'}</option>`).join('')}</select>
        </label>
        <p class="muted small">Dates fill in automatically from your plans. These settings are shared with everyone on the trip.</p>
        ${admin ? '<button class="btn">Save</button>' : ''}
      </fieldset></form>
    </section>
    <section class="card" id="share-card"><h2>Share</h2>${share}</section>
    <section class="card">
      <h2>On this device</h2>
      <form id="prefs" class="form">
        <label>Your name (shown to others when you edit)<input name="name" value="${esc(S.settings.name)}" autocomplete="given-name"></label>
        <div class="two">
          <label>Time format<select name="h12"><option value="0">24-hour</option><option value="1" ${S.settings.h12 ? 'selected' : ''}>12-hour</option></select></label>
          <label>Distances<select name="unit"><option value="km">km</option><option value="mi" ${S.settings.unit === 'mi' ? 'selected' : ''}>miles</option></select></label>
          <label>Directions open in<select name="maps"><option value="google">Google Maps</option><option value="apple" ${S.settings.maps === 'apple' ? 'selected' : ''}>Apple Maps</option></select></label>
        </div>
      </form>
    </section>
    <section class="card" id="lock-card"><h2>🔒 App lock</h2><p class="muted small">Checking this device…</p></section>
    <section class="card">
      <h2>Documents</h2>
      ${S.files.length ? `<div id="all-docs"></div>` : '<p class="muted">Tickets, booking confirmations and photos you attach to bookings appear here.</p>'}
    </section>
    <section class="card" id="reminders">${remindersCardHtml()}</section>
    <section class="card" id="scan-settings">
      <h2>AI features</h2>
      <p>Scan bookings, live flight status, road delays and the trip chat use Claude (by Anthropic).</p>
      ${S.settings.aiKey ? `<p>✅ On for this phone with its own key (ending …${esc(S.settings.aiKey.slice(-4))}).</p>
        <button type="button" class="btn ghost danger" id="ai-off">Remove key from this phone</button>`
        : sharedAi() ? `<p>✅ On for everyone on this trip. The app uses the trip's shared AI key, so nobody needs their own.</p>
        <details class="small"><summary>Use my own key on this phone instead</summary>
          <form id="ai-form" class="form"><label>API key<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…" required></label>
          <button class="btn ghost">Use my key</button></form></details>`
        : `${aiProxyUrl ? '<p class="muted small">The shared AI key works on shared trips. For a trip on this phone only, add a key here.</p>' : ''}<ol class="steps small">
          <li>Sign in at <a href="https://console.anthropic.com" target="_blank" rel="noopener">console.anthropic.com</a> and add some credit (each scan costs a few cents).</li>
          <li>Go to <strong>API keys → Create key</strong> and copy it.</li>
          <li>Paste it here. It stays on this phone only and is never shared with the trip.</li></ol>
        <form id="ai-form" class="form"><label>API key<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…" required></label>
        <button class="btn">Turn on scanning</button></form>`}
    </section>
    <section class="card">
      <h2>Export</h2>
      <div class="stack">
        <button type="button" class="btn ghost" id="ics">📅 Add to my calendar (.ics)</button>
        <button type="button" class="btn ghost" id="backup">⬇️ Download backup (JSON)</button>
        ${admin ? '<label class="btn ghost filebtn">⬆️ Import a backup into this trip<input type="file" id="import" accept="application/json,.json"></label>' : ''}
      </div>
      ${S.files.length ? '<p class="muted small">The backup file contains your plans but not the attached documents.</p>' : ''}
    </section>
    <section class="card">
      <h2>Trips</h2>
      <div class="stack">
        <a class="btn ghost" href="#/trips">All trips / new trip</a>
        ${admin ? `<button type="button" class="btn danger" id="del-trip">Delete this trip${cloud ? ' for everyone' : ''}</button>` : ''}
        ${cloud ? '<button type="button" class="btn ghost" id="forget-trip">Remove from this device</button>' : ''}
      </div>
    </section>
    <p class="muted small center">Maps © OpenStreetMap contributors · Routes by OSRM · Place search by Nominatim</p>`;

  drawLockCard();
  const all = $('#all-docs');
  if (all) {
    const byItem = new Map();
    for (const f of S.files) byItem.set(f.itemId, [...(byItem.get(f.itemId) || []), f]);
    const groups = [...byItem.entries()].map(([itemId, files]) => ({ item: S.items.find((i) => i.id === itemId), ess: essentialsList().find((x) => x.id === itemId), files }))
      .sort((a, b) => (a.item?.start || '~').localeCompare(b.item?.start || '~'));
    all.innerHTML = groups.map((g, i) => `<div class="docgroup"><h3>${g.item ? `${TYPES[g.item.type].icon} ${esc(itemTitle(g.item))} <span class="muted small">${esc(fmtDate(datePart(g.item.start)))}</span>` : g.ess ? `${(DOC_KINDS[g.ess.kind] || DOC_KINDS.other).icon} ${esc(g.ess.title)} <span class="muted small">Safety &amp; documents</span>` : 'Deleted booking'}</h3><ul class="doclist" data-group="${i}"></ul></div>`).join('');
    groups.forEach((g, i) => renderDocList($(`[data-group="${i}"]`, all), g.files));
  }
  $('#meta-form').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const patch = { name: fd.get('name').trim() || 'My trip', start: fd.get('start') || '', end: fd.get('end') || '', bufferPct: Number(fd.get('bufferPct')) };
    if (patch.start && patch.end && patch.end < patch.start) { toast('Last day is before the first day'); return; }
    await write((b, id) => b.saveMeta(id, patch));
    store.rememberTrip({ id: S.trip.id, name: patch.name, kind: S.trip.kind });
    toast('Trip saved');
  };
  wireReminders();
  const aiForm = $('#ai-form');
  if (aiForm) aiForm.onsubmit = (e) => {
    e.preventDefault();
    const key = new FormData(aiForm).get('key').trim();
    if (!/^sk-ant-[\w-]{10,}$/.test(key)) { toast('That doesn\'t look like an Anthropic API key (it starts with sk-ant-)'); return; }
    S.settings = store.setSettings({ aiKey: key });
    toast('Scanning is on');
    render();
  };
  const aiOff = $('#ai-off');
  if (aiOff) aiOff.onclick = () => { S.settings = store.setSettings({ aiKey: '' }); toast('Key removed from this device'); render(); };
  $('#prefs').onchange = (e) => {
    const fd = new FormData(e.currentTarget);
    S.settings = store.setSettings({ name: fd.get('name').trim(), h12: fd.get('h12') === '1', unit: fd.get('unit'), maps: fd.get('maps') });
  };
  if (cloud) {
    let code = '';
    const linkFor = (kind) => (kind === 'admin' ? adminLink(code) : viewLink());
    $('#share-card').addEventListener('click', async (e) => {
      const sh = e.target.closest('[data-share-link]');
      const cp = e.target.closest('[data-copy-link]');
      if (sh) {
        const kind = sh.dataset.shareLink;
        const data = {
          title: S.meta.name || 'Our trip',
          text: kind === 'admin' ? `Admin link to edit our trip plan: ${S.meta.name || ''}` : `Our trip plan: ${S.meta.name || ''}`,
          url: linkFor(kind),
        };
        if (navigator.share) { try { await navigator.share(data); } catch { /* cancelled */ } } else copy(data.url, kind);
      } else if (cp) copy(linkFor(cp.dataset.copyLink), cp.dataset.copyLink);
    });
    const showAdmin = async (reset) => {
      const box = $('#admin-box');
      box.innerHTML = '<p class="muted small" role="status">Loading…</p>';
      try {
        const b = store.backendFor('cloud');
        code = reset ? await b.resetAdminCode(S.trip.id) : await b.adminCode(S.trip.id);
        box.innerHTML = `<div class="sharebox"><input id="admin-link" readonly value="${esc(adminLink(code))}" aria-label="Admin link"></div>
          <div class="row"><button type="button" class="btn" data-share-link="admin">Share admin link</button><button type="button" class="btn ghost" data-copy-link="admin">Copy</button>
          <button type="button" class="btn ghost danger" id="reset-admin">Make a new admin link</button></div>`;
        $('#reset-admin').onclick = () => {
          if (confirm('Make a new admin link? The current admin link will stop working. Phones that are already admins stay admins.')) showAdmin(true);
        };
        if (reset) toast('New admin link made. The old one no longer works.');
      } catch (err) {
        box.innerHTML = `<p class="error small">Couldn't load the admin link: ${esc(err.message)}. Are you online?</p><button type="button" class="btn ghost" id="show-admin">Try again</button>`;
        $('#show-admin').onclick = () => showAdmin(false);
      }
    };
    const sa = $('#show-admin');
    if (sa) sa.onclick = () => showAdmin(false);
    const encBtn = $('#encrypt-trip');
    if (encBtn) encBtn.onclick = async () => {
      if (!navigator.onLine) { toast('Connect to the internet to encrypt the trip'); return; }
      if (!confirm('Encrypt this trip?\n\nEverything is uploaded again, encrypted. Then the current links stop opening the trip: send everyone the new links from this screen.')) return;
      encBtn.disabled = true; encBtn.textContent = 'Encrypting…';
      try {
        await store.encryptTrip(S.trip.id);
        toast('Trip encrypted. Send everyone the new links.');
      } catch (x) {
        toast(x.code === 'permission-denied' ? 'Encryption needs the updated database rules (see README: paste firestore.rules again).' : `Couldn't finish: ${x.message}. Try again: it carries on where it stopped.`);
      }
      render({ fromData: true });
    };
    $('#forget-trip').onclick = () => {
      if (!confirm(`Remove "${S.meta.name}" from this device? ${admin ? 'It stays shared for everyone else. You can open it again with your link.' : 'You can add it again with the view link.'}`)) return;
      const { id } = S.trip;
      if (S.close) S.close();
      store.forgetTrip(id);
      notify.forgetPushKey(id);
      S.trip = null;
      store.setSettings({ currentTrip: '' });
      go('#/trips');
      toast('Trip removed from this device');
    };
  }
  if (!admin) {
    $('#ics').onclick = () => download(`${slug(S.meta.name)}.ics`, 'text/calendar', toICS(S.meta.name || 'Trip', S.items, bufferPct(), `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`));
    $('#backup').onclick = () => download(`${slug(S.meta.name)}-backup.json`, 'application/json', JSON.stringify({ app: 'trip-planner', version: 1, meta: S.meta, items: S.items }, null, 2));
    return;
  }
  const mv = $('#move-cloud');
  if (mv) mv.onclick = async () => {
    mv.disabled = true;
    try { await store.moveToCloud(S.trip.id); openTrip(S.trip.id, 'cloud'); toast('Trip moved to shared sync'); render(); } catch (e) { toast(e.message); mv.disabled = false; }
  };
  $('#ics').onclick = () => download(`${slug(S.meta.name)}.ics`, 'text/calendar', toICS(S.meta.name || 'Trip', S.items, bufferPct(), `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`));
  $('#backup').onclick = () => download(`${slug(S.meta.name)}-backup.json`, 'application/json',
    JSON.stringify({ app: 'trip-planner', version: 1, meta: S.meta, items: S.items }, null, 2));
  $('#import').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const items = Array.isArray(data.items) ? data.items.filter((i) => i && TYPES[i.type] && i.start) : [];
      if (!items.length) throw new Error('No trip items found in that file');
      if (!confirm(`Import ${items.length} item${items.length === 1 ? '' : 's'} into "${S.meta.name}"? Items with the same id are replaced.`)) return;
      for (const it of items) await write((b, id) => b.saveItem(id, cleanItem({ ...it, id: String(it.id || uid(16)).replace(/[^0-9A-Za-z]/g, '').slice(0, 40) || uid(16) })));
      toast(`Imported ${items.length} item${items.length === 1 ? '' : 's'}`);
    } catch (err) { toast(`Import failed: ${err.message}`); }
    e.target.value = '';
  };
  $('#del-trip').onclick = async () => {
    if (!confirm(`Delete "${S.meta.name}"${cloud ? ' for everyone who has the link' : ''}? This can't be undone.`)) return;
    const { id, kind } = S.trip;
    try { await store.backendFor(kind).deleteTrip(id); } catch (e) { toast(`Delete failed: ${e.message}`); return; }
    if (S.close) S.close();
    store.forgetTrip(id);
    S.trip = null;
    store.setSettings({ currentTrip: '' });
    go('#/trips');
    toast('Trip deleted');
  };
}

const slug = (s) => String(s || 'trip').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'trip';

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function copy(text, kind = 'view') {
  try { await navigator.clipboard.writeText(text); toast(kind === 'admin' ? 'Admin link copied' : 'Link copied'); } catch {
    const el = $(kind === 'admin' ? '#admin-link' : '#view-link'); el?.select(); toast('Select the link and copy it');
  }
}

// ---------- Trips list ----------

function renderTrips() {
  const trips = store.myTrips();
  const configured = store.cloudConfigured();
  main.innerHTML = `<h1>Your trips</h1>
    ${trips.length ? `<ul class="trips">${trips.map((t) => `<li><button type="button" class="trip-btn ${S.trip?.id === t.id ? 'sel' : ''}" data-open="${esc(t.id)}" data-kind="${esc(t.kind)}">
      <strong>${esc(t.name || 'Trip')}</strong><span class="badge ${t.kind}">${t.kind === 'cloud' ? 'Shared' : 'This device'}</span></button></li>`).join('')}</ul>`
      : '<p class="muted">Plan flights, hotels, car hire, drives and activities in one place, see what\'s on today, and map the whole trip.</p>'}
    <section class="card">
      <h2>New trip</h2>
      <form id="new-trip" class="form">
        <label>Trip name<input name="name" required placeholder="e.g. California road trip"></label>
        <div class="two">
          <label>First day<input type="date" name="start"></label>
          <label>Last day<input type="date" name="end"></label>
        </div>
        <fieldset class="plain who-going">
          <legend>Who's going?</legend>
          <label>How many people<select name="count" id="nt-count">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i === 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>
          <div class="who-names" id="nt-names"></div>
          <p class="muted small">Names are used for the packing list and to-dos (who's bringing or doing what). You can change them later.</p>
        </fieldset>
        <button class="btn">Create trip</button>
        ${configured ? '' : '<p class="muted small">Sharing is off in this copy of the app, so new trips stay on this device. See the README to turn on sharing.</p>'}
      </form>
    </section>
    ${configured ? `<section class="card">
      <h2>Join a shared trip</h2>
      <form id="join" class="form">
        <label>Paste the link someone sent you (view or admin link)<input name="link" required placeholder="https://…#/join/…" autocomplete="off"></label>
        <button class="btn ghost">Join</button>
      </form></section>` : ''}`;
  // One name box per person; changing the number keeps names already typed.
  const namesBox = $('#nt-names');
  const drawNames = () => {
    const typed = $$('input', namesBox).map((i) => i.value);
    const n = Number($('#nt-count').value) || 1;
    namesBox.innerHTML = Array.from({ length: n }, (_, i) => `<label><span class="sr-only">Person ${i + 1}</span><input name="person" value="${esc(typed[i] || (i === 0 ? S.settings.name || '' : ''))}" placeholder="Person ${i + 1}${i === 0 ? ' (you)' : ''}" autocomplete="off" maxlength="40" aria-label="Person ${i + 1}'s name"></label>`).join('');
  };
  $('#nt-count').onchange = drawNames;
  drawNames();
  $('#new-trip').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const start = fd.get('start'), end = fd.get('end');
    if (start && end && end < start) { toast('Last day is before the first day'); return; }
    const count = Number(fd.get('count')) || 1;
    const seen = new Set();
    const people = fd.getAll('person').map((x) => String(x).trim()).filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
    createTrip({ name: fd.get('name').trim(), start, end, count, people });
  };
  const j = $('#join');
  if (j) j.onsubmit = (e) => {
    e.preventDefault();
    const v = new FormData(e.target).get('link').trim();
    const m = v.match(/join\/([0-9A-Za-z]{20,40})(?:\/([0-9A-Za-z]{20,40}|v))?(?:\/([A-Za-z0-9_-]{43}))?/);
    const id = m?.[1] || (isTripId(v) ? v : '');
    if (!id) { toast('That doesn\'t look like a trip link'); return; }
    joinTrip(id, m?.[2] && m[2] !== 'v' ? m[2] : '', m?.[3] || '');
  };
}

main.addEventListener('click', (e) => {
  const open = e.target.closest('[data-open]');
  if (open) { openTrip(open.dataset.open, open.dataset.kind); go('#/today'); return; }
  const details = e.target.closest('[data-details]');
  if (details) { const it = S.items.find((i) => i.id === details.dataset.details); if (it) openItemView(it); return; }
  const edit = e.target.closest('[data-edit]');
  if (edit) { const it = S.items.find((i) => i.id === edit.dataset.edit); if (it) openItemForm(it.type, it); return; }
  if (e.target.closest('[data-plan-basics]')) { openPlanBasics(); return; }
  if (e.target.closest('[data-plan-chat]')) { openChat('plan'); return; }
  const planAsk = e.target.closest('[data-plan-ask]');
  if (planAsk) { openChat('plan', { ask: planAsk.dataset.planAsk }); return; }
  const addType = e.target.closest('[data-add-type]');
  if (addType) { openItemForm(addType.dataset.addType); return; }
  const addBtn = e.target.closest('[data-add]');
  if (addBtn) { if (addBtn.dataset.addDay) S.viewDay = addBtn.dataset.addDay; openAddChooser(); return; }
  const ex = e.target.closest('[data-expand]');
  if (ex) {
    const k = ex.dataset.expand;
    if (flipped.has(k)) flipped.delete(k); else flipped.add(k);
    saveFlipped();
    render({ fromData: true });
    return;
  }
  if (e.target.closest('[data-refresh]')) { refreshToday(); return; }
  const pkWho = e.target.closest('[data-pk-who]');
  if (pkWho) { setPackPrefs({ who: pkWho.dataset.pkWho }); renderPacking(); return; }
  if (e.target.closest('[data-pk-add-person]')) { const f = $('#pk-person-form'); f.hidden = !f.hidden; if (!f.hidden) f.elements.name.focus(); return; }
  if (e.target.closest('[data-pk-suggest]')) { openPackSuggest(); return; }
  const pkDel = e.target.closest('[data-pk-del]');
  if (pkDel) {
    const it = S.packing.find((x) => x.id === pkDel.dataset.pkDel);
    if (it) {
      if (blockedOffline()) return;
      writePack((b, id) => b.deletePack(id, it.id));
      toast(`Removed ${it.name}`, { label: 'Undo', run: () => writePack((b, id) => b.savePack(id, it)) });
    }
    return;
  }
  const pkRemove = e.target.closest('[data-pk-remove-person]');
  if (pkRemove) {
    const pid = pkRemove.dataset.pkRemovePerson;
    const person = S.packing.find((x) => x.id === pid);
    const theirs = S.packing.filter((x) => x.kind === 'item' && x.who === pid);
    if (person && confirm(`Remove ${person.name} and their ${theirs.length} item${theirs.length === 1 ? '' : 's'}?`)) {
      writePack((b, id) => b.deletePack(id, [pid, ...theirs.map((x) => x.id)]));
      setPackPrefs({ who: 'all' });
    }
    return;
  }
  if (e.target.closest('[data-pk-untick]')) {
    const done = S.packing.filter((x) => x.kind === 'item' && x.done);
    if (done.length && confirm(`Untick all ${done.length} packed items (e.g. to pack for the way home)?`)) {
      writePack((b, id) => b.savePack(id, done.map((x) => ({ ...x, done: false }))));
    }
    return;
  }
  const tm = e.target.closest('[data-tiles]');
  if (tm) {
    S.settings = store.setSettings({ tiles: tm.dataset.tiles });
    flipped.clear();
    saveFlipped();
    render({ fromData: true });
    return;
  }
  const lc = e.target.closest('[data-live-check]');
  if (lc) { checkLive(lc.dataset.liveCheck, lc.dataset.item); return; }
  const todoDel = e.target.closest('[data-todo-del]');
  if (todoDel) { writeTodo((b, id) => b.deleteTodo(id, todoDel.dataset.todoDel)); return; }
  if (e.target.closest('[data-spend-add]')) { openSpend(null); return; }
  const spEdit = e.target.closest('[data-spend-edit]');
  if (spEdit) { const x = S.expenses.find((y) => y.id === spEdit.dataset.spendEdit); if (x) openSpend(x); return; }
  const todoEdit = e.target.closest('[data-todo-edit]');
  if (todoEdit) { const t = S.todos.find((x) => x.id === todoEdit.dataset.todoEdit); if (t) openTodoEdit(t); return; }
  if (e.target.closest('[data-todo-showdone]')) {
    try { localStorage.setItem(todoPrefKey(), todoShowDone() ? 'hide' : 'show'); } catch { /* ignore */ }
    renderTodos();
    return;
  }
  if (e.target.closest('[data-todo-cleardone]')) {
    const done = S.todos.filter((t) => t.done);
    if (done.length && confirm(`Remove ${done.length} done item${done.length === 1 ? '' : 's'} from the list?`)) done.forEach((t) => writeTodo((b, id) => b.deleteTodo(id, t.id)));
    return;
  }
  if (e.target.closest('[data-safety-check]')) { checkSafety(); return; }
  const essAdd = e.target.closest('[data-ess-add]');
  if (essAdd) { openEssential(null, essAdd.dataset.essAdd); return; }
  const essOpen = e.target.closest('[data-ess-open]');
  if (essOpen) { const x = essentialsList().find((y) => y.id === essOpen.dataset.essOpen); if (x) openEssential(x); return; }
  const ideaPlan = e.target.closest('[data-idea-plan]');
  if (ideaPlan) {
    const x = ideasList().find((i) => i.id === ideaPlan.dataset.ideaPlan);
    if (x) {
      placeToPlan(x, {
        onSaved: () => {
          closeSheet();
          write((b, id) => b.removeIdea(id, x)).catch(() => {});
          toast('Added to the plan and removed from Ideas');
        },
      });
    }
    return;
  }
  const ideaRemove = e.target.closest('[data-idea-remove]');
  if (ideaRemove) {
    const x = ideasList().find((i) => i.id === ideaRemove.dataset.ideaRemove);
    if (x && confirm(`Remove "${x.name}" from Ideas?`)) write((b, id) => b.removeIdea(id, x)).catch(() => {});
  }
});

// ---------- sheet (dialog) ----------

// While a sheet is open the page behind it stays put (iPhone Safari otherwise
// scrolls it when you drag on the sheet or the dimmed area).
let lockedY = null;
function lockPage() {
  if (lockedY !== null) return;
  lockedY = window.scrollY;
  document.body.style.top = `-${lockedY}px`;
  document.body.classList.add('page-locked');
}
function unlockPage() {
  if (lockedY === null) return;
  const y = lockedY;
  document.body.classList.remove('page-locked');
  document.body.style.top = '';
  window.scrollTo(0, y);
  lockedY = null;
}
const pageLocked = () => lockedY !== null;

function openSheet(html, label) {
  sheetBody.className = '';
  sheetBody.innerHTML = html;
  sheet.setAttribute('aria-label', label);
  if (!sheet.open) { lockPage(); sheet.showModal(); }
  sheetBody.scrollTop = 0;
}
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener('click', (e) => {
  if (e.target === sheet || e.target.closest('[data-close]')) closeSheet();
});
sheet.addEventListener('close', () => {
  unlockPage();
  const wasChat = sheetBody.classList.contains('chat-mode');
  sheetBody.innerHTML = ''; S.onFiles = null; chatAbort?.abort(); chatAbort = null; chatVoiceOff();
  // The Plan tab's planning card shows how far the chat has got.
  if (wasChat && parseRoute().name === 'plan') render({ fromData: true });
});

$('#fab').onclick = () => openAddChooser();

function openAddChooser() {
  openSheet(`<div class="sheet-head"><h2>Add to the plan</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <button type="button" class="scan-cta" data-scan><span aria-hidden="true">✨</span><span><strong>Scan a booking</strong><small>Photo, screenshot, PDF or pasted email — fills in the details for you</small></span></button>
    ${TYPE_GROUPS.map(([g, title]) => `<h3 class="typegroup">${esc(title)}</h3><div class="typegrid">${Object.entries(TYPES).filter(([, d]) => d.group === g)
      .map(([k, d]) => `<button type="button" data-type="${k}" style="--c:${d.color}"><span aria-hidden="true">${d.icon}</span>${esc(d.label)}</button>`).join('')}
    ${g === 'travel' ? `<button type="button" data-calc style="--c:${TYPES.drive.color}"><span aria-hidden="true">⏱️</span>Drive time calculator</button>` : ''}</div>`).join('')}`, 'Add to the plan');
  $$('[data-type]', sheetBody).forEach((b) => { b.onclick = () => openItemForm(b.dataset.type); });
  $('[data-calc]', sheetBody).onclick = () => openDriveCalc();
  $('[data-scan]', sheetBody).onclick = () => openScan();
}

// Place picker: search (Nominatim), places already in the trip, or current location.
function mountPlace(el, { label, value, required, onChange, prefer = '' }) {
  let val = value && value.name ? value : null;
  let q = '';
  let results = null, busy = false, err = '';
  const known = knownPlaces(S.items, { prefer, limit: 4 });
  const set = (p) => { val = p; results = null; err = ''; draw(); onChange(p); };
  const doSearch = async () => {
    q = $('input', el)?.value.trim() || q;
    if (q.length < 2) { err = 'Type a place, address or airport'; draw(); return; }
    busy = true; err = ''; results = null; draw();
    try { results = await searchPlaces(q, { near: searchNear() }); if (!results.length) err = 'No matches. Try adding the town or country.'; } catch (e) { err = navigator.onLine ? e.message : 'You\'re offline. You can still save the name without a map location.'; results = []; }
    busy = false; draw();
    $('.place-results button', el)?.focus();
  };
  function draw() {
    const id = `pf-${Math.random().toString(36).slice(2, 8)}`;
    el.innerHTML = `<span class="lbl" id="${id}">${esc(label)}${required ? ' <span class="req">*</span>' : ''}</span>` + (val
      ? `<div class="place-chosen"><span>📍 ${esc(val.name)}${hasCoords(val) ? '' : ' <small class="muted">(no map location)</small>'}</span>
          <span class="place-actions"><a class="link" href="${esc(directionsUrl(null, val))}" target="_blank" rel="noopener">🧭 Directions</a>
          <button type="button" class="link" data-a="clear">Change</button></span></div>`
      : `<div class="place-search"><input type="search" enterkeyhint="search" autocomplete="off" aria-labelledby="${id}" placeholder="Search place, address or airport" value="${esc(q)}">
          <button type="button" class="btn small" data-a="search">Search</button></div>
        <div class="place-quick" ${q.trim() ? 'hidden' : ''}><button type="button" class="chip" data-a="here">📍 My location</button>
          ${known.map((p, i) => `<button type="button" class="chip" data-a="known" data-i="${i}" title="${esc(p.name)}">${esc(shortName(p))}</button>`).join('')}</div>
        ${busy ? '<p class="muted small" role="status">Searching…</p>' : ''}
        ${err ? `<p class="error small" role="status">${esc(err)}</p>` : ''}
        ${results ? `<ul class="place-results">${results.map((r, i) => `<li><button type="button" data-a="pick" data-i="${i}">${r.title ? `<strong>${esc(r.title)}</strong>${r.sub ? `<small class="muted">${esc(r.sub)}</small>` : ''}` : esc(r.name)}</button></li>`).join('')}
          ${q ? `<li><button type="button" data-a="raw" class="muted">Use “${esc(q)}” without a map location</button></li>` : ''}</ul>
          ${results.length ? `<p class="muted small place-source">${results.source === 'google' ? 'Results from Google Maps' : 'Results from OpenStreetMap'}</p>` : ''}` : ''}`);
    const input = $('input', el);
    if (input) {
      // Typing a search hides the quick picks (they come back when the box is empty).
      input.oninput = () => { q = input.value; const qk = $('.place-quick', el); if (qk) qk.hidden = !!q.trim(); };
      input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } };
    }
  }
  el.onclick = async (e) => {
    const b = e.target.closest('[data-a]');
    if (!b) return;
    const a = b.dataset.a;
    if (a === 'clear') { q = val?.name && !hasCoords(val) ? val.name : ''; val = null; results = null; draw(); onChange(null); $('input', el)?.focus(); }
    else if (a === 'search') doSearch();
    else if (a === 'pick') set(placeToSave(results[+b.dataset.i]));
    else if (a === 'known') set(known[+b.dataset.i]);
    else if (a === 'raw') set({ name: q });
    else if (a === 'here') {
      busy = true; err = ''; draw();
      try { set(await currentPosition()); } catch (x) { busy = false; err = x.message; draw(); }
    }
  };
  draw();
}

function defaultTimes(type) {
  const d = S.viewDay || localDate();
  switch (type) {
    case 'hotel': return { start: `${d}T15:00`, end: `${addDays(d, 1)}T11:00` };
    case 'car': return { start: `${d}T10:00`, end: `${addDays(d, 1)}T10:00` };
    case 'restaurant': return { start: `${d}T19:30` };
    case 'parking': return { start: `${d}T08:00`, end: `${addDays(d, 1)}T18:00` };
    case 'cruise': return { start: `${d}T16:00`, end: `${addDays(d, 7)}T08:00` };
    case 'note': case 'map': return { start: `${d}T09:00` };
    default: return shapeOf(type) === 'event' ? { start: `${d}T10:00`, end: `${d}T12:00` } : { start: `${d}T09:00` };
  }
}

/** A booking's details, read only, with Edit (admins) to change them. */
function openItemView(item) {
  const it = S.items.find((i) => i.id === item.id) || item;
  const def = TYPES[it.type];
  const when = (v) => (v ? `${fmtDate(datePart(v), { long: true })}${timePart(v) ? `, ${t12(timePart(v))}` : ''}` : '');
  const link = (v) => (/^https?:\/\//i.test(v) ? `<a href="${esc(v)}" target="_blank" rel="noopener">${esc(v.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 60))}</a>` : esc(v));
  const rows = [];
  for (const f of def.fields) {
    const v = it[f.key];
    let html = '';
    if (f.key === 'title' && itemTitle(it).includes(String(v || ''))) continue; // it's the heading
    switch (f.kind) {
      case 'place':
        if (!v?.name) break;
        html = `${esc(v.name)}${hasCoords(v) || v.name ? `<br><a class="small" href="${esc(directionsUrl(null, v))}" target="_blank" rel="noopener">🧭 Directions</a>` : ''}`;
        break;
      case 'datetime': html = esc(when(v)); break;
      case 'money': {
        // Cost and payment on one line.
        if (!hasCost(it)) break;
        const cur = it.currency || homeCurrency(S.meta);
        const pay = payment(it);
        html = esc(`${fmtMoney(Number(it.cost), cur)} · ${pay.status === 'full' ? 'paid in full'
          : pay.status === 'deposit' ? `${fmtMoney(pay.paid, cur)} deposit paid, ${fmtMoney(pay.due, cur)} to pay${pay.balanceDue ? ` by ${fmtDate(pay.balanceDue)}` : ''}`
            : `not paid yet${pay.balanceDue ? `, due ${fmtDate(pay.balanceDue)}` : ''}`}`);
        break;
      }
      case 'payment': break;
      case 'textarea': if (v) html = `<span class="view-notes">${esc(v)}</span>`; break;
      case 'checkbox': if (v) html = 'Yes'; break;
      default:
        if (v === undefined || v === null || v === '') break;
        html = f.key === 'phone' ? `<a href="tel:${esc(String(v).replace(/[^\d+]/g, ''))}">${esc(v)}</a>` : link(String(v));
    }
    if (html) rows.push(`<div class="view-row"><dt>${esc(f.label.replace(/\s*\(.*\)$/, ''))}</dt><dd>${html}</dd></div>`);
  }
  const files = S.files.filter((f) => f.itemId === it.id);
  openSheet(`<div class="item-view">
    <div class="sheet-head"><h2><span aria-hidden="true">${def.icon}</span> ${esc(itemTitle(it))}</h2>
      <button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <p class="muted small">${canEdit() ? '' : '👁 View only · '}${esc(def.label)}${it.updatedBy ? ` · last changed by ${esc(it.updatedBy)}` : ''}</p>
    ${rows.length ? `<dl class="view-list">${rows.join('')}</dl>` : '<p class="muted">No details yet.</p>'}
    ${files.length ? `<h3 class="view-h">Documents</h3><ul class="doclist" id="view-docs"></ul>` : ''}
    <div class="row sticky-actions">
      <span class="grow"></span>
      <button type="button" class="btn ghost" data-close>Close</button>
      ${canEdit() ? '<button type="button" class="btn" id="view-edit">✏️ Edit</button>' : ''}
    </div>
  </div>`, `${def.label}: ${itemTitle(it)}`);
  if (files.length) renderDocList($('#view-docs', sheetBody), files);
  const ed = $('#view-edit', sheetBody);
  if (ed) {
    ed.onclick = () => openItemForm(it.type, it, {}, {
      back: () => openItemView(it),
      onSaved: (saved) => { toast('Saved'); openItemView(saved); },
    });
  }
}

function openItemForm(type, existing, prefill = {}, { docs: prefillDocs = [], onSaved, lookup = null, back = null } = {}) {
  const def = TYPES[type];
  // Pre-filled (scanned) bookings keep only what was read; blank forms get sensible default times.
  const base = Object.keys(prefill).length ? {} : defaultTimes(type);
  // When editing, `prefill` holds changes not saved yet (e.g. a flight lookup).
  const draft = existing ? { ...JSON.parse(JSON.stringify(existing)), ...prefill } : { type, id: uid(16), ...base, ...prefill };
  const ro = !canEdit();
  const fieldHtml = def.fields.map((f) => {
    const v = draft[f.key] ?? '';
    // View only: show just what's filled in.
    if (ro && (f.kind === 'money' || f.kind === 'payment' ? !hasCost(draft) : f.kind === 'place' ? !v?.name : !v)) return '';
    const req = f.required && !ro ? ' required' : '';
    const lbl = `<span>${esc(f.label)}${f.required && !ro ? ' <span class="req" aria-hidden="true">*</span>' : ''}</span>`;
    switch (f.kind) {
      case 'place': return `<div class="place-field" data-place="${f.key}"></div>`;
      case 'datetime': return `<label>${lbl}<input type="datetime-local" name="${f.key}" value="${esc(v)}"${req}></label>`;
      case 'number': return `<label>${lbl}<input type="number" inputmode="numeric" min="0" step="5" name="${f.key}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"></label>`;
      case 'textarea': return `<label>${lbl}<textarea name="${f.key}" rows="3">${esc(v)}</textarea></label>`;
      case 'money': {
        const cur = draft.currency || homeCurrency(S.meta);
        const opts = [...new Set([homeCurrency(S.meta), cur, ...Object.keys(S.meta.rates || {}), ...CURRENCIES])];
        return `<div class="money"><label>${lbl}<input name="cost" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(v)}"></label>
          <label><span>Currency</span><select name="currency">${opts.map((c) => `<option ${c === cur ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label></div>`;
      }
      case 'checkbox': return `<label class="check"><input type="checkbox" name="${f.key}" ${v ? 'checked' : ''}> <span>${esc(f.label)}</span></label>`;
      case 'payment': {
        const st = payment(draft).status;
        return `<div class="payment">
          <label><span>Payment</span><select name="payStatus">
            <option value="none" ${st === 'none' ? 'selected' : ''}>Not paid yet</option>
            <option value="deposit" ${st === 'deposit' ? 'selected' : ''}>Deposit paid</option>
            <option value="full" ${st === 'full' ? 'selected' : ''}>Paid in full</option></select></label>
          <div class="two deposit-fields" ${st === 'deposit' ? '' : 'hidden'}>
            <label><span>Deposit paid</span><input name="deposit" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(draft.deposit ?? '')}"></label>
            <label><span>Balance due by</span><input type="date" name="balanceDue" value="${esc(draft.balanceDue || '')}"></label>
          </div>
          <p class="muted small balance-note" aria-live="polite"></p>
        </div>`;
      }
      default: return `<label>${lbl}<input name="${f.key}" value="${esc(v)}" placeholder="${esc(f.placeholder || '')}"${req} autocomplete="off"></label>`;
    }
  }).join('');
  const edited = existing?.updatedAt ? `<p class="muted small">Last edited${existing.updatedBy ? ` by ${esc(existing.updatedBy)}` : ''} ${esc(fmtDate(existing.updatedAt.slice(0, 10)))} ${esc(existing.updatedAt.slice(11, 16))} UTC</p>` : '';

  openSheet(`<form class="form" id="item-form" novalidate>
    <div class="sheet-head"><h2><span aria-hidden="true">${def.icon}</span> ${esc(ro ? (existing ? itemTitle(existing) : def.label) : `${existing ? 'Edit' : 'Add'} ${def.label.toLowerCase()}`)}</h2>
      <button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    ${ro ? '<p class="muted small">👁 View only</p>' : ''}
    ${type === 'flight' && !ro ? flightLookupHtml(draft, existing, lookup) : ''}
    <fieldset class="plain form" ${ro ? 'disabled' : ''}>
    ${fieldHtml}
    ${type === 'drive' ? '<div class="routebox" id="routebox" role="status" aria-live="polite"></div>' : ''}
    </fieldset>
    <section class="docs" id="docs" aria-label="Documents"></section>
    <p class="error" id="form-err" role="alert" hidden></p>
    <div class="row sticky-actions">
      ${existing && !ro ? '<button type="button" class="btn danger ghost" id="del-item">Delete</button>' : ''}
      <span class="grow"></span>
      <button type="button" class="btn ghost" ${back ? 'data-back' : 'data-close'}>${ro ? 'Close' : 'Cancel'}</button>
      ${ro ? '' : '<button class="btn" id="save-item">Save</button>'}
    </div>
    ${edited}
  </form>`, `${ro ? 'View' : existing ? 'Edit' : 'Add'} ${def.label}`);

  const form = $('#item-form');
  // Payment: show the deposit fields only for "Deposit paid", with the balance left.
  const payBox = $('.payment', form);
  if (payBox) {
    const update = () => {
      const st = form.elements.payStatus.value;
      $('.deposit-fields', payBox).hidden = st !== 'deposit';
      const cost = parseAmount(form.elements.cost?.value);
      const dep = parseAmount(form.elements.deposit.value);
      const cur = form.elements.currency?.value || homeCurrency(S.meta);
      $('.balance-note', payBox).textContent = st === 'deposit' && cost !== null && dep !== null && dep <= cost
        ? `Balance to pay: ${fmtMoney(cost - dep, cur)}` : '';
    };
    form.addEventListener('input', (e) => { if (/^(payStatus|deposit|cost|currency)$/.test(e.target.name)) update(); });
    form.addEventListener('change', (e) => { if (/^(payStatus|currency)$/.test(e.target.name)) update(); });
    update();
  }
  const readInputs = () => {
    for (const f of def.fields) {
      if (f.kind === 'place') continue;
      if (f.kind === 'checkbox') { draft[f.key] = !!form.elements[f.key]?.checked; continue; }
      if (f.kind === 'payment') {
        const st = form.elements.payStatus.value;
        draft.paid = st === 'full';
        if (st === 'deposit') {
          const dep = parseAmount(form.elements.deposit.value);
          draft.deposit = dep === null ? '' : dep;
          draft.balanceDue = form.elements.balanceDue.value;
        } else {
          delete draft.deposit;
          delete draft.balanceDue;
        }
        continue;
      }
      if (f.kind === 'money') {
        const amt = parseAmount(form.elements.cost.value);
        draft.cost = amt === null ? '' : amt;
        draft.currency = form.elements.currency.value;
        continue;
      }
      const v = form.elements[f.key]?.value ?? '';
      draft[f.key] = f.kind === 'number' ? (v === '' ? '' : Number(v)) : v;
    }
  };

  // Drive: calculate the route whenever both ends are set.
  let routeSeq = 0;
  const updateRoute = async () => {
    if (type !== 'drive') return;
    const box = $('#routebox');
    readInputs();
    if (!(hasCoords(draft.from) && hasCoords(draft.to))) {
      box.innerHTML = '<p class="muted">Choose both places (from search or your saved places) to calculate the drive time.</p>';
      delete draft.route;
      return;
    }
    const showResult = () => {
      const r = draft.route;
      const m = driveMinutes(draft, bufferPct());
      const end = itemEnd(draft, bufferPct());
      box.innerHTML = `<p><strong>🚗 ${esc(fmtDuration(m))}</strong> · ${esc(dist(r.distanceKm))}${end ? ` · arrive about <strong>${esc(t12(timePart(end)))}</strong>${datePart(end) !== datePart(draft.start) ? ` (${esc(fmtDate(datePart(end)))})` : ''}` : ''}</p>
        <p class="muted small">${esc(fmtDuration(r.durationMin))} driving without traffic${bufferPct() ? ` + ${bufferPct()}% buffer` : ''}${Number(draft.stopMin) ? ` + ${esc(fmtDuration(draft.stopMin))} stops` : ''}.
        <a href="${esc(directionsUrl(draft.from, draft.to))}" target="_blank" rel="noopener">Open in Maps</a></p>`;
    };
    if (draft.route?.from === `${draft.from.lat},${draft.from.lon}` && draft.route?.to === `${draft.to.lat},${draft.to.lon}`) { showResult(); return; }
    const seq = ++routeSeq;
    box.innerHTML = '<p class="muted">Calculating drive time…</p>';
    try {
      const r = await driveRoute(draft.from, draft.to);
      if (seq !== routeSeq) return;
      if (r.error) { delete draft.route; box.innerHTML = `<p class="error">No road route found between these places (${esc(dist(haversineKm(draft.from, draft.to)))} apart).</p>`; return; }
      draft.route = { ...r, from: `${draft.from.lat},${draft.from.lon}`, to: `${draft.to.lat},${draft.to.lon}` };
      showResult();
    } catch {
      if (seq === routeSeq) box.innerHTML = '<p class="error">Couldn\'t reach the route service. You can save now and the time will be worked out later when you\'re online.</p>';
    }
  };

  $$('[data-place]', form).forEach((el) => {
    const f = def.fields.find((x) => x.key === el.dataset.place);
    mountPlace(el, { label: f.label, value: draft[f.key], required: f.required, prefer: type === 'flight' ? 'airport' : 'place', onChange: (p) => { draft[f.key] = p; updateRoute(); } });
  });
  // Moving the start keeps the same duration, so the end never ends up before the start.
  if (form.elements.start && form.elements.end) {
    let prevStart = form.elements.start.value;
    form.elements.start.addEventListener('change', () => {
      const st = form.elements.start.value, en = form.elements.end.value;
      if (st && en && prevStart) form.elements.end.value = addMinutes(en, diffMinutes(prevStart, st));
      else if (st && en && en < st) form.elements.end.value = '';
      prevStart = st;
    });
  }

  // New bookings keep picked files until Save; existing ones upload straight away.
  const pending = prefillDocs.map((p) => ({ ...p, id: uid(8) }));

  // Flight lookup: flight number + date → fill in airports, times and terminals.
  const fl = $('#flight-lookup', form);
  if (fl) {
    fl.onsubmit = null;
    $('#fl-go', fl).onclick = async () => {
      const number = formatFlightNo($('#fl-number', fl).value);
      const date = $('#fl-date', fl).value;
      const status = $('#fl-status', fl);
      if (!number || !/\d/.test(number)) { status.textContent = 'Enter a flight number, e.g. BA 117.'; status.className = 'error small'; return; }
      if (!date) { status.textContent = 'Choose the date of the flight.'; status.className = 'error small'; return; }
      $('#fl-go', fl).disabled = true;
      status.className = 'small';
      status.textContent = `⏳ Looking up ${number} on ${fmtDate(date)}… (up to a minute)`;
      try {
        // 1. Airline schedules (exact times and terminals), if the trip server has them.
        let found = null, source = '', usualSchedule = false, scheduleError = '';
        if (flightDataOn()) {
          try {
            const [f] = await fetchFlightSchedule(number, date);
            if (f) { found = flightFromSchedule(f, number); source = 'airline schedules (AeroDataBox)'; }
          } catch (e) { if (e.status !== 501) scheduleError = e.message; }
        }
        // 2. Otherwise the web, with Claude (also covers dates too far ahead to be scheduled).
        if (!found && aiOn()) {
          status.textContent = `⏳ Searching the web for ${number} on ${fmtDate(date)}… (up to a minute)`;
          const raw = await flightDetails(await aiAuth(), { number, date, now: localDateTime() });
          ({ usualSchedule, ...found } = normalizeFlightLookup(raw, date));
          source = raw.source || 'the web';
        }
        if (!found?.start) {
          status.className = 'error small';
          status.textContent = scheduleError && !aiOn() ? scheduleError : `Couldn't find ${number} on ${fmtDate(date)}. Check the number and date, or fill in the details below.`;
          $('#fl-go', fl).disabled = false;
          return;
        }
        status.textContent = 'Finding the airports on the map…';
        for (const k of ['from', 'to']) {
          if (!found[k] || hasCoords(found[k])) continue;
          const { name, search } = found[k];
          // Try the full search text, then simpler forms: "Munich Airport", "MUC airport".
          const code = (name.match(/\(([A-Z]{3})\)/) || [])[1];
          const plain = name.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
          const tries = [search, name, /airport/i.test(plain) ? plain : `${plain} Airport`, code && `${code} airport`].filter(Boolean);
          found[k] = { name };
          for (const q of [...new Set(tries)]) {
            try {
              const [hit] = await searchPlaces(q);
              if (hit) { found[k] = { name, lat: hit.lat, lon: hit.lon, ...(hit.gid ? { gid: hit.gid } : {}) }; break; }
            } catch { break; }
          }
        }
        readInputs();
        const keep = Object.fromEntries(Object.entries(draft).filter(([k]) => !['type', 'id'].includes(k)));
        const merged = { ...keep, ...found, number: found.number || number };
        if (found.notes && keep.notes && !keep.notes.includes(found.notes)) merged.notes = `${keep.notes}\n${found.notes}`;
        openItemForm('flight', existing, existing ? merged : { ...merged, id: draft.id }, {
          docs: pending.map(({ id, ...p }) => p), onSaved,
          lookup: { ok: true, source, number: merged.number, date, usual: !!usualSchedule },
        });
      } catch (err) {
        status.className = 'error small';
        status.textContent = friendlyError(err);
        $('#fl-go', fl).disabled = false;
      }
    };
    $('#fl-number', fl).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#fl-go', fl).click(); } });
  }
  const docs = mountDocs($('#docs'), { itemId: draft.id, pending: existing ? null : pending });

  if (type === 'drive') {
    form.elements.start.addEventListener('change', updateRoute);
    form.elements.stopMin.addEventListener('change', updateRoute);
    updateRoute();
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    readInputs();
    const errs = validateItem(draft);
    const errEl = $('#form-err');
    if (form.elements.cost && form.elements.cost.value.trim() && parseAmount(form.elements.cost.value) === null) errs.push('Cost must be a number');
    if (form.elements.payStatus?.value === 'deposit') {
      const dep = parseAmount(form.elements.deposit.value);
      if (!hasCost(draft)) errs.push('Enter the total cost before the deposit');
      else if (dep === null || dep <= 0) errs.push('Enter the deposit amount');
      else if (dep > Number(draft.cost)) errs.push('The deposit is more than the cost');
    }
    if (!hasCost(draft)) { delete draft.currency; delete draft.deposit; delete draft.balanceDue; draft.paid = false; }
    if (errs.length) { errEl.textContent = errs.join('. '); errEl.hidden = false; errEl.scrollIntoView({ block: 'nearest' }); return; }
    if (type === 'drive' && !draft.route && hasCoords(draft.from) && hasCoords(draft.to)) await updateRoute().catch(() => {});
    if (type === 'car' && draft.to && draft.from && draft.to.name === draft.from.name) delete draft.to;
    const item = cleanItem({ ...draft, updatedAt: new Date().toISOString(), updatedBy: S.settings.name });
    $('#save-item').disabled = true;
    try { await write((b, id) => b.saveItem(id, item)); } catch { $('#save-item').disabled = false; return; }
    for (const p of pending) uploadDoc(item.id, p);
    // The scan flow continues in the same dialog, so it closes it itself.
    if (onSaved) { onSaved(item); return; }
    closeSheet();
    toast(existing ? 'Saved' : `${def.label} added`);
    const d = datePart(item.start);
    if (!existing && parseRoute().name === 'today' && d !== S.viewDay) go(`#/today/${d}`);
  };
  const backBtn = $('[data-back]', sheetBody);
  if (backBtn) backBtn.onclick = back;
  const del = $('#del-item');
  if (del) del.onclick = async () => {
    if (!confirm(`Delete "${itemTitle(existing)}"?`)) return;
    closeSheet();
    deleteWithUndo(existing);
  };
}

/** Delete a booking, offering Undo; its documents go once the undo chance has passed. */
async function deleteWithUndo(item) {
  try { await write((b, id) => b.deleteItem(id, item.id)); } catch { return; }
  let undone = false;
  const tripId = S.trip.id;
  // Short name for the message: "BA 178", "Hotel Penn", "Car hire · Hertz"…
  const name = (item.type === 'flight' && item.number) || itemTitle(item).split(' · ')[0] || 'booking';
  toast(`Deleted ${name.length > 32 ? `${name.slice(0, 31)}…` : name}`, { label: 'Undo', run: () => { undone = true; write((b, id) => b.saveItem(id, item)); } });
  setTimeout(() => {
    if (undone || S.trip?.id !== tripId || S.items.some((i) => i.id === item.id)) return;
    for (const f of S.files.filter((x) => x.itemId === item.id)) write((b, id) => b.deleteFile(id, f)).catch(() => {});
  }, 8000);
}

// ---------- swipe left to delete (timeline tiles) ----------

/** Ask before a swipe deletes a booking; if not, slide the tile back. */
function confirmSwipeDelete(it, li) {
  const days = new Set(eventsForItem(it).map((e) => datePart(e.at))).size;
  if (confirm(`Delete "${itemTitle(it)}"?${days > 1 ? ' This removes the whole booking, on every day it appears.' : ''}`)) { deleteWithUndo(it); return; }
  if (li?.isConnected) setSwipe(li, 0, true);
}

const SWIPE_OPEN = 96; // px the Delete button needs
let swipe = null; // { li, x0, y0, dx, horizontal, pointerId }
let swipeOpen = null; // li currently showing Delete
let swipeJustMoved = false;

function setSwipe(li, dx, animate) {
  li.classList.toggle('swipe-anim', !!animate);
  li.style.setProperty('--dx', `${dx}px`);
  li.classList.toggle('swiped', dx < 0);
}
function closeSwipe() {
  if (swipeOpen) { setSwipe(swipeOpen, 0, true); swipeOpen = null; }
}

main.addEventListener('pointerdown', (e) => {
  const li = e.target.closest('.ev');
  if (e.target.closest('.swipe-del')) return;
  swipeJustMoved = false;
  if (swipeOpen && swipeOpen !== li) closeSwipe();
  if (!li || !canEdit() || e.button > 0) return;
  swipe = { li, x0: e.clientX, y0: e.clientY, dx: 0, horizontal: null, pointerId: e.pointerId, start: swipeOpen === li ? -SWIPE_OPEN : 0 };
});
main.addEventListener('pointermove', (e) => {
  if (!swipe || e.pointerId !== swipe.pointerId) return;
  const dx = e.clientX - swipe.x0, dy = e.clientY - swipe.y0;
  if (swipe.horizontal === null) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    swipe.horizontal = Math.abs(dx) > Math.abs(dy);
    if (!swipe.horizontal) { swipe = null; return; } // a vertical scroll
    swipe.li.setPointerCapture?.(e.pointerId);
  }
  swipe.dx = Math.min(0, swipe.start + dx);
  setSwipe(swipe.li, swipe.dx, false);
});
function endSwipe(e) {
  if (!swipe || e.pointerId !== swipe.pointerId) return;
  const { li, dx, horizontal } = swipe;
  swipe = null;
  if (!horizontal) return;
  swipeJustMoved = true; // the click that follows this release is ignored (see below)
  const width = li.getBoundingClientRect().width;
  if (dx < -width * 0.6) { // long swipe: delete straight away
    setSwipe(li, -width, true);
    const it = S.items.find((i) => i.id === li.dataset.item);
    swipeOpen = null;
    if (it) setTimeout(() => confirmSwipeDelete(it, li), 150);
  } else if (dx < -SWIPE_OPEN / 2) {
    setSwipe(li, -SWIPE_OPEN, true);
    swipeOpen = li;
  } else {
    setSwipe(li, 0, true);
    if (swipeOpen === li) swipeOpen = null;
  }
}
main.addEventListener('pointerup', endSwipe);
main.addEventListener('pointercancel', endSwipe);
// After a swipe, don't treat the release as a tap that opens the booking.
main.addEventListener('click', (e) => {
  if (swipeJustMoved) {
    swipeJustMoved = false;
    if (e.target.closest('.ev')) { e.stopImmediatePropagation(); e.preventDefault(); return; }
  }
  const d = e.target.closest('.swipe-del');
  if (d) {
    e.stopImmediatePropagation();
    const it = S.items.find((i) => i.id === d.dataset.item);
    swipeOpen = null;
    if (it) confirmSwipeDelete(it, d.closest('.ev'));
    return;
  }
  if (swipeOpen) {
    // A tap anywhere while Delete is showing just closes it.
    if (swipeOpen.contains(e.target)) { e.stopImmediatePropagation(); e.preventDefault(); }
    closeSwipe();
  }
}, true);

// Stand-alone "how long to drive from A to B?" calculator.
function openDriveCalc() {
  const st = { from: null, to: null, start: `${S.viewDay || localDate()}T09:00` };
  openSheet(`<div class="form">
    <div class="sheet-head"><h2>⏱️ Drive time calculator</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <div class="place-field" id="calc-from"></div>
    <div class="place-field" id="calc-to"></div>
    <label>Leave at (optional)<input type="datetime-local" id="calc-start" value="${esc(st.start)}"></label>
    <div class="routebox" id="calc-out" role="status" aria-live="polite"><p class="muted">Pick two places to see how long the drive takes.</p></div>
    <div class="row"><span class="grow"></span><button type="button" class="btn" id="calc-save" disabled ${canEdit() ? '' : 'hidden'}>Add this drive to the plan</button></div>
  </div>`, 'Drive time calculator');
  let route = null, seq = 0;
  const run = async () => {
    st.start = $('#calc-start').value;
    const out = $('#calc-out');
    route = null;
    $('#calc-save').disabled = true;
    if (!(hasCoords(st.from) && hasCoords(st.to))) { out.innerHTML = '<p class="muted">Pick two places to see how long the drive takes.</p>'; return; }
    const n = ++seq;
    out.innerHTML = '<p class="muted">Calculating…</p>';
    try {
      const r = await driveRoute(st.from, st.to);
      if (n !== seq) return;
      if (r.error) { out.innerHTML = `<p class="error">No road route found (${esc(dist(haversineKm(st.from, st.to)))} apart).</p>`; return; }
      route = r;
      const m = Math.round(r.durationMin * (1 + bufferPct() / 100));
      const arrive = st.start ? addMinutes(st.start, m) : '';
      out.innerHTML = `<p class="big"><strong>${esc(fmtDuration(m))}</strong> · ${esc(dist(r.distanceKm))}</p>
        ${arrive ? `<p>Leave ${esc(t12(timePart(st.start)))} → arrive about <strong>${esc(t12(timePart(arrive)))}</strong>${datePart(arrive) !== datePart(st.start) ? ` (${esc(fmtDate(datePart(arrive)))})` : ''}</p>` : ''}
        <p class="muted small">${esc(fmtDuration(r.durationMin))} without traffic${bufferPct() ? ` + ${bufferPct()}% buffer` : ''}. <a href="${esc(directionsUrl(st.from, st.to))}" target="_blank" rel="noopener">Open in Maps</a></p>`;
      $('#calc-save').disabled = false;
    } catch {
      if (n === seq) out.innerHTML = '<p class="error">Couldn\'t reach the route service. Check your connection and try again.</p>';
    }
  };
  mountPlace($('#calc-from'), { label: 'From', required: true, onChange: (p) => { st.from = p; run(); } });
  mountPlace($('#calc-to'), { label: 'To', required: true, onChange: (p) => { st.to = p; run(); } });
  $('#calc-start').onchange = run;
  $('#calc-save').onclick = () => {
    openItemForm('drive', null, {
      from: st.from, to: st.to, start: st.start || `${S.viewDay || localDate()}T09:00`,
      route: route && { ...route, from: `${st.from.lat},${st.from.lon}`, to: `${st.to.lat},${st.to.lon}` },
    });
  };
}

// ---------- scanning (Claude) ----------

let lastScan = null; // {drafts, docs, added:Set} kept while the app is open

function openScan() {
  if (!aiOn()) {
    openSheet(`<div class="sheet-head"><h2>✨ Scan a booking</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
      <p>Scanning reads photos, screenshots, PDFs and confirmation emails and fills in the booking for you. It uses Claude with your own Anthropic API key, which you add once on this device.</p>
      <div class="row"><a class="btn" href="#/trip" data-close id="go-setup">Set up scanning</a></div>`, 'Scan a booking');
    $('#go-setup').onclick = () => { closeSheet(); go('#/trip'); setTimeout(() => $('#scan-settings')?.scrollIntoView({ block: 'start' }), 50); };
    return;
  }
  if (lastScan && lastScan.drafts.some((_, i) => !lastScan.added.has(i))) { showScanResults(); return; }
  openSheet(`<div class="form">
    <div class="sheet-head"><h2>✨ Scan a booking</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <label class="btn filebtn scan-pick">📷 Take a photo or choose a screenshot / PDF<input type="file" id="scan-file" accept="image/*,application/pdf,.pdf,.txt,.eml,.html,.htm"></label>
    <p class="center muted small">or</p>
    <label>Paste a confirmation email<textarea id="scan-text" rows="6" placeholder="Paste the whole email here"></textarea></label>
    <button type="button" class="btn" id="scan-go">Read booking</button>
    <p class="muted small" id="scan-status" role="status" aria-live="polite"></p>
    <p class="muted small">The document is sent to Anthropic's Claude to read it. Check the details before saving.</p>
  </div>`, 'Scan a booking');
  const run = async (input, doc) => {
    const status = $('#scan-status');
    const btn = $('#scan-go');
    btn.disabled = true;
    status.textContent = 'Reading… this usually takes 10–30 seconds.';
    try {
      const span = tripSpan(S.meta, S.items);
      const res = await extractBookings(await aiAuth(), input, {
        tripName: S.meta.name, start: span.start, end: span.end, today: localDate(), currency: homeCurrency(S.meta),
      });
      const drafts = normalizeBookings(res.bookings, { currency: homeCurrency(S.meta) });
      if (doc && res.text) doc.text = res.text;
      if (!drafts.length) {
        status.textContent = res.text ? 'No bookings found in it. You can still attach it to a booking — its text has been read.' : 'No bookings found in it. Try a clearer photo, or paste the email text.';
        btn.disabled = false;
        return;
      }
      status.textContent = 'Finding places on the map…';
      for (const d of drafts) {
        for (const k of placesToLocate(d)) {
          try {
            const [hit] = await searchPlaces(d[k].search || d[k].name);
            if (hit) d[k] = { name: d[k].name, lat: hit.lat, lon: hit.lon, ...(hit.gid ? { gid: hit.gid } : {}) };
          } catch { /* keep the name without a map location */ }
          if (d[k]) delete d[k].search;
        }
      }
      lastScan = { drafts, docs: doc ? [doc] : [], added: new Set() };
      showScanResults();
    } catch (err) {
      status.textContent = friendlyError(err);
      status.className = 'error small';
      btn.disabled = false;
    }
  };
  $('#scan-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let doc;
    try { doc = await prepareFile(file); } catch (err) { $('#scan-status').textContent = err.message; return; }
    run({ blob: file }, doc);
  };
  $('#scan-go').onclick = () => {
    const text = $('#scan-text').value.trim();
    if (text.length < 20) { $('#scan-status').textContent = 'Take a photo, choose a file, or paste the email text first.'; return; }
    const blob = new Blob([text], { type: 'text/plain' });
    run({ text }, { blob, name: 'Confirmation email.txt', type: 'text/plain', size: blob.size, text });
  };
}

function showScanResults() {
  const { drafts, docs, added } = lastScan;
  const left = drafts.map((d, i) => ({ d, i })).filter(({ i }) => !added.has(i));
  const ready = left.filter(({ d }) => !validateItem(d).length);
  openSheet(`<div class="form">
    <div class="sheet-head"><h2>✨ Found ${drafts.length} booking${drafts.length === 1 ? '' : 's'}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
    <ul class="scan-list">${drafts.map((d, i) => {
      const errs = validateItem(d);
      const missingMap = placesToLocate(d).length;
      return `<li class="${added.has(i) ? 'done' : ''}">
        <span class="scan-icon" aria-hidden="true">${TYPES[d.type].icon}</span>
        <span class="scan-body"><strong>${esc(itemTitle(d))}</strong>
          <span class="muted small">${d.start ? esc(`${fmtDate(datePart(d.start))} ${t12(timePart(d.start))}`) : 'No date'}${d.ref ? ` · Ref ${esc(d.ref)}` : ''}${hasCost(d) ? ` · ${esc(fmtMoney(d.cost, d.currency))}` : ''}</span>
          ${added.has(i) ? '<span class="ok small">✓ Added</span>' : errs.length ? `<span class="error small">Missing ${esc(errs.map((e) => e.replace(/ is required$/, '').toLowerCase()).join(', '))} — tap Review</span>` : missingMap ? '<span class="muted small">Some places aren\'t on the map yet</span>' : ''}</span>
        ${added.has(i) ? '' : `<button type="button" class="btn small ghost" data-review="${i}">Review</button>`}
      </li>`;
    }).join('')}</ul>
    ${docs.length ? `<p class="muted small">📎 ${esc(docs[0].name)} will be attached to each booking${docs[0].text && docs[0].type.startsWith('image/') ? ', with its text' : ''}.</p>` : ''}
    <div class="row">
      <button type="button" class="btn ghost" id="scan-new">Scan something else</button>
      <span class="grow"></span>
      ${ready.length ? `<button type="button" class="btn" id="scan-all">${ready.length === 1 ? 'Add booking' : ready.length === left.length ? `Add all ${ready.length}` : `Add the ${ready.length} ready`}</button>` : ''}
    </div>
  </div>`, 'Scanned bookings');
  $$('[data-review]', sheetBody).forEach((b) => {
    b.onclick = () => {
      const i = +b.dataset.review;
      openItemForm(drafts[i].type, null, drafts[i], {
        docs,
        onSaved: () => {
          added.add(i);
          toast('Booking added');
          if (drafts.some((_, j) => !added.has(j))) showScanResults();
          else { lastScan = null; closeSheet(); }
        },
      });
    };
  });
  $('#scan-new').onclick = () => { lastScan = null; openScan(); };
  const all = $('#scan-all');
  if (all) all.onclick = async () => {
    all.disabled = true;
    for (const { d, i } of ready) {
      const item = cleanItem({ ...d, id: uid(16), updatedAt: new Date().toISOString(), updatedBy: S.settings.name });
      try { await write((b, id) => b.saveItem(id, item)); } catch { all.disabled = false; return; }
      for (const doc of docs) uploadDoc(item.id, doc);
      added.add(i);
    }
    const n = ready.length;
    if (drafts.some((_, j) => !added.has(j))) showScanResults();
    else { lastScan = null; closeSheet(); }
    toast(`${n} booking${n === 1 ? '' : 's'} added`);
    const first = ready[0]?.d.start;
    if (first && parseRoute().name !== 'plan') go(`#/today/${datePart(first)}`);
  };
}

// ---------- flight lookup (in the flight form) ----------

function flightLookupHtml(draft, existing, lookup) {
  if (!aiOn() && !flightDataOn()) {
    return `<p class="muted small lookup-off">Tip: with AI features on, you can just enter the flight number and date and the rest is filled in. <a href="#/trip">Set up</a></p>`;
  }
  const number = lookup?.number || draft.number || '';
  const date = lookup?.date || datePart(draft.start) || S.viewDay || localDate();
  const box = `<div class="lookup" id="flight-lookup">
      <div class="lookup-row">
        <label><span>Look up flight number</span><input id="fl-number" value="${esc(number)}" placeholder="e.g. BA 117" autocomplete="off" autocapitalize="characters" enterkeyhint="search"></label>
        <label><span>Flight date</span><input id="fl-date" type="date" value="${esc(date)}"></label>
      </div>
      <button type="button" class="btn" id="fl-go">🔎 Find flight</button>
      <p id="fl-status" class="${lookup?.ok ? (lookup.usual ? 'warn-text' : 'ok') : 'muted'} small" role="status" aria-live="polite">${lookup?.ok
        ? lookup.usual
          ? `✓ Filled in from the flight's usual schedule${lookup.source ? ` (${esc(lookup.source)})` : ''}. ${esc(fmtDate(lookup.date))} is too far ahead to be listed yet, so check the times against your booking.`
          : `✓ Filled in${lookup.source ? ` from ${esc(lookup.source)}` : ''}. Check the details below, then Save.`
        : `Fills in the airline, airports, times and terminals${flightDataOn() ? ' from airline schedules' : ' from the web'}.`}</p>
    </div>`;
  if (existing && !lookup) return `<details class="lookup-wrap"><summary>🔎 Update from the flight number</summary>${box}</details>`;
  return box;
}

// ---------- trip chat ----------

let chatAbort = null;
let chatListening = null; // the open microphone, if any
function chatVoiceOff() {
  chatListening?.stop();
  chatListening = null;
}
const VOICE_ERRORS = {
  'not-allowed': 'Microphone access is off for this app. Allow it in your phone\'s Settings, or tap the 🎤 on your keyboard to dictate.',
  'service-not-allowed': 'Voice questions aren\'t available in this app on this phone. Tap the 🎤 on your keyboard to dictate instead.',
  unsupported: 'Voice questions aren\'t available in this browser. Tap the 🎤 on your keyboard to dictate instead.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice questions need an internet connection.',
  'no-speech': 'Didn\'t catch that. Tap 🎤 and try again.',
};
// Two chats share this screen: "Ask about this trip" (💬) and "Plan with AI" (Plan tab).
let chatMode = 'trip';
const chatKey = (mode = chatMode) => `tp:${mode === 'plan' ? 'planchat' : 'chat'}:${S.trip?.id}`;
function chatLoad(mode = chatMode) { try { return JSON.parse(localStorage.getItem(chatKey(mode))) || []; } catch { return []; } }
function chatSave(msgs, mode = chatMode) { try { localStorage.setItem(chatKey(mode), JSON.stringify(msgs.slice(-40))); } catch { /* full */ } }

const CHAT_STARTERS = [
  'What do we still need to book or sort out?',
  'What\'s on today?',
  'What time do we need to leave for the airport?',
  'How much have we paid so far, and what\'s still due?',
  'What\'s our hotel booking reference?',
  'Where could we eat near tomorrow\'s plans?',
];

function planStarters() {
  return [
    'Help us plan this trip',
    'Suggest a day-by-day plan for the trip',
    'What should we book in advance, and by when?',
    ...(isSkiTrip(S.meta, S.items, S.packing) ? ['Ski lessons, hire and lift passes: what do we need?'] : []),
    'Ideas for a relaxed day',
    'Where should we eat?',
  ];
}

/** What's still to plan, for the planning chat. */
function planningNotes() {
  const sc = stayCoverage(S.meta, S.items);
  const tv = travelCoverage(S.meta, S.items);
  const lines = [`Destination: ${tripDestination(S.meta, S.items) || 'not set'}`, `Travellers: ${travellers(S.meta, S.packing)}`];
  if (sc.nights) lines.push(`Accommodation: ${sc.covered} of ${sc.nights} nights booked${sc.gaps.length ? `; no booking for ${sc.gaps.map((g) => `${fmtDate(g.from)} to ${fmtDate(g.to)}`).join(', ')}` : ''}`);
  if (tv.needOut) lines.push('Getting there: nothing booked yet');
  if (tv.needBack) lines.push(`Getting back: no return booked yet (outbound ${itemTitle(tv.out)})`);
  if (!S.items.some((i) => ['activity', 'tour', 'concert', 'theater'].includes(i.type))) lines.push('Activities: none booked yet');
  if (!S.items.some((i) => i.type === 'restaurant')) lines.push('Restaurants: none booked yet');
  if (isSkiTrip(S.meta, S.items, S.packing)) lines.push('This looks like a ski trip.');
  return lines.map((l) => `- ${l}`).join('\n');
}

const CHAT_MODES = {
  trip: { title: '💬 Ask about this trip', label: 'Ask about this trip', placeholder: 'Ask about your trip…', starters: () => CHAT_STARTERS, system: () => CHAT_SYSTEM, notes: () => '', tools: [] },
  plan: { title: '✨ Plan with AI', label: 'Plan with AI', placeholder: 'Reply, or ask for ideas…', starters: planStarters, system: () => PLAN_SYSTEM, notes: () => `\n\n## Planning status\n${planningNotes()}`, tools: [REPLIES_TOOL] },
};

/** Short notes from the latest live checks, so the chat can mention them. */
function liveNotes() {
  const notes = {};
  for (const it of S.items) {
    const kind = it.type === 'flight' ? 'flight' : it.type === 'drive' ? 'road' : '';
    const c = kind && liveGet(liveKey(kind, it));
    if (!c) continue;
    const d = c.data;
    notes[it.id] = kind === 'flight'
      ? `${d.found ? `${d.status}${d.delayMinutes ? `, ${d.delayMinutes} min late` : ''}${d.depEstimated ? `, departs ${d.depEstimated}` : ''}${d.depGate ? `, gate ${d.depGate}` : ''}` : 'no status found'} (checked ${ago(c.at)})`
      : `${d.level}: ${d.summary} (checked ${ago(c.at)})`;
  }
  return notes;
}

function chatBubble(m, mi, last = false) {
  if (m.role === 'user') return `<li class="msg me"><div class="bubble">${esc(m.text)}</div></li>`;
  const places = (m.places || []).length ? `<div class="places">${m.places.map((p, pi) => `<div class="place-card">
      <span class="idea-icon" aria-hidden="true">${PLACE_ICON[p.category] || '📍'}</span>
      <span class="idea-body"><strong>${esc(p.name)}</strong>${p.when ? ` <span class="muted small">· ${esc(p.when)}</span>` : ''}
        ${p.why ? `<span class="small">${esc(p.why)}</span>` : ''}
        <span class="idea-actions"><a class="small" href="${esc(mapSearchUrl(p.address ? `${p.name}, ${p.address}` : p.name))}" target="_blank" rel="noopener">Map</a>
        ${['restaurant', 'cafe', 'bar'].includes(p.category) ? '' : `<a class="small" href="${esc(bookingLinks('activity', { dest: `${p.name} ${tripDestination(S.meta, S.items)}`.trim() })[0]?.url || '#')}" target="_blank" rel="noopener">Find tickets ↗</a>`}
        ${canEdit() ? `${isSavedIdea(ideasList(), p.name) ? '<span class="small saved">✓ In Ideas</span>' : `<button type="button" class="link small" data-chat-save="${mi}:${pi}">☆ Save idea</button>`}
        <button type="button" class="link small" data-chat-plan="${mi}:${pi}">＋ Add to plan</button>` : ''}</span></span></div>`).join('')}</div>` : '';
  const todos = (m.todos || []).length ? `<div class="places">${m.todos.map((t, ti) => `<div class="place-card todo-card-chat">
      <span class="idea-icon" aria-hidden="true">✅</span>
      <span class="idea-body"><strong>${esc(t.text)}</strong>${t.due ? ` <span class="muted small">· by ${esc(fmtDate(t.due))}</span>` : ''}
        ${t.note ? `<span class="small">${esc(t.note)}</span>` : ''}
        <span class="idea-actions">${hasTodo(S.todos, t.text) ? '<span class="small saved">✓ On the to-do list</span>'
          : `<button type="button" class="link small" data-chat-todo="${mi}:${ti}">＋ Add to to-do</button>`}</span></span></div>`).join('')}</div>` : '';
  return `<li class="msg bot"><div class="bubble">${m.error ? `<p class="error">${esc(m.text)}</p>` : renderMarkdown(m.text)}
    ${places}${todos}
    ${last && (m.replies || []).length ? `<div class="quick-replies">${m.replies.map((r) => `<button type="button" class="chip" data-q="${esc(r)}">${esc(r)}</button>`).join('')}</div>` : ''}
    ${(m.sources || []).length ? `<div class="sources"><span class="muted small">Sources:</span> ${m.sources.map((x) => `<a class="small" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>`).join(' · ')}</div>` : ''}</div></li>`;
}

function openChat(mode = 'trip', { ask = '' } = {}) {
  if (!S.trip) return;
  chatMode = CHAT_MODES[mode] ? mode : 'trip';
  const M = CHAT_MODES[chatMode];
  if (!aiOn()) {
    openSheet(`<div class="sheet-head"><h2>${M.title}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></div>
      <p>${chatMode === 'plan' ? 'Get ideas, a day-by-day plan and what to book for your trip.' : 'Ask anything about your trip: times, booking references, what\'s still to pay, where to eat near your plans.'} It uses Claude with your own Anthropic API key, which you add once on this phone.</p>
      <div class="row"><a class="btn" href="#/trip" id="go-setup-chat">Set up AI features</a></div>`, M.label);
    $('#go-setup-chat').onclick = () => { setTimeout(() => $('#scan-settings')?.scrollIntoView({ block: 'start' }), 80); };
    return;
  }
  openSheet(`<div class="chat chat-${chatMode}">
    <div class="sheet-head"><h2>${M.title}</h2>
      <span class="row">      <button type="button" class="link small" id="chat-new">New chat</button>
      <button type="button" class="iconbtn" data-close aria-label="Close">✕</button></span></div>
    <p class="chat-offline" id="chat-offline" role="status" hidden>📵 <strong>You're offline.</strong> The chat needs an internet connection. Earlier answers are below; you can ask again as soon as you're back online.</p>
    <ol class="chat-log" id="chat-log" aria-live="polite"></ol>
    <div class="chat-starters" id="chat-starters"></div>
    <form class="chat-input" id="chat-form">
      <textarea id="chat-q" rows="1" enterkeyhint="send" placeholder="${esc(M.placeholder)}" aria-label="Your question"></textarea>
      <button type="button" class="iconbtn mic" id="chat-mic" aria-label="Ask by voice" aria-pressed="false">🎤</button>
      <button class="btn" id="chat-send" aria-label="Send">Send</button>
    </form>
    <p class="muted small chat-note">Answers use your trip details and the web, and can be wrong. Check anything important.</p>
  </div>`, M.label);
  sheetBody.classList.add('chat-mode');
  const log = $('#chat-log');
  const q = $('#chat-q');
  const mic = $('#chat-mic');
  const PLACEHOLDER = q.placeholder;
  const micState = (on) => {
    mic.classList.toggle('on', on);
    mic.setAttribute('aria-pressed', String(on));
    mic.setAttribute('aria-label', on ? 'Stop listening' : 'Ask by voice');
    q.placeholder = on ? 'Listening… ask your question' : PLACEHOLDER;
  };
  mic.onclick = () => {
    if (chatListening) { chatListening.stop(); return; }
    if (chatAbort) return;
    if (!voice.canListen()) { toast(VOICE_ERRORS.unsupported); q.focus(); return; }
    q.value = '';
    micState(true);
    chatListening = voice.listen({
      onText: (t) => { q.value = t; },
      onEnd: (t) => {
        chatListening = null;
        if (!mic.isConnected) return;
        micState(false);
        if (t.trim()) send(t); else toast(VOICE_ERRORS['no-speech']);
      },
      onError: (code) => {
        chatListening = null;
        if (!mic.isConnected) return;
        micState(false);
        if (code !== 'aborted') toast(VOICE_ERRORS[code] || 'Voice input stopped. Try again, or type your question.');
        if (code === 'not-allowed' || code === 'service-not-allowed') q.focus();
      },
    });
  };
  const draw = () => {
    const msgs = chatLoad();
    log.innerHTML = msgs.map((m, i) => chatBubble(m, i, i === msgs.length - 1 && m.role === 'assistant')).join('');
    $('#chat-starters').innerHTML = msgs.length ? '' : M.starters().map((t) => `<button type="button" class="chip" data-q="${esc(t)}">${esc(t)}</button>`).join('');
    if (!navigator.onLine) $$('.chip', sheetBody).forEach((b) => { b.disabled = true; });
    log.scrollTop = log.scrollHeight;
  };
  draw();
  $('#chat-new').onclick = () => { chatAbort?.abort(); chatSave([]); draw(); q.focus(); };
  // Place cards: save to Ideas, or add to the plan (then come back to the chat).
  log.addEventListener('click', (e) => {
    const b = e.target.closest('[data-chat-todo]');
    if (!b) return;
    const [mi, ti] = b.dataset.chatTodo.split(':').map(Number);
    const t = chatLoad()[mi]?.todos?.[ti];
    if (t && addTodo(t, 'chat')) { b.outerHTML = '<span class="small saved">✓ On the to-do list</span>'; toast('Added to the to-do list (Plan → ✅ To do)'); }
  });
  log.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-chat-save], [data-chat-plan]');
    if (!b) return;
    const [mi, pi] = (b.dataset.chatSave || b.dataset.chatPlan).split(':').map(Number);
    const p = chatLoad()[mi]?.places?.[pi];
    if (!p) return;
    if (b.dataset.chatSave) {
      b.disabled = true;
      if (await saveIdea(p, 'chat')) b.outerHTML = '<span class="small saved">✓ In Ideas</span>';
      else b.disabled = false;
    } else {
      placeToPlan(p, { onSaved: () => { toast(`${p.name} added to the plan`); openChat(chatMode); } });
    }
  });
  $('#chat-starters').onclick = (e) => { const b = e.target.closest('[data-q]'); if (b) send(b.dataset.q); };
  log.addEventListener('click', (e) => { const b = e.target.closest('.quick-replies [data-q]'); if (b) send(b.dataset.q); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-form').requestSubmit(); } });
  q.addEventListener('input', () => { q.style.height = 'auto'; q.style.height = `${Math.min(q.scrollHeight, 140)}px`; });
  $('#chat-form').onsubmit = (e) => { e.preventDefault(); send(q.value); };
  // Offline: say so plainly, and don't take questions that can't be answered.
  const showOnline = () => {
    if (!q.isConnected) { window.removeEventListener('online', showOnline); window.removeEventListener('offline', showOnline); return; }
    const off = !navigator.onLine;
    $('#chat-offline').hidden = !off;
    q.disabled = off; mic.disabled = off;
    $('#chat-send').disabled = off || !!chatAbort;
    q.placeholder = off ? 'Offline' : PLACEHOLDER;
    $$('#chat-starters .chip, .quick-replies .chip', sheetBody).forEach((b) => { b.disabled = off; });
  };
  window.addEventListener('online', showOnline);
  window.addEventListener('offline', showOnline);
  showOnline();
  if (ask && navigator.onLine) send(ask);

  async function send(text) {
    text = String(text || '').trim();
    if (!text || chatAbort) return;
    if (!navigator.onLine) { showOnline(); toast('You\'re offline: the chat needs an internet connection'); return; }
    const tripId = S.trip.id;
    const mode = chatMode; // the answer belongs to this chat, even if the other one is opened meanwhile
    const before = chatLoad(mode);
    const msgs = [...before, { role: 'user', text, at: Date.now() }];
    chatSave(msgs, mode);
    q.value = ''; q.style.height = '';
    draw();
    const li = document.createElement('li');
    li.className = 'msg bot';
    li.innerHTML = '<div class="bubble"><p class="muted typing">Thinking…</p></div>';
    log.append(li);
    log.scrollTop = log.scrollHeight;
    $('#chat-send').disabled = true;
    chatAbort = new AbortController();
    try {
      const content = await askTrip(await aiAuth(), {
        system: M.system(),
        context: buildTripContext({ meta: S.meta, items: S.items, files: S.files, now: localDateTime(), live: liveNotes(), packing: S.packing, todos: S.todos }) + essentialsContext() + spendingContext() + M.notes(),
        history: before.filter((m) => !m.error).slice(-20).map((m) => ({ role: m.role, text: m.text })),
        question: text,
        extraTools: M.tools,
        signal: chatAbort.signal,
        onText: (t) => { if (li.isConnected) { $('.bubble', li).innerHTML = renderMarkdown(t); log.scrollTop = log.scrollHeight; } },
      });
      if (S.trip?.id !== tripId) return;
      const places = placesFrom(content);
      const todos = todosFrom(content);
      const answer = answerText(content) || (places.length ? 'Here are some ideas:' : todos.length ? 'Here\'s what to add:' : 'Sorry, I don\'t have an answer for that.');
      chatSave([...msgs, { role: 'assistant', text: answer, sources: sourcesFrom(content), places, todos, replies: repliesFrom(content), at: Date.now() }], mode);
    } catch (err) {
      if (err?.name === 'AbortError' || chatAbort?.signal.aborted) return;
      if (S.trip?.id === tripId) chatSave([...msgs, { role: 'assistant', text: friendlyError(err), error: true, at: Date.now() }], mode);
    } finally {
      chatAbort = null;
      if (log.isConnected && chatMode === mode) { $('#chat-send').disabled = !navigator.onLine; draw(); }
    }
  }
}

$('#chat-btn').onclick = () => openChat('trip');

// ---------- documents ----------

const blobCache = new Map(); // fileId -> Blob, for this session
const urlCache = new Map(); // fileId -> object URL (one per file, kept while the app is open)
function urlFor(f, blob) {
  if (!urlCache.has(f.id)) urlCache.set(f.id, URL.createObjectURL(blob));
  return urlCache.get(f.id);
}

async function loadDoc(f) {
  if (blobCache.has(f.id)) return blobCache.get(f.id);
  const blob = await backend().getFile(S.trip.id, f);
  blobCache.set(f.id, blob);
  return blob;
}

function uploadDoc(itemId, p) {
  const meta = cleanItem({
    id: uid(20), itemId, name: p.name, type: p.type, size: p.size, text: p.text ? String(p.text).slice(0, 50000) : '',
    addedBy: S.settings.name, addedAt: new Date().toISOString(),
  });
  blobCache.set(meta.id, p.blob);
  return write((b, id) => b.addFile(id, meta, p.blob)).catch(() => blobCache.delete(meta.id));
}

/** List of documents with View / Share / Delete. */
function renderDocList(ul, files, { onRemovePending } = {}) {
  ul.innerHTML = files.map((f, i) => `<li class="doc" data-i="${i}">
    <div class="doc-row">
      <span class="doc-icon" aria-hidden="true">${fileIcon(f.type, f.name)}</span>
      <span class="doc-name"><strong>${esc(f.name)}</strong>
        <span class="muted small">${esc(fmtBytes(f.size))}${f.pending ? ' · uploads when you save' : ''}${f.addedBy ? ` · added by ${esc(f.addedBy)}` : ''}</span></span>
      ${f.pending ? '' : `<button type="button" class="btn small ghost" data-doc="view" aria-label="View ${esc(f.name)}">View</button>`}
      ${canEdit() ? `<button type="button" class="iconbtn small" data-doc="del" aria-label="Remove ${esc(f.name)}">🗑</button>` : ''}
    </div>
    <div class="doc-view" hidden></div>
  </li>`).join('');
  ul.onclick = async (e) => {
    const b = e.target.closest('[data-doc]');
    if (!b) return;
    const li = b.closest('.doc');
    const f = files[+li.dataset.i];
    if (b.dataset.doc === 'del') {
      if (f.pending) { onRemovePending?.(f); return; }
      if (!confirm(`Remove "${f.name}" for everyone on this trip?`)) return;
      blobCache.delete(f.id);
      if (urlCache.has(f.id)) { URL.revokeObjectURL(urlCache.get(f.id)); urlCache.delete(f.id); }
      write((bk, id) => bk.deleteFile(id, f)).catch(() => {});
      toast('Document removed');
      return;
    }
    const view = $('.doc-view', li);
    if (!view.hidden) { view.hidden = true; return; }
    view.hidden = false;
    view.innerHTML = '<p class="muted small" role="status">Loading…</p>';
    try {
      const blob = await loadDoc(f);
      const url = urlFor(f, blob);
      const file = typeof File === 'function' ? new File([blob], f.name, { type: f.type }) : null;
      const canShare = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
      view.innerHTML = `${isImage(f.type) ? `<img src="${url}" alt="${esc(f.name)}">` : ''}
        <div class="row">
          <a class="btn small" href="${url}" target="_blank" rel="noopener">Open</a>
          ${canShare ? '<button type="button" class="btn small ghost" data-share>Share / Save to Files</button>' : `<a class="btn small ghost" href="${url}" download="${esc(f.name)}">Download</a>`}
        </div>`;
      const sh = $('[data-share]', view);
      if (sh) sh.onclick = () => navigator.share({ files: [file], title: f.name }).catch(() => {});
      renderDocText(view, f, blob);
    } catch (err) {
      view.innerHTML = `<p class="error small">${esc(err.message)}</p>`;
    }
  };
}

/** The document's text (from scanning), or a button to get it. */
function renderDocText(view, f, blob) {
  const box = document.createElement('div');
  box.className = 'doc-text';
  view.append(box);
  const canRead = /^image\/|application\/pdf/.test(f.type || '') || /\.pdf$/i.test(f.name);
  if (f.text) {
    box.innerHTML = `<details><summary>Text in this document</summary><pre></pre>
      <button type="button" class="btn small ghost" data-copy>Copy text</button></details>`;
    $('pre', box).textContent = f.text;
    $('[data-copy]', box).onclick = () => navigator.clipboard.writeText(f.text).then(() => toast('Text copied'), () => toast('Couldn\'t copy'));
  } else if (canRead && aiOn() && canEdit()) {
    box.innerHTML = '<button type="button" class="btn small ghost" data-gettext>📝 Get the text from this document</button>';
    $('[data-gettext]', box).onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Reading… (usually 10–30 seconds)';
      try {
        const text = (await transcribe(await aiAuth(), blob)).slice(0, 50000);
        f.text = text;
        await write((b, id) => b.updateFile(id, { id: f.id, text }));
        box.remove();
        renderDocText(view, f, blob);
        $('details', view)?.setAttribute('open', '');
      } catch (err) {
        e.target.disabled = false;
        e.target.textContent = '📝 Get the text from this document';
        toast(friendlyError(err));
      }
    };
  }
}

/** Documents section inside a booking form. */
function mountDocs(el, { itemId, pending, photoName = '', photoFirst = false, hint = '' }) {
  let lastSig = null;
  const draw = () => {
    const sig = JSON.stringify([S.files.filter((f) => f.itemId === itemId).map((f) => f.id), (pending || []).map((p) => p.id)]);
    if (sig === lastSig) return;
    lastSig = sig;
    const saved = S.files.filter((f) => f.itemId === itemId).sort((a, b) => (a.addedAt || '').localeCompare(b.addedAt || ''));
    const list = [...saved, ...(pending || []).map((p) => ({ ...p, pending: true }))];
    // On a phone, "Take photo" opens the camera straight away.
    const camBtn = `<label class="btn ${photoFirst ? '' : 'ghost'} small filebtn">📷 Take photo<input type="file" accept="image/*" capture="environment" data-camera aria-label="Take photo"></label>`;
    const fileBtn = `<label class="btn ghost small filebtn">📎 ${photoFirst ? 'Choose file' : 'Add document'}<input type="file" multiple accept="${ACCEPT}" aria-label="Add document"></label>`;
    el.innerHTML = `<h3>Documents</h3>
      ${list.length ? '<ul class="doclist"></ul>' : `<p class="muted small">${esc(hint || 'Attach tickets, booking confirmations or photos (PDF, images and more, up to 10 MB each).')}</p>`}
      <p class="muted small" data-busy role="status" hidden>Preparing…</p>
      ${canEdit() ? `<div class="row doc-add">${photoFirst ? camBtn + fileBtn : fileBtn + camBtn}</div>` : ''}`;
    const ul = $('.doclist', el);
    if (ul) renderDocList(ul, list, { onRemovePending: (f) => { pending.splice(pending.findIndex((p) => p.id === f.id), 1); draw(); } });
    const pickers = $$('input[type=file]', el);
    if (!pickers.length) return; // view only
    const onPick = async (e) => {
      const fromCamera = 'camera' in e.target.dataset;
      const picked = [...e.target.files];
      e.target.value = '';
      if (!picked.length) return;
      $('[data-busy]', el).hidden = false;
      for (const file of picked) {
        try {
          const p = await prepareFile(file);
          if (fromCamera) {
            // Camera shots arrive as "image.jpg": name them after what they are.
            const base = (typeof photoName === 'function' ? photoName() : photoName) || 'Photo';
            const n = list.filter((f) => f.name.startsWith(base)).length + 1;
            p.name = safeName(`${base}${n > 1 ? ` ${n}` : ''} ${localDate()}.jpg`);
          }
          if (pending) pending.push({ ...p, id: uid(8) });
          else { uploadDoc(itemId, p); toast(`Added ${p.name}`); }
        } catch (err) { toast(err.message); }
      }
      draw();
    };
    pickers.forEach((pk) => { pk.onchange = onPick; });
  };
  S.onFiles = draw;
  draw();
  return { draw };
}

// ---------- app lock (Face ID) ----------
// A lock screen in front of everything (a modal dialog sits above any open form),
// opened with Face ID / Touch ID via a passkey on this device. See lock.js.

const lockDlg = document.createElement('dialog');
lockDlg.id = 'lock';
lockDlg.className = 'lockscreen';
lockDlg.addEventListener('cancel', (e) => e.preventDefault()); // Esc doesn't unlock
document.body.append(lockDlg);
let hiddenAt = 0;
let unlocking = false;

function showLock() {
  if (!lock.lockSettings()) return;
  document.body.classList.add('locked');
  if (lockDlg.open) return;
  const bio = lock.bioName();
  lockDlg.innerHTML = `<div class="lock-inner">
    <div class="lock-icon" aria-hidden="true">🔒</div>
    <h1>Trip Planner is locked</h1>
    <button type="button" class="btn" id="lock-open">Unlock with ${esc(bio)}</button>
    <p class="error small" id="lock-msg" role="alert" hidden></p>
    <details class="small lock-help"><summary>Can't unlock?</summary>
      <p>If ${esc(bio)} doesn't work, your phone offers its passcode instead.</p>
      <p>If that doesn't work either (for example, the passkey for this app was deleted in the Passwords app), you can remove the lock. That also removes your trips from this phone: shared trips can be opened again from their link, but trips saved only on this phone are deleted.</p>
      <button type="button" class="btn ghost danger small" id="lock-reset">Remove lock and trips from this phone</button>
    </details>
  </div>`;
  $('#lock-open', lockDlg).onclick = () => tryUnlock(true);
  $('#lock-reset', lockDlg).onclick = resetLockedDevice;
  lockDlg.showModal();
}

async function tryUnlock(byTap) {
  if (unlocking || !lockDlg.open) return;
  unlocking = true;
  const msg = $('#lock-msg', lockDlg);
  try {
    await lock.verify();
    lockDlg.close();
    document.body.classList.remove('locked');
    hiddenAt = 0;
  } catch (err) {
    // Asking without a tap can be refused by the browser: just wait for the button.
    if (byTap && msg) { msg.hidden = false; msg.textContent = err.name === 'NotAllowedError' ? 'Not unlocked. Tap to try again.' : `Couldn't unlock: ${err.message}`; }
  } finally {
    unlocking = false;
  }
}

async function resetLockedDevice() {
  if (!confirm('Remove the lock and every trip from this phone? Trips saved only on this phone will be deleted for good.')) return;
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('tp:')) localStorage.removeItem(k);
    const dbs = (await indexedDB.databases?.()) || [];
    await Promise.all(dbs.map((d) => new Promise((r) => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = r; })));
  } catch { /* best effort */ }
  location.replace(location.pathname);
}

// Lock again after being away (straight away hides the app before the app switcher snapshot).
document.addEventListener('visibilitychange', () => {
  const ls = lock.lockSettings();
  if (!ls) return;
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
    if (ls.after === 0) showLock();
  } else if (lockDlg.open || lock.shouldRelock(hiddenAt, Date.now(), ls.after)) {
    showLock();
    tryUnlock(false);
  }
});

async function drawLockCard() {
  const card = $('#lock-card', main);
  if (!card) return;
  const supported = await lock.lockSupported();
  if (!card.isConnected) return;
  const ls = lock.lockSettings();
  const bio = lock.bioName();
  if (!supported && !ls) {
    card.innerHTML = `<h2>🔒 App lock</h2><p class="muted small">This browser can't use Face ID, Touch ID or a fingerprint. On iPhone, open the app from its Home Screen icon.</p>`;
    return;
  }
  const afterSel = `<label>Lock<select id="lock-after">${lock.LOCK_AFTER.map(([v, l]) => `<option value="${v}" ${(ls?.after ?? 60) === v ? 'selected' : ''}>${esc(l)} when I leave the app</option>`).join('')}</select></label>`;
  card.innerHTML = ls
    ? `<h2>🔒 App lock</h2>
      <p>✅ On for this phone. Opening the app needs ${esc(bio)} (or the phone's passcode).</p>
      <div class="form">${afterSel}</div>
      <div class="row"><button type="button" class="btn ghost small" id="lock-now">Lock now</button><button type="button" class="btn ghost danger small" id="lock-off">Turn off</button></div>`
    : `<h2>🔒 App lock</h2>
      <p class="muted small">Ask for ${esc(bio)} to open the app on this phone, so your trips and documents stay private if someone else picks it up. Only this phone is affected.</p>
      <div class="form">${afterSel}</div>
      <button type="button" class="btn" id="lock-on">Turn on ${esc(bio)} lock</button>`;
  const sel = $('#lock-after', card);
  if (ls) {
    sel.onchange = () => { lock.setLockAfter(Number(sel.value)); toast('Saved'); };
    $('#lock-now', card).onclick = () => showLock();
    $('#lock-off', card).onclick = async () => {
      try { await lock.verify(); } catch { toast(`${bio} is needed to turn the lock off`); return; }
      lock.clearLock();
      toast('App lock is off');
      drawLockCard();
    };
  } else {
    $('#lock-on', card).onclick = async () => {
      try {
        await lock.enableLock({ after: Number(sel.value) });
        toast(`App lock is on: ${bio} will be needed to open the app`);
      } catch (err) {
        toast(err.name === 'NotAllowedError' ? `${bio} was cancelled` : `Couldn't turn on the lock: ${err.message}`);
      }
      drawLockCard();
    };
  }
}

// ---------- start ----------

function start() {
  // Locked: cover the app before anything is drawn, and ask for Face ID.
  if (lock.lockSettings()) { showLock(); tryUnlock(false); }
  const r = parseRoute();
  if (r.name === 'join' && isTripId(r.arg)) { render(); return; }
  const trips = store.myTrips();
  const cur = trips.find((t) => t.id === S.settings.currentTrip) || trips[0];
  if (cur) openTrip(cur.id, cur.kind);
  render();
}

// Keep Today's "Now" up to date: re-draw when the minute changes, unless the
// screen was just touched (so taps, swipes and typing are never interrupted).
let lastTouch = 0;
for (const ev of ['pointerdown', 'keydown', 'touchstart', 'focusin', 'scroll', 'wheel']) window.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
let lastMinute = localDateTime();
setInterval(() => {
  const m = localDateTime();
  if (m === lastMinute) return;
  if (document.visibilityState !== 'visible' || sheet.open || swipe || pull || refreshing || Date.now() - lastTouch < 15000) return;
  if ((parseRoute().name || 'today') !== 'today' || !S.trip || !$(`#day-${localDate()}`, main)) { lastMinute = m; return; }
  lastMinute = m;
  render({ fromData: true });
}, 10000);
// Coming back to the app after a while (or the next day), Today goes to today:
// the day you were reading is saved in the address, and iPhone keeps it.
const AWAY_MS = 30 * 60 * 1000;
let away = null;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { away = { at: Date.now(), date: localDate(), hash: location.hash }; return; }
  const onToday = S.trip && (parseRoute().name || 'today') === 'today' && !sheet.open;
  const longAway = away && (Date.now() - away.at >= AWAY_MS || localDate() !== away.date);
  // Not if something (a reminder) opened a different day meanwhile.
  if (onToday && longAway && location.hash === away.hash && parseRoute().arg) { away = null; lastMinute = localDateTime(); go('#/today'); return; }
  away = null;
  if (onToday) { lastMinute = localDateTime(); render({ fromData: true }); }
});

for (const ev of ['online', 'offline']) {
  window.addEventListener(ev, () => { if (S.trip && parseRoute().name === 'plan' && !sheet.open) render({ fromData: true }); });
}

navigator.serviceWorker?.addEventListener?.('message', (e) => {
  if (e.data?.type === 'open' && typeof e.data.hash === 'string' && e.data.hash.startsWith('#/')) location.hash = e.data.hash;
});

if ('serviceWorker' in navigator && location.protocol !== 'file:' && !navigator.webdriver) {
  // Check for a new version on every launch, bypassing the HTTP cache.
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => reg.update()).catch(() => {});
  // When a new version takes over, reload once so the page and its code match:
  // straight away if you're not in the middle of something, else when you next
  // leave the app or stop for a moment.
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    const reloadSoon = () => {
      if (reloaded) return;
      if (document.visibilityState === 'hidden' || (!sheet.open && Date.now() - lastTouch > 5000)) {
        reloaded = true;
        // In the background: open the new version on today, not the day last read.
        if (document.visibilityState === 'hidden' && /^#\/today\/\d{4}-\d{2}-\d{2}$/.test(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}#/today`);
        location.reload();
        return;
      }
      setTimeout(reloadSoon, 3000);
    };
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      reloadSoon();
      document.addEventListener('visibilitychange', reloadSoon);
    });
  }
}
// Refresh "Next up" and today's date while the app stays open.
setInterval(() => { if (!sheet.open && (parseRoute().name || 'today') === 'today' && S.trip) render({ fromData: true }); }, 60000);

start();
