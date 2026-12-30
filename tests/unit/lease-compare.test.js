import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCar, costCar, rankCars, gaps, convertUnits, fuelPerDistance, DEFAULT_SETTINGS, EXAMPLES } from '../../lease-compare/js/logic.js';

const S = { ...DEFAULT_SETTINGS, distance: 10000, petrol: 1.4, electric: 0.25 };
const car = (o = {}) => parseCar({ name: 'A', value: 24000, term: 36, monthly: 300, ...o }).car;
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
  const cars = [car({ name: 'Small', value: 15000, monthly: 200 }), car({ name: 'Big', value: 40000, monthly: 400 })];
  assert.equal(rankCars(cars, S, 'value')[0].car.name, 'Big');
  assert.equal(rankCars(cars, S, 'cost')[0].car.name, 'Small');
});

test('different lease lengths are compared fairly', () => {
  const cars = [car({ name: 'Short', term: 24, monthly: 350 }), car({ name: 'Long', term: 48, monthly: 300 })];
  assert.equal(rankCars(cars, S, 'cost')[0].car.name, 'Long');
});

test('form checks', () => {
  assert.deepEqual(Object.keys(parseCar({}).errors), ['value', 'term', 'monthly']);
  const e = parseCar({ value: 0, term: 2.5, monthly: -1, deposit: 100, refund: 200, efficiency: 0 }).errors;
  assert.deepEqual(Object.keys(e).sort(), ['efficiency', 'monthly', 'refund', 'term', 'value']);
  assert.equal(parseCar({ value: 1, term: 1, monthly: 0 }).car.insurance, null);
});

test('uneven costs are reported, but 0 counts as filled in', () => {
  const g = gaps([car({ name: 'A', insurance: 500, tax: 0 }), car({ name: 'B', tax: 0 })], S);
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
