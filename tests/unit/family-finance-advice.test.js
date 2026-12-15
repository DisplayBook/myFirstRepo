import { test } from 'node:test';
import assert from 'node:assert/strict';
import { incomeTax, annualAllowance, inheritanceTax, personalAllowance, marginalRate, dividendTax } from '../../family-finance/js/rules.js';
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

import { portfolioSummary, personalSummary } from '../../family-finance/js/calc.js';
import { businessIncome } from '../../family-finance/js/advice.js';
import { corporationTax } from '../../family-finance/js/rules.js';

test('business accounts and the director\'s loan: business net assets and personal net worth', () => {
  const recs = [
    { kind: 'property', value: 300000, mortgageBalance: 200000, rent: 0 },
    { kind: 'account', scope: 'business', type: 'biz_savings', balance: 40000 },
    { kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 25000 },
    { kind: 'account', type: 'savings', balance: 10000 },
  ];
  const t = portfolioSummary(recs.filter((r) => r.kind === 'property'), recs);
  assert.deepEqual([t.equity, t.cash, t.dla, t.netAssets], [100000, 40000, 25000, 115000]);
  const ps = personalSummary(recs, NOW);
  assert.equal(ps.cash, 10000, 'business accounts are not personal savings');
  assert.equal(ps.dla, 25000);
  assert.equal(ps.netWorth, 35000);
  // Overall it adds up: the DLA moves from the business to you.
  assert.equal(ps.netWorth + t.netAssets, 150000);
});

test('rental income after tax: personally owned (income tax) and limited company (corporation tax; personal dividend tax when drawn in retirement)', () => {
  const people = [{ id: 'a', name: 'A', salary: 30000, statePension: 12548 }, { id: 'b', name: 'B', salary: 0, statePension: 12548 }];
  const flat = { kind: 'property', id: 'p1', name: 'Flat', heldBy: 'a', value: 200000, rent: 1000, voidPct: 0, mgmtPct: 0 };
  const now = businessIncome(people, [flat], { retired: false, now: NOW });
  near(now.cashFlow, 12000);
  near(now.tax, 2400); // 20% on £12,000 on top of a £30,000 salary (2026/27 rates)
  const later = businessIncome(people, [flat], { retired: true, now: NOW });
  near(later.tax, (12548 + 12000 - 12570) * 0.22 - (12548 - 12570 > 0 ? 0 : 0), 2); // 22% from April 2027, allowance mostly used by the State Pension
  const co = businessIncome(people, [{ ...flat, heldBy: 'company' }], { retired: true, now: NOW });
  // Drawn in retirement: corporation tax, then £4,860 of dividends each on top of the State Pension:
  // £22 of personal allowance left, then the £500 allowance, the rest at 10.75%.
  near(co.tax, 12000 * 0.19 + 2 * (4860 - 22 - 500) * 0.1075, 1);
  // Left in the company (today): business tax only, no personal tax.
  const coNow = businessIncome(people, [{ ...flat, heldBy: 'company' }], { retired: false, now: NOW });
  near(coNow.tax, 12000 * 0.19, 1);
  near(coNow.net, 12000 * 0.81, 1);
  // Dividend tax by band.
  near(dividendTax(10000, 0), 0); // within the personal allowance
  near(dividendTax(20000, 0), (20000 - 12570 - 500) * 0.1075);
  near(dividendTax(10000, 60000), (10000 - 500) * 0.3575);
  assert.equal(corporationTax(50000), 9500);
  assert.equal(corporationTax(250000), 62500);
  near(corporationTax(100000), 25000 - 2250);
});

test('rental income in retirement means less comes out of the pots', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 67, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 300000, contribMode: 'fixed', monthly: 0 }];
  const a = { growth: 0, inflation: 0, targetIncome: 20000 };
  const without = project(people, recs, a, NOW).years.find((y) => y.year === 2030);
  const withBiz = project(people, recs, { ...a, businessIncome: 15000 }, NOW).years.find((y) => y.year === 2030);
  assert.ok(withBiz.byPerson.a > without.byPerson.a + 40000);
});

test('adviser: director\'s loan to draw tax-free, or an overdrawn one to fix', () => {
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 60 }];
  const credit = advise({ people, records: [{ kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 30000 }], assumptions: { targetIncome: 20000 }, now: NOW, money });
  assert.ok(ids(credit).includes('dla'));
  const owed = advise({ people, records: [{ kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: -12000 }], assumptions: { targetIncome: 20000 }, now: NOW, money });
  assert.ok(ids(owed).includes('dla-owed'));
  assert.equal(owed.items.find((i) => i.id === 'dla-owed').level, 'act');
});

test('mortgages: repayment falls to zero by the end; interest-only stays until a lump sum is due', async () => {
  const { debtPayment, debtBalanceOn, debtSchedule } = await import('../../family-finance/js/calc.js');
  const today = new Date('2027-01-01T12:00:00');
  const rep = { kind: 'liability', type: 'mortgage', repayType: 'repayment', balance: 120000, rate: 0, endDate: '2037-01-01' };
  near(debtPayment(rep, today), 1000, 1); // 120 months at 0%
  near(debtBalanceOn(rep, new Date('2032-01-01T12:00:00'), today), 60000, 1100);
  assert.equal(debtBalanceOn(rep, new Date('2037-06-01T12:00:00'), today), 0);
  const io = { kind: 'liability', type: 'mortgage', repayType: 'interest', balance: 200000, rate: 4.5, endDate: '2035-06-01', repayFrom: 'savings' };
  near(debtPayment(io, today), 750, 0.01);
  assert.equal(debtBalanceOn(io, new Date('2035-01-01T12:00:00'), today), 200000);
  assert.equal(debtBalanceOn(io, new Date('2035-07-01T12:00:00'), today), 0);
  const sched = debtSchedule([io], today, 2040);
  assert.equal(sched[2035].lumpSum, 200000);
  near(sched[2030].payments, 9000, 1);
  assert.ok(!sched[2036]);
  // Repaid by selling the home: no lump sum taken from savings.
  assert.ok(!Object.values(debtSchedule([{ ...io, repayFrom: 'sell' }], today, 2040)).some((y) => y.lumpSum));
});

test('mortgages in the plan: an interest-only lump sum and payments after retirement come out of the pots', () => {
  const people = [{ id: 'a', name: 'A', dob: '1966-01-01', retireAge: 61, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 1500000, contribMode: 'fixed', monthly: 0 }];
  const a = { growth: 0, inflation: 0, targetIncome: 20000, accessAge: 57, afterTax: false };
  const base = project(people, recs, a, NOW).summary.leftAtEnd;
  const io = { kind: 'liability', type: 'mortgage', repayType: 'interest', balance: 100000, rate: 0, endDate: '2030-06-01', repayFrom: 'savings' };
  near(base - project(people, [...recs, io], a, NOW).summary.leftAtEnd, 100000, 1);
  const rep = { kind: 'liability', type: 'mortgage', repayType: 'repayment', balance: 60000, rate: 0, payment: 1000, endDate: '2031-12-01' };
  // Retired from 2027: every payment from 2028 on is paid by the plan (a repayment mortgage has no lump sum).
  const withRep = project(people, [...recs, rep], a, NOW);
  assert.ok(withRep.years.find((y) => y.year === 2029).debtCost > 11000);
  assert.ok(!withRep.years.some((y) => y.lumpSum > 0));
  const res = advise({ people, records: [...recs, io], assumptions: a, now: NOW, money });
  assert.ok(ids(res).includes(`io-${io.id}`) || res.items.some((i) => /due in 2030/.test(i.title)));
});

test('tax-free cash: taken at retirement, capped, and moved to savings, used on debts or spent', () => {
  const people = [{ id: 'a', name: 'A', dob: '1966-01-01', retireAge: 61, statePension: 0 }];
  const pot = { kind: 'pension', owner: 'a', value: 400000, contribMode: 'fixed', monthly: 0 };
  const a = { growth: 0, inflation: 0, targetIncome: 0, accessAge: 57 };
  const none = project(people, [pot], a, NOW);
  assert.deepEqual(none.summary.lumps, {});
  const sav = project(people, [pot], { ...a, lumpPct: { a: 25 }, lumpUse: 'savings' }, NOW);
  const l = sav.summary.lumps.a;
  near(l.amount, 100000, 1);
  assert.equal(l.year, 2027);
  const y = sav.years.find((x) => x.year === 2027);
  near(y.byPerson.a, 300000, 1);
  near(y.savings, 100000, 1);
  near(y.total, none.years.find((x) => x.year === 2027).total, 1); // moved, not lost
  assert.equal(l.taxFreeLeft, 0);
  // Capped at the lump sum allowance.
  near(project(people, [{ ...pot, value: 2000000 }], { ...a, lumpPct: { a: 25 } }, NOW).summary.lumps.a.amount, 268275, 1);
  // Spent: gone from the plan.
  near(project(people, [pot], { ...a, lumpPct: { a: 25 }, lumpUse: 'spend' }, NOW).years.find((x) => x.year === 2027).total, 300000, 1);
  // Debts: clears the mortgage, so no later payments or lump sum; the rest into savings.
  const io = { kind: 'liability', type: 'mortgage', repayType: 'interest', balance: 60000, rate: 5, endDate: '2032-06-01', repayFrom: 'savings' };
  const deb = project(people, [pot, io], { ...a, lumpPct: { a: 25 }, lumpUse: 'debts' }, NOW);
  near(deb.years.find((x) => x.year === 2027).lumpToDebts, 60000, 1);
  near(deb.years.find((x) => x.year === 2027).savings, 40000, 1);
  assert.ok(!deb.years.some((x) => x.debtCost > 0 && x.year > 2027));
  // 10% taken: later withdrawals keep (25-10)/(100-10) ≈ 16.7% tax-free.
  near(project(people, [pot], { ...a, lumpPct: { a: 10 } }, NOW).summary.lumps.a.taxFreeLeft, 0.15 / 0.9, 0.001);
  const res = advise({ people, records: [pot, io], assumptions: { ...a, lumpPct: { a: 25 }, lumpUse: 'debts' }, now: NOW, money });
  assert.ok(ids(res).includes('lump-a'));
  assert.ok(ids(advise({ people, records: [pot, io], assumptions: a, now: NOW, money })).includes('lump-debts'));
});
