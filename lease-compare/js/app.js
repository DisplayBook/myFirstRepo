// Lease Compare: screen and storage. The sums are in logic.js.
import {
  PARTS, FUELS, CAR_NUMBERS, USED_NUMBERS, QUOTE_NUMBERS, SPECS, FEATURES, HAS, DEFAULT_SETTINGS, EXAMPLES, EXAMPLE_CURRENT, MAKES, MAX_COMPARE,
  parseCar, offersOf, rankCars, costOffers, chosenOffer, comparedCars, dealFor, explainDeal, gaps, convertUnits,
  isBought, TYPES, typeOf, changeType, USED_LEASE_NUMBERS, worthNow, priceCheck, compareFeatures, featureChange, readDetails, detailsKey, addDetails, missingDetails,
  describeCars, recentChat, readChat, addToAnswer, readEvents, QUESTION_MAX,
  upgradeCars, carLabel, reviewKey, reviewLinks, readReviews,
} from './logic.js';
import { reviewServer } from './config.js';

const KEY = 'leasecompare-v1';
const CURRENCIES = ['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'NZD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'AED', 'ZAR', 'INR'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

let state = { cars: EXAMPLES, current: EXAMPLE_CURRENT, settings: { ...DEFAULT_SETTINGS }, rank: 'value', compare: [], reviews: {}, chat: [] };
const looking = new Map(); // review key -> 'busy' or an error message
const lookups = new Map(); // car id (or 'current') -> 'busy', or why its size and features couldn't be found
const openReviews = new Set(); // ids of cars whose reviews are unfolded
const openCars = new Set(); // ids of cars unfolded in the Cars view
let view = 'compare';
let editing = null; // id of the car in the form ('current' for the car you have now), or null when adding
let formKind = 'lease'; // what the form is for: a key of TYPES, or 'current'
let heldQuotes = null; // quotes typed before switching the form to a car you'd buy
let formLooked = null; // look-ups done in the form, as in car.looked
let formStart = null; // the car as it was when the form opened
let formCount = 0; // goes up each time the form opens, so a slow look-up can't fill in a different car
let undo = null;
let toastTimer;

/* ---------- storage ---------- */

function load(saved) {
  if (!saved || !Array.isArray(saved.cars)) return;
  state = {
    cars: upgradeCars(saved.cars),
    current: saved.current && typeof saved.current === 'object' ? saved.current : null,
    settings: { ...DEFAULT_SETTINGS, ...saved.settings },
    rank: saved.rank === 'cost' ? 'cost' : 'value',
    compare: Array.isArray(saved.compare) ? saved.compare : [],
    reviews: saved.reviews && typeof saved.reviews === 'object' ? saved.reviews : {},
    chat: readChat(saved.chat),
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
const about = (v) => money(Math.round(v / 100) * 100); // for estimates, so they don't look exact
const via = (offer) => (isBought(offer) ? `, bought used and sold after ${offer.term / 12} years` : `${offer.lender ? ` from ${offer.lender}` : ''} over ${plural(offer.term, 'month')}`);
const terms = (o) => (isBought(o)
  ? `${money(o.price)}${o.miles != null ? `, ${num(o.miles)} ${units()}` : ''}, sold after ${o.term / 12} years`
  : `${plural(o.term, 'month')}, ${money(o.monthly, o.monthly % 1 ? 2 : 0)} a month, ${o.deposit ? `${money(o.deposit)} deposit` : 'no deposit'}`);
const partLabel = (p, used) => ({ rent: used === 'both' ? 'Payments or loss in value' : used ? 'Loss in value' : p.label, upfront: used ? 'Deposit, fees and interest' : p.label, keep: used ? 'Insurance, tax, upkeep' : p.label }[p.id] || p.label);
/** The verdict's reason in a few words. */
function reason(o, cost) {
  if (isBought(o)) {
    const { gap } = priceCheck(o);
    return gap == null ? '' : Math.round(gap) ? `${money(Math.abs(gap))} ${gap < 0 ? 'below' : 'above'} the typical price` : 'the typical price';
  }
  const d = dealFor(o, cost);
  return typeOf(o) === 'lease' ? `${pct2(d.monthly)} of list price a month` : `${Math.round((d.lease / d.loss) * 100)}% of its likely loss in value`;
}

/** Why it got its verdict: where it falls on the scale, and what would make it better. */
function whyHtml(car, cost) {
  const why = explainDeal(car, cost);
  if (!why) return '';
  const at = why.bands.findIndex((b) => b.id === why.id);
  const a = isBought(car) ? '' : ' a month';
  const better = why.bands[at - 1];
  const basis = isBought(car) ? `Judged against the typical price of ${money(car.market)}: 5% or more below is good, and more than 5% above is high.`
    : typeOf(car) === 'lease' ? `Payments, deposit and fees average ${money(why.amount)} a month, which is ${pct2(why.amount / car.value)} of the ${money(car.value)} list price. Up to 1% is great, 1.25% good and 1.5% fair.`
      : `Payments, deposit and fees average ${money(why.amount)} a month. A car of this age and value is likely to lose about ${money(dealFor(car, cost).loss / car.term)} a month, so you’d pay ${Math.round((why.amount * car.term / dealFor(car, cost).loss) * 100)}% of that. Up to 85% is great, 107% good and 130% fair.`;
  return `<div class="why deal"><h4>Why ${/^[aeiou]/i.test(why.bands[at].label) ? 'an' : 'a'} ${why.bands[at].label.toLowerCase()}?</h4><p>${basis}</p>
    <ol class="scale">${why.bands.map((b, i) => `<li class="${b.id}${i === at ? ' on' : ''}"${i === at ? ' aria-current="true"' : ''}><b>${b.label}</b><span>${
    b.max === Infinity ? `Over ${money(Math.floor(why.bands[i - 1].max))}` : `Up to ${money(Math.floor(b.max))}`}${a}</span>${i === at ? `<span class="here">This one: ${money(why.amount)}</span>` : ''}</li>`).join('')}</ol>
    ${better ? `<p>It would be a ${better.label.toLowerCase()} if it ${isBought(car) ? 'cost' : 'averaged'} ${money(Math.max(1, Math.ceil(why.amount - Math.floor(better.max))))}${a} less.</p>` : ''}</div>`;
}

const verdictOn = (o, cost) => (isBought(o) ? priceCheck(o).label : dealFor(o, cost).label);

function verdict() {
  if (!state.cars.length) return ['Lease new, lease used, or buy used?', 'Add each car you’re considering and see what it really costs to have, all in.'];
  const [w, second] = rank(compared());
  const name = label(w.car);
  const cost = `${money(w.cost.perMonth)} a month all in${via(w.car)}`;
  const yearly = `${money(w.cost.perYear)} a year`;
  const how = `${TYPES[typeOf(w.car)].car} `;
  if (!second) return [`${how}${name} costs ${money(w.cost.perMonth)} a month all in`, `That’s ${yearly}${via(w.car)}. Add another car to compare it with.`];
  if (state.rank === 'cost') {
    const gap = Math.round(second.cost.perMonth) - Math.round(w.cost.perMonth);
    return [`${how}${name} costs the least`, `It works out at ${cost} (${yearly}), ${gap ? `${money(gap)} a month less than the next cheapest, ${label(second.car)}` : `about the same as ${label(second.car)}`}.`];
  }
  const cheap = rank(compared(), 'cost')[0];
  const extra = Math.round(w.cost.perMonth) - Math.round(cheap.cost.perMonth);
  const tail = cheap.car.id === w.car.id || extra <= 0 ? 'It’s also the lowest monthly cost.'
    : `If you just want the lowest bill, ${label(cheap.car)} is ${money(extra)} a month cheaper.`;
  return [`${how}${name} is the best value for money`, `It works out at ${cost}, or ${yearly}. That’s ${pct(w.cost.share)} of what the car is worth, against ${pct(second.cost.share)} for ${label(second.car)}. ${tail}`];
}

function show(name, focus) {
  view = name;
  for (const el of document.querySelectorAll('[data-view]')) el.hidden = el.dataset.view !== name;
  for (const b of document.querySelectorAll('[data-go]')) { if (b.dataset.go === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  scrollTo(0, 0);
  if (focus) $(focus)?.focus({ preventScroll: true });
}

function render() {
  const { cars } = state;
  const focused = document.activeElement?.id;
  const [head, reason] = verdict();
  $('headline').textContent = head;
  $('reason').textContent = reason;
  const examples = cars.some((c) => c.example);
  $('example-note').hidden = $('clear-examples').hidden = !examples;
  $('copy').hidden = !cars.length || examples;
  $('ranking').hidden = $('details').hidden = !cars.length;
  $('empty').hidden = cars.length > 0;
  $(`rank-${state.rank}`).checked = true;
  $('rank-help').textContent = state.rank === 'value'
    ? 'Best value first: the lowest yearly cost for what the car is worth.'
    : 'Cheapest first: the lowest average cost per month.';
  renderDuel();
  if (cars.length) { renderPicker(); renderRanking(); renderTable(); renderGaps(); }
  $('garage').innerHTML = Object.entries(TYPES).map(([kind, t]) => {
    const mine = rank(cars.filter((c) => typeOf(c) === kind));
    return `<section class="group" aria-labelledby="g-${kind}"><h2 id="g-${kind}">${badge(kind)}</h2><p class="muted small">${t.about}</p>${
      mine.map(garageCar).join('')}<button type="button" class="link" data-act="add" data-kind="${kind}">${mine.length ? 'Add another' : 'Add one'}<span class="sr"> to ${t.label}</span></button></section>`;
  }).join('');
  renderFeatures();
  renderIdeas();
  // Lists are redrawn, so put the keyboard back where it was.
  if (focused && document.activeElement?.id !== focused) $(focused)?.focus({ preventScroll: true });
}

const badge = (kind) => `<span class="type ${kind}">${TYPES[kind].label}</span>`;

/** The cheapest car of each type, side by side. */
function renderDuel() {
  const all = rank(compared(), 'cost');
  const best = Object.keys(TYPES).map((kind) => all.find((o) => typeOf(o.car) === kind)).filter(Boolean);
  $('duel').hidden = !best.length;
  if (!best.length) return;
  const [first, ...rest] = [...best].sort((a, b) => a.cost.perMonth - b.cost.perMonth);
  const gap = (o) => Math.round(o.cost.perMonth) - Math.round(first.cost.perMonth);
  const facts = ({ car, cost }) => (isBought(car)
    ? [['To start', money(car.price + (car.buyFees || 0))], ['For', `${car.term / 12} years`], ['At the end', `Sell for about ${about(cost.sale)}`]]
    : [['To start', money(cost.parts.upfront)], ['For', plural(car.term, 'month')], ['At the end', 'Hand it back']]);
  $('duel').innerHTML = `<h2>${rest.length ? 'The cheapest of each type' : 'Your cheapest'}</h2><div class="ways">${best.map((o) => {
    const count = all.filter((x) => typeOf(x.car) === typeOf(o.car)).length;
    return `<article class="${rest.length && o === first && rest.every(gap) ? 'wins' : ''}"><div><h3>${badge(typeOf(o.car))}</h3>
      <p>${esc(label(o.car))}${count > 1 ? `<span class="small">, cheapest of ${count}</span>` : ''}</p></div>
      <p class="fig">${money(o.cost.perMonth)}<small> a month all in</small></p>
      <dl>${facts(o).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></article>`;
  }).join('')}${rest.length ? `</div><p class="gap">${TYPES[typeOf(first.car)].doing} is ${list(rest.map((o) => (gap(o)
    ? `<b>${money(gap(o))} a month cheaper</b> than ${TYPES[typeOf(o.car)].doing.toLowerCase()}` : `<b>about the same</b> as ${TYPES[typeOf(o.car)].doing.toLowerCase()}`)))}.</p>`
    : `<article class="none"><p>Add another type to see which way of getting a car costs less.</p>${Object.keys(TYPES).filter((k) => k !== typeOf(first.car)).map((k) =>
      `<button type="button" data-act="add" data-kind="${k}">${TYPES[k].label}</button>`).join('')}</article></div>`}`;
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

function renderRanking() {
  const inside = compared();
  const ranked = rank(inside);
  const others = rank(state.cars.filter((c) => !inside.includes(c)));
  const all = [...ranked, ...others];
  const many = ranked.length > 1;
  const valueId = rank(inside, 'value')[0].car.id;
  const costId = rank(inside, 'cost')[0].car.id;
  const max = Math.max(...all.map((o) => o.cost.perMonth), 1);
  const used = PARTS.filter((p) => all.some((o) => o.cost.parts[p.id] > 0));
  const kinds = new Set(all.map((o) => isBought(o.car)));
  const full = ticked().length >= MAX_COMPARE;

  $('legend').innerHTML = used.map((p) => `<li><i class="dot" style="background:var(--${p.id})"></i>${partLabel(p, kinds.size > 1 ? 'both' : kinds.has(true))}</li>`).join('');
  const line = (flat) => ({ car, cost }) => {
    const id = esc(car.id);
    const name = esc(label(car));
    const on = state.compare.includes(car.id);
    const tags = many ? [
      car.id === valueId && `<span class="tag ${state.rank === 'value' ? 'win' : ''}">Best value</span>`,
      car.id === costId && `<span class="tag ${state.rank === 'cost' ? 'win' : ''}">Lowest cost</span>`,
    ].filter(Boolean).join('') : '';
    const bits = used.filter((p) => cost.parts[p.id] > 0).map((p) => {
      const v = cost.parts[p.id];
      const text = `${partLabel(p, isBought(car))}: ${money(v / car.term)} a month, ${money(v)} in total`;
      return `<button type="button" data-tip="${esc(text)}" aria-label="${esc(text)}" style="flex:${v} 0 0;background:var(--${p.id})"></button>`;
    }).join('');
    const rest = `${money(cost.total)} in total over ${plural(car.term, 'month')}`;
    const tick = state.cars.length > 2 || on ? `<label class="tick"><input type="checkbox" id="t-${id}" data-tick="${id}" ${on ? 'checked' : ''} ${full && !on ? 'disabled' : ''} aria-label="Compare ${name}">Compare</label>` : '';
    return `<li>
      <div><div class="title"><h3>${name}</h3>${flat ? badge(typeOf(car)) : ''}${tags}</div><p class="small muted">${car.lender ? `${esc(car.lender)}, ` : ''}${terms(car)}</p></div>
      <div class="nums"><p class="fig">${money(cost.perMonth)}</p><p class="small muted">${money(cost.perYear)} a year</p></div>
      <div class="track"><div class="bar" style="width:${(cost.perMonth / max) * 100}%">${bits}</div><p class="tip small muted" data-default="${rest}">${rest}</p></div>
      <div class="acts">${tick}<button type="button" id="d-${id}" data-act="details" data-id="${id}" aria-label="Details of ${name}">${isBought(car) ? 'Depreciation, reviews and more' : car.quoteCount > 1 ? `All ${car.quoteCount} quotes, reviews and more` : 'Deal, reviews and more'}</button></div></li>`;
  };
  const withCount = (o) => ({ ...o, car: { ...o.car, quoteCount: state.cars.find((c) => c.id === o.car.id).quotes.length } });
  // One group per type, the group with the best car first. Bars share one scale, so groups can be compared.
  $('cars').innerHTML = [...new Set(ranked.map((o) => typeOf(o.car)))].map((kind) => `<section class="group" aria-labelledby="r-${kind}"><h3 id="r-${kind}">${badge(kind)}</h3><ol class="cars">${
    ranked.filter((o) => typeOf(o.car) === kind).map(withCount).map(line(false)).join('')}</ol></section>`).join('');
  $('others').innerHTML = others.map(withCount).map(line(true)).join('');
  $('others-h').hidden = !others.length;
}

/* ---------- Cars view ---------- */

function garageCar({ car, cost }) {
  const id = esc(car.id);
  const name = esc(label(car));
  const whole = state.cars.find((c) => c.id === car.id);
  const says = verdictOn(car, cost);
  return `<details class="car" data-car="${id}" ${openCars.has(car.id) ? 'open' : ''}><summary id="s-${id}">
      <span><span class="title"><b class="name">${name}</b></span><span class="small muted">${car.trim ? `${esc(car.trim)}. ` : ''}${isBought(car) ? `${money(car.price)}${car.miles != null ? `, ${num(car.miles)} ${units()}` : ''}` : `${plural(whole.quotes.length, 'quote')}${car.miles != null ? `, ${num(car.miles)} ${units()}` : ''}, worth ${money(car.value)}`}${says ? `. ${says}` : ''}</span></span>
      <span class="nums"><b class="fig">${money(cost.perMonth)}</b><span class="small muted">a month all in</span></span></summary>
    <div class="body">${isBought(car) ? usedHtml(whole, car) : leaseHtml(whole, car, cost)}${reviewsHtml(whole)}
      <div class="acts">
        ${isBought(car) ? '' : `<button type="button" data-act="quote" data-id="${id}" aria-label="Add a quote for ${name}">Add a quote</button>`}
        <button type="button" data-act="edit" data-id="${id}" aria-label="Edit ${name}">Edit</button>
        ${canLookUp ? `<button type="button" data-act="ask" data-id="${id}" aria-label="Ask about ${name}">Ask about it</button>` : ''}
        <button type="button" data-act="copy" data-id="${id}" aria-label="Duplicate ${name}">Duplicate</button>
        <button type="button" data-act="remove" data-id="${id}" aria-label="Remove ${name}">Remove</button>
      </div></div></details>`;
}

const option = (car, id, on, main, sub, cost, note) => `<label><input type="radio" name="pick-${esc(car.id)}" id="p-${esc(car.id)}-${esc(id)}" data-pick="${esc(car.id)}" value="${esc(id)}" ${on ? 'checked' : ''}>
  <span><b>${main}</b><br>${sub}</span><span class="nums"><b>${money(cost.perMonth)}</b> a month all in<br>${note}</span></label>`;

/** A lease: is it a good deal, and every quote, cheapest first. The one chosen is used everywhere else. */
function leaseHtml(whole, car, cost) {
  const d = dealFor(car, cost);
  const gap = d.loss == null ? 0 : Math.round(d.loss - d.lease);
  const usedLease = typeOf(car) === 'lease-used';
  const against = d.loss == null ? '' : ` A typical ${usedLease ? `car of this age and value` : 'new car at this price'} loses about ${money(d.loss)} in that time, ${
    gap > 0 ? `${money(gap)} more than the lease costs` : gap < 0 ? `${money(-gap)} less than the lease costs` : 'the same as the lease costs'}.`;
  const deal = `<p class="deal"><b>${d.label}.</b> The lease alone costs ${money(d.lease)}, or ${pct(d.share)} of the car’s value over ${plural(car.term, 'month')}.${usedLease ? '' : ` That’s ${pct2(d.monthly)} a month.`}${against}</p>${
    usedLease && car.newPrice ? `<p class="deal">It cost ${money(car.newPrice)} new, so it has lost ${pct(1 - car.value / car.newPrice)} already.</p>` : ''}`;
  const why = whyHtml(car, cost);
  if (whole.quotes.length < 2) return `<p>${car.lender ? `From ${esc(car.lender)}, ` : ''}${terms(car)}</p>${deal}${why}`;
  return `${deal}${why}<fieldset class="quotes"><legend>Choose which quote to compare, cheapest first</legend>${costOffers(whole, state.settings).map(({ car: o, cost: c }, i) =>
    option(car, o.quoteId, o.quoteId === car.quoteId, esc(o.lender || 'Company not given'), terms(o), c, `${dealFor(o, c).label}${i ? '' : ', cheapest'}`)).join('')}</fieldset>`;
}

/** A used car: what it cost new, what it's worth now and later, and how long to keep it. */
function usedHtml(whole, car) {
  const check = priceCheck(car);
  const now = worthNow(car);
  const offers = offersOf(whole).map((o) => rankCars([o], state.settings)[0]);
  const steps = [
    car.newPrice != null && ['New', car.newPrice], [car.market != null ? 'Typical now' : 'Price now', now],
    ...offers.map((o) => [`In ${o.car.term / 12} years`, Math.round(o.cost.sale / 100) * 100]),
  ].filter(Boolean);
  const max = Math.max(...steps.map(([, v]) => v));
  const lines = [];
  if (check.label) {
    const gap = Math.round(check.gap);
    lines.push(`<b>${check.label}.</b> At ${money(car.price)}, it’s ${gap ? `${money(Math.abs(gap))} ${gap > 0 ? 'above' : 'below'}` : 'the same as'} the typical price of ${money(car.market)}.`);
  } else lines.push('Add the typical price for this car to see whether it’s a good price.');
  if (check.lost != null) {
    lines.push(check.lost > 0 ? `It has lost ${pct(check.lost)} of its new price: ${money(car.newPrice - now)} someone else has paid.` : 'It’s worth as much as when it was new.');
    lines.push(`An average car of this age would be worth about ${about(check.average)}, so this one has held its value ${now > check.average * 1.03 ? 'better' : now < check.average * 0.97 ? 'worse' : 'about the same'}.`);
  }
  return `${lines.length ? `<p class="deal">${lines.join(' ')}</p>` : ''}${whyHtml(car)}
    <h4>What it’s worth over time</h4>
    <ol class="ladder">${steps.map(([k, v]) => `<li><span>${k}</span><i style="width:${(v / max) * 100}%"></i><b>${money(v)}</b></li>`).join('')}</ol>
    <p class="small muted">Future figures are what you might get when you sell: average depreciation, less ${num(state.settings.sellGap)}% because buyers pay you less than a dealer charges.</p>
    <fieldset class="quotes"><legend>Choose how long you’d keep it</legend>${offers.map(({ car: o, cost: c }) =>
    option(car, o.quoteId, o.quoteId === car.quoteId, `Sell after ${o.term / 12} years`, `For about ${about(c.sale)}`, c, c.parts.rent >= 0 ? `Loses about ${about(c.parts.rent)}` : `Gains about ${about(-c.parts.rent)}`)).join('')}</fieldset>`;
}

/** Ranked, but with each type kept together, in the same order as the groups above. */
const grouped = (all) => [...new Set(all.map((o) => typeOf(o.car)))].flatMap((kind) => all.filter((o) => typeOf(o.car) === kind));

function renderTable() {
  const ranked = grouped(rank(compared()));
  const anyUsed = ranked.some((o) => isBought(o.car)), anyLease = ranked.some((o) => !isBought(o.car));
  const row = (name, get, fmt, { cls = '', best = false, dot = '' } = {}) => {
    const vals = ranked.map(get);
    const known = vals.filter((v) => v != null);
    const low = best && ranked.length > 1 && new Set(known).size > 1 ? Math.min(...known) : null;
    return `<tr class="${cls}"><th scope="row"><span class="key">${dot && `<i class="dot" style="background:var(--${dot})"></i>`}${name}</span></th>${
      vals.map((v) => `<td class="${low !== null && v === low ? 'best' : ''}">${v == null ? '–' : fmt(v)}</td>`).join('')}</tr>`;
  };
  const whole = (v) => money(v);
  const lease = (get) => (o) => (isBought(o.car) ? null : get(o));
  const used = (get) => (o) => (isBought(o.car) ? get(o) : null);
  $('table').innerHTML = `<thead><tr><th scope="col">The offer</th>${ranked.map((o) => `<th scope="col">${badge(typeOf(o.car))}<br>${esc(label(o.car))}</th>`).join('')}</tr></thead><tbody>${[
    anyLease && row('Leasing company', lease((o) => o.car.lender || 'Not given'), esc, { cls: 'words' }),
    row('How long you have it', (o) => o.car.term, (v) => plural(v, 'month')),
    anyLease && row('Monthly payment', lease((o) => o.car.monthly), (v) => money(v, v % 1 ? 2 : 0)),
    anyLease && row('Deposit', lease((o) => o.car.deposit || 0), whole),
    anyUsed && row('Price you pay', used((o) => o.car.price), whole),
    anyUsed && row('What you sell it for, about', used((o) => o.cost.sale), about),
    row('Car’s value at the start', (o) => o.car.value, whole),
    `<tr class="group"><th scope="rowgroup">Cost over that time</th><td colspan="${ranked.length}"></td></tr>`,
    ...PARTS.map((p) => row(partLabel(p, anyUsed ? (anyLease ? 'both' : true) : false), (o) => o.cost.parts[p.id], whole, { dot: p.id })),
    row('Total cost', (o) => o.cost.total, whole, { cls: 'sum' }),
    row('Average per month', (o) => o.cost.perMonth, whole, { best: true }),
    row('Average per year', (o) => o.cost.perYear, whole, { best: true }),
    row(`Cost per ${unitWord()}`, (o) => o.cost.perDistance, (v) => money(v, 2), { best: true }),
    row('Yearly cost as a share of car value', (o) => o.cost.share, pct, { best: true }),
    ranked.some((o) => typeOf(o.car) === 'lease') && row('New lease alone, monthly share of value', (o) => (typeOf(o.car) === 'lease' ? dealFor(o.car, o.cost).monthly : null), pct2, { best: true }),
    row('Is it a good deal?', (o) => (verdictOn(o.car, o.cost) ? [verdictOn(o.car, o.cost), reason(o.car, o.cost)] : null), ([says, why]) => `<b>${says}</b><br><span class="small">${esc(why)}</span>`, { cls: 'words' }),
  ].filter(Boolean).join('')}</tbody>`;
}

function renderGaps() {
  const g = gaps(compared(), state.settings);
  $('gaps').hidden = !g.length;
  $('gaps').innerHTML = g.length ? `<b>The comparison isn’t like for like yet.</b> Blank figures count as nothing, so these totals may be too low:<ul>${
    g.map(({ car, quote, missing }) => `<li>${esc(label(car))}${quote ? `, ${esc(quote.lender || 'quote')} for ${plural(quote.term, 'month')}` : ''}: add ${esc(list(missing))}</li>`).join('')}</ul>` : '';
}

/* ---------- Features view ---------- */

const knows = (c) => Object.keys({ ...c?.specs, ...c?.features }).length > 0;
const lower = (t) => (/^(Apple|Euro)/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

const CHANGES = { gain: 'you’d gain this', lose: 'you’d lose this', 'maybe-gain': 'you might gain this', 'maybe-lose': 'you might lose this' };

function renderFeatures() {
  const now = state.current;
  const cars = grouped(rank(compared())).map((o) => state.cars.find((c) => c.id === o.car.id)).sort((a, b) => knows(b) - knows(a));
  $('now').innerHTML = now
    ? `<p><b>${esc(now.name || 'Your car')}</b>${now.trim ? ` ${esc(now.trim)}` : ''}${now.comfort ? `<br>${esc(now.comfort)}` : ''}</p>${lookups.has('current') ? `<p class="small" role="status">${lookups.get('current') === 'busy' ? 'Looking up its size and features. This can take a minute or two.' : esc(lookups.get('current'))}</p>` : ''}<div class="acts"><button type="button" id="edit-current" data-act="current">Edit</button><button type="button" data-act="remove-current">Remove</button></div>`
    : '<p>Set the car you have now, and you’ll see what each of these cars adds, what you’d lose, and how the size compares.</p><button type="button" class="main" id="edit-current" data-act="current">Set our car now</button>';

  $('moves').innerHTML = cars.map((c) => {
    const name = esc(label(c));
    const edit = `<button type="button" class="link" data-act="edit" data-id="${esc(c.id)}" aria-label="Edit ${name}">`;
    const lines = [];
    const status = lookups.get(c.id);
    const get = canLookUp && status !== 'busy' && missingDetails(c).length ? `<button type="button" class="link" data-act="look" data-id="${esc(c.id)}" aria-label="Look up size and features for ${name}">Look them up</button> or ` : '';
    if (status === 'busy') lines.push('<p class="muted" role="status">Looking up its size and features. This can take a minute or two.</p>');
    else if (status) lines.push(`<p>${esc(status)}</p>`);
    if (!knows(c)) { if (status !== 'busy') lines.push(`<p>Its size and features aren’t filled in yet. ${get}${edit}${get ? 'type them in' : 'Add them'}</button></p>`); }
    else if (now && knows(now)) {
      const { gains, losses, sizes } = compareFeatures(now, c);
      const names = (a) => a.map((x) => `<li>${esc(x.label)}${x.some ? ' <span class="muted">(some versions only)</span>' : ''}</li>`).join('');
      if (gains.length) lines.push(`<h4><span class="change gain">+ You’d gain</span></h4><ul>${names(gains)}</ul>`);
      if (losses.length) lines.push(`<h4><span class="change lose">− You’d lose</span></h4><ul>${names(losses)}</ul>`);
      if (!gains.length && !losses.length) lines.push('<p>No differences in the features you’ve filled in for both.</p>');
      const say = sizes.map(({ key, diff }) => { const f = SPECS[key]; return key === 'boot' ? `${num(Math.abs(diff))} litres ${diff > 0 ? f.more : f.less}` : `${num(Math.abs(diff) / 10)} cm ${diff > 0 ? f.more : f.less}`; });
      if (say.length) lines.push(`<h4>Size</h4><p>${esc(list(say))}</p>`);
    }
    if (c.comfort) lines.push(`<h4>Comfort</h4><p>${esc(c.comfort)}</p>`);
    if (get && knows(c)) lines.push(`<p>Some are still blank. ${get}${edit}type them in</button></p>`);
    return `<article><div class="title"><h3>${name}</h3>${badge(typeOf(c))}</div>${lines.join('')}</article>`;
  }).join('');

  const cols = [...(now ? [now] : []), ...cars.filter(knows)];
  const rows = [
    ...Object.entries(SPECS).map(([k, f]) => [f.label, cols.map((c) => c.specs?.[k]), (v, i) => `${num(v)}${f.unit ? ` ${f.unit}` : ''}${
      now && i && now.specs?.[k] != null && v !== now.specs[k] && k !== 'ncap' ? `<br><span class="small muted">${v > now.specs[k] ? '+' : '−'}${num(Math.round(Math.abs(v - now.specs[k]) * 10) / 10)}</span>` : ''}`]),
    ...Object.entries(FEATURES).map(([k, text]) => [text, cols.map((c) => c.features?.[k]), (v, i) => {
      const change = now && i ? featureChange(now.features?.[k], v) : '';
      return change ? `<span class="change ${change}"><span aria-hidden="true">${change.endsWith('gain') ? '+' : '−'}</span> ${HAS[v]}<span class="sr">, ${CHANGES[change]}</span></span>` : HAS[v];
    }]),
  ].filter(([, vals]) => vals.some((v) => v != null));
  $('features-table').hidden = !rows.length;
  $('change-key').hidden = !(now && knows(now) && cars.some(knows));
  $('ftable').innerHTML = rows.length ? `<thead><tr><th scope="col">Size and features</th>${cols.map((c) => `<th scope="col">${c === now ? 'Our car now' : `${badge(typeOf(c))}<br>${esc(label(c))}`}</th>`).join('')}</tr></thead><tbody>${
    rows.map(([name, vals, fmt]) => `<tr><th scope="row">${name}</th>${vals.map((v, i) => `<td>${v == null ? '<span class="muted">Not known</span>' : fmt(v, i)}</td>`).join('')}</tr>`).join('')}</tbody>` : '';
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
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ make: car.make, model: car.model, ...(car.year && { year: car.year }) }),
      signal: AbortSignal.timeout(120000),
    });
    const data = res.ok ? readReviews(await res.json()) : null;
    if (data) { state.reviews[key] = data; looking.delete(key); save(); }
    else looking.set(key, res.status === 429 ? 'Today’s limit for new reviews has been reached.' : 'Reviews couldn’t be loaded.');
  } catch { looking.set(key, 'Reviews couldn’t be loaded.'); }
  render();
}

/** Ask the server for one kind of details. Returns { found } or { why } it couldn't. */
async function askServer(path, what, { make, model, trim, year }) {
  try {
    const res = await fetch(`${reviewServer}/v1/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ make, model, trim: trim || '', year: year || '' }), signal: AbortSignal.timeout(240000),
    });
    if (res.ok) { const found = readDetails(await res.json()); return found ? { found } : { why: `${what}: nothing was found for this car.`, empty: true }; }
    if (res.status === 429) return { why: `${what}: today’s limit for new look-ups has been reached.` };
  } catch { /* offline, or the server isn't set up: say so below */ }
  return { why: `${what} couldn’t be looked up just now. You can type the figures in instead.` };
}

const JOBS = { 'car-prices': 'Prices', 'car-details': 'Size', 'car-features': 'Features' };
const carById = (id) => (id === 'current' ? state.current : state.cars.find((c) => c.id === id));
const looked = (before, key, job) => ({ key, done: [...(before?.key === key ? before.done : []), job] });

// One car at a time, as the server counts each kind of look-up and can't count several in the same second.
let queue = Promise.resolve();

/** Fill in a saved car's blank size and features. */
function getDetails(id) {
  const car = carById(id);
  if (!car || !canLookUp || lookups.get(id) === 'busy' || !missingDetails(car).length) return;
  const key = detailsKey(car);
  lookups.set(id, 'busy');
  render();
  queue = queue.then(async () => {
    const problems = [];
    await Promise.all(missingDetails(car).map(async (job) => {
      const { found, why, empty } = await askServer(job, JOBS[job], car);
      const now = carById(id); // it may have been edited or removed while we waited
      if (!now || detailsKey(now) !== key) return;
      if (why) problems.push(why);
      if (!found && !empty) return;
      const next = { ...(found ? addDetails(now, found) : now), looked: looked(now.looked, key, job) };
      if (id === 'current') state.current = next; else state.cars = state.cars.map((c) => (c === now ? next : c));
      save();
    }));
    if (problems.length) lookups.set(id, problems.join(' ')); else lookups.delete(id);
    render();
    const now = carById(id);
    if (now && detailsKey(now) !== key) { lookups.delete(id); getDetails(id); } // changed to a different car meanwhile
  });
}

$('main').addEventListener('toggle', (e) => {
  const { id, car } = e.target.dataset;
  const [open, key] = car ? [openCars, car] : [openReviews, id];
  if (key) { if (e.target.open) open.add(key); else open.delete(key); }
}, true);

/* ---------- settings ---------- */

function fillSettings() {
  const s = state.settings;
  for (const k of ['distance', 'petrol', 'diesel', 'electric', 'sellGap', 'unit', 'currency']) $(`s-${k}`).value = s[k];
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
    const ok = value.trim() !== '' && Number.isFinite(v) && v >= 0 && !(name === 'sellGap' && v > 90);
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
  const f = (formKind === 'lease-used' && USED_LEASE_NUMBERS[key]) || CAR_NUMBERS[key] || USED_NUMBERS[key] || QUOTE_NUMBERS[key] || SPECS[key];
  const id = `${prefix}-${key}`;
  return `<div class="f"><label for="${id}">${text || f.label}</label>
    <input id="${id}" name="${key}" type="number" inputmode="${f.whole ? 'numeric' : 'decimal'}" min="${f.min}" step="any" aria-describedby="${id}-hint ${id}-err">
    <p class="hint" id="${id}-hint">${hint}</p><p class="err" id="${id}-err" hidden></p></div>`;
}

function buildForm() {
  const used = formKind === 'used', usedLease = formKind === 'lease-used', lease = formKind === 'lease' || usedLease;
  $('car-fields').innerHTML = `${formKind === 'current' ? '' : `
    <fieldset class="kinds"><legend>How would you get it?</legend>${Object.entries(TYPES).map(([k, t]) => `<label><input type="radio" name="kind" id="kind-${k}" value="${k}" ${k === formKind ? 'checked' : ''}><span><b>${t.label}</b><br>${t.about}</span></label>`).join('')}</fieldset>`}
    <fieldset><legend>${formKind === 'current' ? 'Our car now' : 'The car'}</legend><div class="grid">
      <div class="f"><label for="f-make">Make</label><input id="f-make" name="make" type="text" maxlength="40" list="makes" placeholder="For example Kia"></div>
      <div class="f"><label for="f-model">Model</label><input id="f-model" name="model" type="text" maxlength="60" placeholder="For example ${lease ? 'EV4' : 'Sportage'}"><p class="hint">Keep to the model name</p></div>
      <div class="f"><label for="f-trim">Version</label><input id="f-trim" name="trim" type="text" maxlength="60" placeholder="For example GT-Line"><p class="hint">Features differ between versions</p></div>
      ${formKind === 'lease' ? field('f', 'value', { label: m('Car value'), hint: 'The list price, with options' }) : field('f', 'year')}
      ${usedLease ? `${field('f', 'miles', { label: `Mileage now (${units()})` })}${field('f', 'value', { label: m('What it’s worth now'), hint: 'What similar cars of this age sell for' })}${field('f', 'newPrice', { label: m('Price when new'), hint: 'Optional, to show what it has lost' })}` : ''}
      ${used ? `${field('f', 'miles', { label: `Mileage now (${units()})` })}${field('f', 'price', { label: m('Price you’d pay') })}` : ''}
    </div>
    ${canLookUp ? `<div class="lookup"><button type="button" id="look-up">Look up ${formKind === 'current' ? '' : 'prices, '}size and features</button><p id="look-up-says" class="small" role="status">Searches the web and fills in the blanks. Adding the version finds more.</p></div>` : ''}</fieldset>
    ${used ? `<fieldset><legend>Depreciation</legend><p class="hint">Optional, but it makes the future value more accurate.</p><div class="grid">
      ${field('f', 'newPrice', { label: m('Price when new') })}
      ${field('f', 'market', { label: m('Typical price now'), hint: 'What similar cars of this age and mileage sell for' })}
    </div></fieldset>` : ''}
    ${lease ? `<div id="quotes"></div>
    <button type="button" id="add-quote">Add another quote</button>
    <p class="hint">For a different length or leasing company. The leasing company and mileage terms are copied to save typing.</p>` : '<div id="quotes" hidden></div>'}
    ${lease || used ? `<fieldset><legend>Running costs</legend><p class="hint">Enter 0 if ${lease ? 'the lease includes it' : 'there’s nothing to pay'}. Leave blank if you don’t know yet.</p><div class="grid">
      ${field('f', 'insurance', { label: m('Insurance a year') })}
      ${field('f', 'tax', { label: m('Road tax a year') })}
      ${field('f', 'service', { label: m('Servicing and tyres a year') })}
      ${used ? field('f', 'repairs', { label: m('Repairs and MOT a year'), hint: 'Older cars usually need more' }) : ''}
      <div class="f"><label for="f-fuel">Runs on</label><select id="f-fuel" name="fuel">${
        Object.entries(FUELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><p class="hint">For a hybrid, choose petrol or diesel</p></div>
      ${field('f', 'efficiency')}
      ${used ? `${field('f', 'buyFees', { label: m('Buying fees and warranty') })}${field('f', 'interest', { label: m('Loan interest in total'), hint: 'If you’d borrow to buy it' })}` : ''}
    </div></fieldset>` : ''}
    <details id="about" ${formKind === 'current' ? 'open' : ''}><summary>Size and features</summary><div class="grid">
      ${Object.entries(SPECS).map(([k, f]) => field('f', k, { label: f.unit ? `${f.label} (${f.unit})` : f.label })).join('')}</div>
      <div class="grid">${Object.entries(FEATURES).map(([k, text]) => `<div class="f"><label for="f-${k}">${text}</label><select id="f-${k}" name="${k}"><option value="">Not known</option>${
        Object.entries(HAS).map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></div>`).join('')}
      <div class="f wide"><label for="f-comfort">Comfort</label><input id="f-comfort" name="comfort" type="text" maxlength="300" placeholder="For example soft ride, but noisy on the motorway"></div></div></details>`;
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

const readFields = (els) => Object.fromEntries([...els].map((x) => [x.name, x.value]));
const quoteFields = (box) => readFields(box.querySelectorAll('input, select'));
const ownFields = () => [...$('car-fields').querySelectorAll('input, select')].filter((x) => !x.closest('.quote') && x.type !== 'radio');
const readForm = () => ({ kind: formKind, ...readFields(ownFields()), quotes: quoteBoxes().map((b) => ({ ...quoteFields(b), id: b.dataset.quote })) });

function fuelLabel() {
  if (!$('f-fuel')) return;
  const ev = $('f-fuel').value === 'electric';
  const km = state.settings.unit === 'km';
  document.querySelector('label[for="f-efficiency"]').textContent = ev ? (km ? 'Energy use (kWh per 100 km)' : 'Efficiency (miles per kWh)') : (km ? 'Fuel use (litres per 100 km)' : 'Fuel economy (UK mpg)');
  $('f-efficiency-hint').textContent = ev ? (km ? 'Often 15 to 20' : 'Often 3 to 4') : 'Real-world figures are best';
}

function preview() {
  const out = $('car-preview');
  if (formKind === 'current') { out.textContent = 'Used to compare size and features.'; return; }
  const { car, ok } = parseCar(readForm());
  if (!ok) { out.textContent = formKind === 'used' ? 'Fill in the year and price to see the cost.' : formKind === 'lease-used' ? 'Fill in the year and what it’s worth now, and the length and monthly payment for each quote, to see the cost.' : 'Fill in the car value, and the length and monthly payment for each quote, to see the cost.'; return; }
  const all = offersOf(car).length;
  const { car: o, cost: c } = chosenOffer(car, state.settings);
  out.innerHTML = isBought(o)
    ? `<b>${money(c.perMonth)} a month</b> if you sell after ${o.term / 12} years for about ${about(c.sale)}. ${priceCheck(o).label ? `<b>${priceCheck(o).label}</b>: ${reason(o)}.` : ''}`
    : `${all > 1 ? `Cheapest: ${esc(o.lender || 'quote')}, ${plural(o.term, 'month')}. ` : ''}<b>${money(c.perMonth)} a month</b>, ${money(c.perYear)} a year, ${money(c.total)} in total. <b>${dealFor(o, c).label}</b>: ${reason(o, c)}.`;
}

/** Show or clear the message under each field. Returns the first field with a problem. */
function showErrors({ errors, quoteErrors }) {
  const mark = (inputs, found) => {
    for (const input of inputs) {
      const err = $(`${input.id}-err`), msg = found[input.name];
      if (!err) continue;
      err.hidden = !msg;
      err.textContent = msg || '';
      input.setAttribute('aria-invalid', String(!!msg));
      if (msg) { const more = input.closest('details'); if (more) more.open = true; }
    }
  };
  mark(ownFields(), errors);
  quoteBoxes().forEach((b, i) => mark(b.querySelectorAll('input'), quoteErrors[i]));
  return $('car-fields').querySelector('[aria-invalid=true]');
}

function fillForm(from) {
  formCount++;
  buildForm();
  for (const el of ownFields()) el.value = from[el.name] ?? (el.name === 'fuel' ? 'petrol' : '');
  if (formKind === 'lease' || formKind === 'lease-used') for (const q of from.quotes?.length ? from.quotes : [{}]) addQuoteFields(q);
  fuelLabel();
  preview();
}

function openForm(car, draft, kind = draft?.kind || car?.kind || 'lease') {
  formKind = kind;
  heldQuotes = null;
  editing = car ? (kind === 'current' ? 'current' : car.id) : null;
  formStart = car || null;
  formLooked = car?.looked || null;
  fillForm(draft || { ...car, ...car?.specs, ...car?.features });
  $('car-title').textContent = kind === 'current' ? 'Our car now' : car ? `Edit ${label(car)}` : 'Add a car';
  if (!$('car-dialog').open) $('car-dialog').showModal();
  $('car-fields').scrollTop = 0;
}

/** Switch the open form to another way of getting the car, keeping what's been typed. */
function switchKind(kind) {
  const raw = readForm();
  if (raw.quotes.length) heldQuotes = raw.quotes;
  formKind = kind;
  fillForm({ ...changeType(raw, kind), quotes: heldQuotes });
  $(`kind-${kind}`).focus({ preventScroll: true });
}

/** Look up prices, size and equipment for the car in the form. Only fills in what's blank. */
async function lookUp() {
  const says = $('look-up-says'), button = $('look-up');
  const { make, model, trim, year } = readForm();
  if (!make.trim() || !model.trim() || (formKind.endsWith('used') && !year)) { says.textContent = `Enter the make${formKind.endsWith('used') ? ', model and year' : ' and model'} first.`; return; }
  const mine = formCount;
  const jobs = Object.entries(JOBS).filter(([path]) => path !== 'car-prices' || formKind !== 'current');
  const key = detailsKey(parseCar(readForm()).car);
  const results = [], problems = [];
  let waiting = jobs.length, filled = 0;
  button.disabled = true;
  const report = () => {
    const low = results.find((f) => f.low);
    const left = [...Object.keys(SPECS), ...Object.keys(FEATURES)].filter((k) => !$(`f-${k}`).value).length;
    const links = new Map(results.flatMap((f) => f.sources).map((u) => [new URL(u).hostname.replace(/^www\./, ''), u]));
    says.innerHTML = [
      filled ? `Filled in ${plural(filled, 'blank')}.` : results.length && !waiting ? 'Nothing new to fill in.' : '',
      waiting ? 'Still looking. This can take a minute or two, and you can carry on typing.' : '',
      low && formKind.endsWith('used') ? `Typical price ${money(low.low)} to ${money(low.high)}.` : '',
      ...problems,
      !waiting && results.some((f) => Object.keys(f.features).length) && left ? `${left} size and feature ${left === 1 ? 'box is' : 'boxes are'} still blank because the pages didn’t say.` : '',
      results.length ? `Found by AI, so check the figures${links.size ? `: ${[...links].map(([host, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(host)}</a>`).join(', ')}` : ''}.` : '',
    ].filter(Boolean).join(' ');
  };
  report();
  await Promise.all(jobs.map(async ([path, what]) => {
    const { found, why, empty } = await askServer(path, what, { make, model, trim, year });
    if (mine !== formCount || !$('car-dialog').open) return;
    waiting--;
    if (found || empty) formLooked = looked(formLooked, key, path);
    if (found) {
      results.push(found);
      for (const [k, v] of Object.entries({ newPrice: found.newPrice, market: found.market, value: formKind === 'lease-used' ? found.market : found.newPrice, comfort: found.comfort, ...found.specs, ...found.features })) {
        const el = $(`f-${k}`);
        if (el && v && !el.value) { el.value = v; filled++; }
      }
      if (Object.keys({ ...found.specs, ...found.features }).length) $('about').open = true;
      preview();
    } else problems.push(why);
    report();
  }));
  if (mine === formCount) button.disabled = false;
}

function anotherQuote() {
  const { lender, allowance, excessRate, firstIncluded } = quoteFields(quoteBoxes().at(-1));
  const box = addQuoteFields({ lender, allowance, excessRate, firstIncluded });
  preview();
  box.scrollIntoView({ block: 'start' });
  $(`${box.dataset.prefix}-term`).focus({ preventScroll: true });
}

$('car-form').addEventListener('click', (e) => {
  if (e.target.id === 'add-quote') anotherQuote();
  if (e.target.id === 'look-up') lookUp();
  if (e.target.closest('[data-drop]')) {
    e.target.closest('.quote').remove();
    numberQuotes();
    preview();
    $('add-quote').focus();
  }
});
$('car-form').addEventListener('input', (e) => {
  if (e.target.name === 'kind') { switchKind(e.target.value); return; }
  if (e.target.name === 'fuel') fuelLabel();
  if (e.target.getAttribute('aria-invalid') === 'true') showErrors(parseCar(readForm()));
  preview();
});
$('car-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const parsed = parseCar(readForm());
  const first = showErrors(parsed);
  if (first) { first.focus(); return; }
  let { car } = parsed;
  const stored = editing && carById(editing);
  if (formLooked) car.looked = formLooked;
  // Keep anything a look-up added to the saved car while this form was open.
  if (stored && formStart && stored !== formStart && detailsKey(stored) === detailsKey(car)) {
    const added = (k) => Object.fromEntries(Object.entries(stored[k] || {}).filter(([f]) => formStart[k]?.[f] == null));
    car = addDetails(car, { specs: added('specs'), features: added('features'), comfort: formStart.comfort ? '' : stored.comfort });
    if (stored.looked) car.looked = { key: stored.looked.key, done: [...new Set([...stored.looked.done, ...(formLooked?.key === stored.looked.key ? formLooked.done : [])])] };
  }
  if (formKind === 'current') {
    state.current = car;
    $('car-dialog').close();
    save();
    render();
    getDetails('current');
    return;
  }
  const at = state.cars.findIndex((c) => c.id === editing);
  if (!car.name) car.name = `Car ${(at < 0 ? state.cars.length : at) + 1}`;
  car.id = at < 0 ? newId() : editing;
  const pick = state.cars[at]?.pick;
  car.pick = offersOf(car).some((o) => o.quoteId === pick) ? pick : '';
  if (at < 0) openCars.add(car.id);
  state.cars = at < 0 ? [...state.cars, car] : state.cars.map((c, i) => (i === at ? car : c));
  $('car-dialog').close();
  hideToast();
  save();
  render();
  getReviews(car);
  getDetails(car.id);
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
  if (undo) Object.assign(state, undo);
  hideToast();
  save();
  render();
  renderChat();
});

$('clear-examples').addEventListener('click', () => {
  state.cars = state.cars.filter((c) => !c.example);
  if (state.current?.example) state.current = null;
  save();
  render();
  $('headline').focus({ preventScroll: true });
});

$('main').addEventListener('change', (e) => {
  const { name, value, checked, dataset } = e.target;
  if (name === 'rank') state.rank = value;
  else if (dataset.tick) {
    // Forget cars that have since been removed, so they don't use up a place.
    const on = ticked().map((c) => c.id).filter((id) => id !== dataset.tick);
    state.compare = checked ? [...on, dataset.tick].slice(0, MAX_COMPARE) : on;
  } else if (dataset.pick) {
    // Choosing the cheapest goes back to automatic, so a cheaper quote added later is used.
    const car = state.cars.find((c) => c.id === dataset.pick);
    const cheapest = isBought(car) ? '' : costOffers(car, state.settings)[0].car.quoteId;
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
for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => show(b.dataset.go));

$('main').addEventListener('click', (e) => {
  const seg = e.target.closest('[data-tip]');
  if (seg) { tip(seg, true); return; }
  const b = e.target.closest('[data-act]');
  const act = b?.dataset.act;
  if (act === 'add') { openForm(null, null, b.dataset.kind); return; }
  if (act === 'current') { openForm(state.current, null, 'current'); return; }
  if (act === 'remove-current') {
    toast(`Removed ${state.current.name || 'your car'}`, { current: state.current });
    state.current = null;
    save();
    render();
    $('edit-current').focus();
    return;
  }
  const car = b && state.cars.find((c) => c.id === b.dataset.id);
  if (!car) return;
  if (act === 'details') {
    openCars.clear();
    openCars.add(car.id);
    render();
    show('cars');
    $(`s-${car.id}`).scrollIntoView({ block: 'center' });
    $(`s-${car.id}`).focus({ preventScroll: true });
    return;
  }
  if (b.dataset.act === 'quote') { openForm(car); anotherQuote(); return; }
  if (b.dataset.act === 'edit') { openForm(car); return; }
  if (b.dataset.act === 'reviews') { getReviews(car); return; }
  if (act === 'ask') { openAsk(`About the ${label(car)}: `); return; }
  if (act === 'look') { getDetails(car.id); return; }
  const before = state.cars;
  if (b.dataset.act === 'copy') {
    const { example, ...rest } = car;
    const quotes = car.quotes.map((q) => ({ ...q, id: newId() }));
    state.cars = [...before, { ...rest, id: newId(), pick: '', quotes }];
    toast(`Duplicated ${car.name}`, { cars: before });
  } else {
    state.cars = before.filter((c) => c !== car);
    toast(`Removed ${car.name}`, { cars: before });
  }
  save();
  render();
  $('cars-h').focus({ preventScroll: true });
});

// Hover, focus or tap a piece of a bar to see what it is.
function tip(seg, on) {
  const p = seg.closest('.track').querySelector('.tip');
  p.textContent = on ? seg.dataset.tip : p.dataset.default;
}
for (const [type, on] of [['mouseover', true], ['focusin', true], ['mouseout', false], ['focusout', false]]) {
  $('main').addEventListener(type, (e) => { const s = e.target.closest('[data-tip]'); if (s) tip(s, on); });
}

$('copy').addEventListener('click', async () => {
  const [head, reason] = verdict();
  const lines = rank(compared()).map(({ car, cost }, i) =>
    `${i + 1}. ${TYPES[typeOf(car)].label}: ${label(car)}${via(car)} (${terms(car)}): ${money(cost.perMonth)} a month all in, ${money(cost.perYear)} a year (${pct(cost.share)} of car value), ${money(cost.total)} in total.${verdictOn(car, cost) ? ` ${verdictOn(car, cost)}: ${reason(car, cost)}.` : ''}`);
  try {
    await navigator.clipboard.writeText([head, reason, '', ...lines].join('\n'));
    toast('Summary copied');
  } catch { toast('Your browser blocked copying'); }
});

/* ---------- asking about the cars ---------- */

let answering = null; // { question, answer, stop } while an answer is being written

/** The little formatting the assistant uses: paragraphs, lists and bold. */
function rich(text) {
  const out = [];
  let items = [], tag = '';
  const end = () => { if (items.length) out.push(`<${tag}>${items.map((x) => `<li>${x}</li>`).join('')}</${tag}>`); items = []; };
  for (const raw of text.split('\n')) {
    const line = esc(raw.trim()).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    const item = /^(?:([-*•])|\d+[.)])\s+(.*)/.exec(line);
    if (item) {
      const kind = item[1] ? 'ul' : 'ol';
      if (kind !== tag) end();
      tag = kind;
      items.push(item[2]);
    } else if (line) { end(); out.push(`<p>${line.replace(/^#+\s*(.*)/, '<b>$1</b>')}</p>`); }
  }
  end();
  return out.join('');
}

const host = (url) => new URL(url).hostname.replace(/^www\./, '');
const turn = ({ role, text, sources = [], cut }) => (role === 'user'
  ? `<div class="q"><span class="sr">You asked: </span>${esc(text)}</div>`
  : `<div class="a">${rich(text)}${cut ? '<p class="small muted">This answer was cut short.</p>' : ''}${sources.length
    ? `<p class="small muted">Sources: ${sources.slice(0, 6).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(host(s.url))}</a>`).join(', ')}</p>` : ''}</div>`);

function renderChat() {
  $('chat').innerHTML = state.chat.map(turn).join('')
    + (answering ? turn({ role: 'user', text: answering.question }) + (answering.answer.text ? turn({ role: 'assistant', ...answering.answer }) : '') : '');
  $('chat-new').hidden = !state.chat.length || Boolean(answering);
  $('ask-send').hidden = Boolean(answering);
  $('ask-stop').hidden = !answering;
  renderIdeas();
}

/** Questions to start with, to suit what's been saved. */
function renderIdeas() {
  const { cars, current } = state;
  const bought = cars.find(isBought), leased = cars.find((c) => !isBought(c));
  const ideas = state.chat.length || answering ? [] : [
    cars.length > 1 && 'Which of these would you choose, and why?',
    bought && leased && 'Is leasing or buying used better for us?',
    current && cars.length && 'What would we miss most from our car now?',
    cars.length && 'What if we drove 3,000 more miles a year?'.replace('miles', units()),
    bought && `What commonly goes wrong with the ${label(bought)}?`,
    leased && 'What should I check before signing a lease?',
  ].filter(Boolean);
  $('ideas').innerHTML = ideas.map((q) => `<button type="button">${esc(q)}</button>`).join('');
}

function fitQuestion() {
  const box = $('question');
  box.style.height = 'auto';
  box.style.height = `${Math.min(box.scrollHeight + 3, 160)}px`;
}
function setQuestion(text) {
  const box = $('question');
  box.value = text;
  fitQuestion();
  box.focus({ preventScroll: true });
  box.setSelectionRange(text.length, text.length);
}
const toLatest = () => { $('ask-scroll').scrollTop = $('ask-scroll').scrollHeight; };

/* The panel sits beside the page, or covers it on a phone, when what's behind can't be reached. */
const phone = matchMedia('(max-width: 600px)');
function layAsk() {
  const open = !$('ask').hidden;
  document.documentElement.classList.toggle('asking', open);
  $('go-ask').setAttribute('aria-expanded', open);
  $('main').inert = document.querySelector('.nav').inert = open && phone.matches;
}
function openAsk(text) {
  $('ask').hidden = false;
  layAsk();
  fitQuestion();
  toLatest();
  if (text) setQuestion(text); else $('question').focus({ preventScroll: true });
}
function closeAsk() {
  $('ask').hidden = true;
  layAsk();
  $('go-ask').focus({ preventScroll: true });
}
phone.addEventListener('change', layAsk);
$('go-ask').addEventListener('click', () => { if ($('ask').hidden) openAsk(); else closeAsk(); });
$('ask-close').addEventListener('click', closeAsk);
document.addEventListener('keydown', (e) => {
  const at = document.activeElement;
  if (e.key === 'Escape' && !e.isComposing && !$('ask').hidden && !$('car-dialog').open && (at === document.body || $('ask').contains(at))) closeAsk();
});

/** What's on screen, so "this car" can be understood. */
function onScreen() {
  const open = view === 'cars' ? state.cars.filter((c) => openCars.has(c.id)).map(label) : [];
  return `They are looking at the app's ${{ compare: 'Compare', cars: 'Cars', features: 'Features', settings: 'Settings' }[view]} screen${open.length ? `, with these open: ${list(open)}` : ''}.`;
}

async function ask(question) {
  question = question.trim().slice(0, QUESTION_MAX);
  if (!question || answering) return;
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), 240000);
  const mine = { question, answer: { text: '', sources: [], searching: false, stop: '' }, stopped: false };
  mine.stop = () => { mine.stopped = true; control.abort(); };
  answering = mine;
  $('question').value = '';
  fitQuestion();
  $('ask-says').textContent = 'Thinking…';
  renderChat();
  toLatest();
  let problem = '';
  try {
    const res = await fetch(`${reviewServer}/v1/car-chat`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: control.signal,
      body: JSON.stringify({ cars: `${onScreen()}\n\n${describeCars(state)}`, messages: recentChat([...state.chat, { role: 'user', text: question }]) }),
    });
    if (!res.ok) problem = res.status === 429 ? 'Today’s limit for questions has been reached. Try again tomorrow.'
      : res.status === 404 ? 'The server needs its latest code before it can answer questions.'
        : 'The assistant isn’t available just now. Try again in a little while.';
    else {
      for await (const event of readEvents(res.body)) {
        const before = mine.answer;
        mine.answer = addToAnswer(before, event);
        if (mine.answer === before) continue;
        const says = mine.answer.searching ? 'Searching the web…' : mine.answer.text ? 'Writing…' : 'Thinking…';
        if ($('ask-says').textContent !== says) $('ask-says').textContent = says;
        if (mine.answer.text !== before.text) {
          const following = $('ask-scroll').scrollTop + $('ask-scroll').clientHeight > $('ask-scroll').scrollHeight - 80;
          renderChat();
          if (following) toLatest();
        }
      }
      if (!mine.answer.text.trim()) problem = mine.answer.stop === 'refusal' ? 'The assistant can’t help with that question.' : 'No answer came back. Try again.';
    }
  } catch {
    if (!mine.stopped) problem = 'Couldn’t finish the answer. Check your connection and try again.';
  }
  clearTimeout(timer);
  answering = null;
  const { text, sources, stop } = mine.answer;
  if (text.trim()) {
    const cut = mine.stopped || stop !== 'end_turn';
    state.chat = [...state.chat, { role: 'user', text: question }, { role: 'assistant', text: text.trim(), sources, ...(cut && { cut }) }].slice(-40);
    save();
  } else if (!$('question').value) { $('question').value = question; fitQuestion(); } // so it can be sent again
  $('ask-says').textContent = problem || (text.trim() && !mine.stopped ? 'Answer ready.' : '');
  renderChat();
}

$('ask-form').addEventListener('submit', (e) => { e.preventDefault(); ask($('question').value); });
$('question').addEventListener('input', fitQuestion);
$('question').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask($('question').value); }
});
$('ask-stop').addEventListener('click', () => { answering?.stop(); $('question').focus({ preventScroll: true }); });
$('ideas').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) ask(b.textContent); });
$('chat-new').addEventListener('click', () => {
  toast('Chat cleared', { chat: state.chat });
  state.chat = [];
  $('ask-says').textContent = '';
  save();
  renderChat();
  $('question').focus({ preventScroll: true });
});
$('go-ask').hidden = !canLookUp;

/* ---------- start ---------- */

function start(data) {
  try { load(JSON.parse(localStorage.getItem(KEY))); } catch { /* nothing saved, or storage is blocked */ }
  if (data?.state) load(data.state);
  fillSettings();
  render();
  renderChat();
  show(data?.view || 'compare');
  if (data?.draft) openForm(data.editing === 'current' ? state.current : state.cars.find((c) => c.id === data.editing), data.draft);
}

// When hosted as a claude.ai artifact, keep unsaved typing across page updates. Does nothing elsewhere.
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ state, editing, view, draft: $('car-dialog').open ? readForm() : null }));
if (hot?.ready) hot.ready(start); else start(hot?.data);

if ('serviceWorker' in navigator && !window.claude) {
  // When a new version has been fetched, switch to it straight away, unless a car is being typed in.
  const hadVersion = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  const reload = () => { if (answering) setTimeout(reload, 1000); else location.reload(); }; // let an answer finish
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadVersion || reloading) return;
    reloading = true;
    if ($('car-dialog').open) $('car-dialog').addEventListener('close', () => setTimeout(reload), { once: true });
    else reload();
  });
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
