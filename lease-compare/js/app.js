// Lease Compare: screen and storage. The sums are in logic.js.
import {
  PARTS, FUELS, NUMBERS, DEFAULT_SETTINGS, EXAMPLES,
  MAKES, dealFor, parseCar, costCar, rankCars, gaps, convertUnits, upgradeCar, carLabel, reviewKey, reviewLinks, readReviews,
} from './logic.js';
import { reviewServer } from './config.js';

const KEY = 'leasecompare-v1';
const CURRENCIES = ['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'AED', 'ZAR', 'INR'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

let state = { cars: EXAMPLES, settings: { ...DEFAULT_SETTINGS }, rank: 'value', reviews: {} };
const looking = new Map(); // review key -> 'busy' or an error message
const openReviews = new Set(); // ids of cars whose reviews are unfolded
let editing = null; // id of the car in the form, or null when adding
let undo = null;
let toastTimer;

/* ---------- storage ---------- */

function load(saved) {
  if (!saved || !Array.isArray(saved.cars)) return;
  state = {
    cars: saved.cars.map(upgradeCar),
    settings: { ...DEFAULT_SETTINGS, ...saved.settings },
    rank: saved.rank === 'cost' ? 'cost' : 'value',
    reviews: saved.reviews && typeof saved.reviews === 'object' ? saved.reviews : {},
  };
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode or full: keep working */ }
}

/* ---------- formatting ---------- */

const money = (v, digits = 0) => new Intl.NumberFormat(undefined, {
  style: 'currency', currency: state.settings.currency, currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: digits, maximumFractionDigits: digits,
}).format(v);
const pct = (v) => `${(v * 100).toFixed(1)}%`;
const pct2 = (v) => `${(v * 100).toFixed(2)}%`;
const num = (v) => new Intl.NumberFormat().format(v);
const unitWord = () => (state.settings.unit === 'km' ? 'km' : 'mile');
const units = () => (state.settings.unit === 'km' ? 'km' : 'miles');
const label = (car) => carLabel(car, state.cars);
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

/* ---------- main screen ---------- */

function verdict() {
  const { cars, settings, rank } = state;
  if (!cars.length) return ['Which car lease is the best value?', 'Add each car you’re considering and see what it really costs, from the deposit to the last charge.'];
  const best = rankCars(cars, settings, rank);
  const [w, second] = best;
  const name = label(w.car);
  const cost = `${money(w.cost.perMonth)} a month all in`;
  const deal = `As a lease, it’s a ${dealFor(w.car, w.cost).label.toLowerCase()} for a car worth ${money(w.car.value)}.`;
  const yearly = `${money(w.cost.perYear)} a year`;
  if (!second) return [`${name} costs ${cost}`, `That’s ${yearly}, or ${money(w.cost.total)} over ${w.car.term} months. ${deal} Add another car to compare it with.`];

  if (rank === 'cost') {
    const gap = Math.round(second.cost.perMonth) - Math.round(w.cost.perMonth);
    return [`${name} costs the least`, gap
      ? `It works out at ${cost} (${yearly}), ${money(gap)} a month less than the next cheapest, ${label(second.car)}. ${deal}`
      : `It works out at ${cost} (${yearly}), about the same as ${label(second.car)}. ${deal}`];
  }
  const cheap = rankCars(cars, settings, 'cost')[0];
  const lead = `It works out at ${cost}. That’s ${yearly}, or ${pct(w.cost.share)} of what the car is worth, against ${pct(second.cost.share)} for ${label(second.car)}.`;
  const extra = Math.round(w.cost.perMonth) - Math.round(cheap.cost.perMonth);
  const tail = cheap.car.id === w.car.id || extra <= 0 ? 'It’s also the lowest monthly cost.'
    : `If you just want the lowest bill, ${label(cheap.car)} is ${money(extra)} a month cheaper.`;
  return [`${name} is the best value for money`, `${lead} ${deal} ${tail}`];
}

function render() {
  const { cars, settings, rank } = state;
  const [head, reason] = verdict();
  $('headline').textContent = head;
  $('reason').textContent = reason;
  const examples = cars.some((c) => c.example);
  $('example-note').hidden = !examples;
  $('clear-examples').hidden = !examples;
  $('copy').hidden = !cars.length || examples;
  $('compare').hidden = $('details').hidden = !cars.length;
  $('empty').hidden = cars.length > 0;
  $(`rank-${rank}`).checked = true;
  $('rank-help').textContent = rank === 'value'
    ? 'Best value first: the lowest yearly cost for what the car is worth.'
    : 'Cheapest first: the lowest average cost per month.';
  if (cars.length) { renderCars(); renderTable(); renderGaps(); }
}

function renderCars() {
  const { cars, settings, rank } = state;
  const ranked = rankCars(cars, settings, rank);
  const many = ranked.length > 1;
  const valueId = rankCars(cars, settings, 'value')[0].car.id;
  const costId = rankCars(cars, settings, 'cost')[0].car.id;
  const max = Math.max(...ranked.map((r) => r.cost.perMonth), 1);
  const used = PARTS.filter((p) => ranked.some((r) => r.cost.parts[p.id] > 0));

  $('legend').innerHTML = used.map((p) => `<li><i class="dot" style="background:var(--${p.id})"></i>${p.label}</li>`).join('');
  $('cars').innerHTML = ranked.map(({ car, cost }) => {
    const id = esc(car.id);
    const tags = many ? [
      car.id === valueId && `<span class="tag ${rank === 'value' ? 'win' : ''}">Best value</span>`,
      car.id === costId && `<span class="tag ${rank === 'cost' ? 'win' : ''}">Lowest cost</span>`,
    ].filter(Boolean).join('') : '';
    const bits = used.filter((p) => cost.parts[p.id] > 0).map((p) => {
      const v = cost.parts[p.id];
      const text = `${p.label}: ${money(v / car.term)} a month, ${money(v)} in total`;
      return `<button type="button" data-tip="${esc(text)}" aria-label="${esc(text)}" style="flex:${v} 0 0;background:var(--${p.id})"></button>`;
    }).join('');
    const deal = [`${num(car.term)} months`, `${money(car.monthly, car.monthly % 1 ? 2 : 0)} a month`,
      car.deposit ? `${money(car.deposit)} deposit` : 'no deposit', `worth ${money(car.value)}`].join(', ');
    const d = dealFor(car, cost);
    const gap = d.loss == null ? 0 : Math.round(d.loss - d.lease);
    const against = d.loss == null ? '' : ` A typical car at this price loses about ${money(d.loss)} in that time, ${
      gap > 0 ? `${money(gap)} more than the lease costs` : gap < 0 ? `${money(-gap)} less than the lease costs` : 'the same as the lease costs'}.`;
    const lender = car.lender ? `<p class="small">From ${esc(car.lender)}</p>` : '';
    return `<li>
      <div><div class="title"><h3>${esc(car.name)}</h3>${tags}</div>${lender}<p class="muted small">${esc(deal)}</p></div>
      <div class="nums"><p class="fig">${money(cost.perMonth)}</p><p class="small">${money(cost.perYear)} a year</p><p class="muted small">${pct(cost.share)} of car value</p></div>
      <div class="track"><div class="bar" style="width:${(cost.perMonth / max) * 100}%">${bits}</div><p class="tip small muted" data-default="${money(cost.total)} over the lease">${money(cost.total)} over the lease</p></div>
      <p class="deal"><b>${d.label}.</b> The lease alone costs ${money(d.lease)}, or ${pct(d.share)} of the car’s value over ${car.term} months. That’s ${pct2(d.monthly)} a month.${against}</p>
      ${reviewsHtml(car)}
      <div class="acts">
        <button type="button" data-act="edit" data-id="${id}" aria-label="Edit ${esc(label(car))}">Edit</button>
        <button type="button" data-act="copy" data-id="${id}" aria-label="Duplicate ${esc(label(car))}">Duplicate</button>
        <button type="button" data-act="remove" data-id="${id}" aria-label="Remove ${esc(label(car))}">Remove</button>
      </div></li>`;
  }).join('');
}

function renderTable() {
  const ranked = rankCars(state.cars, state.settings, state.rank);
  const row = (label, get, fmt, { cls = '', best = false, dot = '' } = {}) => {
    const vals = ranked.map(get);
    const known = vals.filter((v) => v != null);
    const low = best && ranked.length > 1 && new Set(known).size > 1 ? Math.min(...known) : null;
    return `<tr class="${cls}"><th scope="row"><span class="key">${dot && `<i class="dot" style="background:var(--${dot})"></i>`}${label}</span></th>${
      vals.map((v) => `<td class="${low !== null && v === low ? 'best' : ''}">${v == null ? 'n/a' : fmt(v)}</td>`).join('')}</tr>`;
  };
  $('table').innerHTML = `<thead><tr><th scope="col">Over the whole lease</th>${ranked.map((r) => `<th scope="col">${esc(label(r.car))}</th>`).join('')}</tr></thead><tbody>${
    PARTS.map((p) => row(p.label, (r) => r.cost.parts[p.id], money0, { dot: p.id })).join('')
  }${row('Total cost', (r) => r.cost.total, money0, { cls: 'sum' })
  }${ranked.some((r) => r.car.lender) ? row('Leasing company', (r) => r.car.lender || 'Not given', esc, { cls: 'words' }) : ''
  }${row('Length of lease', (r) => r.car.term, (v) => `${v} months`)
  }${row('Average per month', (r) => r.cost.perMonth, money0, { best: true })
  }${row('Average per year', (r) => r.cost.perYear, money0, { best: true })
  }${row(`Cost per ${unitWord()}`, (r) => r.cost.perDistance, (v) => money(v, 2), { best: true })
  }${row('Yearly cost as a share of car value', (r) => r.cost.share, pct, { best: true })
  }${row('Lease alone, monthly share of value', (r) => dealFor(r.car, r.cost).monthly, pct2, { best: true })
  }${row('Is it a good deal?', (r) => dealFor(r.car, r.cost).label, esc, { cls: 'words' })}</tbody>`;
}
const money0 = (v) => money(v);

function renderGaps() {
  const g = gaps(state.cars, state.settings);
  $('gaps').hidden = !g.length;
  $('gaps').innerHTML = g.length ? `<b>The comparison isn’t like for like yet.</b> Blank figures count as nothing, so these totals may be too low:<ul>${
    g.map(({ car, missing }) => `<li>${esc(label(car))}: add ${esc(list(missing))}</li>`).join('')}</ul>` : '';
}

/* ---------- reviews ---------- */

const reviewsFor = (car) => readReviews(state.reviews[reviewKey(car)]);
const siteLinks = (car) => reviewLinks(car).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.site)}</a>`).join(', ');

function reviewsHtml(car) {
  if (car.example) return '';
  const key = reviewKey(car);
  if (!key) return '<p class="reviews small muted">Add the make and model to see reviews.</p>';
  const found = reviewsFor(car);
  if (found?.reviews.length) {
    const scores = found.reviews.map((r) => `${esc(r.site)} <b>${r.rating || 'no score'}</b>`).join(', ');
    const when = new Date(`${found.checked}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    return `<details class="reviews" data-id="${esc(car.id)}" ${openReviews.has(car.id) ? 'open' : ''}><summary>Reviews: ${scores}</summary>
      <div class="review-list">${found.reviews.map((r) => `<article>
        <h4>${esc(r.site)}${r.rating ? `: ${r.rating}` : ''}</h4>
        ${r.covers ? `<p class="small muted">${esc(r.covers)}</p>` : ''}
        <p>${esc(r.summary)}</p>
        ${r.good.length ? `<p><b>Good:</b> ${esc(r.good.join('; '))}</p>` : ''}
        ${r.bad.length ? `<p><b>Not so good:</b> ${esc(r.bad.join('; '))}</p>` : ''}
        <p><a href="${esc(r.url)}" target="_blank" rel="noopener">Read the ${esc(r.site)} review</a></p>
      </article>`).join('')}</div>
      <p class="small muted">Summarised by AI on ${esc(when)}. Read the full review before you decide.</p></details>`;
  }
  const status = looking.get(key);
  if (status === 'busy') return '<p class="reviews small muted" role="status">Looking for reviews. This can take up to a minute.</p>';
  const why = found ? 'No reviews found for this car. ' : status ? `${esc(status)} ` : '';
  const button = canLookUp && !found ? `<button type="button" class="link" data-act="reviews" data-id="${esc(car.id)}">${status ? 'Try again' : 'Get reviews'}</button>` : '';
  return `<p class="reviews small">${why}${button}${button ? ' or search' : 'Search for reviews on'} ${siteLinks(car)}</p>`;
}

// The review server only answers the app's own address, so a copy hosted elsewhere shows links instead.
const canLookUp = Boolean(reviewServer) && !window.claude;

async function getReviews(car) {
  const key = reviewKey(car);
  if (!key || !canLookUp || looking.get(key) === 'busy' || reviewsFor(car)) return;
  looking.set(key, 'busy');
  render();
  try {
    const res = await fetch(`${reviewServer}/v1/car-review`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ make: car.make, model: car.model }),
      signal: AbortSignal.timeout(120000),
    });
    const data = res.ok ? readReviews(await res.json()) : null;
    if (data) { state.reviews[key] = data; looking.delete(key); save(); }
    else looking.set(key, res.status === 429 ? 'Today’s limit for new reviews has been reached.' : 'Reviews couldn’t be loaded.');
  } catch { looking.set(key, 'Reviews couldn’t be loaded.'); }
  render();
}

$('cars').addEventListener('toggle', (e) => {
  const { id } = e.target.dataset;
  if (id) { if (e.target.open) openReviews.add(id); else openReviews.delete(id); }
}, true);

/* ---------- settings ---------- */

function fillSettings() {
  const s = state.settings;
  for (const k of ['distance', 'petrol', 'diesel', 'electric', 'unit', 'currency']) $(`s-${k}`).value = s[k];
  $('l-distance').textContent = s.unit === 'km' ? 'Kilometres you drive a year' : 'Miles you drive a year';
}

$('s-currency').innerHTML = CURRENCIES.map((c) => {
  let name = c;
  try { name = new Intl.DisplayNames(undefined, { type: 'currency' }).of(c); } catch { /* code is fine */ }
  return `<option value="${c}">${esc(name)}</option>`;
}).join('');

$('makes').innerHTML = MAKES.filter((m) => !['Citroen', 'Mercedes', 'VW'].includes(m)).map((m) => `<option value="${esc(m)}">`).join('');

$('settings').addEventListener('submit', (e) => e.preventDefault());
$('settings').addEventListener('input', (e) => {
  const { name, value } = e.target;
  if (name === 'unit') {
    Object.assign(state, convertUnits(state.cars, state.settings, value));
    fillSettings();
  } else if (name === 'currency') state.settings.currency = value;
  else {
    const v = Number(value);
    const ok = value.trim() !== '' && Number.isFinite(v) && v >= 0;
    e.target.setAttribute('aria-invalid', String(!ok));
    if (!ok) return; // keep the last good figure until this one makes sense
    state.settings[name] = v;
  }
  save();
  render();
});
$('settings').addEventListener('focusout', (e) => {
  if (e.target.getAttribute('aria-invalid') !== 'true') return;
  e.target.value = state.settings[e.target.name];
  e.target.removeAttribute('aria-invalid');
});

/* ---------- car form ---------- */

function field(key, { label, hint = '', wide = false } = {}) {
  const f = NUMBERS[key];
  return `<div class="f ${wide ? 'wide' : ''}"><label for="f-${key}" id="fl-${key}">${label || f.label}</label>
    <input id="f-${key}" name="${key}" type="number" inputmode="${f.whole ? 'numeric' : 'decimal'}" min="${f.min}" step="any" aria-describedby="h-${key} e-${key}">
    <p class="hint" id="h-${key}">${hint}</p><p class="err" id="e-${key}" hidden></p></div>`;
}

function buildForm() {
  const u = unitWord();
  const cur = money(0).replace(/[\d.,\s]/g, '');
  const m = (t) => `${t} (${cur})`;
  $('car-fields').innerHTML = `
    <fieldset><legend>The lease</legend><div class="grid">
      <div class="f"><label for="f-make">Make</label><input id="f-make" name="make" type="text" maxlength="40" list="makes" placeholder="For example Kia"></div>
      <div class="f"><label for="f-model">Model</label><input id="f-model" name="model" type="text" maxlength="60" placeholder="For example EV4"><p class="hint">Keep to the model name to find reviews</p></div>
      <div class="f wide"><label for="f-lender">Leasing company</label><input id="f-lender" name="lender" type="text" maxlength="60"></div>
      ${field('value', { label: m('Car value'), hint: 'The list price, with options' })}
      ${field('term', { label: 'Length of lease (months)' })}
      ${field('monthly', { label: m('Monthly payment') })}
      ${field('deposit', { label: m('Deposit or initial payment') })}
      <div class="f wide"><label for="f-firstIncluded">Does the deposit replace the first monthly payment?</label>
        <select id="f-firstIncluded" name="firstIncluded"><option value="no">No, I pay every month as well</option><option value="yes">Yes, as in “9 + 35” deals</option></select></div>
      ${field('refund', { label: m('Deposit you get back'), hint: 'Usually nothing. Leave blank if so' })}
      ${field('fees', { label: m('Arrangement fees') })}
      ${field('endFees', { label: m('End-of-lease charges'), hint: 'Wear and tear, collection' })}
    </div></fieldset>
    <fieldset><legend>Mileage</legend><div class="grid">
      ${field('allowance', { label: `Allowance (${units()} a year)`, hint: `You drive ${num(state.settings.distance)} a year` })}
      ${field('excessRate', { label: m(`Charge per extra ${u}`), hint: `For example 0.10 for each ${u}` })}
    </div></fieldset>
    <fieldset><legend>Running costs</legend><p class="hint">Enter 0 if the lease includes it. Leave blank if you don’t know yet.</p><div class="grid">
      ${field('insurance', { label: m('Insurance a year') })}
      ${field('tax', { label: m('Road tax a year') })}
      ${field('service', { label: m('Servicing and tyres a year') })}
      <div class="f"><label for="f-fuel">Runs on</label><select id="f-fuel" name="fuel">${
        Object.entries(FUELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><p class="hint">For a hybrid, choose petrol or diesel</p></div>
      ${field('efficiency')}
    </div></fieldset>`;
}

const readForm = () => Object.fromEntries(new FormData($('car-form')));

function fuelLabel() {
  const ev = $('f-fuel').value === 'electric';
  const km = state.settings.unit === 'km';
  $('fl-efficiency').textContent = ev ? (km ? 'Energy use (kWh per 100 km)' : 'Efficiency (miles per kWh)') : (km ? 'Fuel use (litres per 100 km)' : 'Fuel economy (UK mpg)');
  $('h-efficiency').textContent = ev ? (km ? 'Often 15 to 20' : 'Often 3 to 4') : 'Real-world figures are best';
}

function preview() {
  const { car, errors } = parseCar(readForm());
  if (Object.keys(errors).length) { $('car-preview').textContent = 'Add the value, length and monthly payment to see the cost.'; return; }
  const c = costCar(car, state.settings);
  $('car-preview').innerHTML = `<b>${money(c.perMonth)} a month</b>, ${money(c.perYear)} a year, ${money(c.total)} in total. ${dealFor(car, c).label}`;
}

function showErrors(errors, only) {
  for (const key of only || Object.keys(NUMBERS)) {
    const msg = errors[key];
    $(`e-${key}`).hidden = !msg;
    $(`e-${key}`).textContent = msg || '';
    $(`f-${key}`).setAttribute('aria-invalid', String(!!msg));
  }
}

function openForm(car, draft) {
  editing = car ? car.id : null;
  buildForm();
  const from = draft || car;
  if (from) {
    for (const key of ['make', 'model', 'lender', 'fuel', ...Object.keys(NUMBERS)]) $(`f-${key}`).value = from[key] ?? '';
    $('f-firstIncluded').value = from.firstIncluded === true || from.firstIncluded === 'yes' ? 'yes' : 'no';
    if (!$('f-fuel').value) $('f-fuel').value = 'petrol';
  }
  $('car-title').textContent = car ? 'Edit car' : 'Add a car';
  fuelLabel();
  preview();
  if (!$('car-dialog').open) $('car-dialog').showModal();
  $('car-fields').scrollTop = 0;
}

$('car-form').addEventListener('input', (e) => {
  if (e.target.name === 'fuel') fuelLabel();
  if (e.target.getAttribute('aria-invalid') === 'true') showErrors(parseCar(readForm()).errors, [e.target.name]);
  preview();
});
$('car-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const { car, errors } = parseCar(readForm());
  showErrors(errors);
  const first = Object.keys(NUMBERS).find((k) => errors[k]);
  if (first) { $(`f-${first}`).focus(); return; }
  const at = state.cars.findIndex((c) => c.id === editing);
  if (!car.name) car.name = `Car ${(at < 0 ? state.cars.length : at) + 1}`;
  car.id = at < 0 ? newId() : editing;
  state.cars = at < 0 ? [...state.cars, car] : state.cars.map((c, i) => (i === at ? car : c));
  $('car-dialog').close();
  hideToast();
  save();
  render();
  getReviews(car);
});
$('car-cancel').addEventListener('click', () => $('car-dialog').close());

/* ---------- actions ---------- */

function toast(text, before) {
  undo = before || null;
  $('toast-text').textContent = text;
  $('toast-undo').hidden = !undo;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}
function hideToast() { $('toast').hidden = true; undo = null; }

$('toast-undo').addEventListener('click', () => {
  if (undo) state.cars = undo;
  hideToast();
  save();
  render();
});

$('add').addEventListener('click', () => openForm());
$('clear-examples').addEventListener('click', () => {
  state.cars = state.cars.filter((c) => !c.example);
  save();
  render();
  openForm();
});

$('compare').addEventListener('change', (e) => {
  if (e.target.name !== 'rank') return;
  state.rank = e.target.value;
  save();
  render();
});

$('cars').addEventListener('click', (e) => {
  const seg = e.target.closest('[data-tip]');
  if (seg) { tip(seg, true); return; }
  const b = e.target.closest('[data-act]');
  const car = b && state.cars.find((c) => c.id === b.dataset.id);
  if (!car) return;
  if (b.dataset.act === 'edit') { openForm(car); return; }
  if (b.dataset.act === 'reviews') { getReviews(car); return; }
  const before = state.cars;
  if (b.dataset.act === 'copy') {
    const { example, ...rest } = car;
    state.cars = [...before, { ...rest, id: newId() }];
    toast(`Duplicated ${car.name}`, before);
  } else {
    state.cars = before.filter((c) => c !== car);
    toast(`Removed ${car.name}`, before);
  }
  save();
  render();
  $('add').focus({ preventScroll: true });
});

// Hover, focus or tap a piece of a bar to see what it is.
function tip(seg, on) {
  const p = seg.closest('.track').querySelector('.tip');
  p.textContent = on ? seg.dataset.tip : p.dataset.default;
}
for (const [type, on] of [['mouseover', true], ['focusin', true], ['mouseout', false], ['focusout', false]]) {
  $('cars').addEventListener(type, (e) => { const s = e.target.closest('[data-tip]'); if (s) tip(s, on); });
}

$('copy').addEventListener('click', async () => {
  const [head, reason] = verdict();
  const lines = rankCars(state.cars, state.settings, state.rank).map(({ car, cost }, i) =>
    `${i + 1}. ${car.name}${car.lender ? `, ${car.lender}` : ''}: ${money(cost.perMonth)} a month, ${money(cost.perYear)} a year (${pct(cost.share)} of car value), ${money(cost.total)} over ${car.term} months. ${dealFor(car, cost).label}`);
  try {
    await navigator.clipboard.writeText([head, reason, '', ...lines].join('\n'));
    toast('Summary copied');
  } catch { toast('Your browser blocked copying'); }
});

/* ---------- start ---------- */

function start(data) {
  try { load(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or storage is blocked */ }
  if (data?.state) load(data.state);
  fillSettings();
  render();
  if (data?.draft) openForm(state.cars.find((c) => c.id === data.editing), data.draft);
}

// When hosted as a claude.ai artifact, keep unsaved typing across page updates. Does nothing elsewhere.
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ state, editing, draft: $('car-dialog').open ? readForm() : null }));
if (hot?.ready) hot.ready(start); else start(hot?.data);

if ('serviceWorker' in navigator && !window.claude) {
  // When a new version has been fetched, switch to it straight away, unless a car is being typed in.
  const hadVersion = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadVersion || reloading) return;
    reloading = true;
    if ($('car-dialog').open) $('car-dialog').addEventListener('close', () => setTimeout(() => location.reload()), { once: true });
    else location.reload();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
