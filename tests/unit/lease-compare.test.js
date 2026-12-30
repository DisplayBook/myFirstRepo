import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealFor, typicalLoss, upgradeCar, carLabel, reviewKey, reviewLinks, readReviews, parseCar, costCar, rankCars, gaps, convertUnits, fuelPerDistance, DEFAULT_SETTINGS, EXAMPLES } from '../../lease-compare/js/logic.js';

const S = { ...DEFAULT_SETTINGS, distance: 10000, petrol: 1.4, electric: 0.25 };
const car = (o = {}) => parseCar({ model: 'A', value: 24000, term: 36, monthly: 300, ...o }).car;
const near = (a, b, e = 0.01) => assert.ok(Math.abs(a - b) < e, `${a} is not close to ${b}`);

test('lease only: payments plus deposit and fees', () => {
  const c = costCar(car({ deposit: 1000, fees: 200, endFees: 300 }), S);
  assert.equal(c.total, 300 * 36 + 1500);
  near(c.perMonth, 12300 / 36);
  near(c.share, 4100 / 24000, 1e-9);
  near(c.perDistance, 0.41);
});

test('an initial payment can replace the first month (9 + 35)', () => {
  const c = costCar(car({ deposit: 2700, firstIncluded: 'yes' }), S);
  assert.equal(c.payments, 35);
  assert.equal(c.total, 2700 + 300 * 35);
});

test('a refunded deposit is not a cost', () => {
  assert.equal(costCar(car({ deposit: 1000, refund: 1000 }), S).total, 10800);
});

test('excess mileage only counts above the allowance, over the whole lease', () => {
  assert.equal(costCar(car({ allowance: 8000, excessRate: 0.1 }), S).parts.excess, 600);
  assert.equal(costCar(car({ allowance: 12000, excessRate: 0.1 }), S).parts.excess, 0);
  assert.equal(costCar(car({ excessRate: 0.1 }), S).parts.excess, 0);
});

test('yearly costs scale with the lease length', () => {
  assert.equal(costCar(car({ term: 18, insurance: 600, tax: 200, service: 200 }), S).parts.keep, 1500);
});

test('fuel cost in miles and km', () => {
  near(fuelPerDistance(car({ efficiency: 45.4609 }), S), 0.14, 1e-9);
  near(fuelPerDistance(car({ fuel: 'electric', efficiency: 4 }), S), 0.0625, 1e-9);
  near(fuelPerDistance(car({ efficiency: 6 }), { ...S, unit: 'km' }), 0.084, 1e-9);
  assert.equal(fuelPerDistance(car(), S), null);
});

test('best value and lowest cost can be different cars', () => {
  const cars = [car({ model: 'Small', value: 15000, monthly: 200 }), car({ model: 'Big', value: 40000, monthly: 400 })];
  assert.equal(rankCars(cars, S, 'value')[0].car.name, 'Big');
  assert.equal(rankCars(cars, S, 'cost')[0].car.name, 'Small');
});

test('different lease lengths are compared fairly', () => {
  const cars = [car({ model: 'Short', term: 24, monthly: 350 }), car({ model: 'Long', term: 48, monthly: 300 })];
  assert.equal(rankCars(cars, S, 'cost')[0].car.name, 'Long');
});

test('form checks', () => {
  assert.deepEqual(Object.keys(parseCar({}).errors), ['value', 'term', 'monthly']);
  const e = parseCar({ value: 0, term: 2.5, monthly: -1, deposit: 100, refund: 200, efficiency: 0 }).errors;
  assert.deepEqual(Object.keys(e).sort(), ['efficiency', 'monthly', 'refund', 'term', 'value']);
  assert.equal(parseCar({ value: 1, term: 1, monthly: 0 }).car.insurance, null);
});

test('uneven costs are reported, but 0 counts as filled in', () => {
  const g = gaps([car({ model: 'A', insurance: 500, tax: 0 }), car({ model: 'B', tax: 0 })], S);
  assert.equal(g.length, 1);
  assert.equal(g[0].car.name, 'B');
  assert.deepEqual(g[0].missing, ['insurance']);
  assert.deepEqual(gaps([car(), car()], S), []);
  assert.deepEqual(gaps([car({ allowance: 5000 })], S)[0].missing, ['excess mileage charge']);
});

test('switching units keeps the costs the same and switches back', () => {
  const km = convertUnits(EXAMPLES, S, 'km');
  EXAMPLES.forEach((c, i) => {
    const a = costCar(c, S).total;
    near(costCar(km.cars[i], km.settings).total / a, 1, 0.001);
  });
  const back = convertUnits(km.cars, km.settings, 'mi');
  assert.deepEqual(back.cars, EXAMPLES);
  assert.equal(back.settings.distance, 10000);
});

test('make, model and leasing company; two quotes for one car are told apart', () => {
  const a = { ...car({ make: ' Kia ', model: 'EV4', lender: 'Alpha' }), id: 'a' };
  const b = { ...car({ make: 'kia', model: 'ev4', lender: 'Beta' }), id: 'b' };
  assert.equal(a.name, 'Kia EV4');
  assert.equal(carLabel(a, [a]), 'Kia EV4');
  assert.equal(carLabel(a, [a, b]), 'Kia EV4 (Alpha)');
  assert.equal(reviewKey(a), reviewKey(b));
  assert.equal(reviewKey(car({ model: 'EV4' })), '');
  assert.ok(reviewLinks(a).every((l) => l.url.includes('Kia%20EV4')));
});

test('cars saved with a single name are split into make and model', () => {
  const up = (name) => { const c = upgradeCar({ name, monthly: 1 }); return [c.make, c.model, c.name, c.monthly]; };
  assert.deepEqual(up('Land Rover Defender 90'), ['Land Rover', 'Defender 90', 'Land Rover Defender 90', 1]);
  assert.deepEqual(up('Mercedes-Benz EQA'), ['Mercedes-Benz', 'EQA', 'Mercedes-Benz EQA', 1]);
  assert.deepEqual(up('Work car'), ['', 'Work car', 'Work car', 1]);
  assert.deepEqual(up('Car 2'), ['', '', 'Car 2', 1]);
});

test('reviews are checked before they are shown', () => {
  const now = Date.parse('2026-12-30');
  const r = (o) => ({ site: 'Parkers', url: 'https://www.parkers.co.uk/kia/ev4/review/', rating: '4.5/5', summary: 'x', good: ['a'], bad: null, ...o });
  const read = (reviews, checked = '2026-12-01') => readReviews({ reviews, checked }, now);
  assert.equal(read([r()]).reviews[0].rating, '4.5/5');
  assert.deepEqual(read([r({ url: 'https://parkers.co.uk.evil.example/' }), r({ url: 'javascript:alert(1)' }), r({ site: 'Other' })]).reviews, []);
  assert.equal(read([r({ rating: '<b>' })]).reviews[0].rating, '');
  assert.equal(read([r()], '2026-09-01'), null);
  assert.equal(readReviews(undefined), null);
});

test('deal verdict: lease cost only, against the car value', () => {
  const deal = (o) => { const c = car({ value: 30000, term: 36, ...o }); return dealFor(c, costCar(c, S)); };
  assert.equal(deal({ monthly: 300 }).id, 'great');
  assert.equal(deal({ monthly: 301 }).id, 'great', 'shown as 1.00%');
  assert.equal(deal({ monthly: 375 }).id, 'good');
  assert.equal(deal({ monthly: 450 }).id, 'fair');
  assert.equal(deal({ monthly: 460 }).id, 'poor');
  assert.equal(deal({ monthly: 300, deposit: 3600, fees: 360 }).id, 'fair', 'the deposit and fees count');
  assert.equal(deal({ monthly: 300, insurance: 5000, efficiency: 10 }).id, 'great', 'running costs do not');
  assert.equal(deal({ monthly: 300 }).lease, 10800);
});

test('typical loss in value', () => {
  near(typicalLoss(10000, 36), 4200);
  near(typicalLoss(10000, 18), 2500);
  near(typicalLoss(10000, 60), 6000);
  assert.equal(typicalLoss(10000, 72), null);
});
