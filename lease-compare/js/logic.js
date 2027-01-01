// Lease Compare: all the sums. No DOM here, so it can be tested with node.
//
// A car holds what stays the same whoever you lease from (value, insurance, fuel economy...) and a list of
// quotes, each with its own leasing company, length, payments and mileage terms. The sums work on an "offer":
// one car with one of its quotes, as a flat object (see offersOf).
//
// `kind` says how you'd get the car: a lease on a new car ('lease', or missing on cars saved before there were
// kinds), a lease on a used one ('lease-used'), or buying a used one ('used'). A car you'd buy has a price instead
// of quotes, and its offers are "sell it after 2, 3 or 4 years".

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

export const DEFAULT_SETTINGS = { currency: 'GBP', unit: 'mi', distance: 8000, petrol: 1.35, diesel: 1.45, electric: 0.25, sellGap: 10 };

// The numbers on a car and on a quote. `min` is the lowest allowed value; `req` fields must be filled in.
export const CAR_NUMBERS = {
  value: { label: 'Car value', min: 1, req: true },
  insurance: { label: 'Insurance', min: 0 },
  tax: { label: 'Road tax', min: 0 },
  service: { label: 'Servicing and tyres', min: 0 },
  efficiency: { label: 'Fuel economy', min: 0.1 },
};
const RUNNING = (({ value, ...rest }) => rest)(CAR_NUMBERS);
export const USED_NUMBERS = {
  year: { label: 'Year first registered', min: 1980, max: new Date().getFullYear(), req: true, whole: true },
  miles: { label: 'Mileage now', min: 0 },
  price: { label: 'Price', min: 1, req: true },
  newPrice: { label: 'Price when new', min: 1 },
  market: { label: 'Typical price now', min: 1 },
  ...RUNNING,
  repairs: { label: 'Repairs and MOT', min: 0 },
  buyFees: { label: 'Buying fees and warranty', min: 0 },
  interest: { label: 'Loan interest', min: 0 },
};
export const USED_LEASE_NUMBERS = {
  year: USED_NUMBERS.year, miles: USED_NUMBERS.miles, ...CAR_NUMBERS, value: { ...CAR_NUMBERS.value, label: 'Value now' }, newPrice: USED_NUMBERS.newPrice,
};
export const CURRENT_NUMBERS = { year: { ...USED_NUMBERS.year, req: false } };

// Size and equipment, for comparing with the car you have now.
export const SPECS = {
  length: { label: 'Length', unit: 'mm', min: 1000, max: 8000, more: 'longer', less: 'shorter' },
  width: { label: 'Width without mirrors', unit: 'mm', min: 1000, max: 3000, more: 'wider', less: 'narrower' },
  height: { label: 'Height', unit: 'mm', min: 1000, max: 3500, more: 'taller', less: 'lower' },
  boot: { label: 'Boot space', unit: 'litres', min: 1, max: 5000, more: 'more boot space', less: 'less boot space' },
  seats: { label: 'Seats', unit: '', min: 1, max: 9 },
  power: { label: 'Power', unit: 'bhp', min: 1, max: 3000 },
  accel: { label: '0 to 62 mph', unit: 'seconds', min: 1, max: 60 },
  ncap: { label: 'Euro NCAP safety stars', unit: '', min: 0, max: 5 },
};
export const FEATURES = {
  heatedSeats: 'Heated front seats', heatedRear: 'Heated rear seats', heatedWheel: 'Heated steering wheel', cooledSeats: 'Cooled seats',
  electricSeats: 'Electric seats', leather: 'Leather or similar seats', dualClimate: 'Dual-zone climate control', heatedScreen: 'Heated windscreen',
  keyless: 'Keyless entry', powerBoot: 'Electric tailgate', glassRoof: 'Glass or panoramic roof', phone: 'Apple CarPlay and Android Auto',
  parkingSensors: 'Parking sensors', camera: 'Reversing camera', adaptiveCruise: 'Adaptive cruise control', blindSpot: 'Blind-spot warning',
};
export const HAS = { yes: 'Yes', some: 'Some versions', no: 'No' };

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
    if (old.kind === 'used' || (Array.isArray(old.quotes) && old.quotes.length)) { out.push(old); continue; }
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

/* ---------- how you'd get the car ---------- */

export const TYPES = {
  lease: { label: 'Lease new', doing: 'Leasing new', car: 'Leasing the new', about: 'Pay monthly for a brand new car, then hand it back.' },
  'lease-used': { label: 'Lease used', doing: 'Leasing used', car: 'Leasing the used', about: 'Pay monthly for a used car, then hand it back.' },
  used: { label: 'Buy used', doing: 'Buying used', car: 'Buying the used', about: 'Pay the price, own the car, and sell it later.' },
};
export const typeOf = (car) => (TYPES[car.kind] ? car.kind : 'lease');

/** Carry what's been typed over to another type, so a car entered as the wrong one can be put right. */
export function changeType(raw, kind) {
  const from = typeOf(raw);
  const out = { ...raw, kind };
  if (from === kind) return out;
  const now = from === 'used' ? raw.market || raw.price : from === 'lease-used' ? raw.value : '';
  const fresh = from === 'lease' ? raw.value : raw.newPrice;
  if (kind === 'lease') out.value = fresh || '';
  else Object.assign(out, { newPrice: fresh || '' }, kind === 'used' ? { market: now || '' } : { value: now || '' });
  return out;
}

/* ---------- used cars and depreciation ---------- */

export const isBought = (car) => car.kind === 'used';
export const KEEP_YEARS = [2, 3, 4];

/** Age in years. Only the year is known, so assume the middle of it. */
export function ageOf(car, now = new Date()) {
  return Math.max(0, now.getFullYear() + now.getMonth() / 12 - (car.year + 0.5));
}

/** Share of its new price an average car still has at this age. */
export function valueLeft(age) {
  const last = LOST.length - 1;
  if (age >= last) return (1 - LOST[last]) * 0.9 ** (age - last); // assumed: older cars lose a tenth of their value a year
  const i = Math.floor(age);
  return 1 - (LOST[i] + (LOST[i + 1] - LOST[i]) * (age - i));
}

/** What a used car is worth now: the typical price if known, or else what's being asked for it. */
export const worthNow = (car) => car.market ?? car.price;

/** What you'd get for it after some years: today's worth, carried along the average curve, less the gap between dealer and selling prices. */
export function saleValue(car, years, settings) {
  const age = ageOf(car);
  return worthNow(car) * (valueLeft(age + years) / valueLeft(age)) * (1 - n(settings.sellGap) / 100);
}

// How far the price is from the typical price. Our own bands: prices for the same car usually vary by a few percent.
export const PRICES = [
  { id: 'great', label: 'Good price', max: -0.05 }, { id: 'fair', label: 'Fair price', max: 0.05 }, { id: 'poor', label: 'High price', max: Infinity },
];

/** How a used car's price compares with new and with others like it. Parts that aren't known are null. */
export function priceCheck(car) {
  const gap = car.market == null ? null : car.price - car.market;
  const average = car.newPrice == null ? null : car.newPrice * valueLeft(ageOf(car));
  return {
    label: null, ...(gap == null ? {} : PRICES.find((x) => Math.round((gap / car.market) * 1000) / 1000 <= x.max)),
    gap, average, lost: car.newPrice == null ? null : 1 - worthNow(car) / car.newPrice,
  };
}

/** A car's quotes as offers the sums can use. `id` is the car's, `quoteId` the quote's. */
export const offersOf = (car) => (isBought(car) ? KEEP_YEARS.map((y) => ({ ...car, term: y * 12, quoteId: `y${y}`, value: worthNow(car) })) : car.quotes.map(({ id, ...quote }) => {
  const { quotes, pick, ...rest } = car;
  return { ...rest, ...quote, quoteId: id };
}));

/** All of a car's offers with their costs, cheapest per month first. (That is also best value, as the car is the same.) */
export const costOffers = (car, settings) => rankCars(offersOf(car), settings, 'cost');

/** The offer a car is compared on: the one picked, or else the cheapest quote, or 3 years for a used car. */
export function chosenOffer(car, settings) {
  const all = costOffers(car, settings);
  return all.find((o) => o.car.quoteId === (car.pick || (isBought(car) ? 'y3' : ''))) || all[0];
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
export const reviewKey = (car) => (car.make && car.model && !car.example ? `${car.make}|${car.model}${typeOf(car) !== 'lease' ? `|${car.year}` : ''}`.toLowerCase() : '');

/** Web searches limited to each site, for when reviews can't be pulled in. */
export const reviewLinks = (car) => REVIEW_SITES.map(({ site, host }) => ({
  site, url: `https://www.google.com/search?q=${encodeURIComponent(`${car.make} ${car.model} ${typeOf(car) !== 'lease' ? `${car.year} used ` : ''}review site:${host}`)}`,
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

/** Check looked-up details before using them. Null if there's nothing usable. */
export function readDetails(data) {
  if (!data || typeof data !== 'object') return null;
  const within = (v, f) => (Number.isFinite(v) && v >= f.min && v <= (f.max ?? Infinity) && v > 0 ? v : null);
  const money = { min: 100, max: 2e6 };
  const [low, high] = [within(data.usedLow, money), within(data.usedHigh, money)];
  const out = { newPrice: within(data.newPrice, money), low: null, high: null, market: null, specs: {}, features: {}, comfort: tidy(data.comfort).slice(0, 300), sources: [] };
  if (low && high && low <= high) Object.assign(out, { low, high, market: Math.round((low + high) / 200) * 100 });
  for (const [k, f] of Object.entries(SPECS)) { const v = within(data.specs?.[k], f); if (v) out.specs[k] = v; }
  for (const k of Object.keys(FEATURES)) if (HAS[data.features?.[k]]) out.features[k] = data.features[k];
  out.sources = (Array.isArray(data.sources) ? data.sources : []).filter((u) => {
    try { return new URL(u).protocol === 'https:'; } catch { return false; }
  });
  return out.newPrice || out.market || out.comfort || Object.keys({ ...out.specs, ...out.features }).length ? out : null;
}

/** Which car a look-up is for. '' when there isn't enough to look up. */
export const detailsKey = (car) => (car.make && car.model && !car.example ? [car.make, car.model, car.trim || '', car.year || ''].join('|').toLowerCase() : '');

/** Add looked-up size, features and comfort to a car, never replacing what's there. */
export const addDetails = (car, found) => ({
  ...car, specs: { ...found.specs, ...car.specs }, features: { ...found.features, ...car.features }, comfort: car.comfort || found.comfort || '',
});

/** Look-ups a car could still use: ones not yet done for this make, model, version and year that have blanks to fill. */
export function missingDetails(car) {
  const key = detailsKey(car);
  const done = car.looked?.key === key ? car.looked.done : [];
  const blank = (all, have) => Object.keys(all).some((k) => have?.[k] == null);
  return !key ? [] : [
    blank(SPECS, car.specs) && 'car-details', blank(FEATURES, car.features) && 'car-features',
  ].filter((job) => job && !done.includes(job));
}

/** Moving from a car with `a` to one with `b` (each 'yes', 'some', 'no' or unknown): 'gain', 'maybe-gain', 'lose', 'maybe-lose' or ''. */
export function featureChange(a, b) {
  if (a === 'no') return { yes: 'gain', some: 'maybe-gain' }[b] || '';
  if (a === 'yes') return { no: 'lose', some: 'maybe-lose' }[b] || '';
  return '';
}

/** What you'd gain, lose and notice in size, moving from one car to another. Only counts what's known for both. */
export function compareFeatures(from, to) {
  const gains = [], losses = [], sizes = [];
  for (const [k, label] of Object.entries(FEATURES)) {
    const change = featureChange(from.features?.[k], to.features?.[k]);
    if (change) (change.endsWith('gain') ? gains : losses).push({ label, some: change.startsWith('maybe') });
  }
  for (const k of ['length', 'width', 'height', 'boot']) {
    const a = from.specs?.[k], b = to.specs?.[k];
    if (a != null && b != null && a !== b) sizes.push({ key: k, diff: b - a });
  }
  return { gains, losses, sizes };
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

const nameOf = (raw) => ({ make: tidy(raw.make), model: tidy(raw.model), trim: tidy(raw.trim) });

/** Size, equipment and comfort notes, which any kind of car can have. */
function parseAbout(raw) {
  const { values, errors } = parseNumbers(raw, SPECS);
  const known = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));
  return {
    about: { specs: known(values), features: known(Object.fromEntries(Object.keys(FEATURES).map((k) => [k, HAS[raw[k]] ? raw[k] : '']))), comfort: tidy(raw.comfort).slice(0, 300) },
    errors,
  };
}

/** Turn raw form strings into a used car, or into the car you have now (which has no costs). */
export function parseOwned(raw) {
  const used = raw.kind === 'used';
  const own = parseNumbers(raw, used ? USED_NUMBERS : CURRENT_NUMBERS);
  const about = parseAbout(raw);
  const names = nameOf(raw);
  const errors = { ...own.errors, ...about.errors };
  return {
    car: {
      kind: used ? 'used' : 'current', ...names, name: [own.values.year, names.make, names.model].filter(Boolean).join(' '),
      ...(used && { fuel: FUELS[raw.fuel] ? raw.fuel : 'petrol', quotes: [] }), ...own.values, ...about.about,
    },
    errors, quoteErrors: [], ok: !Object.keys(errors).length,
  };
}

/**
 * Turn raw form strings into a car with quotes. Blank optional numbers stay null, so "not known" differs from 0.
 * `errors` is for the car's own fields; `quoteErrors` has one object per quote.
 */
export function parseCar(raw) {
  if (raw.kind === 'used' || raw.kind === 'current') return parseOwned(raw);
  const usedLease = raw.kind === 'lease-used';
  const own = parseNumbers(raw, usedLease ? USED_LEASE_NUMBERS : CAR_NUMBERS);
  const about = parseAbout(raw);
  Object.assign(own.errors, about.errors);
  const { make, model, trim } = nameOf(raw);
  const quoteErrors = [];
  const quotes = (raw.quotes || []).map((q) => {
    const { values, errors } = parseNumbers(q, QUOTE_NUMBERS);
    if (!errors.refund && n(values.refund) > n(values.deposit)) errors.refund = 'This can’t be more than the deposit';
    quoteErrors.push(errors);
    return { id: q.id, lender: tidy(q.lender), firstIncluded: q.firstIncluded === true || q.firstIncluded === 'yes', ...values };
  });
  return {
    car: { kind: usedLease ? 'lease-used' : 'lease', make, model, trim, name: [usedLease && own.values.year, make, model].filter(Boolean).join(' '), fuel: FUELS[raw.fuel] ? raw.fuel : 'petrol', ...own.values, ...about.about, quotes },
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

/** Everything one offer costs over the whole time you have the car. `sale` is what you'd sell a used car for. */
export function costCar(car, s) {
  const years = car.term / 12;
  const distance = n(s.distance) * years;
  const payments = car.firstIncluded ? Math.max(0, car.term - 1) : car.term;
  const over = car.allowance == null ? 0 : Math.max(0, n(s.distance) - car.allowance) * years;
  const perDistance = fuelPerDistance(car, s);
  const sale = isBought(car) ? saleValue(car, years, s) : null;
  const parts = sale == null ? {
    rent: n(car.monthly) * payments,
    upfront: n(car.deposit) - n(car.refund) + n(car.fees) + n(car.endFees),
    excess: over * n(car.excessRate),
    keep: (n(car.insurance) + n(car.tax) + n(car.service)) * years,
    fuel: n(perDistance) * distance,
  } : {
    rent: car.price - sale, // loss in value
    upfront: n(car.buyFees) + n(car.interest),
    excess: 0,
    keep: (n(car.insurance) + n(car.tax) + n(car.service) + n(car.repairs)) * years,
    fuel: n(perDistance) * distance,
  };
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return {
    parts, total, sale, payments, over, distance,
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

// Average share of its price a new car has lost after 0, 1, 2... years. Years 1 to 5: webuyanycar.com, December 2026.
// Year 10: about 80%, from Motorpoint and Motorway. Years 6 to 9 are a straight line between the two.
const LOST = [0, 0.19, 0.31, 0.42, 0.51, 0.60, 0.64, 0.68, 0.72, 0.76, 0.80];

/** What an average new car of this value loses over the lease, or null beyond 5 years. */
export function typicalLoss(value, months) {
  return months > 60 ? null : value * (1 - valueLeft(months / 12));
}

// There is no common rule for leases on used cars, which lose value more slowly. These are our own bands: the lease
// as a multiple of what the car is likely to lose. They match the ones above for a typical 3-year lease on a new car.
const USED_DEALS = [0.85, 1.07, 1.3, Infinity];

/** Judge the lease: against the list price for a new car, or the likely loss in value for a used one. */
export function dealFor(car, cost) {
  const lease = cost.parts.rent + cost.parts.upfront;
  const monthly = lease / car.term / car.value;
  if (typeOf(car) === 'lease-used') {
    const age = ageOf(car);
    const loss = car.value * (1 - valueLeft(age + car.term / 12) / valueLeft(age));
    return { ...DEALS[USED_DEALS.findIndex((max) => lease / loss <= max)], lease, monthly, share: lease / car.value, loss };
  }
  // Judge the figure as shown (two decimals of a percent), so 1.25% on screen is never "over 1.25%".
  const shown = Math.round(monthly * 1e4) / 1e4;
  return { ...DEALS.find((d) => shown <= d.max), lease, monthly, share: lease / car.value, loss: typicalLoss(car.value, car.term) };
}

/**
 * Why an offer got its verdict: `amount` is what was judged (a lease's average per month, or a used car's price) and
 * each band has the most it could be to count, in the same money. Null when there's nothing to judge a price against.
 */
export function explainDeal(car, cost) {
  const bands = (list, limit) => list.map(({ id, label }, i) => ({ id, label, max: i < list.length - 1 ? limit(i) : Infinity }));
  if (isBought(car)) {
    const { id, gap } = priceCheck(car);
    // The small extra matches the rounding in priceCheck and dealFor.
    return gap == null ? null : { id, amount: car.price, bands: bands(PRICES, (i) => car.market * (1 + PRICES[i].max + 0.0005)) };
  }
  const d = dealFor(car, cost);
  return {
    id: d.id, amount: d.lease / car.term,
    bands: bands(DEALS, (i) => (typeOf(car) === 'lease-used' ? (USED_DEALS[i] * d.loss) / car.term : car.value * (DEALS[i].max + 0.00005))),
  };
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
      ...(c.miles != null && { miles: dist(c.miles) }),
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
    ...example, id: 'ex3', kind: 'lease-used', year: new Date().getFullYear() - 2, miles: 18000, model: 'Diesel estate', name: `${new Date().getFullYear() - 2} Diesel estate`, fuel: 'diesel', value: 26500, newPrice: 41000, insurance: 840, service: 380, efficiency: 55,
    quotes: [quote('ex3a', 'Example Leasing', 36, 315, 945, 6000, 0.12), quote('ex3b', 'Sample Car Finance', 24, 339, 1017, 8000, 0.12)],
  },
  {
    example: true, kind: 'used', id: 'ex4', make: '', model: 'Family SUV', trim: '', name: `${new Date().getFullYear() - 3} Family SUV`, pick: '', quotes: [],
    year: new Date().getFullYear() - 3, miles: 27000, price: 18900, newPrice: 33500, market: 19600, fuel: 'petrol', efficiency: 42,
    insurance: 640, tax: 195, service: 420, repairs: 250, buyFees: null, interest: null,
    specs: { length: 4500, width: 1865, height: 1650, boot: 540, seats: 5, power: 150, accel: 9.4, ncap: 5 },
    features: { heatedSeats: 'yes', heatedWheel: 'yes', dualClimate: 'yes', keyless: 'yes', powerBoot: 'some', phone: 'yes', parkingSensors: 'yes', camera: 'yes', adaptiveCruise: 'yes', glassRoof: 'no', heatedScreen: 'no' },
    comfort: 'Soft ride and supportive seats, with some wind noise on the motorway.',
  },
];
export const EXAMPLE_CURRENT = {
  example: true, kind: 'current', make: '', model: 'Family hatchback', trim: '', name: `${new Date().getFullYear() - 8} Family hatchback`, year: new Date().getFullYear() - 8,
  specs: { length: 4260, width: 1790, height: 1450, boot: 380, seats: 5, power: 115, accel: 10.2, ncap: 5 },
  features: { heatedSeats: 'no', heatedWheel: 'no', dualClimate: 'yes', keyless: 'no', powerBoot: 'no', phone: 'yes', parkingSensors: 'yes', camera: 'no', adaptiveCruise: 'no', glassRoof: 'no', heatedScreen: 'yes' },
  comfort: 'Comfortable, but a little firm on rough roads.',
};

/* ---------- asking about the cars ---------- */

export const QUESTION_MAX = 1000;
const CHAT_KEEP = 11; // messages sent with a question, counting the question. Odd, so it starts with a question.

/** Everything the assistant needs to know about the saved cars, as text. */
export function describeCars({ cars, current, settings: s, compare, reviews }) {
  const cur = (v) => `${s.currency} ${Math.round(v)}`;
  const unit = s.unit === 'km' ? 'km' : 'miles';
  const equipment = (c) => [
    `Size and performance: ${Object.entries(SPECS).filter(([k]) => c.specs?.[k] != null).map(([k, f]) => `${f.label} ${c.specs[k]}${f.unit ? ` ${f.unit}` : ''}`).join('; ') || 'not entered'}`,
    `Features: ${Object.entries(FEATURES).filter(([k]) => c.features?.[k]).map(([k, name]) => `${name}: ${HAS[c.features[k]]}`).join('; ') || 'not entered'}`,
    c.comfort && `Comfort: ${c.comfort}`,
  ];
  const figures = (c, fields, skip = []) => Object.entries(fields).filter(([k]) => !skip.includes(k))
    .map(([k, f]) => `${f.label}: ${c[k] ?? 'not entered'}`).join('; ');
  const used = comparedCars(cars, compare);
  const blocks = cars.map((c) => {
    const kind = typeOf(c), chosen = chosenOffer(c, s).car.quoteId;
    const fields = kind === 'used' ? USED_NUMBERS : kind === 'lease-used' ? USED_LEASE_NUMBERS : CAR_NUMBERS;
    const found = readReviews(reviews?.[reviewKey(c)])?.reviews || [];
    return [
      `## ${carLabel(c, cars)}${c.trim ? `, version ${c.trim}` : ''} (${TYPES[kind].label})${c.example ? ' [made-up example]' : ''}${used.includes(c) ? '' : ' [not in the current comparison]'}`,
      `Fuel: ${FUELS[c.fuel] || c.fuel}. ${figures(c, fields)}`,
      ...costOffers(c, s).map(({ car: o, cost }) => {
        const p = cost.parts;
        const terms = kind === 'used' ? `Keep ${o.term / 12} years, then sell for about ${cur(cost.sale)}`
          : `Quote from ${o.lender || 'unnamed company'}: ${o.term} months; ${figures(o, QUOTE_NUMBERS, ['term'])}${o.firstIncluded ? '; the deposit replaces the first month' : ''}`;
        return `- ${terms}. All in: ${cur(cost.perMonth)} a month, ${cur(cost.perYear)} a year, ${cur(cost.total)} in total (${kind === 'used' ? 'loss in value' : 'payments'} ${cur(p.rent)}, upfront and fees ${cur(p.upfront)}, excess mileage ${cur(p.excess)}, insurance, tax and upkeep ${cur(p.keep)}, fuel ${cur(p.fuel)}). Yearly cost is ${(cost.share * 100).toFixed(1)}% of what the car is worth. App's verdict: ${kind === 'used' ? priceCheck(o).label : dealFor(o, cost).label}${o.quoteId === chosen ? ' [used in the comparison]' : ''}`;
      }),
      ...equipment(c),
      ...found.map((r) => `Review, ${r.site}${r.rating ? ` ${r.rating}` : ''}: ${r.summary}${r.good.length ? ` Good: ${r.good.join(', ')}.` : ''}${r.bad.length ? ` Bad: ${r.bad.join(', ')}.` : ''}`),
    ].filter(Boolean).join('\n');
  });
  return [
    `Money is in ${s.currency} and distances in ${unit}; fuel economy is in ${s.unit === 'km' ? 'litres (or kWh) per 100 km' : 'UK mpg (miles per kWh for electric cars)'}; yearly costs (insurance, tax, servicing, repairs) are per year. They drive ${s.distance} ${unit} a year. Fuel prices used: petrol ${s.petrol} and diesel ${s.diesel} a litre, electricity ${s.electric} a kWh. Cars are assumed to sell for ${s.sellGap}% less than a dealer would charge. The app's verdicts are rules of thumb. New lease: payments, deposit and fees averaged per month, as a share of list price: great up to 1%, good up to 1.25%, fair up to 1.5%, poor above. Used lease: the same payments as a share of the value the car is likely to lose in that time: great up to 85%, good up to 107%, fair up to 130%, poor above. Buying used: good price at 5% or more below the typical price, fair within 5%, high above that.`,
    current ? [`## The car they have now: ${current.name || 'unnamed'}${current.trim ? `, version ${current.trim}` : ''}${current.example ? ' [made-up example]' : ''}`, ...equipment(current)].filter(Boolean).join('\n') : 'They have not entered the car they have now.',
    ...(blocks.length ? blocks : ['No cars saved yet.']),
  ].join('\n\n').slice(0, 39000); // the server takes 40,000 characters, with a line on what's on screen
}

/** The recent conversation to send: starts and ends with a question, and only finished exchanges in between. */
export const recentChat = (chat) => chat.slice(-CHAT_KEEP).map(({ role, text }) => ({ role, text: text.slice(0, role === 'user' ? QUESTION_MAX : 8000) }));

/** Saved chat, keeping only whole question-and-answer pairs. */
export function readChat(saved) {
  const out = [];
  const list = Array.isArray(saved) ? saved : [];
  for (let i = 0; i + 1 < list.length; i += 2) {
    const [q, a] = [list[i], list[i + 1]];
    if (q?.role !== 'user' || a?.role !== 'assistant' || !q.text || !a.text) break;
    out.push({ role: 'user', text: String(q.text) }, { role: 'assistant', text: String(a.text), sources: webLinks(a.sources), ...(a.cut && { cut: true }) });
  }
  return out;
}

const webLinks = (list) => (Array.isArray(list) ? list : []).filter((x) => {
  try { return new URL(x.url).protocol === 'https:'; } catch { return false; }
}).map(({ url, title }) => ({ url, title: String(title || '') }));

/** Add one piece of the streamed answer. `answer` is { text, sources, searching, stop }. */
export function addToAnswer(answer, event) {
  const d = event?.delta;
  if (event?.type === 'error') throw new Error('the answer was interrupted');
  if (event?.type === 'content_block_start') return { ...answer, searching: event.content_block?.type === 'server_tool_use' || (answer.searching && event.content_block?.type !== 'text') };
  if (event?.type === 'message_delta' && d?.stop_reason) return { ...answer, stop: d.stop_reason };
  if (event?.type !== 'content_block_delta') return answer;
  if (d?.type === 'text_delta') return { ...answer, text: answer.text + d.text };
  if (d?.type === 'citations_delta') {
    const [link] = webLinks([d.citation]);
    if (link && !answer.sources.some((x) => x.url === link.url)) return { ...answer, sources: [...answer.sources, link] };
  }
  return answer;
}

/** Read server-sent events from a response body. */
export async function* readEvents(body) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    const lines = (rest + (value || '')).split('\n');
    rest = done ? '' : lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      let event = null;
      try { event = JSON.parse(line.slice(5)); } catch { /* not ours to read */ }
      if (event) yield event;
    }
    if (done) return;
  }
}
