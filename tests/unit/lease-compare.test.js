import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dealFor, explainDeal, typicalLoss, upgradeCars, carLabel, offersOf, chosenOffer, valueLeft, ageOf, saleValue, priceCheck, readDetails, compareFeatures, describeCars, recentChat, readChat, addToAnswer, readEvents, EXAMPLE_CURRENT, featureChange, typeOf, changeType, addDetails, missingDetails, detailsKey, SPECS, FEATURES, comparedCars, reviewKey, reviewLinks, readReviews, parseCar, costCar, rankCars, gaps, convertUnits, fuelPerDistance, DEFAULT_SETTINGS, EXAMPLES } from '../../lease-compare/js/logic.js';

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

const YEAR = new Date().getFullYear();
const used = (o = {}) => ({ ...parseCar({ kind: 'used', make: 'Kia', model: 'Sportage', year: YEAR - 3, price: 20000, ...o }).car, id: 'u' });

test('average depreciation: published figures, then slower', () => {
  [[0, 1], [1, 0.81], [3, 0.58], [5, 0.4], [10, 0.2], [2.5, 0.635], [11, 0.18]].forEach(([age, left]) => near(valueLeft(age), left, 1e-9));
  for (let a = 0; a < 25; a += 0.5) assert.ok(valueLeft(a + 0.5) < valueLeft(a) && valueLeft(a) > 0);
  near(ageOf({ year: 2023 }, new Date(2026, 6, 1)), 3, 1e-9);
  assert.equal(ageOf({ year: 2026 }, new Date(2026, 0, 1)), 0);
});

test('buying used: loss in value, sale price and running costs', () => {
  const s = { ...S, sellGap: 10 };
  const c = used({ market: 21000, insurance: 600, repairs: 200, buyFees: 150, interest: 900 });
  const left = valueLeft(ageOf(c) + 2) / valueLeft(ageOf(c));
  near(saleValue(c, 2, s), 21000 * left * 0.9, 0.01);
  const two = offersOf(c).map((o) => costCar(o, s))[0];
  near(two.parts.rent, 20000 - two.sale, 0.01);
  assert.equal(two.parts.upfront, 1050);
  assert.equal(two.parts.keep, 1600);
  near(two.total, two.parts.rent + 1050 + 1600, 0.01);
  near(two.share, two.total / 2 / 21000, 1e-9);
  assert.deepEqual(offersOf(c).map((o) => o.term), [24, 36, 48]);
  assert.equal(chosenOffer(c, s).car.term, 36, '3 years unless picked');
  assert.equal(chosenOffer({ ...c, pick: 'y4' }, s).car.term, 48);
  assert.ok(saleValue(c, 4, s) < saleValue(c, 3, s) && saleValue(c, 3, s) < saleValue(c, 2, s));
  near(saleValue(used(), 2, { ...s, sellGap: 0 }), 20000 * left, 0.01);
});

test('used price against new and typical', () => {
  assert.equal(priceCheck(used()).label, null);
  assert.equal(priceCheck(used({ market: 21100 })).label, 'Good price');
  assert.equal(priceCheck(used({ market: 20000 })).label, 'Fair price');
  assert.equal(priceCheck(used({ market: 19000 })).label, 'High price');
  near(priceCheck(used({ market: 21000, newPrice: 30000 })).lost, 0.3, 1e-9);
});

test('used car form, saving and units', () => {
  assert.deepEqual(Object.keys(parseCar({ kind: 'used' }).errors), ['year', 'price']);
  assert.deepEqual(Object.keys(parseCar({ kind: 'used', year: YEAR + 1, price: 1, length: 4 }).errors), ['year', 'length']);
  assert.equal(parseCar({ kind: 'current' }).ok, true);
  const c = used({ miles: 30000, efficiency: 40, boot: 500, heatedSeats: 'yes', camera: 'maybe' });
  assert.deepEqual([c.name, c.specs, c.features], [`${YEAR - 3} Kia Sportage`, { boot: 500 }, { heatedSeats: 'yes' }]);
  assert.deepEqual(upgradeCars([c]), [c]);
  assert.notEqual(reviewKey(c), reviewKey(used({ year: YEAR - 6 })));
  const km = convertUnits([c], S, 'km');
  assert.equal(km.cars[0].miles, 48280);
  assert.equal(convertUnits(km.cars, km.settings, 'mi').cars[0].miles, 30000);
  assert.deepEqual(gaps([c, full({ insurance: 5 })], S).map((g) => g.missing), [['insurance'], ['fuel economy']]);
});

test('features against the car you have now', () => {
  const now = { specs: { length: 4200, boot: 400 }, features: { heatedSeats: 'no', camera: 'yes', leather: 'yes', keyless: 'no' } };
  const next = { specs: { length: 4350, boot: 380, width: 1800 }, features: { heatedSeats: 'yes', camera: 'no', leather: 'some', phone: 'yes' } };
  assert.deepEqual(compareFeatures(now, next), {
    gains: [{ label: 'Heated front seats', some: false }],
    losses: [{ label: 'Leather or similar seats', some: true }, { label: 'Reversing camera', some: false }],
    sizes: [{ key: 'length', diff: 150 }, { key: 'boot', diff: -20 }],
  });
  assert.deepEqual(['yes', 'some', 'no', undefined].map((b) => [featureChange('no', b), featureChange('yes', b), featureChange('some', b), featureChange(undefined, b)]),
    [['gain', '', '', ''], ['maybe-gain', 'maybe-lose', '', ''], ['', 'lose', '', ''], ['', '', '', '']]);
  assert.deepEqual(compareFeatures({}, next), { gains: [], losses: [], sizes: [] });
});

test('looked-up details are checked', () => {
  assert.equal(readDetails(null), null);
  assert.equal(readDetails({ newPrice: 0, usedLow: 5, specs: { length: 0 }, features: { x: 'yes' } }), null);
  const d = readDetails({ newPrice: 30000, usedLow: 17000, usedHigh: 19500, specs: { length: 4515, boot: 99999 }, features: { camera: 'some', phone: '<b>' }, sources: ['https://www.parkers.co.uk/x', 'http://a.example/', 'javascript:1'] });
  assert.deepEqual([d.newPrice, d.market, d.specs, d.features, d.sources], [30000, 18300, { length: 4515 }, { camera: 'some' }, ['https://www.parkers.co.uk/x']]);
  assert.equal(readDetails({ newPrice: 1000, usedLow: 9000, usedHigh: 200 }).market, null);
});

test('looking up only what is missing, and never replacing what is there', () => {
  const c = used({ boot: 600, camera: 'no' });
  assert.deepEqual(missingDetails(c), ['car-details', 'car-features']);
  const next = addDetails(c, { specs: { boot: 500, length: 4515 }, features: { camera: 'yes', keyless: 'some' }, comfort: 'Soft' });
  assert.deepEqual([next.specs, next.features, next.comfort], [{ boot: 600, length: 4515 }, { camera: 'no', keyless: 'some' }, 'Soft']);
  const looked = { key: detailsKey(c), done: ['car-details'] };
  assert.deepEqual(missingDetails({ ...c, looked }), ['car-features']);
  assert.deepEqual(missingDetails({ ...c, looked, trim: 'GT-Line' }), ['car-details', 'car-features'], 'another version is looked up afresh');
  const all = (o) => Object.fromEntries(Object.keys(o).map((k) => [k, 1]));
  assert.deepEqual(missingDetails({ ...c, specs: all(SPECS), features: all(FEATURES) }), []);
  for (const none of [{ ...c, make: '' }, { ...c, example: true }]) assert.deepEqual(missingDetails(none), []);
});

const usedLease = (o = {}) => ({ ...parseCar({ kind: 'lease-used', make: 'Kia', model: 'Sportage', year: YEAR - 3, value: 20000, quotes: [{ id: 'q', term: 24, monthly: 250, ...o }], ...o }).car, id: 'l' });

test('a lease on a used car: its own fields and its own test of a good deal', () => {
  assert.deepEqual(Object.keys(parseCar({ kind: 'lease-used', quotes: [{ term: 24, monthly: 1 }] }).errors), ['year', 'value']);
  const c = usedLease({ miles: 30000, newPrice: 32000 });
  assert.deepEqual([typeOf(c), c.name, c.miles, c.newPrice], ['lease-used', `${YEAR - 3} Kia Sportage`, 30000, 32000]);
  assert.deepEqual([typeOf({}), typeOf(full()), typeOf(used())], ['lease', 'lease', 'used']);
  const age = ageOf(c), loss = 20000 * (1 - valueLeft(age + 2) / valueLeft(age));
  const label = (share) => { const o = offersOf(usedLease({ monthly: (loss * share) / 24 }))[0]; return dealFor(o, costCar(o, S)).label; };
  assert.deepEqual([0.8, 1, 1.2, 1.5].map(label), ['Great deal', 'Good deal', 'Fair deal', 'Poor deal']);
  assert.ok(reviewKey(c).endsWith(`|${YEAR - 3}`));
  assert.deepEqual(upgradeCars([c]), [c]);
  assert.equal(convertUnits([c], S, 'km').cars[0].miles, 48280);
});

test('changing the type keeps what was typed', () => {
  const lease = { kind: 'lease', make: 'Kia', value: '30000', insurance: '500' };
  const ul = changeType(lease, 'lease-used');
  assert.deepEqual([ul.kind, ul.newPrice, ul.value, ul.insurance], ['lease-used', '30000', '', '500']);
  const bought = changeType({ ...ul, value: '19000' }, 'used');
  assert.deepEqual([bought.kind, bought.newPrice, bought.market], ['used', '30000', '19000']);
  assert.equal(changeType(bought, 'lease').value, '30000');
  assert.equal(changeType({ kind: 'used', price: '17000' }, 'lease-used').value, '17000');
});

test('the assistant is told the same costs as the app shows', () => {
  const settings = { ...S };
  const text = describeCars({ cars: EXAMPLES, current: EXAMPLE_CURRENT, settings, compare: [], reviews: {} });
  for (const c of EXAMPLES) for (const { cost } of offersOf(c).map((o) => ({ cost: costCar(o, settings) }))) assert.ok(text.includes(`GBP ${Math.round(cost.perMonth)} a month`));
  for (const s of ['(Lease new)', '(Lease used)', '(Buy used)', 'The car they have now', 'Heated front seats: Yes', 'not entered']) assert.ok(text.includes(s), s);
  assert.equal(text.match(/\[used in the comparison\]/g).length, EXAMPLES.length);
  assert.ok(!/undefined|NaN|null|\[object/.test(text), text);
  assert.match(describeCars({ cars: [], current: null, settings, compare: [], reviews: {} }), /No cars saved yet/);
});

test('a streamed answer is put together, with its sources', async () => {
  const events = [
    { type: 'content_block_start', content_block: { type: 'server_tool_use' } },
    { type: 'content_block_start', content_block: { type: 'text' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'The café ' } },
    { type: 'content_block_delta', delta: { type: 'citations_delta', citation: { url: 'https://a.example/x', title: 'A' } } },
    { type: 'content_block_delta', delta: { type: 'citations_delta', citation: { url: 'https://a.example/x', title: 'A' } } },
    { type: 'content_block_delta', delta: { type: 'citations_delta', citation: { url: 'javascript:alert(1)' } } },
    { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'no' } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'car' } },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
  ];
  const bytes = new TextEncoder().encode(events.map((e) => `event: x\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  const body = new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7)); c.close(); } });
  let a = { text: '', sources: [], searching: false, stop: '' };
  for await (const e of readEvents(body)) a = addToAnswer(a, e);
  assert.deepEqual(a, { text: 'The café car', sources: [{ url: 'https://a.example/x', title: 'A' }], searching: false, stop: 'end_turn' });
  assert.throws(() => addToAnswer(a, { type: 'error' }));
});

test('the conversation sent starts and ends with a question', () => {
  const chat = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', text: `${i}` }));
  const sent = recentChat([...chat, { role: 'user', text: 'x'.repeat(2000) }]);
  assert.deepEqual([sent.length, sent[0].role, sent.at(-1).text.length], [11, 'user', 1000]);
  assert.equal(readChat([...chat, { role: 'user', text: 'unanswered' }]).length, 30);
  assert.deepEqual(readChat('junk'), []);
});

test('the explanation of a verdict agrees with the verdict', () => {
  const band = (w) => w.bands.find((b) => w.amount <= b.max).id;
  for (let monthly = 100; monthly < 700; monthly += 1) {
    for (const c of [full({ monthly }), usedLease({ monthly })]) {
      const o = offersOf(c)[0], w = explainDeal(o, costCar(o, S));
      assert.equal(w.id, dealFor(o, costCar(o, S)).id);
      assert.equal(band(w), w.id, `${c.kind} ${monthly}`);
    }
  }
  for (let price = 14000; price < 22000; price += 37) {
    const o = { ...offersOf(used())[0], price, market: 18000 }, w = explainDeal(o);
    assert.equal(band(w), priceCheck(o).id, `price ${price}`);
  }
  assert.equal(explainDeal({ ...offersOf(used())[0], market: null }), null);
});
