import { test } from 'node:test';
import assert from 'node:assert/strict';
import { incomeTax, annualAllowance, inheritanceTax, personalAllowance, marginalRate } from '../../family-finance/js/rules.js';
import { advise, propertyShares } from '../../family-finance/js/advice.js';
import { maxSpend, earliestRetirement, project } from '../../family-finance/js/calc.js';

const NOW = new Date('2026-12-15T12:00:00');
const NEXT_YEAR = new Date('2027-06-01T12:00:00');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const money = (v) => `£${Math.round(v).toLocaleString('en-GB')}`;
const ids = (res) => res.items.map((i) => i.id);

test('income tax: bands, the £100k personal allowance taper (60% trap)', () => {
  near(incomeTax({ earned: 12570, date: NOW }).tax, 0);
  near(incomeTax({ earned: 50270, date: NOW }).tax, 7540);
  near(incomeTax({ earned: 100000, date: NOW }).tax, 27432);
  near(incomeTax({ earned: 110000, date: NOW }).tax, 33432); // £6,000 more on £10,000 = 60%
  assert.equal(personalAllowance(125140), 0);
  near(marginalRate({ earned: 110000, date: NOW }), 0.6, 0.001);
  near(marginalRate({ earned: 40000, date: NOW }), 0.2, 0.001);
  // Relief-at-source contributions extend the basic-rate band.
  near(incomeTax({ earned: 60000, reliefAtSource: 9730, date: NOW }).tax, 9486);
});

test('rental profit: property rates and the mortgage interest credit from April 2027', () => {
  near(incomeTax({ earned: 30000, property: 10000, interest: 3000, date: NOW }).tax, 3486 + 2000 - 600);
  near(incomeTax({ earned: 30000, property: 10000, interest: 3000, date: NEXT_YEAR }).tax, 3486 + 2200 - 660);
  // Property income on top of a higher salary is taxed at 42%.
  near(incomeTax({ earned: 60000, property: 10000, date: NEXT_YEAR }).tax - incomeTax({ earned: 60000, date: NEXT_YEAR }).tax, 4200);
});

test('annual allowance taper', () => {
  assert.equal(annualAllowance(150000, 300000), 60000);
  assert.equal(annualAllowance(250000, 300000), 40000);
  assert.equal(annualAllowance(400000, 400000), 10000);
});

test('inheritance tax: pensions count from 6 April 2027; residence band tapers above £2m', () => {
  const before = inheritanceTax({ estate: 1200000, pensions: 300000, home: 500000, date: NOW });
  assert.equal(before.tax, 80000);
  assert.equal(before.fromPensions, 0);
  const after = inheritanceTax({ estate: 1200000, pensions: 300000, home: 500000, date: NEXT_YEAR });
  assert.equal(after.tax, 200000);
  assert.equal(after.fromPensions, 120000);
  assert.equal(inheritanceTax({ estate: 2200000, home: 600000, date: NOW }).threshold, 650000 + 250000);
  assert.equal(inheritanceTax({ estate: 900000, home: 400000, date: NOW }).tax, 0);
});

test('Die with Zero: max spend and earliest retirement', () => {
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 67, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 }];
  const a = { growth: 0, inflation: 0, endAge: 95 };
  const max = maxSpend(people, recs, a, NOW);
  // 500k over ages 67..95 (28-29 years) ≈ 17-18k a year
  assert.ok(max > 16000 && max < 19000, String(max));
  assert.equal(project(people, recs, { ...a, targetIncome: max }, NOW).summary.ranOut, null);
  assert.ok(project(people, recs, { ...a, targetIncome: max + 1500 }, NOW).summary.ranOut);
  const e = earliestRetirement(people, recs, { ...a, targetIncome: 12000 }, NOW);
  assert.ok(e.years < 0, JSON.stringify(e));
  // Spending more in the go-go years allows a higher starting figure.
  const old = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 67, statePension: 0 }];
  assert.ok(maxSpend(old, recs, { ...a, spendPattern: 'dwz' }, NOW) > maxSpend(old, recs, a, NOW));
});

test('drawdown order: pensions first keeps the ISAs', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 66, statePension: 0 }];
  const recs = [
    { kind: 'pension', owner: 'a', value: 100000, contribMode: 'fixed', monthly: 0 },
    { kind: 'account', type: 'ss_isa', balance: 100000, inRetirement: true, growth: 0 },
  ];
  const a = { growth: 0, inflation: 0, targetIncome: 10000 };
  const y = (o) => project(people, recs, { ...a, drawOrder: o }, NOW).years.find((x) => x.year === 2030);
  assert.equal(Math.round(y('pensions').savings), 100000);
  assert.equal(Math.round(y('savings').byPerson.a), 100000);
});

const household = () => ({
  people: [
    { id: 'a', name: 'Alex', dob: '1978-03-10', retireAge: 62, salary: 105000, bonus: 10000, statePension: 12548, spa: 67 },
    { id: 's', name: 'Sam', dob: '1980-07-22', retireAge: 62, salary: 30000, statePension: 12548, spa: 67 },
  ],
  records: [
    { kind: 'pension', owner: 'a', type: 'workplace', value: 400000, contribMode: 'percent', employeePct: 5, employerPct: 5 },
    { kind: 'pension', owner: 's', type: 'workplace', value: 40000, contribMode: 'percent', employeePct: 5, employerPct: 3 },
    { kind: 'account', owner: 'joint', type: 'home', balance: 650000 },
    { kind: 'account', owner: 'a', type: 'ss_isa', balance: 80000, inRetirement: true },
    { kind: 'property', name: 'Flat', heldBy: 'a', value: 250000, mortgageBalance: 150000, mortgageRate: 5, rent: 1400, voidPct: 0, mgmtPct: 10 },
    { kind: 'bucket', name: 'Trek to Everest base camp', cost: 8000, year: 2055 },
  ],
});

test('rental shares follow who owns each property', () => {
  const { people, records } = household();
  const sh = propertyShares(people, records.filter((r) => r.kind === 'property').concat([{ kind: 'property', heldBy: 'joint', value: 1, rent: 1000 }, { kind: 'property', heldBy: 'company', value: 1, rent: 500 }]));
  near(sh.byPerson.a.profit, 15120 + 6000);
  near(sh.byPerson.s.profit, 6000);
  near(sh.byPerson.a.interest, 7500);
  near(sh.company, 6000);
});

test('adviser: flags the 60% trap, inheritance tax on pensions, ownership split and late bucket-list items', () => {
  const { people, records } = household();
  const res = advise({ people, records, assumptions: { targetIncome: 50000, growth: 5, inflation: 2.5, endAge: 95, accessAge: 57 }, now: NOW, money });
  const got = ids(res);
  for (const id of ['trap-a', 'iht-pensions', 'prop-split', 'dwz-late', 'prop-rates', 'state-pension', 'wishes']) assert.ok(got.includes(id), `${id} in ${got.join(', ')}`);
  assert.ok(!got.includes('trap-s'));
  assert.equal(res.items[0].level, 'act');
  const trap = res.items.find((i) => i.id === 'trap-a');
  assert.match(trap.text, /60%/);
  assert.ok(res.dwz.max > 0);
  assert.ok(res.estate.now.fromPensions > 0);
});

test('adviser: says when the money runs out, and when you could spend more', () => {
  const people = [{ id: 'a', name: 'A', dob: '1966-12-15', retireAge: 61, statePension: 0 }];
  const short = advise({ people, records: [{ kind: 'pension', owner: 'a', value: 100000, contribMode: 'fixed', monthly: 0 }], assumptions: { targetIncome: 40000, growth: 0, inflation: 0 }, now: NOW, money });
  assert.ok(ids(short).includes('dwz-short'));
  const rich = advise({ people, records: [{ kind: 'pension', owner: 'a', value: 2000000, contribMode: 'fixed', monthly: 0 }], assumptions: { targetIncome: 20000, growth: 3, inflation: 2 }, now: NOW, money });
  assert.ok(ids(rich).includes('dwz-more'));
  assert.ok(ids(rich).includes('lsa-a'));
});
