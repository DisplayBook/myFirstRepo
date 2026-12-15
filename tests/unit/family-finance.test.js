import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pensionMonthly, personalSummary, assetValue, mortgagePayment, propertyMetrics, portfolioSummary,
  renewals, renewalStatus, annualPremium, project, daysUntil,
} from '../../family-finance/js/calc.js';

const NOW = new Date('2026-12-15T12:00:00');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('pension contributions: % of salary (employee + employer) or fixed', () => {
  const people = [{ id: 'a', salary: 60000 }];
  near(pensionMonthly({ owner: 'a', contribMode: 'percent', employeePct: 5, employerPct: 3 }, people), 400);
  near(pensionMonthly({ owner: 'a', contribMode: 'percent', salary: 30000, employeePct: 10 }, people), 250);
  near(pensionMonthly({ contribMode: 'fixed', monthly: 200, employerMonthly: 50 }, people), 250);
  assert.equal(pensionMonthly({ type: 'db' }, people), 0);
});

test('bonus: added to pension contributions only when it is pensionable', () => {
  const pen = { owner: 'a', contribMode: 'percent', employeePct: 5, employerPct: 5 };
  near(pensionMonthly(pen, [{ id: 'a', salary: 60000, bonus: 12000 }]), 500);
  near(pensionMonthly(pen, [{ id: 'a', salary: 60000, bonus: 12000, bonusPensionable: true }]), 600);
  near(pensionMonthly({ ...pen, salary: 30000 }, [{ id: 'a', salary: 60000, bonus: 6000, bonusPensionable: true }]), 300);
  const people = [{ id: 'a', name: 'A', dob: '1976-12-15', retireAge: 60, salary: 60000, bonus: 12000, bonusPensionable: true }];
  const s = project(people, [{ kind: 'pension', ...pen, value: 0 }], { growth: 0, inflation: 0, salaryGrowth: 0, targetIncome: 0 }, NOW).summary;
  near(s.atRetire.a.pot, 600 * 120, 2);
});

test('personal net worth keeps home and DB pensions apart', () => {
  const s = personalSummary([
    { kind: 'account', type: 'savings', balance: 10000 },
    { kind: 'account', type: 'home', balance: 400000 },
    { kind: 'pension', type: 'sipp', value: 50000 },
    { kind: 'pension', type: 'db', dbIncome: 9000 },
    { kind: 'liability', balance: 150000 },
    { kind: 'property', value: 999999 },
    { kind: 'account', type: 'vehicle', balance: 20000, valuedOn: '2025-12-15', depreciation: 10 },
  ], NOW);
  near(s.vehicles, 18000, 10); // a year at 10%
  near(s.netWorth, 328000, 10);
  assert.deepEqual([s.cash, s.home, s.pensions, s.debt], [10000, 400000, 50000, 150000]);
});

test('cars lose value each year from the date they were valued; other assets do not', () => {
  near(assetValue({ type: 'vehicle', balance: 20000, valuedOn: '2024-12-15' }, NOW), 20000 * 0.85 ** 2, 5); // 15% default
  near(assetValue({ type: 'vehicle', balance: 20000, valuedOn: '2026-12-15', depreciation: 20 }, NOW), 20000, 10);
  near(assetValue({ type: 'vehicle', balance: 20000 }, NOW), 20000);
  near(assetValue({ type: 'other', balance: 5000, valuedOn: '2020-01-01' }, NOW), 5000);
});

test('cars and the home never pay for retirement, even if marked', () => {
  const people = [{ id: 'a', name: 'A', dob: '1980-01-01', retireAge: 67 }];
  const recs = [{ kind: 'account', type: 'vehicle', balance: 30000, inRetirement: true }, { kind: 'account', type: 'home', balance: 300000, inRetirement: true }];
  const { years } = project(people, recs, { growth: 0, inflation: 0, targetIncome: 0 }, NOW);
  assert.equal(years[0].savings, 0);
});

test('mortgage payment: entered, interest-only or repayment', () => {
  assert.equal(mortgagePayment({ mortgagePayment: 700 }), 700);
  near(mortgagePayment({ mortgageBalance: 120000, mortgageRate: 5 }), 500);
  near(mortgagePayment({ mortgageBalance: 100000, mortgageRate: 6, mortgageType: 'repayment', mortgageYears: 25 }), 644.3, 0.5);
});

test('property metrics and portfolio totals', () => {
  const p = { value: 200000, mortgageBalance: 150000, mortgageRate: 4, rent: 1000, voidPct: 0, mgmtPct: 10, insurance: 300, maintenance: 600 };
  const m = propertyMetrics(p);
  near(m.ltv * 100, 75, 0.01);
  near(m.grossYield * 100, 6, 0.01);
  near(m.expenses, 1200 + 900);
  near(m.mortgageYear, 6000);
  near(m.net, 12000 - 2100 - 6000);
  const t = portfolioSummary([p, { ...p, value: 100000, mortgageBalance: 0 }]);
  assert.equal(t.count, 2);
  near(t.equity, 50000 + 100000);
  near(t.ltv * 100, 50, 0.01);
});

test('renewals: policies, property and personal mortgage deals, soonest first', () => {
  const recs = [
    { id: '1', kind: 'policy', scope: 'personal', type: 'car', provider: 'Admiral', renewal: '2027-01-05' },
    { id: '2', kind: 'property', name: 'Flat 2', mortgageBalance: 100000, mortgageEnd: '2026-12-01', lender: 'TMW' },
    { id: '3', kind: 'property', name: 'Paid off', mortgageBalance: 0, mortgageEnd: '2027-01-01' },
    { id: '4', kind: 'liability', type: 'mortgage', dealEnd: '2028-06-30', lender: 'Nationwide' },
    { id: '5', kind: 'policy', scope: 'business', type: 'landlord', renewal: '2027-02-01', propertyId: '2' },
  ];
  const r = renewals(recs, NOW);
  assert.deepEqual(r.map((x) => x.id), ['2', '1', '5', '4']);
  assert.equal(r[0].days, -14);
  assert.equal(renewalStatus(r[0].days), 'overdue');
  assert.equal(renewalStatus(r[1].days), 'soon');
  assert.equal(r[2].detail, 'Flat 2');
  assert.equal(daysUntil('2026-12-16', NOW), 1);
  assert.equal(annualPremium({ premium: 25, frequency: 'monthly' }), 300);
});

test('projection: a pot with no growth or contributions just sits there until retirement', () => {
  const people = [{ id: 'a', name: 'A', dob: '1976-12-15', retireAge: 60, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 100000, contribMode: 'fixed', monthly: 0 }];
  const { summary } = project(people, recs, { growth: 0, inflation: 0, targetIncome: 0 }, NOW);
  assert.equal(summary.retireYear, 2036);
  near(summary.atRetire.a.pot, 100000);
});

test('projection: contributions and growth compound; retiring later gives a bigger pot', () => {
  const people = [{ id: 'a', name: 'A', dob: '1976-12-15', retireAge: 60, salary: 50000 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 0, contribMode: 'fixed', monthly: 1000 }];
  const flat = project(people, recs, { growth: 0, inflation: 0, targetIncome: 0 }, NOW).summary;
  near(flat.atRetire.a.pot, 120000, 1); // 10 years x 12 x 1000
  const grown = project(people, recs, { growth: 5, inflation: 0, targetIncome: 0 }, NOW).summary;
  assert.ok(grown.atRetire.a.pot > 150000 && grown.atRetire.a.pot < 160000, String(grown.atRetire.a.pot));
  const later = project(people, recs, { growth: 5, inflation: 0, targetIncome: 0, retireAges: { a: 65 } }, NOW).summary;
  assert.ok(later.atRetire.a.pot > grown.atRetire.a.pot * 1.5);
  const extra = project([{ ...people[0] }], [{ ...recs[0] }], { growth: 0, inflation: 0, targetIncome: 0, extraPct: 6, salaryGrowth: 0 }, NOW).summary;
  near(extra.atRetire.a.pot, 120000 + 50000 * 0.06 * 10, 2);
});

test('projection: drawdown runs out when spending is too high; state pension helps', () => {
  const people = [{ id: 'a', name: 'A', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 200000, contribMode: 'fixed', monthly: 0 }];
  const a = { growth: 0, inflation: 0, targetIncome: 20000, afterTax: false };
  const s = project(people, recs, a, NOW).summary;
  assert.equal(s.ranOut, 2027 + 10); // 200k / 20k = 10 years from the first year of retirement
  const withState = project([{ ...people[0], statePension: 12000 }], recs, a, NOW).summary;
  assert.ok(withState.ranOut === null || withState.ranOut > s.ranOut);
});

test('projection: bucket-list items are paid in their year from savings', () => {
  const people = [{ id: 'a', name: 'A', dob: '1980-01-01', retireAge: 67 }];
  const recs = [
    { kind: 'account', type: 'savings', balance: 30000, inRetirement: true, growth: 0 },
    { kind: 'bucket', name: 'Japan', cost: 10000, year: 2028 },
    { kind: 'bucket', name: 'Done one', cost: 50000, year: 2028, done: true },
  ];
  const { years } = project(people, recs, { growth: 0, inflation: 0, targetIncome: 0 }, NOW);
  near(years.find((y) => y.year === 2027).savings, 30000);
  near(years.find((y) => y.year === 2028).savings, 20000);
});

test('shortfall: which years are short, how much is covered, and pensions not yet open', async () => {
  const { shortfallInfo, rangesText } = await import('../../family-finance/js/calc.js');
  // Retires at 50 with a small ISA; the pension opens at 57.
  const people = [{ id: 'a', name: 'A', dob: '1976-12-15', retireAge: 50, spa: 67, statePension: 0 }];
  const recs = [
    { kind: 'pension', owner: 'a', value: 1000000, contribMode: 'fixed', monthly: 0 },
    { kind: 'account', type: 'isa', balance: 60000, forRetirement: true },
  ];
  const proj = project(people, recs, { growth: 0, inflation: 0, targetIncome: 20000, afterTax: false }, NOW);
  const sf = proj.summary.shortfall;
  assert.ok(sf, 'should be short');
  assert.equal(sf.from, proj.summary.ranOut);
  assert.equal(sf.locked.length, 1);
  assert.equal(proj.years.find((y) => y.year === sf.locked[0].from).ages.a >= 57, true);
  assert.equal(sf.ranges[0][1], sf.locked[0].from - 1); // short until the pension opens
  assert.ok(sf.gapOnly, 'fine once the pension opens');
  assert.ok(sf.cover > 0 && sf.cover < 1);
  assert.equal(shortfallInfo({ summary: { ranOut: null }, years: [], people }), null);
  assert.equal(rangesText([[2030, 2032], [2036, 2036]]), '2030–2032 and 2036');
  const fine = project(people, recs, { growth: 0, inflation: 0, targetIncome: 5000, afterTax: false, retireAges: { a: 57 } }, NOW).summary;
  assert.equal(fine.shortfall, null);
});

test('selling the home: projected value, costs, mortgage, a cheaper home, the rest into savings', async () => {
  const { stampDuty } = await import('../../family-finance/js/rules.js');
  assert.equal(stampDuty(125000), 0);
  assert.equal(stampDuty(300000), 2500 + 2500);
  assert.equal(stampDuty(1000000), 2500 + 33750 + 7500);
  const people = [{ id: 'a', name: 'A', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 0 }];
  const recs = [
    { kind: 'account', type: 'home', balance: 500000 },
    { kind: 'liability', type: 'mortgage', balance: 100000, rate: 0, endDate: '2046-12-15' },
  ];
  const a = { growth: 0, inflation: 0, targetIncome: 0, propertyGrowth: 2 };
  const keep = project(people, recs, a, NOW);
  assert.equal(keep.summary.homeSale, null);
  const sell = project(people, recs, { ...a, homeSale: { mode: 'downsize', year: 2031, newHome: 300000 } }, NOW);
  const h = sell.summary.homeSale;
  near(h.value, 500000 * 1.02 ** 5, 1);
  near(h.costs, h.value * 0.02, 1);
  assert.ok(h.mortgage > 70000 && h.mortgage < 80000, String(h.mortgage)); // paid down for 4 years of 20
  near(h.newHome, 300000 * 1.02 ** 5, 1);
  near(h.stampDuty, stampDuty(h.newHome), 1);
  near(h.released, h.value - h.costs - h.mortgage - h.newHome - h.stampDuty - h.buyCosts, 1);
  const after = sell.years.find((y) => y.year === 2032);
  near(after.savings, h.released, 1);
  near(after.assets.home, 300000 * 1.02 ** 6, 1);
  assert.equal(after.assets.debts, 0);
  // Selling to rent: no new home, rent paid once retired (here from 2028).
  const rent = project(people, recs, { ...a, homeSale: { mode: 'rent', year: 2031, rent: 1000 } }, NOW);
  assert.equal(rent.years.find((y) => y.year === 2032).assets.home, 0);
  near(rent.years.find((y) => y.year === 2033).rentCost, 12000, 1);
  assert.equal(rent.years.find((y) => y.year === 2030).rentCost, 0);
});

test('spending later in life: gradually less, and care costs in the last years', async () => {
  const { spendPhase } = await import('../../family-finance/js/calc.js');
  assert.equal(spendPhase({ spendPattern: 'flat' }, 90), 1);
  assert.equal(spendPhase({ spendPattern: 'dwz' }, 80), 0.85);
  assert.equal(spendPhase({ spendPattern: 'gradual', spendDecline: 2, spendDeclineFrom: 70 }, 70), 1);
  near(spendPhase({ spendPattern: 'gradual', spendDecline: 2, spendDeclineFrom: 70 }, 80), 0.98 ** 10, 1e-9);
  assert.equal(spendPhase({ spendPattern: 'gradual', spendDecline: 4, spendDeclineFrom: 60 }, 95), 0.5); // never below half
  const people = [{ id: 'a', name: 'A', dob: '1956-12-15', retireAge: 70, spa: 67, statePension: 0 }];
  const recs = [{ kind: 'account', type: 'isa', balance: 5000000, forRetirement: true, growth: 0 }];
  const a = { growth: 0, inflation: 0, targetIncome: 20000, afterTax: false, endAge: 95 };
  const g = project(people, recs, { ...a, spendPattern: 'gradual', spendDecline: 1.5, spendDeclineFrom: 72 }, NOW);
  near(g.years.find((y) => Math.floor(y.ages.a) === 72).spend, 20000, 1);
  near(g.years.find((y) => Math.floor(y.ages.a) === 82).spend, 20000 * 0.985 ** 10, 1);
  const c = project(people, recs, { ...a, spendPattern: 'flat', careCost: 70000, careYears: 3 }, NOW);
  const last = c.years.slice(-3);
  assert.ok(last.every((y) => Math.abs(y.careCost - 70000) < 1 && Math.abs(y.spend - 90000) < 1), JSON.stringify(last.map((y) => [y.year, y.careCost])));
  assert.equal(c.years[c.years.length - 4].careCost, 0);
});

test('life insurance: premiums in retirement, and the survivor if one of you dies', async () => {
  const { lifePolicies, lifeRunning } = await import('../../family-finance/js/calc.js');
  const people = [
    { id: 'a', name: 'A', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 10000 },
    { id: 'b', name: 'B', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 10000 },
  ];
  const recs = [
    { kind: 'pension', owner: 'a', value: 400000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', owner: 'b', value: 100000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', type: 'db', owner: 'a', dbIncome: 8000, dbAge: 60 },
    { kind: 'policy', scope: 'personal', type: 'life', covered: 'a', cover: 250000, premium: 40, frequency: 'monthly', lifeTerm: 'term', lifeEnd: '2035-06-01' },
    { kind: 'policy', scope: 'personal', type: 'life', covered: 'joint', cover: 100000, premium: 600, frequency: 'annual', lifeTerm: 'whole', paysOn: 'second', inTrust: 'yes' },
  ];
  const L = lifePolicies(recs);
  assert.equal(L.length, 2);
  assert.ok(lifeRunning(L[0], 2035) && !lifeRunning(L[0], 2036) && lifeRunning(L[1], 2090));
  const a = { growth: 0, inflation: 0, targetIncome: 30000, afterTax: false };
  const normal = project(people, recs, a, NOW);
  // Retired from 2028: both premiums until the term ends in 2035, then the whole-of-life one.
  near(normal.years.find((y) => y.year === 2030).insuranceCost, 480 + 600, 0.01);
  near(normal.years.find((y) => y.year === 2040).insuranceCost, 600, 0.01);
  // A dies in 2032 at 65: their term cover and pensions pass to B, tax-free (under 75).
  const p = project(people, recs, { ...a, death: { id: 'a', year: 2032 } }, NOW);
  const d = p.summary.death;
  assert.equal(d.survivor, 'b');
  assert.equal(d.cover, 250000);
  assert.ok(d.taxFree);
  assert.ok(d.pensions > 300000);
  const y = p.years.find((x) => x.year === 2034);
  assert.equal(y.byPerson.a, 0);
  near(y.spend, 30000 * 0.7, 0.01); // the survivor spends 70%
  near(y.income.state, 10000, 0.01); // only B's State Pension (B is 67 in 2034)
  near(y.income.db, 4000, 0.01); // half of A's final-salary pension
  near(y.insuranceCost, 0, 0.01); // A's and the joint policy's premiums stop
  // The plan runs to B's 95, not A's.
  assert.equal(p.years[p.years.length - 1].year, normal.years[normal.years.length - 1].year);
  // Dying after the term ends: no cover.
  assert.equal(project(people, recs, { ...a, death: { id: 'a', year: 2037 } }, NOW).summary.death.cover, 0);
});
