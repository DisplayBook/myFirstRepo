// Lease Compare: all the sums. No DOM here, so it can be tested with node.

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

// Every number on a car. `min` is the lowest allowed value; `req` fields must be filled in.
export const NUMBERS = {
  value: { label: 'Car value', min: 1, req: true },
  term: { label: 'Length of lease', min: 1, max: 120, req: true, whole: true },
  monthly: { label: 'Monthly payment', min: 0, req: true },
  deposit: { label: 'Deposit or initial payment', min: 0 },
  refund: { label: 'Deposit you get back', min: 0 },
  fees: { label: 'Arrangement fees', min: 0 },
  endFees: { label: 'End-of-lease charges', min: 0 },
  allowance: { label: 'Yearly mileage allowance', min: 0 },
  excessRate: { label: 'Excess charge', min: 0 },
  insurance: { label: 'Insurance', min: 0 },
  tax: { label: 'Road tax', min: 0 },
  service: { label: 'Servicing and tyres', min: 0 },
  efficiency: { label: 'Fuel economy', min: 0.1 },
};

// Makes offered as you type. Also used to split the single name that cars had before make and model.
export const MAKES = ['Abarth', 'Alfa Romeo', 'Alpine', 'Aston Martin', 'Audi', 'Bentley', 'BMW', 'BYD', 'Chery', 'Citroen', 'Citroën', 'Cupra', 'Dacia', 'DS', 'Fiat', 'Ford', 'Genesis', 'GWM', 'Honda', 'Hyundai', 'Ineos', 'Jaecoo', 'Jaguar', 'Jeep', 'Kia', 'Land Rover', 'Leapmotor', 'Lexus', 'Lotus', 'Maserati', 'Mazda', 'Mercedes-Benz', 'Mercedes', 'MG', 'Mini', 'Mitsubishi', 'Nissan', 'Omoda', 'Peugeot', 'Polestar', 'Porsche', 'Renault', 'Seat', 'Skoda', 'Smart', 'Subaru', 'Suzuki', 'Tesla', 'Toyota', 'Vauxhall', 'Volkswagen', 'Volvo', 'VW', 'Xpeng'];

/** Cars saved by earlier versions had one name and no leasing company. */
export function upgradeCar(car) {
  if (car.model !== undefined) return car;
  const name = String(car.name || '');
  const make = MAKES.find((m) => name.toLowerCase().startsWith(`${m.toLowerCase()} `));
  const model = /^Car \d+$/.test(name) ? '' : make ? name.slice(make.length).trim() : name;
  return { ...car, make: make || '', model, lender: '' };
}

/** What to call a car. Two quotes for the same car are told apart by leasing company. */
export function carLabel(car, cars) {
  const twin = cars.some((c) => c.id !== car.id && c.name.toLowerCase() === car.name.toLowerCase());
  return twin && car.lender ? `${car.name} (${car.lender})` : car.name;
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

/** Turn raw form strings into a car. Blank optional numbers stay null, so "not known" differs from 0. */
export function parseCar(raw) {
  const errors = {};
  const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
  const make = text(raw.make), model = text(raw.model);
  const car = {
    make, model, lender: text(raw.lender),
    name: [make, model].filter(Boolean).join(' '),
    fuel: FUELS[raw.fuel] ? raw.fuel : 'petrol',
    firstIncluded: raw.firstIncluded === true || raw.firstIncluded === 'yes',
  };
  for (const [key, f] of Object.entries(NUMBERS)) {
    const typed = String(raw[key] ?? '').trim();
    if (typed === '') {
      car[key] = null;
      if (f.req) errors[key] = `Enter the ${f.label.toLowerCase()}`;
      continue;
    }
    const v = Number(typed);
    car[key] = v;
    if (!Number.isFinite(v)) errors[key] = 'Enter a number';
    else if (v < f.min) errors[key] = f.min === 0 ? 'This can’t be negative' : `Enter ${f.min} or more`;
    else if (f.max && v > f.max) errors[key] = `Enter ${f.max} or less`;
    else if (f.whole && !Number.isInteger(v)) errors[key] = 'Enter a whole number';
  }
  if (!errors.refund && n(car.refund) > n(car.deposit)) errors.refund = 'This can’t be more than the deposit';
  return { car, errors };
}

/** Cost of fuel or electricity per mile (or km). Null when fuel economy isn't known. */
export function fuelPerDistance(car, s) {
  const e = car.efficiency;
  if (!(e > 0)) return null;
  const price = n(s[car.fuel]);
  if (s.unit === 'km') return (e / 100) * price; // litres or kWh per 100 km
  return car.fuel === 'electric' ? price / e : (LITRES_PER_GALLON / e) * price; // miles per kWh, or UK mpg
}

/** Everything one car costs over its whole lease. */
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

/** Cars with their costs, best first. Ties keep the order the cars were added. */
export function rankCars(cars, settings, by = 'value') {
  const key = RANKS[by] || 'share';
  return cars.map((car) => ({ car, cost: costCar(car, settings) })).sort((a, b) => a.cost[key] - b.cost[key]);
}

// Costs that make a comparison unfair when one car has them and another doesn't.
const CHECKS = [
  ['insurance', 'insurance'], ['tax', 'road tax'], ['service', 'servicing and tyres'], ['efficiency', 'fuel economy'],
];

/** What's blank for some cars but filled in for others, or needed for the excess mileage sum. */
export function gaps(cars, settings) {
  const out = [];
  for (const car of cars) {
    const missing = CHECKS.filter(([k]) => car[k] == null && cars.some((c) => c[k] != null)).map(([, l]) => l);
    if (car.allowance == null && cars.some((c) => c.allowance != null)) missing.push('mileage allowance');
    if (car.allowance != null && n(settings.distance) > car.allowance && car.excessRate == null) missing.push('excess mileage charge');
    if (missing.length) out.push({ car, missing });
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
      allowance: dist(c.allowance),
      excessRate: c.excessRate == null ? null : sig(c.excessRate / k, d),
      efficiency: c.efficiency == null ? null : sig((c.fuel === 'electric' ? 100 / KM_PER_MILE : mpg) / c.efficiency, d),
    })),
  };
}

const base = { refund: null, fees: null, endFees: null, firstIncluded: true, example: true };
export const EXAMPLES = [
  { ...base, id: 'ex1', make: '', model: 'Electric hatchback', lender: 'Example Leasing', name: 'Electric hatchback', fuel: 'electric', value: 32000, term: 36, monthly: 289, deposit: 2601, allowance: 8000, excessRate: 0.09, insurance: 780, tax: 195, service: 180, efficiency: 3.8 },
  { ...base, id: 'ex2', make: '', model: 'Petrol city car', lender: 'Sample Car Finance', name: 'Petrol city car', fuel: 'petrol', value: 18500, term: 48, monthly: 209, deposit: 1254, fees: 250, allowance: 8000, excessRate: 0.07, insurance: 560, tax: 195, service: 260, efficiency: 52 },
  { ...base, id: 'ex3', make: '', model: 'Diesel estate', lender: 'Example Leasing', name: 'Diesel estate', fuel: 'diesel', value: 41000, term: 36, monthly: 445, deposit: 4005, allowance: 6000, excessRate: 0.12, insurance: 840, tax: 195, service: 380, efficiency: 55 },
];
