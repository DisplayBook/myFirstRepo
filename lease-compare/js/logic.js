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

const n = (v) => (Number.isFinite(v) ? v : 0);

/** Turn raw form strings into a car. Blank optional numbers stay null, so "not known" differs from 0. */
export function parseCar(raw) {
  const errors = {};
  const car = {
    name: String(raw.name ?? '').trim(),
    fuel: FUELS[raw.fuel] ? raw.fuel : 'petrol',
    firstIncluded: raw.firstIncluded === true || raw.firstIncluded === 'yes',
  };
  for (const [key, f] of Object.entries(NUMBERS)) {
    const text = String(raw[key] ?? '').trim();
    if (text === '') {
      car[key] = null;
      if (f.req) errors[key] = `Enter the ${f.label.toLowerCase()}`;
      continue;
    }
    const v = Number(text);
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
  { ...base, id: 'ex1', name: 'Electric hatchback', fuel: 'electric', value: 32000, term: 36, monthly: 289, deposit: 2601, allowance: 8000, excessRate: 0.09, insurance: 780, tax: 195, service: 180, efficiency: 3.8 },
  { ...base, id: 'ex2', name: 'Petrol city car', fuel: 'petrol', value: 18500, term: 48, monthly: 209, deposit: 1254, fees: 250, allowance: 8000, excessRate: 0.07, insurance: 560, tax: 195, service: 260, efficiency: 52 },
  { ...base, id: 'ex3', name: 'Diesel estate', fuel: 'diesel', value: 41000, term: 36, monthly: 445, deposit: 4005, allowance: 6000, excessRate: 0.12, insurance: 840, tax: 195, service: 380, efficiency: 55 },
];
