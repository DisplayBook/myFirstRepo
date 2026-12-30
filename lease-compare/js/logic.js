// Lease Compare: all the sums. No DOM here, so it can be tested with node.
//
// A car holds what stays the same whoever you lease from (value, insurance, fuel economy...) and a list of
// quotes, each with its own leasing company, length, payments and mileage terms. The sums work on an "offer":
// one car with one of its quotes, as a flat object (see offersOf).

export const LITRES_PER_GALLON = 4.54609;
export const KM_PER_MILE = 1.609344;

// The parts of the total, in the order they are drawn.
export const PARTS = [
  { id: 'rent', label: 'Monthly payments' },
  { id: 'upfront', label: 'Deposit and fees' },
  { id: 'excess', label: 'Excess mileage' },
  { id: 'keep', label: 'Insurance, tax, servicing' },
  { id: 'fuel', label: 'Fuel or charging' },
];

export const FUELS = { petrol: 'Petrol', diesel: 'Diesel', electric: 'Electric' };

export const DEFAULT_SETTINGS = { currency: 'GBP', unit: 'mi', distance: 8000, petrol: 1.35, diesel: 1.45, electric: 0.25 };

// The numbers on a car and on a quote. `min` is the lowest allowed value; `req` fields must be filled in.
export const CAR_NUMBERS = {
  value: { label: 'Car value', min: 1, req: true },
  insurance: { label: 'Insurance', min: 0 },
  tax: { label: 'Road tax', min: 0 },
  service: { label: 'Servicing and tyres', min: 0 },
  efficiency: { label: 'Fuel economy', min: 0.1 },
};
export const QUOTE_NUMBERS = {
  term: { label: 'Length of lease', min: 1, max: 120, req: true, whole: true },
  monthly: { label: 'Monthly payment', min: 0, req: true },
  deposit: { label: 'Deposit or initial payment', min: 0 },
  refund: { label: 'Deposit you get back', min: 0 },
  fees: { label: 'Arrangement fees', min: 0 },
  endFees: { label: 'End-of-lease charges', min: 0 },
  allowance: { label: 'Yearly mileage allowance', min: 0 },
  excessRate: { label: 'Excess charge', min: 0 },
};

// Makes offered as you type. Also used to split the single name that cars had before make and model.
export const MAKES = ['Abarth', 'Alfa Romeo', 'Alpine', 'Aston Martin', 'Audi', 'Bentley', 'BMW', 'BYD', 'Chery', 'Citroen', 'Citroën', 'Cupra', 'Dacia', 'DS', 'Fiat', 'Ford', 'Genesis', 'GWM', 'Honda', 'Hyundai', 'Ineos', 'Jaecoo', 'Jaguar', 'Jeep', 'Kia', 'Land Rover', 'Leapmotor', 'Lexus', 'Lotus', 'Maserati', 'Mazda', 'Mercedes-Benz', 'Mercedes', 'MG', 'Mini', 'Mitsubishi', 'Nissan', 'Omoda', 'Peugeot', 'Polestar', 'Porsche', 'Renault', 'Seat', 'Skoda', 'Smart', 'Subaru', 'Suzuki', 'Tesla', 'Toyota', 'Vauxhall', 'Volkswagen', 'Volvo', 'VW', 'Xpeng'];

const pickKeys = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
const QUOTE_KEYS = ['lender', 'firstIncluded', ...Object.keys(QUOTE_NUMBERS)];
const CAR_KEYS = ['id', 'make', 'model', 'name', 'fuel', 'example', ...Object.keys(CAR_NUMBERS)];

/**
 * Bring cars saved by earlier versions up to date. The first version had a single name; the next had make and
 * model but one quote per car, so a car with several quotes was entered several times. Those are joined into
 * one car, but only where everything about the car itself matches, so nothing typed in is lost.
 */
export function upgradeCars(saved) {
  const out = [];
  for (const old of saved) {
    if (Array.isArray(old.quotes) && old.quotes.length) { out.push(old); continue; }
    const c = { ...old };
    if (c.model === undefined) {
      const name = String(c.name || '');
      c.make = MAKES.find((m) => name.toLowerCase().startsWith(`${m.toLowerCase()} `)) || '';
      c.model = /^Car \d+$/.test(name) ? '' : name.slice(c.make.length).trim();
    }
    const car = { ...pickKeys(c, CAR_KEYS), pick: '', quotes: [{ lender: '', ...pickKeys(c, QUOTE_KEYS), id: `${c.id}q` }] };
    const same = (o) => o.make && o.model && CAR_KEYS.every((k) => k === 'id'
      || String(o[k] ?? '').toLowerCase() === String(car[k] ?? '').toLowerCase());
    const twin = out.find(same);
    if (twin) twin.quotes.push(...car.quotes); else out.push(car);
  }
  return out;
}

/** What to call a car. Two with the same name are numbered. */
export function carLabel(car, cars) {
  const same = cars.filter((c) => c.name.toLowerCase() === car.name.toLowerCase());
  return same.length > 1 ? `${car.name} (${same.findIndex((c) => c.id === car.id) + 1})` : car.name;
}

/** A car's quotes as offers the sums can use. `id` is the car's, `quoteId` the quote's. */
export const offersOf = (car) => car.quotes.map(({ id, ...quote }) => {
  const { quotes, pick, ...rest } = car;
  return { ...rest, ...quote, quoteId: id };
});

/** All of a car's offers with their costs, cheapest per month first. (That is also best value, as the car is the same.) */
export const costOffers = (car, settings) => rankCars(offersOf(car), settings, 'cost');

/** The offer a car is compared on: the one picked, or else the cheapest. */
export function chosenOffer(car, settings) {
  const all = costOffers(car, settings);
  return all.find((o) => o.car.quoteId === car.pick) || all[0];
}

export const MAX_COMPARE = 3;

/** The cars being compared: the two or three ticked, or every car when fewer than two are ticked. */
export function comparedCars(cars, ticked) {
  const some = cars.filter((c) => ticked.includes(c.id)).slice(0, MAX_COMPARE);
  return some.length > 1 ? some : cars;
}

/* ---------- reviews ---------- */

export const REVIEW_SITES = [
  { site: 'What Car?', host: 'whatcar.com' }, { site: 'Auto Express', host: 'autoexpress.co.uk' }, { site: 'Parkers', host: 'parkers.co.uk' },
];
const REVIEW_DAYS = 60;

/** One entry per make and model, so two quotes for the same car share it. '' when either is missing. */
export const reviewKey = (car) => (car.make && car.model && !car.example ? `${car.make}|${car.model}`.toLowerCase() : '');

/** Web searches limited to each site, for when reviews can't be pulled in. */
export const reviewLinks = (car) => REVIEW_SITES.map(({ site, host }) => ({
  site, url: `https://www.google.com/search?q=${encodeURIComponent(`${car.make} ${car.model} review site:${host}`)}`,
}));

/** Check an answer from the server (or storage) before showing it. Null if it isn't usable or is out of date. */
export function readReviews(data, now = Date.now()) {
  if (!data || !Array.isArray(data.reviews) || !/^\d{4}-\d\d-\d\d$/.test(data.checked)) return null;
  if (now - Date.parse(data.checked) > REVIEW_DAYS * 86400000) return null;
  const strings = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  const reviews = data.reviews.filter((r) => {
    const known = REVIEW_SITES.find((s) => s.site === r?.site);
    try {
      const u = new URL(r.url);
      return known && u.protocol === 'https:' && (u.hostname === known.host || u.hostname.endsWith(`.${known.host}`));
    } catch { return false; }
  }).map((r) => ({
    site: r.site, url: r.url, covers: String(r.covers || ''), rating: /^[\d.]+\/(5|10)$/.test(r.rating) ? r.rating : '',
    summary: String(r.summary || ''), good: strings(r.good), bad: strings(r.bad),
  }));
  return { reviews, checked: data.checked };
}

const n = (v) => (Number.isFinite(v) ? v : 0);

const tidy = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function parseNumbers(raw, fields) {
  const values = {}, errors = {};
  for (const [key, f] of Object.entries(fields)) {
    const typed = String(raw[key] ?? '').trim();
    if (typed === '') {
      values[key] = null;
      if (f.req) errors[key] = `Enter the ${f.label.toLowerCase()}`;
      continue;
    }
    const v = Number(typed);
    values[key] = v;
    if (!Number.isFinite(v)) errors[key] = 'Enter a number';
    else if (v < f.min) errors[key] = f.min === 0 ? 'This can’t be negative' : `Enter ${f.min} or more`;
    else if (f.max && v > f.max) errors[key] = `Enter ${f.max} or less`;
    else if (f.whole && !Number.isInteger(v)) errors[key] = 'Enter a whole number';
  }
  return { values, errors };
}

/**
 * Turn raw form strings into a car with quotes. Blank optional numbers stay null, so "not known" differs from 0.
 * `errors` is for the car's own fields; `quoteErrors` has one object per quote.
 */
export function parseCar(raw) {
  const own = parseNumbers(raw, CAR_NUMBERS);
  const make = tidy(raw.make), model = tidy(raw.model);
  const quoteErrors = [];
  const quotes = (raw.quotes || []).map((q) => {
    const { values, errors } = parseNumbers(q, QUOTE_NUMBERS);
    if (!errors.refund && n(values.refund) > n(values.deposit)) errors.refund = 'This can’t be more than the deposit';
    quoteErrors.push(errors);
    return { id: q.id, lender: tidy(q.lender), firstIncluded: q.firstIncluded === true || q.firstIncluded === 'yes', ...values };
  });
  return {
    car: { make, model, name: [make, model].filter(Boolean).join(' '), fuel: FUELS[raw.fuel] ? raw.fuel : 'petrol', ...own.values, quotes },
    errors: own.errors, quoteErrors,
    ok: quotes.length > 0 && [own.errors, ...quoteErrors].every((e) => !Object.keys(e).length),
  };
}

/** Cost of fuel or electricity per mile (or km). Null when fuel economy isn't known. */
export function fuelPerDistance(car, s) {
  const e = car.efficiency;
  if (!(e > 0)) return null;
  const price = n(s[car.fuel]);
  if (s.unit === 'km') return (e / 100) * price; // litres or kWh per 100 km
  return car.fuel === 'electric' ? price / e : (LITRES_PER_GALLON / e) * price; // miles per kWh, or UK mpg
}

/** Everything one offer costs over its whole lease. */
export function costCar(car, s) {
  const years = car.term / 12;
  const distance = n(s.distance) * years;
  const payments = car.firstIncluded ? Math.max(0, car.term - 1) : car.term;
  const over = car.allowance == null ? 0 : Math.max(0, n(s.distance) - car.allowance) * years;
  const perDistance = fuelPerDistance(car, s);
  const parts = {
    rent: n(car.monthly) * payments,
    upfront: n(car.deposit) - n(car.refund) + n(car.fees) + n(car.endFees),
    excess: over * n(car.excessRate),
    keep: (n(car.insurance) + n(car.tax) + n(car.service)) * years,
    fuel: n(perDistance) * distance,
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return {
    parts, total, payments, over, distance,
    perMonth: total / car.term,
    perYear: total / years,
    perDistance: distance > 0 ? total / distance : null,
    // Yearly cost as a share of what the car is worth: the value-for-money score. Lower is better.
    share: car.value > 0 ? total / years / car.value : Infinity,
  };
}

/* ---------- is it a good deal? ---------- */

// The lease on its own (payments, deposit and fees, not running costs), averaged per month, as a share of the
// car's list price. These are common rules of thumb, not an official standard: about 1% a month is the usual
// mark of a strong deal, and 1.5% the point where a lease starts to look expensive.
export const DEALS = [
  { id: 'great', label: 'Great deal', max: 0.01 },
  { id: 'good', label: 'Good deal', max: 0.0125 },
  { id: 'fair', label: 'Fair deal', max: 0.015 },
  { id: 'poor', label: 'Poor deal', max: Infinity },
];

// Average share of its price a new car has lost after 0, 1, 2... years (webuyanycar.com, December 2026).
const LOST = [0, 0.19, 0.31, 0.42, 0.51, 0.60];

/** What an average car of this value loses over the lease, or null beyond the years we have figures for. */
export function typicalLoss(value, months) {
  const years = months / 12, i = Math.floor(years);
  if (years > LOST.length - 1) return null;
  const from = LOST[i], to = LOST[i + 1] ?? from;
  return value * (from + (to - from) * (years - i));
}

/** Judge the lease against the car's value. */
export function dealFor(car, cost) {
  const lease = cost.parts.rent + cost.parts.upfront;
  const monthly = lease / car.term / car.value;
  // Judge the figure as shown (two decimals of a percent), so 1.25% on screen is never "over 1.25%".
  const shown = Math.round(monthly * 1e4) / 1e4;
  return { ...DEALS.find((d) => shown <= d.max), lease, monthly, share: lease / car.value, loss: typicalLoss(car.value, car.term) };
}

export const RANKS = { value: 'share', cost: 'perMonth' };

/** Offers with their costs, best first. Ties keep the order they were added. */
export function rankCars(cars, settings, by = 'value') {
  const key = RANKS[by] || 'share';
  return cars.map((car) => ({ car, cost: costCar(car, settings) })).sort((a, b) => a.cost[key] - b.cost[key]);
}

// Costs that make a comparison unfair when one car has them and another doesn't.
const CHECKS = [
  ['insurance', 'insurance'], ['tax', 'road tax'], ['service', 'servicing and tyres'], ['efficiency', 'fuel economy'],
];

/** What's blank for some cars or quotes but filled in for others, or needed for the excess mileage sum. */
export function gaps(cars, settings) {
  const out = [];
  const anyAllowance = cars.some((c) => c.quotes.some((q) => q.allowance != null));
  for (const car of cars) {
    const missing = CHECKS.filter(([k]) => car[k] == null && cars.some((c) => c[k] != null)).map(([, l]) => l);
    if (missing.length) out.push({ car, missing });
    for (const quote of car.quotes) {
      if (quote.allowance == null && anyAllowance) out.push({ car, quote, missing: ['mileage allowance'] });
      else if (quote.allowance != null && n(settings.distance) > quote.allowance && quote.excessRate == null) out.push({ car, quote, missing: ['excess mileage charge'] });
    }
  }
  return out;
}

const sig = (v, d) => (v == null ? null : Number(v.toPrecision(d)));

/** Switch between miles and km, converting what has been typed. Works both ways. */
export function convertUnits(cars, settings, unit) {
  if (unit === settings.unit) return { cars, settings };
  const k = unit === 'km' ? KM_PER_MILE : 1 / KM_PER_MILE;
  const d = unit === 'km' ? 6 : 4; // extra digits one way, so miles come back exactly as typed
  const dist = (v) => (v == null ? null : Math.round(v * k));
  const mpg = 100 * LITRES_PER_GALLON / KM_PER_MILE;
  return {
    settings: { ...settings, unit, distance: dist(settings.distance) },
    cars: cars.map((c) => ({
      ...c,
      quotes: c.quotes.map((q) => ({ ...q, allowance: dist(q.allowance), excessRate: q.excessRate == null ? null : sig(q.excessRate / k, d) })),
      efficiency: c.efficiency == null ? null : sig((c.fuel === 'electric' ? 100 / KM_PER_MILE : mpg) / c.efficiency, d),
    })),
  };
}

const quote = (id, lender, term, monthly, deposit, allowance, excessRate, fees = null) => ({
  id, lender, term, monthly, deposit, firstIncluded: true, refund: null, fees, endFees: null, allowance, excessRate,
});
const example = { example: true, make: '', pick: '', tax: 195 };
export const EXAMPLES = [
  {
    ...example, id: 'ex1', model: 'Electric hatchback', name: 'Electric hatchback', fuel: 'electric', value: 32000, insurance: 780, service: 180, efficiency: 3.8,
    quotes: [
      quote('ex1a', 'Example Leasing', 24, 335, 3015, 8000, 0.09), quote('ex1b', 'Example Leasing', 36, 289, 2601, 8000, 0.09),
      quote('ex1c', 'Sample Car Finance', 36, 319, 957, 8000, 0.1), quote('ex1d', 'Sample Car Finance', 48, 345, 1035, 8000, 0.1),
    ],
  },
  {
    ...example, id: 'ex2', model: 'Petrol city car', name: 'Petrol city car', fuel: 'petrol', value: 18500, insurance: 560, service: 260, efficiency: 52,
    quotes: [quote('ex2a', 'Sample Car Finance', 48, 209, 1254, 8000, 0.07, 250), quote('ex2b', 'Example Leasing', 36, 229, 1374, 8000, 0.08)],
  },
  {
    ...example, id: 'ex3', model: 'Diesel estate', name: 'Diesel estate', fuel: 'diesel', value: 41000, insurance: 840, service: 380, efficiency: 55,
    quotes: [quote('ex3a', 'Example Leasing', 36, 445, 4005, 6000, 0.12)],
  },
];
