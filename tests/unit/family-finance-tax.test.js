import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project, drawdownTax, spendingNow } from '../../family-finance/js/calc.js';
import { RULES, savingsTax, personIncomeTax, rulesForYear } from '../../family-finance/js/rules.js';
import { businessFlows } from '../../family-finance/js/advice.js';

const NOW = new Date('2026-12-15T12:00:00');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);

test('savings tax: personal allowance, starting rate, personal savings allowance, bands', () => {
  assert.equal(savingsTax(2000, 0), 0); // within the personal allowance
  assert.equal(savingsTax(4000, 14000), 0); // starting rate for savings
  near(savingsTax(2000, 30000), 200); // £1,000 allowance, then 20%
  near(savingsTax(2000, 60000), 600); // £500 allowance, then 40%
});

test('person tax: marginal and effective rates, including the 60% trap', () => {
  const basic = personIncomeTax({ earned: 30000 });
  near(basic.tax, (30000 - 12570) * 0.2);
  near(basic.marginal, 0.2, 0.001);
  near(basic.effective, basic.tax / 30000, 0.0001);
  near(personIncomeTax({ earned: 60000 }).marginal, 0.4, 0.001);
  near(personIncomeTax({ earned: 110000 }).marginal, 0.6, 0.001);
  near(personIncomeTax({ earned: 12000 }).marginal, 0.2 * 0.43, 0.01); // £570 of the £1,000 is still covered
});

test('thresholds frozen to 2031, then rise with inflation', () => {
  assert.equal(rulesForYear(2030, 0.02), RULES);
  near(rulesForYear(2033, 0.02).personalAllowance, 12570 * 1.02 ** 2, 0.01);
});

test('after tax: enough is drawn to pay the tax and spend the target', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 0 }];
  const recs = [{ kind: 'pension', owner: 'a', value: 1000000, contribMode: 'fixed', monthly: 0 }];
  const a = { growth: 0, inflation: 0, targetIncome: 20000, accessAge: 57 };
  const y = project(people, recs, a, NOW).years.find((x) => x.year === 2028);
  // W - (0.75W - 12570) * 0.2 = 20000
  const W = (20000 - 2514) / 0.85;
  near(y.pensionDrawn.a, W, 2);
  near(y.tax, W * 0.75 * 0.2 - 2514, 2);
  near(y.net, 20000, 2);
  near(y.taxBy.a.marginal, 0.2, 0.001);
  const before = project(people, recs, { ...a, afterTax: false }, NOW).years.find((x) => x.year === 2028);
  near(before.pensionDrawn.a, 20000, 1);
  assert.equal(before.tax, 0);
  const s = project(people, recs, a, NOW).summary;
  assert.equal(s.retiredTax.year, 2027);
  assert.ok(s.lifetimeTax > 0);
});

test('after tax: withdrawals are shared to use both people’s allowances', () => {
  const people = [
    { id: 'a', name: 'A', dob: '1958-01-01', retireAge: 61, spa: 67, statePension: 12000 },
    { id: 'b', name: 'B', dob: '1964-01-01', retireAge: 61, spa: 67, statePension: 12000 },
  ];
  const recs = [
    { kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', owner: 'b', value: 500000, contribMode: 'fixed', monthly: 0 },
  ];
  const y = project(people, recs, { growth: 0, inflation: 0, targetIncome: 40000, accessAge: 57 }, NOW).years.find((x) => x.year === 2028);
  // A gets the State Pension, B not yet: B draws more so their taxable incomes level out.
  assert.ok(y.pensionDrawn.b > y.pensionDrawn.a);
  near(y.taxBy.a.income - y.taxBy.a.pension * 0.25, y.taxBy.b.income - y.taxBy.b.pension * 0.25, 5);
  near(y.net, 40000, 2);
});

test('after tax: returns on savings outside ISAs are taxed, ISAs are not', () => {
  const people = [{ id: 'a', name: 'A', dob: '1980-01-01', retireAge: 67, salary: 60000 }];
  const acct = (type) => [{ kind: 'account', type, balance: 200000, growth: 5, inRetirement: true }];
  const a = { growth: 0, inflation: 0, targetIncome: 0 };
  const isa = project(people, acct('cash_isa'), a, NOW).years.find((x) => x.year === 2028);
  const savYears = project(people, acct('savings'), a, NOW).years;
  const sav = savYears.find((x) => x.year === 2028);
  const prev = savYears.find((x) => x.year === 2027).savings;
  assert.ok(isa.savings > sav.savings);
  near(sav.tax, (prev * 0.05 - 500) * 0.4, 2); // higher-rate taxpayer: £500 allowance, then 40%
});

test('rental business: taxed with your other income in retirement', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 0 }];
  const prop = { kind: 'property', heldBy: 'a', rent: 2000, value: 300000 };
  const flows = businessFlows(people, [prop]);
  assert.ok(flows.cash > 0);
  const a = { growth: 0, inflation: 0, targetIncome: 0, accessAge: 57, business: flows };
  const y = project(people, [prop], a, NOW).years.find((x) => x.year === 2028);
  near(y.tax, Math.max(0, flows.byPerson.a.profit - 12570) * 0.22, 2);
});

test('drawdown calculator: tax and rates for a chosen amount', () => {
  const people = [
    { id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
    { id: 'b', name: 'B', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
  ];
  const recs = [
    { kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', owner: 'b', value: 500000, contribMode: 'fixed', monthly: 0 },
  ];
  const r = drawdownTax(people, recs, { inflation: 0 }, { gross: 20000, statePension: true, now: NOW });
  near(r.byPerson.a.pension, 10000, 1);
  // each: 12,000 + 7,500 taxable → (19,500 - 12,570) * 20%
  near(r.byPerson.a.tax, (19500 - 12570) * 0.2, 1);
  near(r.tax, 2 * (19500 - 12570) * 0.2, 2);
  near(r.net, 44000 - r.tax, 2);
  near(r.marginal, 0.15, 0.001); // 20% on the 75% that is taxable
  const big = drawdownTax(people, recs, { inflation: 0 }, { gross: 200000, statePension: true, now: NOW });
  near(big.marginal, 0.3, 0.001); // 40% on the taxable 75%
  assert.ok(big.effective > r.effective);
});

test('rental business: rents rise at their own rate, mortgage payments stay fixed', async () => {
  const { businessYear } = await import('../../family-finance/js/calc.js');
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 0 }];
  const io = { kind: 'property', heldBy: 'a', rent: 1000, insurance: 1200, mortgageBalance: 120000, mortgageRate: 5, mortgageType: 'interest' };
  const flows = businessFlows(people, [io]);
  const y10 = businessYear(flows, 10, { rentF: 1.03 ** 10, costF: 1.02 ** 10 });
  near(y10.cash, 12000 * 1.03 ** 10 - 1200 * 1.02 ** 10 - 6000, 1); // interest-only: £500 a month, unchanged
  near(y10.byPerson.a.interest, 6000, 1);
  const rep = { ...io, mortgageType: 'repayment', mortgageYears: 5, mortgageRate: 0, mortgageBalance: 60000 };
  const f2 = businessFlows(people, [rep]);
  near(businessYear(f2, 1).cash, 12000 - 1200 - 12000, 1); // £1,000 a month for 5 years
  near(businessYear(f2, 6).cash, 12000 - 1200, 1); // paid off
  // The projection uses the rent growth.
  const a = { growth: 0, inflation: 0, targetIncome: 0, accessAge: 57, business: flows };
  const flat = project(people, [io], { ...a, rentGrowth: 0 }, NOW).years.find((x) => x.year === 2036);
  const up = project(people, [io], { ...a, rentGrowth: 4 }, NOW).years.find((x) => x.year === 2036);
  assert.ok(up.fixedIncome > flat.fixedIncome + 5000);
});

test('drawdown calculator: tax on each source, total and what is left', () => {
  const people = [
    { id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
    { id: 'b', name: 'B', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
  ];
  const recs = [
    { kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', owner: 'b', value: 500000, contribMode: 'fixed', monthly: 0 },
    { kind: 'account', type: 'savings', balance: 100000, growth: 4, inRetirement: true },
    { kind: 'account', type: 'cash_isa', balance: 100000, growth: 4, inRetirement: true },
    { kind: 'property', heldBy: 'company', rent: 2000 },
  ];
  const business = businessFlows(people, recs);
  const r = drawdownTax(people, recs, { business }, { gross: 20000, savings: 15000, business: 10000, statePension: true, now: NOW });
  near(r.savingsInterest, 4000, 0.5); // ISA interest isn't counted
  near(r.sources.pension.tax, 2 * (19500 - 12570) * 0.2, 1); // £570 of each allowance left after the State Pension
  near(r.sources.savings.tax, 2 * (2000 - 1000) * 0.2, 1); // £2,000 interest each: £1,000 allowance, then 20%
  near(r.sources.business.tax, 2 * (5000 - 500) * 0.1075, 1); // dividends: £500 allowance then 10.75%
  const sum = Object.values(r.sources).reduce((t, x) => t + x.tax, 0);
  near(sum, r.tax, 0.5);
  near(r.gross, 24000 + 20000 + 15000 + 10000, 0.5);
  near(r.net, r.gross - r.tax, 0.5);
});

test('tax-free cash: taken at the age you choose, not before the minimum pension age', async () => {
  const { earliestPensionAge, pensionAgeOk } = await import('../../family-finance/js/calc.js');
  assert.equal(earliestPensionAge('1972-06-01'), 55); // 55 in 2027, before April 2028
  assert.equal(earliestPensionAge('1978-06-01'), 57);
  assert.equal(pensionAgeOk(56, 2027), true);
  assert.equal(pensionAgeOk(56, 2029), false);
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 65, statePension: 0 }];
  const pot = { kind: 'pension', owner: 'a', value: 400000, contribMode: 'fixed', monthly: 0 };
  const a = { growth: 0, inflation: 0, targetIncome: 0, accessAge: 57, lumpPct: { a: 25 } };
  assert.equal(project(people, [pot], a, NOW).summary.lumps.a.year, 2035); // at retirement, 65
  const early = project(people, [pot], { ...a, lumpAge: { a: 58 } }, NOW);
  assert.equal(early.summary.lumps.a.year, 2028);
  near(early.years.find((y) => y.year === 2028).savings, 100000, 1);
  // Asking for 55 when that is after April 2028 waits until 57.
  assert.equal(project(people, [pot], { ...a, lumpAge: { a: 55 } }, NOW).summary.lumps.a.year, 2027);
});

test('drawdown calculator: each person set by hand adds up to the total', () => {
  const people = [
    { id: 'a', name: 'A', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
    { id: 'b', name: 'B', dob: '1960-01-01', retireAge: 61, statePension: 12000 },
  ];
  const recs = [
    { kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 },
    { kind: 'pension', owner: 'b', value: 500000, contribMode: 'fixed', monthly: 0 },
  ];
  const r = drawdownTax(people, recs, {}, { perPerson: { a: { pension: 40000, savings: 5000 }, b: { pension: 0, savings: 3000 } }, statePension: true, now: NOW });
  assert.equal(r.byPerson.a.pension, 40000);
  assert.equal(r.byPerson.b.pension, 0);
  near(r.sources.pension.gross, 40000, 0.5);
  near(r.sources.savings.gross, 8000, 0.5);
  near(r.byPerson.a.tax, (12000 + 30000 - 12570) * 0.2, 1);
  near(r.byPerson.b.tax, 0, 0.5);
  near(r.byPerson.a.net + r.byPerson.b.net, r.net, 1);
  near(r.marginal, (12750 - 12570) * 0.2 / 1000, 0.001); // the next £1,000 goes to B, mostly within the allowance
  const auto = drawdownTax(people, recs, {}, { gross: 40000, savings: 8000, statePension: true, now: NOW });
  assert.ok(auto.tax < r.tax); // sharing it saves tax
});

test('State Pension age from the date of birth, and the adviser flags a wrong one', async () => {
  const { statePensionAge, ageLabel } = await import('../../family-finance/js/rules.js');
  const { advise } = await import('../../family-finance/js/advice.js');
  assert.equal(statePensionAge('1970-01-01').age, 67);
  assert.equal(statePensionAge('1980-06-01').age, 68);
  assert.equal(statePensionAge('1960-09-20').label, '66 and 6 months');
  assert.equal(statePensionAge('1977-04-20').date, '2044-05-06');
  assert.equal(statePensionAge('1978-03-10').date, '2046-03-06');
  assert.equal(statePensionAge('1978-03-10').label, '67 and 11 months');
  assert.equal(ageLabel(67.917), '67 and 11 months');
  // Blank: the plan uses the legal age.
  const people = [{ id: 'a', name: 'A', dob: '1980-06-01', retireAge: 65, statePension: 12000, spa: '' }];
  assert.equal(project(people, [], {}, NOW).people[0].spa, 68);
  const res = advise({ people: [{ ...people[0], spa: 67 }], records: [], assumptions: {}, now: NOW, money: (v) => `£${Math.round(v)}` });
  const item = res.items.find((i) => i.id === 'spa-a');
  assert.ok(item && item.level === 'act' && /68/.test(item.title), JSON.stringify(item));
});

test('property business: values rise, repayment mortgages fall, income projected every year', async () => {
  const { mortgageBalance, propertyList, propertyYear } = await import('../../family-finance/js/calc.js');
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 60 }, { id: 'b', name: 'B', dob: '1970-01-01', retireAge: 60 }];
  const recs = [
    { kind: 'property', id: 'p1', value: 300000, rent: 1500, mortgageBalance: 150000, mortgageRate: 5, mortgageType: 'repayment', mortgageYears: 10, heldBy: 'joint' },
    { kind: 'property', id: 'p2', value: 200000, rent: 1000, mortgageBalance: 100000, mortgageRate: 5, heldBy: 'a', growth: 5 },
  ];
  // Mortgage balance: interest-only stays, repayment falls to nothing at the end.
  const m = { balance: 150000, rate: 0.05, repayment: true, years: 10, payment: 0 };
  assert.equal(mortgageBalance(m, 0), 150000);
  assert.ok(mortgageBalance(m, 5) < 150000 && mortgageBalance(m, 5) > 75000); // more than half left after half the term
  assert.equal(mortgageBalance(m, 10), 0);
  assert.equal(mortgageBalance({ ...m, repayment: false }, 20), 150000);
  const list = propertyList(people, recs);
  const y10 = propertyYear(list, 10, { growth: 3, rentGrowth: 2, infl: 2 });
  near(y10.value, 300000 * 1.03 ** 10 + 200000 * 1.05 ** 10, 1); // p2 at its own rate
  near(y10.debt, 100000, 1); // the repayment mortgage is paid off
  near(y10.equity, y10.value - 100000, 1);
  // The year after the repayment mortgage is paid off, the cash it makes jumps.
  assert.ok(propertyYear(list, 11, { growth: 3, rentGrowth: 2, infl: 2 }).cash > y10.cash + 15000);
  // In the projection: every year has the property, and the summary has now/retired/end.
  const proj = project(people, recs, { propertyGrowth: 3, rentGrowth: 2, inflation: 2 }, NOW);
  assert.ok(proj.years.every((y) => y.property && y.property.value > 0));
  const P = proj.summary.property;
  assert.equal(P.now.value, 500000);
  assert.equal(P.now.debt, 250000);
  assert.equal(P.atRetire.year, proj.summary.retireYear);
  assert.ok(P.atEnd.value > P.atRetire.value && P.atEnd.debt === 100000);
  near(P.atEnd.real.value, P.atEnd.value / proj.years[proj.years.length - 1].deflate, 1);
  assert.ok(P.incomeInRetirementReal > 0);
  // Higher growth means more at the end; no properties means no property summary.
  assert.ok(project(people, recs, { propertyGrowth: 5 }, NOW).summary.property.atEnd.value > P.atEnd.value);
  assert.equal(project(people, [], {}, NOW).summary.property, null);
  // The adviser explains it.
  const { advise } = await import('../../family-finance/js/advice.js');
  const res = advise({ people, records: recs, assumptions: {}, now: NOW, money: (v) => `£${Math.round(v)}` });
  assert.ok(res.items.some((i) => i.id === 'prop-growth'));
});

test("director's loan: money taken from the company repays it tax-free first, only the rest is dividends", async () => {
  const { companyDraw, dlaOwed } = await import('../../family-finance/js/calc.js');
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 60, statePension: 12000 }, { id: 'b', name: 'B', dob: '1960-01-01', retireAge: 60, statePension: 12000 }];
  const dla = { kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 50000 };
  assert.deepEqual(dlaOwed(people, [dla, { ...dla, owner: 'joint', balance: 10000 }, { ...dla, balance: -500 }]), { a: 55000, b: 5000 });
  const left = { a: 30000, b: 0 };
  const d1 = companyDraw(20000, left, ['a', 'b']);
  assert.equal(d1.repaidTotal, 20000);
  assert.equal(d1.dividends.a + d1.dividends.b, 0);
  const d2 = companyDraw(20000, left, ['a', 'b']);
  assert.equal(d2.repaid.a, 10000);
  assert.equal(d2.dividends.a, 5000);
  assert.equal(d2.dividends.b, 5000);
  assert.equal(left.a, 0);
  // A company paying £30k a year: with a big director's loan, no dividend tax at first.
  const co = { kind: 'property', id: 'c', value: 600000, rent: 3500, heldBy: 'company' };
  const a = { business: businessFlows(people, [co]) };
  const without = project(people, [co], a, NOW);
  const withDla = project(people, [co, { ...dla, balance: 100000 }], a, NOW);
  assert.ok(withDla.summary.lifetimeTax < without.summary.lifetimeTax - 1000);
  assert.ok(withDla.summary.dla.clearedYear > NOW.getFullYear());
  near(withDla.summary.dla.left, 0, 1);
  const firstYear = withDla.years.find((y) => y.taxBy);
  assert.ok(firstYear.dlaRepaid > 0);
  // The calculator: tax on company money only above the loan.
  const t0 = drawdownTax(people, [co], a, { business: 30000, now: NOW });
  const t1 = drawdownTax(people, [co, { ...dla, balance: 20000 }], a, { business: 30000, now: NOW });
  assert.equal(t1.dlaRepaid, 20000);
  assert.ok(t1.sources.business.tax < t0.sources.business.tax);
  const t2 = drawdownTax(people, [co, { ...dla, balance: 40000 }], a, { business: 30000, now: NOW });
  near(t2.sources.business.tax, 0, 0.5);
});

test('assets: personal and business net worth projected, now / retired / end', () => {
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 60, salary: 40000 }];
  const recs = [
    { kind: 'pension', owner: 'a', type: 'sipp', value: 100000 },
    { kind: 'account', type: 'home', balance: 400000 },
    { kind: 'account', type: 'vehicle', balance: 20000, depreciation: 10 },
    { kind: 'account', type: 'isa', balance: 10000, inRetirement: false, growth: 4 },
    { kind: 'account', scope: 'business', type: 'biz_cash', balance: 30000, inRetirement: false, growth: 0 },
    { kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 5000 },
    { kind: 'liability', balance: 50000, rate: 0, payment: 500 },
    { kind: 'property', value: 200000, mortgageBalance: 100000, mortgageRate: 5, rent: 1000, heldBy: 'a' },
  ];
  const proj = project(people, recs, { propertyGrowth: 3 }, NOW);
  const n = proj.summary.assets.now;
  assert.equal(n.home, 400000);
  assert.equal(n.vehicles, 20000);
  assert.equal(n.otherSavings, 10000);
  assert.equal(n.businessCash, 30000);
  assert.equal(n.dla, 5000);
  assert.equal(n.debts, 50000);
  assert.equal(n.personal, 100000 + 400000 + 20000 + 10000 + 5000 - 50000);
  assert.equal(n.business, 200000 - 100000 + 30000 - 5000);
  assert.equal(n.total, n.personal + n.business);
  const y5 = proj.years[5].assets;
  near(y5.home, 400000 * 1.03 ** 5, 1);
  near(y5.vehicles, 20000 * 0.9 ** 5, 1);
  assert.ok(y5.debts < 50000);
  const e = proj.summary.assets.atEnd;
  assert.ok(e.home > n.home && e.year === proj.years[proj.years.length - 1].year);
  near(e.real.total, e.total / proj.years[proj.years.length - 1].deflate, 1);
});

test('home and rental values rise at the Settings rate unless they have their own', async () => {
  const { valueGrowth, futureValue } = await import('../../family-finance/js/calc.js');
  const home = { kind: 'account', type: 'home', balance: 400000 };
  const prop = { kind: 'property', value: 200000 };
  assert.equal(valueGrowth(home, {}), 3);
  assert.equal(valueGrowth(home, { propertyGrowth: 5 }), 5);
  assert.equal(valueGrowth({ ...home, valueGrowth: 2 }, { propertyGrowth: 5 }), 2);
  assert.equal(valueGrowth({ ...prop, growth: '' }, { propertyGrowth: 4 }), 4);
  assert.equal(valueGrowth({ ...prop, growth: 6 }, { propertyGrowth: 4 }), 6);
  near(futureValue(100000, 5, 2), 110250, 0.01);
  const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 60 }];
  const p5 = project(people, [home], { propertyGrowth: 5 }, NOW);
  near(p5.years[10].assets.home, 400000 * 1.05 ** 10, 1);
  near(project(people, [{ ...home, valueGrowth: 1 }], { propertyGrowth: 5 }, NOW).years[10].assets.home, 400000 * 1.01 ** 10, 1);
});

test('income by source each retired year, and choosing how much to take from the company', async () => {
  const people = [{ id: 'a', name: 'A', dob: '1962-01-01', retireAge: 66, statePension: 12000 }, { id: 'b', name: 'B', dob: '1962-01-01', retireAge: 66, statePension: 12000 }];
  const recs = [
    { kind: 'pension', owner: 'a', type: 'sipp', value: 400000 },
    { kind: 'account', type: 'savings', balance: 50000, inRetirement: true },
    { kind: 'property', id: 'c', value: 600000, rent: 3000, heldBy: 'company' },
    { kind: 'property', id: 'p', value: 300000, rent: 1200, heldBy: 'joint' },
  ];
  const business = businessFlows(people, recs);
  const base = { business, targetIncome: 60000, inflation: 2.5, companyMode: 'all' };
  const all = project(people, recs, base, NOW);
  const y = all.years.find((x) => x.income);
  // Sources add up to the gross income.
  near(Object.values(y.income).reduce((t, v) => t + v, 0), y.gross, 1);
  assert.ok(y.income.rentals > 0 && y.income.dividends > 0);
  assert.ok(all.years.filter((x) => x.income).some((x) => x.income.state > 0)); // from State Pension age (67)
  assert.equal(all.summary.companyKeptAtEnd, 0);
  // Take nothing from the company: no dividends, more from pensions, cash builds up in it.
  const none = project(people, recs, { ...base, companyMode: 'fixed', companyDraw: 0 }, NOW);
  const y0 = none.years.find((x) => x.income);
  assert.equal(y0.income.dividends, 0);
  assert.ok(y0.income.pension > y.income.pension);
  assert.ok(none.summary.companyKeptAtEnd > 0);
  assert.ok(none.summary.assets.atEnd.businessCash > all.summary.assets.atEnd.businessCash);
  const { advise } = await import('../../family-finance/js/advice.js');
  const adv = advise({ people, records: recs, assumptions: { ...base, companyMode: 'fixed', companyDraw: 0 }, now: NOW, money: (v) => `£${Math.round(v)}` });
  assert.ok(adv.items.some((i) => i.id === 'company-kept'));
  // A set amount (today's money) is taken each year while the company has it.
  const some = project(people, recs, { ...base, companyMode: 'fixed', companyDraw: 10000 }, NOW);
  const ys = some.years.find((x) => x.income);
  near(ys.income.dividends, 10000 * ys.deflate, 1);
  // Income beyond what you spend goes into savings.
  const rich = project(people, recs, { ...base, targetIncome: 10000 }, NOW);
  const yr = rich.years.find((x) => x.income);
  assert.ok(yr.surplus > 0);
});

test('company rental profit builds up until you retire, then is spread over retirement', () => {
  const people = [{ id: 'a', name: 'A', dob: '1980-01-01', retireAge: 60, salary: 50000 }];
  const co = { kind: 'property', id: 'c', value: 400000, rent: 2000, heldBy: 'company' };
  const recs = [co, { kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 30000 }];
  const business = businessFlows(people, recs);
  const all = project(people, recs, { business, targetIncome: 30000, companyMode: 'all' }, NOW);
  const retireY = all.years.find((y) => y.income);
  const before = all.years[all.years.indexOf(retireY) - 1];
  // The company's profit (after corporation tax) has built up as cash by retirement, and shows in Assets.
  assert.ok(before.companyKept > business.companyCash * 10);
  near(before.assets.businessCash, before.companyKept, 1);
  // In retirement each year takes that year's profit plus a share of the built-up cash; the loan comes out first, tax-free.
  const took = retireY.income.loan + retireY.income.dividends;
  assert.ok(took > business.companyCash * retireY.deflate * 1.2);
  assert.ok(retireY.income.loan > 0);
  near(all.summary.companyKeptAtEnd, 0, 1);
  // The properties are never sold: their value is still in Assets at the end.
  assert.ok(all.summary.assets.atEnd.propertyValue > 400000);
  // Rental income not counted in the plan: it all stays in the company.
  const off = project(people, recs, { targetIncome: 30000 }, NOW);
  assert.ok(off.summary.companyKeptAtEnd > before.companyKept);
});

test("company 'as needed' (default): pays only what spending needs; its cash earns interest", () => {
  const people = [{ id: 'a', name: 'A', dob: '1980-01-01', retireAge: 60, salary: 50000, statePension: 12000 }];
  const co = { kind: 'property', id: 'c', value: 900000, rent: 6000, heldBy: 'company' };
  const recs = [co, { kind: 'pension', owner: 'a', type: 'sipp', value: 300000 }, { kind: 'account', scope: 'business', type: 'dla', owner: 'a', balance: 450000 }];
  const business = businessFlows(people, recs);
  const plan = project(people, recs, { business, targetIncome: 40000 }, NOW);
  const y = plan.years.find((x) => x.income);
  // Spending is met without drawing pensions, and nothing extra is pulled out to be saved.
  assert.equal(y.income.pension, 0);
  near(y.net, y.spend, 5);
  assert.ok(y.surplus < 5);
  // All of it repays the director's loan, tax-free; the rest of the cash stays in the company.
  assert.ok(y.income.loan > 0 && y.income.dividends === 0);
  assert.ok(y.companyKept > 0);
  // 'All' takes more, and the extra goes into savings.
  const all = project(people, recs, { business, targetIncome: 40000, companyMode: 'all' }, NOW);
  const ya = all.years.find((x) => x.income);
  assert.ok(ya.income.loan + ya.income.dividends > y.income.loan + y.income.dividends);
  assert.ok(ya.surplus > 1000);
  // Company cash earns interest (after corporation tax) while it builds up.
  const noGrowth = project(people, recs, { business, targetIncome: 40000, growth: 0 }, NOW);
  assert.ok(plan.years.find((x) => x.income).companyKept > noGrowth.years.find((x) => x.income).companyKept);
  // The director's loan lasts longer than with 'all'.
  assert.ok((plan.summary.dla.clearedYear || 9999) > (all.summary.dla.clearedYear || 9999) || !plan.summary.dla.clearedYear);
});

test('working after retiring: earnings counted and taxed, with National Insurance before State Pension age', async () => {
  const { employeeNI } = await import('../../family-finance/js/rules.js');
  near(employeeNI(20000), (20000 - 12570) * 0.08, 0.01);
  near(employeeNI(60000), (50270 - 12570) * 0.08 + (60000 - 50270) * 0.02, 0.01);
  const people = [{ id: 'a', name: 'A', dob: '1966-01-01', retireAge: 61, statePension: 12000 }, { id: 'b', name: 'B', dob: '1966-01-01', retireAge: 61, statePension: 12000 }];
  const recs = [{ kind: 'pension', owner: 'a', type: 'sipp', value: 600000 }, { kind: 'pension', owner: 'b', type: 'sipp', value: 300000 }];
  const base = { targetIncome: 40000, inflation: 2.5, growth: 4 };
  const plain = project(people, recs, base, NOW);
  const work = project(people, recs, { ...base, workIncome: { a: 20000 }, workUntil: { a: 65 } }, NOW);
  const y = (p, yr) => p.years.find((x) => x.year === yr);
  // A is 61 in 2027 and works until 65 (2031 is the last year at 64 + ...); B doesn't.
  const w28 = y(work, 2028);
  near(w28.income.work, 20000 * w28.deflate, 1);
  assert.ok(w28.taxBy.a.ni > 0, 'NI before State Pension age');
  assert.ok(!w28.taxBy.b.ni);
  assert.ok(w28.income.pension < y(plain, 2028).income.pension, 'less taken from pensions');
  assert.equal(y(work, 2032).income.work, 0, 'stops at 65');
  const end = (p) => p.years.at(-1).total / p.years.at(-1).deflate;
  assert.ok(end(work) > end(plain) + 50000, 'more left at the end');
  // Abroad, work stops once you've moved.
  const { countryOf } = await import('../../family-finance/js/countries.js');
  const ab = project(people, recs, { ...base, workIncome: { a: 20000 }, workUntil: { a: 65 }, abroad: { country: countryOf('pt'), from: 2029, spend: 30000 } }, NOW);
  assert.ok(y(ab, 2028).income.work > 0);
  assert.equal(y(ab, 2029).income.work, 0);
});

test('spending is everything you spend: debts and insurance come out of it, and too little is flagged', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 67 }];
  const recs = [
    { kind: 'account', type: 'isa', balance: 2000000, inRetirement: true },
    { kind: 'liability', balance: 100000, rate: 0, payment: 1000, endDate: '2034-12-31' }, // £12,000 a year to 2034
    { kind: 'policy', type: 'life', premium: 100, frequency: 'monthly', lifeTerm: 'whole', cover: 100000 }, // £1,200 a year
  ];
  const at = (target, yr) => project(people, recs, { targetIncome: target, spendPattern: 'flat', inflation: 0 }, NOW).years.find((y) => y.year === yr);
  // £30,000 in all: £13,200 goes on the mortgage and insurance, £16,800 is left for living.
  const y = at(30000, 2030);
  near(y.budget, 30000);
  near(y.committed, 13200);
  near(y.spend, 16800);
  near(y.spend + y.debtCost, 30000);
  assert.equal(y.overBudget, 0);
  // Once the mortgage ends, more is left for living; the total stays the same.
  const after = at(30000, 2036);
  near(after.spend, 28800);
  near(after.spend + after.debtCost, 30000);
  // £10,000 is less than the payments: they're still paid, nothing is left for living, and it's flagged.
  const low = at(10000, 2030);
  near(low.spend, 0);
  near(low.overBudget, 3200);
  near(low.spend + low.debtCost, 13200);
  const ob = project(people, recs, { targetIncome: 10000, spendPattern: 'flat', inflation: 0 }, NOW).summary.overBudget;
  assert.equal(ob.year, 2027);
  assert.equal(ob.needed, 14000); // £13,200 rounded up to the next £1,000
  assert.equal(project(people, recs, { targetIncome: 30000, spendPattern: 'flat', inflation: 0 }, NOW).summary.overBudget, null);
});

test('average property costs fill in what a property leaves blank', async () => {
  const { propertyMetrics, setPropertyCostDefaults, propertyCosts } = await import('../../family-finance/js/calc.js');
  const blankCosts = { kind: 'property', rent: 1000, value: 200000 };
  const own = { kind: 'property', rent: 1000, value: 200000, voidPct: 0, maintenance: 600, insurance: 300 };
  setPropertyCostDefaults({ voidPct: 5, maintPct: 8, runPct: 3 });
  try {
    const m = propertyMetrics(blankCosts);
    near(m.income, 12000 * 0.95);
    near(m.expenses, 12000 * 0.95 * 0.11); // 8% maintenance + 3% running costs of the rent collected
    assert.deepEqual(propertyCosts(blankCosts).own, { voids: false, maint: false, run: false });
    // A property's own figures win (0% voids entered counts as entered).
    const o = propertyMetrics(own);
    near(o.income, 12000);
    near(o.expenses, 900);
    // The projection uses them too: less company cash with the averages.
    const people = [{ id: 'a', name: 'A', dob: '1970-01-01', retireAge: 60 }];
    const withAvg = project(people, [{ ...blankCosts, heldBy: 'company' }], {}, NOW).years.at(-1);
    setPropertyCostDefaults(null);
    const without = project(people, [{ ...blankCosts, heldBy: 'company' }], {}, NOW).years.at(-1);
    assert.ok(withAvg.assets.businessCash < without.assets.businessCash || withAvg.companyKept < without.companyKept);
  } finally {
    setPropertyCostDefaults(null);
  }
});

test('where retirement money comes from: in order with yearly limits, or split by %', () => {
  const people = [{ id: 'a', name: 'A', dob: '1960-01-01', retireAge: 66, statePension: 0 }];
  const recs = [
    { kind: 'pension', owner: 'a', type: 'sipp', value: 1000000 },
    { kind: 'account', type: 'isa', balance: 1000000, inRetirement: true, growth: 0 },
  ];
  const base = { targetIncome: 30000, spendPattern: 'flat', inflation: 0, growth: 0, lumpPct: { a: 0 } };
  const yr = (drawPlan) => project(people, recs, { ...base, drawPlan }, NOW).years.find((y) => y.year === 2030);
  // Savings first: all of it from the ISA, no pension, no tax.
  let y = yr({ mode: 'order', order: ['savings', 'pensions'] });
  near(y.fromSavings, 30000);
  near(Object.values(y.pensionDrawn).reduce((t, v) => t + v, 0), 0);
  // Savings first but at most £10,000 a year: the rest from pensions (taxed), so more is taken in all.
  y = yr({ mode: 'order', order: ['savings', 'pensions'], caps: { savings: 10000 } });
  near(y.fromSavings, 10000);
  const pen = Object.values(y.pensionDrawn).reduce((t, v) => t + v, 0);
  assert.ok(pen > 20000, `pension ${pen}`);
  near(y.net, 30000, 2);
  // Split 50/50: half of what's needed from each before tax works out.
  y = yr({ mode: 'split', order: ['pensions', 'savings'], split: { pensions: 50, savings: 50 } });
  assert.ok(y.fromSavings > 14000 && y.fromSavings < 16000, `savings ${y.fromSavings}`);
  near(y.net, 30000, 2);
  // A pension that can't be touched yet: its share comes from savings.
  const early = project([{ ...people[0], dob: '1975-01-01', retireAge: 50 }], recs, { ...base, drawPlan: { mode: 'split', order: ['pensions', 'savings'], split: { pensions: 50, savings: 50 } } }, NOW).years.find((x) => x.year === 2027);
  near(early.fromSavings, 30000);
});

test('spending now: split into payments and living, like spending in retirement', () => {
  assert.equal(spendingNow([], {}), null);
  const recs = [
    { id: 'm', kind: 'liability', type: 'mortgage', balance: 100000, payment: 1000 },
    { id: 'l', kind: 'policy', scope: 'personal', type: 'life', premium: 50, frequency: 'monthly', lifeTerm: 'whole' },
  ];
  const n = spendingNow(recs, { currentSpend: 48000, currentSpendPer: 'month' }, NOW);
  assert.equal(n.total, 48000);
  assert.equal(n.payments, 12000);
  assert.equal(n.per, 'month');
  near(n.living, 48000 - 12000 - n.life);
});
