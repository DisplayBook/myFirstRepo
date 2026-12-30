// Lease Compare: screen and storage. The sums are in logic.js.
import {
  PARTS, FUELS, CAR_NUMBERS, QUOTE_NUMBERS, DEFAULT_SETTINGS, EXAMPLES, MAKES, MAX_COMPARE,
  parseCar, offersOf, rankCars, costOffers, chosenOffer, comparedCars, dealFor, gaps, convertUnits,
  upgradeCars, carLabel, reviewKey, reviewLinks, readReviews,
} from './logic.js';
import { reviewServer } from './config.js';

const KEY = 'leasecompare-v1';
const CURRENCIES = ['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'AED', 'ZAR', 'INR'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

let state = { cars: EXAMPLES, settings: { ...DEFAULT_SETTINGS }, rank: 'value', compare: [], reviews: {} };
const looking = new Map(); // review key -> 'busy' or an error message
const openReviews = new Set(); // ids of cars whose reviews are unfolded
let editing = null; // id of the car in the form, or null when adding
let undo = null;
let toastTimer;

/* ---------- storage ---------- */

function load(saved) {
  if (!saved || !Array.isArray(saved.cars)) return;
  state = {
    cars: upgradeCars(saved.cars),
    settings: { ...DEFAULT_SETTINGS, ...saved.settings },
    rank: saved.rank === 'cost' ? 'cost' : 'value',
    compare: Array.isArray(saved.compare) ? saved.compare : [],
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
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const label = (car) => carLabel(car, state.cars);
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

/* ---------- main screen ---------- */

const compared = () => comparedCars(state.cars, state.compare);
const rank = (cars, by = state.rank) => rankCars(cars.map((c) => chosenOffer(c, state.settings).car), state.settings, by);
const via = (offer) => `${offer.lender ? ` from ${offer.lender}` : ''} over ${plural(offer.term, 'month')}`;

function verdict() {
  if (!state.cars.length) return ['Which car lease is the best value?', 'Add each car you’re considering, with every quote you’ve had, and see what it really costs.'];
  const [w, second] = rank(compared());
  const name = label(w.car);
  const cost = `${money(w.cost.perMonth)} a month all in${via(w.car)}`;
  const deal = `As a lease, it’s a ${dealFor(w.car, w.cost).label.toLowerCase()} for a car worth ${money(w.car.value)}.`;
  const yearly = `${money(w.cost.perYear)} a year`;
  if (!second) return [`${name} costs ${money(w.cost.perMonth)} a month all in`, `That’s ${yearly}, or ${money(w.cost.total)} in total${via(w.car)}. ${deal} Add another car to compare it with.`];

  if (state.rank === 'cost') {
    const gap = Math.round(second.cost.perMonth) - Math.round(w.cost.perMonth);
    return [`${name} costs the least`, gap
      ? `It works out at ${cost} (${yearly}), ${money(gap)} a month less than the next cheapest, ${label(second.car)}. ${deal}`
      : `It works out at ${cost} (${yearly}), about the same as ${label(second.car)}. ${deal}`];
  }
  const cheap = rank(compared(), 'cost')[0];
  const lead = `It works out at ${cost}. That’s ${yearly}, or ${pct(w.cost.share)} of what the car is worth, against ${pct(second.cost.share)} for ${label(second.car)}.`;
  const extra = Math.round(w.cost.perMonth) - Math.round(cheap.cost.perMonth);
  const tail = cheap.car.id === w.car.id || extra <= 0 ? 'It’s also the lowest monthly cost.'
    : `If you just want the lowest bill, ${label(cheap.car)} is ${money(extra)} a month cheaper.`;
  return [`${name} is the best value for money`, `${lead} ${deal} ${tail}`];
}

function render() {
  const { cars } = state;
  const focused = document.activeElement?.id;
  const [head, reason] = verdict();
  $('headline').textContent = head;
  $('reason').textContent = reason;
  const examples = cars.some((c) => c.example);
  $('example-note').hidden = !examples;
  $('clear-examples').hidden = !examples;
  $('copy').hidden = !cars.length || examples;
  $('compare').hidden = $('details').hidden = !cars.length;
  $('empty').hidden = cars.length > 0;
  $(`rank-${state.rank}`).checked = true;
  $('rank-help').textContent = state.rank === 'value'
    ? 'Best value first: the lowest yearly cost for what the car is worth.'
    : 'Cheapest first: the lowest average cost per month.';
  if (cars.length) { renderPicker(); renderCars(); renderTable(); renderGaps(); }
  // Lists are redrawn, so put the keyboard back where it was.
  if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
}

const ticked = () => state.cars.filter((c) => state.compare.includes(c.id));

function renderPicker() {
  const on = ticked();
  $('picker').hidden = state.cars.length < 3 && !on.length;
  $('picker-text').textContent = on.length > 1 ? `Comparing ${list(on.map(label))}.`
    : on.length ? `Tick ${state.cars.length > 2 ? 'one or two more cars' : 'the other car'} to compare with ${label(on[0])}.`
      : `Comparing all ${state.cars.length} cars. Tick 2 or ${MAX_COMPARE} to compare just those.`;
  $('compare-all').hidden = !on.length;
}

function renderCars() {
  const { settings } = state;
  const inside = compared();
  const ranked = rank(inside);
  const others = rank(state.cars.filter((c) => !inside.includes(c)));
  const all = [...ranked, ...others];
  const many = ranked.length > 1;
  const valueId = rank(inside, 'value')[0].car.id;
  const costId = rank(inside, 'cost')[0].car.id;
  const max = Math.max(...all.map((o) => o.cost.perMonth), 1);
  const used = PARTS.filter((p) => all.some((o) => o.cost.parts[p.id] > 0));
  const full = ticked().length >= MAX_COMPARE;

  $('legend').innerHTML = used.map((p) => `<li><i class="dot" style="background:var(--${p.id})"></i>${p.label}</li>`).join('');
  const card = ({ car, cost }) => {
    const id = esc(car.id);
    const name = esc(label(car));
    const whole = state.cars.find((c) => c.id === car.id);
    const on = state.compare.includes(car.id);
    const tags = many ? [
      car.id === valueId && `<span class="tag ${state.rank === 'value' ? 'win' : ''}">Best value</span>`,
      car.id === costId && `<span class="tag ${state.rank === 'cost' ? 'win' : ''}">Lowest cost</span>`,
    ].filter(Boolean).join('') : '';
    const bits = used.filter((p) => cost.parts[p.id] > 0).map((p) => {
      const v = cost.parts[p.id];
      const text = `${p.label}: ${money(v / car.term)} a month, ${money(v)} in total`;
      return `<button type="button" data-tip="${esc(text)}" aria-label="${esc(text)}" style="flex:${v} 0 0;background:var(--${p.id})"></button>`;
    }).join('');
    const d = dealFor(car, cost);
    const gap = d.loss == null ? 0 : Math.round(d.loss - d.lease);
    const against = d.loss == null ? '' : ` A typical car at this price loses about ${money(d.loss)} in that time, ${
      gap > 0 ? `${money(gap)} more than the lease costs` : gap < 0 ? `${money(-gap)} less than the lease costs` : 'the same as the lease costs'}.`;
    const tick = state.cars.length > 2 || on ? `<label class="tick"><input type="checkbox" id="t-${id}" data-tick="${id}" ${on ? 'checked' : ''} ${full && !on ? 'disabled' : ''} aria-label="Compare ${name}">Compare</label>` : '';
    return `<li>
      <div><div class="title"><h3>${name}</h3>${tags}</div><p class="small">${car.lender ? `From ${esc(car.lender)}, ` : ''}${terms(car)}</p><p class="muted small">Worth ${money(car.value)}</p></div>
      <div class="nums"><p class="fig">${money(cost.perMonth)}</p><p class="small">${money(cost.perYear)} a year</p><p class="muted small">${pct(cost.share)} of car value</p></div>
      <div class="track"><div class="bar" style="width:${(cost.perMonth / max) * 100}%">${bits}</div><p class="tip small muted" data-default="${money(cost.total)} over the lease">${money(cost.total)} over the lease</p></div>
      <p class="deal"><b>${d.label}.</b> The lease alone costs ${money(d.lease)}, or ${pct(d.share)} of the car’s value over ${plural(car.term, 'month')}. That’s ${pct2(d.monthly)} a month.${against}</p>
      ${quotesHtml(whole, car.quoteId)}
      ${reviewsHtml(car)}
      <div class="acts">${tick}
        <button type="button" data-act="quote" data-id="${id}" aria-label="Add a quote for ${name}">Add a quote</button>
        <button type="button" data-act="edit" data-id="${id}" aria-label="Edit ${name}">Edit</button>
        <button type="button" data-act="copy" data-id="${id}" aria-label="Duplicate ${name}">Duplicate</button>
        <button type="button" data-act="remove" data-id="${id}" aria-label="Remove ${name}">Remove</button>
      </div></li>`;
  };
  $('cars').innerHTML = ranked.map(card).join('');
  $('others').innerHTML = others.map(card).join('');
  $('others-h').hidden = !others.length;
}

const terms = (o) => `${plural(o.term, 'month')}, ${money(o.monthly, o.monthly % 1 ? 2 : 0)} a month, ${o.deposit ? `${money(o.deposit)} deposit` : 'no deposit'}`;

/** Every quote for a car, cheapest first. The one chosen is used everywhere else. */
function quotesHtml(car, chosenId) {
  if (car.quotes.length < 2) return '';
  const offers = costOffers(car, state.settings);
  return `<fieldset class="quotes"><legend>${car.quotes.length} quotes, cheapest first. Choose which one to compare:</legend>${offers.map(({ car: o, cost }, i) => {
    const id = esc(o.quoteId);
    return `<label><input type="radio" name="pick-${esc(car.id)}" id="p-${id}" data-pick="${esc(car.id)}" value="${id}" ${o.quoteId === chosenId ? 'checked' : ''}>
      <span><b>${esc(o.lender || 'Company not given')}</b><br>${terms(o)}</span>
      <span class="nums"><b>${money(cost.perMonth)}</b> a month all in<br>${dealFor(o, cost).label}${i ? '' : ', cheapest'}</span></label>`;
  }).join('')}</fieldset>`;
}

function renderTable() {
  const ranked = rank(compared());
  const row = (name, get, fmt, { cls = '', best = false, dot = '' } = {}) => {
    const vals = ranked.map(get);
    const known = vals.filter((v) => v != null);
    const low = best && ranked.length > 1 && new Set(known).size > 1 ? Math.min(...known) : null;
    return `<tr class="${cls}"><th scope="row"><span class="key">${dot && `<i class="dot" style="background:var(--${dot})"></i>`}${name}</span></th>${
      vals.map((v) => `<td class="${low !== null && v === low ? 'best' : ''}">${v == null ? 'n/a' : fmt(v)}</td>`).join('')}</tr>`;
  };
  const whole = (v) => money(v);
  $('table').innerHTML = `<thead><tr><th scope="col">The quote</th>${ranked.map((o) => `<th scope="col">${esc(label(o.car))}</th>`).join('')}</tr></thead><tbody>${[
    row('Leasing company', (o) => o.car.lender || 'Not given', esc, { cls: 'words' }),
    row('Length of lease', (o) => o.car.term, (v) => plural(v, 'month')),
    row('Monthly payment', (o) => o.car.monthly, (v) => money(v, v % 1 ? 2 : 0)),
    row('Deposit', (o) => o.car.deposit || 0, whole),
    row('Car value', (o) => o.car.value, whole),
    `<tr class="group"><th scope="rowgroup">Over the whole lease</th><td colspan="${ranked.length}"></td></tr>`,
    ...PARTS.map((p) => row(p.label, (o) => o.cost.parts[p.id], whole, { dot: p.id })),
    row('Total cost', (o) => o.cost.total, whole, { cls: 'sum' }),
    row('Average per month', (o) => o.cost.perMonth, whole, { best: true }),
    row('Average per year', (o) => o.cost.perYear, whole, { best: true }),
    row(`Cost per ${unitWord()}`, (o) => o.cost.perDistance, (v) => money(v, 2), { best: true }),
    row('Yearly cost as a share of car value', (o) => o.cost.share, pct, { best: true }),
    row('Lease alone, monthly share of value', (o) => dealFor(o.car, o.cost).monthly, pct2, { best: true }),
    row('Is it a good deal?', (o) => dealFor(o.car, o.cost).label, esc, { cls: 'words' }),
  ].join('')}</tbody>`;
}

function renderGaps() {
  const g = gaps(compared(), state.settings);
  $('gaps').hidden = !g.length;
  $('gaps').innerHTML = g.length ? `<b>The comparison isn’t like for like yet.</b> Blank figures count as nothing, so these totals may be too low:<ul>${
    g.map(({ car, quote, missing }) => `<li>${esc(label(car))}${quote ? `, ${esc(quote.lender || 'quote')} for ${plural(quote.term, 'month')}` : ''}: add ${esc(list(missing))}</li>`).join('')}</ul>` : '';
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

$('compare').addEventListener('toggle', (e) => {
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

const symbol = () => money(0).replace(/[\d.,\s]/g, '');
const m = (t) => `${t} (${symbol()})`;

function field(prefix, key, { label: text, hint = '' } = {}) {
  const f = CAR_NUMBERS[key] || QUOTE_NUMBERS[key];
  const id = `${prefix}-${key}`;
  return `<div class="f"><label for="${id}">${text || f.label}</label>
    <input id="${id}" name="${key}" type="number" inputmode="${f.whole ? 'numeric' : 'decimal'}" min="${f.min}" step="any" aria-describedby="${id}-hint ${id}-err">
    <p class="hint" id="${id}-hint">${hint}</p><p class="err" id="${id}-err" hidden></p></div>`;
}

function buildForm() {
  $('car-fields').innerHTML = `
    <fieldset id="own"><legend>The car</legend><div class="grid">
      <div class="f"><label for="f-make">Make</label><input id="f-make" name="make" type="text" maxlength="40" list="makes" placeholder="For example Kia"></div>
      <div class="f"><label for="f-model">Model</label><input id="f-model" name="model" type="text" maxlength="60" placeholder="For example EV4"><p class="hint">Keep to the model name to find reviews</p></div>
      ${field('f', 'value', { label: m('Car value'), hint: 'The list price, with options' })}
    </div></fieldset>
    <div id="quotes"></div>
    <button type="button" id="add-quote">Add another quote</button>
    <p class="hint">For a different length or leasing company. The leasing company and mileage terms are copied to save typing.</p>
    <fieldset id="running"><legend>Running costs</legend><p class="hint">Enter 0 if the lease includes it. Leave blank if you don’t know yet.</p><div class="grid">
      ${field('f', 'insurance', { label: m('Insurance a year') })}
      ${field('f', 'tax', { label: m('Road tax a year') })}
      ${field('f', 'service', { label: m('Servicing and tyres a year') })}
      <div class="f"><label for="f-fuel">Runs on</label><select id="f-fuel" name="fuel">${
        Object.entries(FUELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><p class="hint">For a hybrid, choose petrol or diesel</p></div>
      ${field('f', 'efficiency')}
    </div></fieldset>`;
}

let quoteCount = 0;
function addQuoteFields(quote = {}) {
  const p = `q${quoteCount++}`;
  const u = unitWord();
  const box = document.createElement('fieldset');
  box.className = 'quote';
  box.dataset.prefix = p;
  box.dataset.quote = quote.id || newId();
  box.innerHTML = `<legend></legend><div class="grid">
      <div class="f wide"><label for="${p}-lender">Leasing company</label><input id="${p}-lender" name="lender" type="text" maxlength="60"></div>
      ${field(p, 'term', { label: 'Length of lease (months)' })}
      ${field(p, 'monthly', { label: m('Monthly payment') })}
      ${field(p, 'deposit', { label: m('Deposit or initial payment') })}
      <div class="f"><label for="${p}-firstIncluded">Deposit replaces first payment?</label>
        <select id="${p}-firstIncluded" name="firstIncluded"><option value="no">No, I pay every month as well</option><option value="yes">Yes, as in “9 + 35” deals</option></select></div>
      ${field(p, 'allowance', { label: `Mileage allowance (${units()} a year)`, hint: `You drive ${num(state.settings.distance)} a year` })}
      ${field(p, 'excessRate', { label: m(`Charge per extra ${u}`), hint: `For example 0.10 for each ${u}` })}
    </div>
    <details><summary>Fees and refunds</summary><div class="grid">
      ${field(p, 'fees', { label: m('Arrangement fees') })}
      ${field(p, 'endFees', { label: m('End-of-lease charges'), hint: 'Wear and tear, collection' })}
      ${field(p, 'refund', { label: m('Deposit you get back'), hint: 'Usually nothing. Leave blank if so' })}
    </div></details>
    <button type="button" class="link" data-drop>Remove this quote</button>`;
  $('quotes').append(box);
  for (const key of ['lender', ...Object.keys(QUOTE_NUMBERS)]) $(`${p}-${key}`).value = quote[key] ?? '';
  $(`${p}-firstIncluded`).value = quote.firstIncluded === true || quote.firstIncluded === 'yes' ? 'yes' : 'no';
  box.querySelector('details').open = ['fees', 'endFees', 'refund'].some((k) => quote[k]);
  numberQuotes();
  return box;
}

const quoteBoxes = () => [...$('quotes').children];
function numberQuotes() {
  const boxes = quoteBoxes();
  boxes.forEach((b, i) => {
    b.querySelector('legend').textContent = boxes.length > 1 ? `Quote ${i + 1}` : 'The quote';
    b.querySelector('[data-drop]').hidden = boxes.length < 2;
  });
}

const readFields = (el) => Object.fromEntries([...el.querySelectorAll('input, select')].map((x) => [x.name, x.value]));
const readForm = () => ({
  ...readFields($('own')), ...readFields($('running')),
  quotes: quoteBoxes().map((b) => ({ ...readFields(b), id: b.dataset.quote })),
});

function fuelLabel() {
  const ev = $('f-fuel').value === 'electric';
  const km = state.settings.unit === 'km';
  document.querySelector('label[for="f-efficiency"]').textContent = ev ? (km ? 'Energy use (kWh per 100 km)' : 'Efficiency (miles per kWh)') : (km ? 'Fuel use (litres per 100 km)' : 'Fuel economy (UK mpg)');
  $('f-efficiency-hint').textContent = ev ? (km ? 'Often 15 to 20' : 'Often 3 to 4') : 'Real-world figures are best';
}

function preview() {
  const { car, ok } = parseCar(readForm());
  if (!ok) { $('car-preview').textContent = 'Fill in the car value, and the length and monthly payment for each quote, to see the cost.'; return; }
  const offers = rankCars(offersOf(car), state.settings, 'cost');
  const [{ car: o, cost: c }] = offers;
  $('car-preview').innerHTML = `${offers.length > 1 ? `Cheapest: ${esc(o.lender || 'quote')}, ${plural(o.term, 'month')}. ` : ''}<b>${money(c.perMonth)} a month</b>, ${money(c.perYear)} a year, ${money(c.total)} in total. ${dealFor(o, c).label}`;
}

/** Show or clear the message under each field. Returns the first field with a problem. */
function showErrors({ errors, quoteErrors }) {
  let first = null;
  const mark = (prefix, fields, found) => {
    for (const key of Object.keys(fields)) {
      const input = $(`${prefix}-${key}`), msg = found[key];
      $(`${prefix}-${key}-err`).hidden = !msg;
      $(`${prefix}-${key}-err`).textContent = msg || '';
      input.setAttribute('aria-invalid', String(!!msg));
      if (msg) { first ||= input; const more = input.closest('details'); if (more) more.open = true; }
    }
  };
  mark('f', { value: 1 }, errors);
  quoteBoxes().forEach((b, i) => mark(b.dataset.prefix, QUOTE_NUMBERS, quoteErrors[i]));
  mark('f', { insurance: 1, tax: 1, service: 1, efficiency: 1 }, errors);
  return first;
}

function openForm(car, draft) {
  editing = car ? car.id : null;
  buildForm();
  const from = draft || car || {};
  for (const key of ['make', 'model', ...Object.keys(CAR_NUMBERS)]) $(`f-${key}`).value = from[key] ?? '';
  $('f-fuel').value = FUELS[from.fuel] ? from.fuel : 'petrol';
  for (const q of from.quotes?.length ? from.quotes : [{}]) addQuoteFields(q);
  $('car-title').textContent = car ? `Edit ${label(car)}` : 'Add a car';
  fuelLabel();
  preview();
  if (!$('car-dialog').open) $('car-dialog').showModal();
  $('car-fields').scrollTop = 0;
}

function anotherQuote() {
  const { lender, allowance, excessRate, firstIncluded } = readFields(quoteBoxes().at(-1));
  const box = addQuoteFields({ lender, allowance, excessRate, firstIncluded });
  preview();
  box.scrollIntoView({ block: 'start' });
  $(`${box.dataset.prefix}-term`).focus({ preventScroll: true });
}

$('car-form').addEventListener('click', (e) => {
  if (e.target.id === 'add-quote') anotherQuote();
  if (e.target.closest('[data-drop]')) {
    e.target.closest('.quote').remove();
    numberQuotes();
    preview();
    $('add-quote').focus();
  }
});
$('car-form').addEventListener('input', (e) => {
  if (e.target.name === 'fuel') fuelLabel();
  if (e.target.getAttribute('aria-invalid') === 'true') showErrors(parseCar(readForm()));
  preview();
});
$('car-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parseCar(readForm());
  const first = showErrors(parsed);
  if (first) { first.focus(); return; }
  const { car } = parsed;
  const at = state.cars.findIndex((c) => c.id === editing);
  if (!car.name) car.name = `Car ${(at < 0 ? state.cars.length : at) + 1}`;
  car.id = at < 0 ? newId() : editing;
  const pick = state.cars[at]?.pick;
  car.pick = car.quotes.some((q) => q.id === pick) ? pick : '';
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
  const { name, value, checked, dataset } = e.target;
  if (name === 'rank') state.rank = value;
  else if (dataset.tick) {
    // Forget cars that have since been removed, so they don't use up a place.
    const on = ticked().map((c) => c.id).filter((id) => id !== dataset.tick);
    state.compare = checked ? [...on, dataset.tick].slice(0, MAX_COMPARE) : on;
  } else if (dataset.pick) {
    // Choosing the cheapest goes back to automatic, so a cheaper quote added later is used.
    const car = state.cars.find((c) => c.id === dataset.pick);
    const cheapest = costOffers(car, state.settings)[0].car.quoteId;
    state.cars = state.cars.map((c) => (c === car ? { ...c, pick: value === cheapest ? '' : value } : c));
  } else return;
  save();
  render();
});
$('compare-all').addEventListener('click', () => {
  state.compare = [];
  save();
  render();
  $('compare-h').focus();
});
$('see-table').addEventListener('click', () => { $('details').scrollIntoView(); $('details-h').focus({ preventScroll: true }); });

$('compare').addEventListener('click', (e) => {
  const seg = e.target.closest('[data-tip]');
  if (seg) { tip(seg, true); return; }
  const b = e.target.closest('[data-act]');
  const car = b && state.cars.find((c) => c.id === b.dataset.id);
  if (!car) return;
  if (b.dataset.act === 'quote') { openForm(car); anotherQuote(); return; }
  if (b.dataset.act === 'edit') { openForm(car); return; }
  if (b.dataset.act === 'reviews') { getReviews(car); return; }
  const before = state.cars;
  if (b.dataset.act === 'copy') {
    const { example, ...rest } = car;
    const quotes = car.quotes.map((q) => ({ ...q, id: newId() }));
    state.cars = [...before, { ...rest, id: newId(), pick: '', quotes }];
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
  $('compare').addEventListener(type, (e) => { const s = e.target.closest('[data-tip]'); if (s) tip(s, on); });
}

$('copy').addEventListener('click', async () => {
  const [head, reason] = verdict();
  const lines = rank(compared()).map(({ car, cost }, i) =>
    `${i + 1}. ${label(car)}${via(car)} (${terms(car)}): ${money(cost.perMonth)} a month all in, ${money(cost.perYear)} a year (${pct(cost.share)} of car value), ${money(cost.total)} in total. ${dealFor(car, cost).label}`);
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
