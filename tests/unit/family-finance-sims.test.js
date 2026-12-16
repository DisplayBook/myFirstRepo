import { test } from 'node:test';
import assert from 'node:assert/strict';
import { project } from '../../family-finance/js/calc.js';
import { COUNTRIES, countryOf, bands, travelCost, travelChecks, healthCost } from '../../family-finance/js/countries.js';

const NOW = new Date('2026-12-15T12:00:00');
const near = (a, b, tol = 1) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const people = [
  { id: 'a', name: 'A', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 12000 },
  { id: 'b', name: 'B', dob: '1966-12-15', retireAge: 61, spa: 67, statePension: 12000 },
];
const recs = [
  { kind: 'pension', owner: 'a', value: 500000, contribMode: 'fixed', monthly: 0 },
  { kind: 'pension', owner: 'b', value: 300000, contribMode: 'fixed', monthly: 0 },
];
const base = { growth: 4, inflation: 2.5, targetIncome: 40000 };
const abroad = (id, extra = {}) => ({ ...base, abroad: { country: countryOf(id), from: 2028, spend: 24000, ...extra } });
const year = (p, y) => p.years.find((x) => x.year === y);

test('every country has the data the tab shows', () => {
  for (const c of COUNTRIES) {
    for (const k of ['id', 'name', 'flag', 'currency', 'tourist', 'taxNote']) assert.ok(c[k], `${c.id} ${k}`);
    assert.ok(c.fx > 0 && c.cost.modest < c.cost.comfortable && c.cost.comfortable < c.cost.generous, c.id);
    assert.ok(c.visas.length && c.tips.length && c.sources.length, c.id);
    assert.equal(typeof c.local, 'function');
    assert.ok(c.local({ pension: 30000, lump: 0, rent: 0, divs: 0, interest: 0 }, { age: 67, years: 0, year: 2030, regime: 'none', fx: c.fx }) >= 0);
  }
  assert.equal(bands(30000, [[10000, 0], [20000, 0.1], [Infinity, 0.2]]), 3000);
  assert.equal(healthCost(countryOf('th'), 72), 5000);
});

test('UAE: no local tax and no UK tax on pensions; the State Pension is frozen', () => {
  const uk = project(people, recs, base, NOW);
  const p = project(people, recs, abroad('ae'), NOW);
  const y = year(p, 2035);
  assert.ok(y.abroad);
  assert.equal(p.summary.abroad.localTax, 0);
  near(p.summary.abroad.ukTax, 0, 1);
  assert.ok(year(uk, 2035).tax > 1000, 'the UK plan pays tax');
  // State Pensions start in 2033 at 67, frozen at the 2033 rate from then on.
  near(year(p, 2040).income.state, year(p, 2034).income.state, 0.5);
  assert.ok(year(uk, 2040).income.state > year(uk, 2034).income.state);
  assert.ok(p.summary.abroad.statePensionLost > 10000);
  // Living costs: the spend there, plus health insurance and flights, not the UK target.
  assert.ok(y.abroadCost > 0);
  assert.ok(y.spend < year(uk, 2035).spend + y.abroadCost);
});

test('Thailand: the UK keeps taxing pensions; bringing in less, or the LTR visa, cuts Thai tax', () => {
  const p = project(people, recs, abroad('th'), NOW);
  assert.ok(p.summary.abroad.ukTax > 0);
  const half = project(people, recs, abroad('th', { remit: 0.5 }), NOW);
  const ltr = project(people, recs, abroad('th', { regime: 'ltr' }), NOW);
  assert.ok(half.summary.abroad.localTax <= p.summary.abroad.localTax);
  assert.equal(ltr.summary.abroad.localTax, 0);
});

test('Israel: returning citizens pay no Israeli tax on foreign income in the exemption years', () => {
  const plain = project(people, recs, abroad('il', { spend: 60000 }), NOW);
  const vet = project(people, recs, abroad('il', { spend: 60000, status: { a: 'veteran', b: 'veteran' } }), NOW);
  const ret = project(people, recs, abroad('il', { spend: 60000, status: { a: 'returning', b: 'returning' } }), NOW);
  const local = (p, y) => Object.values(year(p, y).taxBy).reduce((s, r) => s + r.local, 0);
  assert.ok(local(plain, 2030) > 0);
  assert.equal(local(vet, 2030), 0);
  assert.equal(local(vet, 2037), 0, 'still inside 10 years');
  assert.ok(local(vet, 2038) > 0, 'after 10 years');
  assert.equal(local(ret, 2032), 0);
  assert.ok(local(ret, 2033) > 0, 'after 5 years');
  // Israel uprates the State Pension.
  assert.equal(plain.summary.abroad.statePensionLost, 0);
});

test('Cyprus picks the cheaper 5% pension option; Italy 7% for 10 years', () => {
  const cy = countryOf('cy');
  const ctx = { age: 67, years: 0, year: 2030, regime: 'none', fx: 1 };
  const t = cy.local({ pension: 60000, lump: 0, rent: 0, divs: 0, interest: 0 }, ctx);
  near(t, 55000 * 0.05 + 60000 * 0.0265, 0.01);
  const it = countryOf('it');
  near(it.local({ pension: 50000, lump: 0, rent: 0, divs: 0, interest: 0 }, { ...ctx, regime: 'flat7' }), 3500, 0.01);
  assert.ok(it.local({ pension: 50000, lump: 0, rent: 0, divs: 0, interest: 0 }, { ...ctx, regime: 'flat7', years: 10 }) > 3500);
  // Malaysia: foreign income exempt until the end of 2036.
  const my = countryOf('my');
  assert.equal(my.local({ pension: 50000, lump: 0, rent: 0, divs: 0, interest: 0 }, { ...ctx, year: 2036, fx: 5.6 }), 0);
  assert.ok(my.local({ pension: 50000, lump: 0, rent: 0, divs: 0, interest: 0 }, { ...ctx, year: 2037, fx: 5.6 }) > 0);
});

test('UK base and travel: the extra cost, and the residence and Schengen checks', () => {
  const trips = [{ country: 'th', months: 2 }, { country: 'es', months: 2 }, { country: 'pt', months: 2 }];
  const c = travelCost({ trips, style: 'comfortable', ukMonthly: 3000, savePct: 25, age: 66 });
  near(c.away, 2 * 1.2 * (1900 + 2600 + 2600), 0.01);
  near(c.saved, 6 * 3000 * 0.25, 0.01);
  near(c.total, c.away + c.flights + c.insurance - c.saved, 0.01);
  // The whole year: 6 months at home, UK bills while away (75%), the trips, flights, insurance.
  assert.equal(c.year.homeMonths, 6);
  assert.equal(c.lines.length, 3);
  near(c.year.home + c.year.bills + c.away + c.flights + c.insurance, c.year.total, 0.01);
  near(c.year.total, 36000 + c.total, 0.01);
  const chk = travelChecks(trips);
  assert.equal(chk.ukDays, 183);
  assert.ok(chk.notes.some((n) => !n.ok && /Schengen/.test(n.text)), 'four months in Schengen');
  assert.ok(chk.notes.some((n) => !n.ok && /Thailand/.test(n.text)), 'two months in Thailand is over 30 days');
  // In the projection the travel cost is added to spending until the older one is 80.
  const p = project(people, recs, { ...base, travel: { amount: 20000, until: 80 } }, NOW);
  near(year(p, 2030).travel, 20000 * 1.025 ** 4, 1);
  assert.equal(year(p, 2047).travel, 0);
});

test('the company abroad: dividends, their tax, and emptying it in the tax-free years', async () => {
  const { businessFlows } = await import('../../family-finance/js/advice.js');
  const recsCo = [...recs, { kind: 'property', id: 'c', value: 600000, rent: 3000, heldBy: 'company' }];
  const business = businessFlows(people, recsCo);
  const b = { ...base, business, companyMode: 'needed' };
  const uk = project(people, recsCo, b, NOW);
  assert.ok(uk.summary.company.dividendsReal > 0, 'the UK plan takes dividends');
  assert.ok(uk.summary.company.dividendTaxReal > 0, 'and pays UK dividend tax');
  // Israel, both returning after 10+ years: dividends are tax-free there for 10 years.
  const il = { country: countryOf('il'), from: 2028, spend: 30000, status: { a: 'veteran', b: 'veteran' } };
  const plain = project(people, recsCo, { ...b, abroad: il }, NOW);
  assert.equal(plain.summary.abroad.lowTaxFrom, 2028);
  const win = project(people, recsCo, { ...b, abroad: { ...il, coWindow: true } }, NOW);
  assert.equal(win.summary.abroad.windowYears, 10);
  // More comes out of the company, with no more tax on it, and less is left in it.
  assert.ok(win.summary.company.dividendsReal > plain.summary.company.dividendsReal + 50000);
  assert.ok(win.summary.company.dividendTaxReal <= plain.summary.company.dividendTaxReal + 1);
  assert.ok(win.summary.company.keptAtEndReal < plain.summary.company.keptAtEndReal);
  assert.equal(year(plain, 2030).tax, 0, 'no Israeli tax on foreign income, no UK tax on dividends');
  // By the end of the tax-free years the company's cash has all come out.
  near(year(win, 2037).companyKept, 0, 1);
  // A country with no low-tax years (Portugal): the option changes nothing.
  const pt = project(people, recsCo, { ...b, abroad: { country: countryOf('pt'), from: 2028, spend: 30000, coWindow: true } }, NOW);
  assert.equal(pt.summary.abroad.lowTaxFrom, null);
  assert.equal(pt.summary.abroad.windowYears, 0);
});
