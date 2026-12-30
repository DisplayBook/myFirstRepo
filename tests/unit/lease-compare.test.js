import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealFor, typicalLoss, upgradeCars, carLabel, offersOf, chosenOffer, comparedCars, reviewKey, reviewLinks, readReviews, parseCar, costCar, rankCars, gaps, convertUnits, fuelPerDistance, DEFAULT_SETTINGS, EXAMPLES } from '../../lease-compare/js/logic.js';

const S = { ...DEFAULT_SETTINGS, distance: 10000, petrol: 1.4, electric: 0.25 };
// A car with one quote, both from the same flat list of fields; `full` keeps the quotes, `car` is the flat offer.
const full = (o = {}) => { const f = { model: 'A', value: 24000, term: 36, monthly: 300, ...o }; return { ...parseCar({ ...f, quotes: [{ id: 'q', ...f }] }).car, id: o.id }; };
const car = (o) => offersOf(full(o))[0];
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
  const none = parseCar({ quotes: [{}] });
  assert.deepEqual([Object.keys(none.errors), Object.keys(none.quoteErrors[0]), none.ok], [['value'], ['term', 'monthly'], false]);
  const bad = parseCar({ value: 0, efficiency: 0, quotes: [{ term: 12, monthly: 1 }, { term: 2.5, monthly: -1, deposit: 100, refund: 200 }] });
  assert.deepEqual(Object.keys(bad.errors), ['value', 'efficiency']);
  assert.deepEqual(bad.quoteErrors.map((e) => Object.keys(e).sort()), [[], ['monthly', 'refund', 'term']]);
  const good = parseCar({ value: 1, quotes: [{ term: 1, monthly: 0 }] });
  assert.equal(good.ok, true);
  assert.equal(good.car.insurance, null);
  assert.equal(parseCar({ value: 1, quotes: [] }).ok, false);
});

test('uneven costs are reported, but 0 counts as filled in', () => {
  const g = gaps([full({ model: 'A', insurance: 500, tax: 0 }), full({ model: 'B', tax: 0 })], S);
  assert.deepEqual(g.map((x) => [x.car.name, x.missing]), [['B', ['insurance']]]);
  assert.deepEqual(gaps([full(), full()], S), []);
  assert.deepEqual(gaps([full({ allowance: 5000 })], S)[0].missing, ['excess mileage charge']);
  assert.deepEqual(gaps([full({ allowance: 10000 }), full()], S).map((x) => x.quote.id), ['q']);
});

test('switching units keeps the costs the same and switches back', () => {
  const km = convertUnits(EXAMPLES, S, 'km');
  EXAMPLES.forEach((c, i) => offersOf(c).forEach((o, j) => {
    near(costCar(offersOf(km.cars[i])[j], km.settings).total / costCar(o, S).total, 1, 0.001);
  }));
  const back = convertUnits(km.cars, km.settings, 'mi');
  assert.deepEqual(back.cars, EXAMPLES);
  assert.equal(back.settings.distance, 10000);
});

test('make and model, and cars with the same name', () => {
  const a = full({ make: ' Kia ', model: 'EV4', id: 'a' }), b = full({ make: 'kia', model: 'ev4', id: 'b' });
  assert.equal(a.name, 'Kia EV4');
  assert.equal(carLabel(a, [a]), 'Kia EV4');
  assert.equal(carLabel(b, [a, b]), 'kia ev4 (2)');
  assert.equal(reviewKey(a), reviewKey(b));
  assert.equal(reviewKey(full({ model: 'EV4' })), '');
  assert.ok(reviewLinks(a).every((l) => l.url.includes('Kia%20EV4')));
});

test('several quotes: the cheapest per month is used unless one is picked', () => {
  const q = (id, term, monthly, deposit) => ({ id, lender: id, term, monthly, deposit });
  const c = { ...parseCar({ value: 20000, quotes: [q('short', 24, 300, 1200), q('long', 48, 280, 1200), q('low deposit', 36, 330, 0)] }).car, id: 'c' };
  assert.equal(chosenOffer(c, S).car.quoteId, 'long');
  assert.equal(chosenOffer({ ...c, pick: 'short' }, S).cost.perMonth, 350);
  assert.equal(chosenOffer({ ...c, pick: 'deleted' }, S).car.quoteId, 'long');
  assert.equal(chosenOffer(c, S).car.id, 'c');
});

test('comparing two or three ticked cars', () => {
  const cars = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const ids = (t) => comparedCars(cars, t).map((c) => c.id).join('');
  assert.equal(ids([]), 'abcd');
  assert.equal(ids(['b']), 'abcd');
  assert.equal(ids(['c', 'a']), 'ac');
  assert.equal(ids(['a', 'b', 'c', 'd']), 'abc');
  assert.equal(ids(['a', 'gone']), 'abcd');
});

test('cars saved by earlier versions are brought up to date', () => {
  const up = (name) => { const [c] = upgradeCars([{ id: 'x', name, value: 5, monthly: 1, term: 12 }]); return [c.make, c.model, c.name, c.value, c.quotes.length, c.quotes[0].monthly]; };
  assert.deepEqual(up('Land Rover Defender 90'), ['Land Rover', 'Defender 90', 'Land Rover Defender 90', 5, 1, 1]);
  assert.deepEqual(up('Mercedes-Benz EQA').slice(0, 2), ['Mercedes-Benz', 'EQA']);
  assert.deepEqual(up('Work car').slice(0, 2), ['', 'Work car']);
  assert.deepEqual(up('Car 2').slice(0, 3), ['', '', 'Car 2']);

  const flat = (id, o) => ({ id, make: 'Kia', model: 'EV4', name: 'Kia EV4', fuel: 'electric', value: 35000, insurance: 700, lender: id, term: 36, monthly: 300, deposit: 900, firstIncluded: true, ...o });
  const cars = upgradeCars([flat('a'), flat('b', { term: 24 }), flat('c', { insurance: 650 }), flat('d', { make: '', name: 'EV4' }), flat('e', { make: '', name: 'EV4' })]);
  assert.deepEqual(cars.map((c) => c.quotes.map((q) => `${q.lender}${q.term}`)), [['a36', 'b24'], ['c36'], ['d36'], ['e36']], 'joined only when the car itself matches');
  assert.equal(cars[0].quotes[0].firstIncluded, true);
  assert.equal(cars[0].monthly, undefined);
  assert.equal(new Set(cars.flatMap((c) => c.quotes.map((q) => q.id))).size, 5);
  assert.deepEqual(upgradeCars(cars), cars, 'already up to date');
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
