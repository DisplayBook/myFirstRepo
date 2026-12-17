// Pure calculations for the Family Finance planner: no DOM, no storage.
// Everything here is unit-tested (tests/unit/family-finance.test.js).

import { healthCost, taxesLump } from './countries.js';
import { RULES, personIncomeTax, employeeNI, rulesForYear, corporationTax, statePensionAge, stampDuty } from './rules.js';

export const ACCOUNT_TYPES = {
  current: 'Current account', savings: 'Savings account', cash_isa: 'Cash ISA', ss_isa: 'Stocks & Shares ISA',
  lisa: 'Lifetime ISA', gia: 'General investment account', premium_bonds: 'Premium Bonds', crypto: 'Crypto',
  home: 'Home (main residence)', vehicle: 'Car / vehicle', other: 'Other asset',
};
/** Accounts and assets held for the business. */
export const BUSINESS_ACCOUNT_TYPES = {
  biz_current: 'Business current account', biz_savings: 'Business savings / deposit', biz_invest: 'Business investments',
  dla: 'Director’s loan account', biz_other: 'Other business asset',
};
/** A business account or asset (rather than a personal one). */
export const isBusinessAccount = (r) => r.kind === 'account' && r.scope === 'business';

/**
 * The earliest age someone can take money (including tax-free cash) from a private
 * pension: 55, rising to 57 from 6 April 2028. People who reach 55 before then can
 * take it at 55 or 56 only before that date.
 */
export function earliestPensionAge(dob, r = RULES) {
  if (!dob) return r.minPensionAge.from2028;
  const at55 = new Date(`${dob}T00:00:00`);
  at55.setFullYear(at55.getFullYear() + r.minPensionAge.now);
  return at55 < new Date(`${r.minPensionAge.date}T00:00:00`) ? r.minPensionAge.now : r.minPensionAge.from2028;
}
/** Whether money can come out of a private pension at `age` in `year`. */
export function pensionAgeOk(age, year, r = RULES) {
  return age >= r.minPensionAge.from2028 || (age >= r.minPensionAge.now && year <= Number(r.minPensionAge.date.slice(0, 4)));
}

/** Accounts whose interest and growth are free of tax. */
export const TAX_FREE_ACCOUNTS = ['cash_isa', 'ss_isa', 'lisa', 'premium_bonds'];
/** Things you own rather than save: never used to pay for retirement. */
export const BELONGINGS = ['home', 'vehicle'];
/** Types that start with "Count towards retirement" unticked. */
export const NOT_RETIREMENT_BY_DEFAULT = ['current', 'home', 'vehicle', 'other'];
export const PENSION_TYPES = {
  workplace: 'Workplace pension (DC)', sipp: 'SIPP', personal: 'Personal pension', db: 'Final salary / DB pension',
};
export const LIABILITY_TYPES = {
  mortgage: 'Mortgage', loan: 'Loan', car: 'Car finance', credit_card: 'Credit card', other: 'Other debt',
};
export const POLICY_TYPES = {
  personal: {
    home: 'Home (buildings & contents)', life: 'Life insurance', income: 'Income protection', critical: 'Critical illness',
    health: 'Private health', car: 'Car', travel: 'Travel', pet: 'Pet', other: 'Other',
  },
  business: {
    landlord: 'Landlord / buildings', rent_guarantee: 'Rent guarantee', liability: 'Public / employer liability',
    legal: 'Legal expenses', contents: 'Landlord contents', other: 'Other',
  },
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pct = (v) => num(v) / 100;

/** Age in years (fractional) on a date. */
export function ageOn(dob, on = new Date()) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  return (on - d) / (365.2425 * 86400000);
}

/** Days from `today` to an ISO date (negative when it has passed). */
export function daysUntil(iso, today = new Date()) {
  if (!iso) return null;
  const a = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(a.getTime())) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((a - t) / 86400000);
}

/** Yearly premium of a policy. */
export function annualPremium(p) {
  const amt = num(p.premium);
  return p.frequency === 'monthly' ? amt * 12 : amt;
}

// ---------- personal ----------

/**
 * Pay that %-of-salary pension contributions are worked out on: the pension's own
 * salary if entered, else the person's salary, plus their bonus if the bonus is
 * pensionable (many schemes pay contributions on bonuses too).
 */
export function pensionablePay(p, person) {
  const base = num(p?.salary) || num(person?.salary);
  return base + (person?.bonusPensionable ? num(person?.bonus) : 0);
}

/** Monthly amount going into a DC pension (employee + employer). */
export function pensionMonthly(p, people = []) {
  if (p.type === 'db') return 0;
  if (p.contribMode === 'fixed') return num(p.monthly) + num(p.employerMonthly);
  const person = people.find((x) => x.id === p.owner);
  return (pensionablePay(p, person) * (pct(p.employeePct) + pct(p.employerPct))) / 12;
}

/**
 * What an account or asset is worth today. Cars lose value: `balance` is the value on
 * `valuedOn`, reduced by `depreciation` % a year since then (15% if not set).
 */
export function assetValue(a, today = new Date()) {
  const v = num(a.balance);
  if (a.type !== 'vehicle' || !a.valuedOn) return v;
  // Whole days, so a car valued today shows exactly what was entered.
  const years = Math.max(0, -(daysUntil(a.valuedOn, today) ?? 0)) / 365.2425;
  const rate = a.depreciation === undefined || a.depreciation === '' ? 15 : num(a.depreciation);
  return v * (1 - Math.min(Math.max(rate, 0), 100) / 100) ** years;
}

export function personalSummary(records, today = new Date()) {
  const accounts = records.filter((r) => r.kind === 'account' && !isBusinessAccount(r));
  // A director's loan account in credit is money the business owes you: yours, not the business's.
  const dla = records.filter((r) => isBusinessAccount(r) && r.type === 'dla').reduce((s, a) => s + num(a.balance), 0);
  const pensions = records.filter((r) => r.kind === 'pension');
  const debts = records.filter((r) => r.kind === 'liability');
  const sum = (list) => list.reduce((s, a) => s + assetValue(a, today), 0);
  const cash = sum(accounts.filter((a) => !BELONGINGS.includes(a.type)));
  const home = sum(accounts.filter((a) => a.type === 'home'));
  const vehicles = sum(accounts.filter((a) => a.type === 'vehicle'));
  const pensionTotal = pensions.filter((p) => p.type !== 'db').reduce((s, p) => s + num(p.value), 0);
  const debt = debts.reduce((s, d) => s + num(d.balance), 0);
  return { cash, home, vehicles, dla, pensions: pensionTotal, debt, netWorth: cash + home + vehicles + dla + pensionTotal - debt };
}

// ---------- mortgages & debts ----------

/** Interest-only only applies to mortgages; every other debt is paid off monthly. */
export const isInterestOnly = (d) => d.type === 'mortgage' && d.repayType === 'interest';

/** Months from `today` to the debt's end date (0 if none or passed). */
function monthsLeft(d, today) {
  const days = daysUntil(d.endDate, today);
  return days === null ? 0 : Math.max(0, Math.round(days / 30.4375));
}

/**
 * Monthly payment on a personal debt: as entered, else worked out. Interest-only:
 * the interest. Repayment: the payment that clears it by the end date.
 */
export function debtPayment(d, today = new Date()) {
  if (num(d.payment) > 0) return num(d.payment);
  const bal = num(d.balance);
  const r = pct(d.rate) / 12;
  if (!bal) return 0;
  if (isInterestOnly(d)) return bal * r;
  const n = monthsLeft(d, today);
  if (!n) return 0;
  return r ? (bal * r) / (1 - (1 + r) ** -n) : bal / n;
}

/**
 * What is still owed on `date`. Repayment: falls each month with the payments
 * (reaching 0 by the end date). Interest-only: the whole balance until the end date,
 * when it has to be repaid in one go.
 */
export function debtBalanceOn(d, date, today = new Date()) {
  const bal = num(d.balance);
  const end = d.endDate ? new Date(`${String(d.endDate).slice(0, 10)}T00:00:00`) : null;
  if (end && date >= end) return 0;
  if (isInterestOnly(d)) return bal;
  const months = Math.max(0, Math.round((date - today) / (30.4375 * 86400000)));
  const r = pct(d.rate) / 12;
  const pay = debtPayment(d, today);
  let b = bal;
  for (let m = 0; m < months && b > 0; m += 1) b = Math.max(0, b * (1 + r) - pay);
  return b;
}

/**
 * Each debt's payments by calendar year (nominal, as they are fixed in money terms)
 * and, for interest-only mortgages repaid from savings, the lump sum due at the end.
 * Returns {year: {payments, lumpSum}}.
 */
export function debtSchedule(records, today = new Date(), toYear = today.getFullYear() + 60) {
  const out = {};
  const y0 = today.getFullYear();
  for (const d of records.filter((r) => r.kind === 'liability' && num(r.balance) > 0)) {
    const pay = debtPayment(d, today);
    const n = d.endDate ? monthsLeft(d, today) : (isInterestOnly(d) ? Infinity : (pay ? Infinity : 0));
    const r = pct(d.rate) / 12;
    let b = num(d.balance);
    const end = n === Infinity ? Infinity : n;
    for (let m = 0; m < Math.min(end, (toYear - y0 + 1) * 12); m += 1) {
      const y = y0 + Math.floor((today.getMonth() + m + 1) / 12);
      if (y > toYear) break;
      const row = (out[y] ||= { payments: 0, lumpSum: 0 });
      if (isInterestOnly(d)) { row.payments += pay; continue; }
      if (b <= 0) break;
      const p = Math.min(pay, b * (1 + r));
      row.payments += p;
      b = b * (1 + r) - p;
    }
    if (isInterestOnly(d) && end !== Infinity && (d.repayFrom || 'savings') === 'savings') {
      const y = y0 + Math.floor((today.getMonth() + end) / 12);
      if (y <= toYear) (out[y] ||= { payments: 0, lumpSum: 0 }).lumpSum += num(d.balance);
    }
  }
  return out;
}

// ---------- business (rental property) ----------

/** Monthly mortgage payment: as entered, else worked out (interest-only or repayment). */
export function mortgagePayment(p) {
  if (num(p.mortgagePayment) > 0) return num(p.mortgagePayment);
  const bal = num(p.mortgageBalance);
  const r = pct(p.mortgageRate) / 12;
  if (!bal) return 0;
  if (p.mortgageType === 'repayment' && num(p.mortgageYears) > 0) {
    const n = num(p.mortgageYears) * 12;
    return r ? (bal * r) / (1 - (1 + r) ** -n) : bal / n;
  }
  return bal * r;
}

// Average costs for rental properties, as % of the rent, used where a property has no
// figure of its own: empty periods, repairs & maintenance (a reserve for big items too)
// and running costs (insurance, safety certificates, accountant). The app sets these
// from the household's settings; unset, nothing is assumed.
export const PROPERTY_COST_DEFAULTS = { voidPct: 5, maintPct: 8, runPct: 3 };
let propCostAvg = { voidPct: null, maintPct: 0, runPct: 0 };
export function setPropertyCostDefaults(d) {
  propCostAvg = d ? { voidPct: num(d.voidPct), maintPct: num(d.maintPct), runPct: num(d.runPct) } : { voidPct: null, maintPct: 0, runPct: 0 };
}
const blank = (v) => v === undefined || v === null || v === '';
/** Which costs a property uses: its own figures, or the averages where it has none. */
export function propertyCosts(p) {
  const ownVoids = !blank(p.voidPct) || propCostAvg.voidPct === null;
  const ownMaint = !blank(p.maintenance);
  const ownRun = !blank(p.insurance) || !blank(p.otherCosts);
  return {
    voidPct: ownVoids ? num(p.voidPct) : propCostAvg.voidPct,
    maintPct: ownMaint ? 0 : propCostAvg.maintPct, // % of the rent collected
    runPct: ownRun ? 0 : propCostAvg.runPct,
    own: { voids: ownVoids, maint: ownMaint, run: ownRun },
  };
}

export function propertyMetrics(p) {
  const value = num(p.value);
  const debt = num(p.mortgageBalance);
  const c = propertyCosts(p);
  const rentYear = num(p.rent) * 12 + num(p.otherIncome) * 12;
  const income = rentYear * (1 - pct(c.voidPct));
  const management = income * pct(p.mgmtPct);
  const maintAvg = income * pct(c.maintPct);
  const runAvg = income * pct(c.runPct);
  const fixedCosts = num(p.insurance) + num(p.maintenance) + num(p.serviceCharge) + num(p.otherCosts);
  const mortgageYear = mortgagePayment(p) * 12;
  const expenses = management + maintAvg + runAvg + fixedCosts;
  const net = income - expenses - mortgageYear;
  return {
    value, debt, equity: value - debt,
    ltv: value ? debt / value : 0,
    grossYield: value ? rentYear / value : 0,
    netYield: value ? (income - expenses) / value : 0,
    rentYear, income, voids: rentYear - income, management, maintAvg, runAvg, fixedCosts, costs: c,
    expenses, mortgageYear, net, netMonth: net / 12,
  };
}

/**
 * The business in total. `accounts` are its accounts and assets (business cash and
 * investments add to it; a director's loan account is money it owes you, so it is
 * taken off). Net assets = property equity + business cash - DLA.
 */
export function portfolioSummary(properties, accounts = []) {
  const t = { value: 0, debt: 0, equity: 0, rentYear: 0, income: 0, expenses: 0, mortgageYear: 0, net: 0, count: properties.length };
  const biz = accounts.filter(isBusinessAccount);
  t.cash = biz.filter((a) => a.type !== 'dla').reduce((s, a) => s + num(a.balance), 0);
  t.dla = biz.filter((a) => a.type === 'dla').reduce((s, a) => s + num(a.balance), 0);
  for (const p of properties) {
    const m = propertyMetrics(p);
    for (const k of ['value', 'debt', 'equity', 'rentYear', 'income', 'expenses', 'mortgageYear', 'net']) t[k] += m[k];
  }
  t.ltv = t.value ? t.debt / t.value : 0;
  t.grossYield = t.value ? t.rentYear / t.value : 0;
  t.netMonth = t.net / 12;
  t.netAssets = t.equity + t.cash - t.dla;
  return t;
}

// ---------- renewals ----------

/** Everything with a renewal or deal-end date, soonest first. */
export function renewals(records, today = new Date()) {
  const out = [];
  const add = (r, date, what, scope, detail) => {
    const days = daysUntil(date, today);
    if (days === null) return;
    out.push({ id: r.id, kind: r.kind, date: String(date).slice(0, 10), days, what, scope, detail });
  };
  const props = Object.fromEntries(records.filter((r) => r.kind === 'property').map((p) => [p.id, p]));
  for (const r of records) {
    if (r.kind === 'policy' && r.renewal) {
      const scope = r.scope === 'business' ? 'business' : 'personal';
      const type = POLICY_TYPES[scope][r.type] || 'Insurance';
      const prop = props[r.propertyId]?.name;
      add(r, r.renewal, `${type}${r.provider ? ` · ${r.provider}` : ''}`, scope, prop || r.name || '');
    } else if (r.kind === 'property' && r.mortgageEnd && num(r.mortgageBalance) > 0) {
      add(r, r.mortgageEnd, `Mortgage deal ends · ${r.lender || 'lender'}`, 'business', r.name || '');
    } else if (r.kind === 'liability' && r.dealEnd) {
      add(r, r.dealEnd, `${LIABILITY_TYPES[r.type] || 'Debt'} deal ends · ${r.lender || r.name || ''}`, 'personal', r.name || '');
    }
  }
  return out.sort((a, b) => a.days - b.days);
}

export function renewalStatus(days) {
  if (days < 0) return 'overdue';
  if (days <= 30) return 'soon';
  if (days <= 90) return 'upcoming';
  return 'later';
}

// ---------- retirement projection ----------

export const DEFAULT_ASSUMPTIONS = {
  growth: 5, // % a year, before fees
  inflation: 2.5,
  salaryGrowth: 3,
  targetIncome: 40000, // household, a year, today's money, before tax
  endAge: 95,
  accessAge: 57, // earliest age private pensions can be drawn (UK from 2028)
  propertyGrowth: 3, // % a year rise in property values (long-run UK house prices, roughly)
};

/**
 * How fast a home or rental property rises in value, % a year: its own rate if set
 * (`valueGrowth` on a home, `growth` on a rental property), else the plan's
 * `propertyGrowth` (Settings → Assumptions, 3% if not set).
 */
export function valueGrowth(r, a = {}) {
  const own = r.kind === 'property' ? r.growth : r.valueGrowth;
  if (own !== undefined && own !== null && own !== '') return num(own);
  return a.propertyGrowth === undefined || a.propertyGrowth === '' || a.propertyGrowth === null ? DEFAULT_ASSUMPTIONS.propertyGrowth : num(a.propertyGrowth);
}

/** A value after `years` of growth at `growthPct` % a year. */
export const futureValue = (value, growthPct, years) => num(value) * (1 + pct(growthPct)) ** Math.max(0, years);

/**
 * Each rental property's parts for the projection: owners (company = []), rent a year
 * after empty periods, letting fee, fixed costs, mortgage, value and its own growth
 * rate (blank = the plan's `propertyGrowth`).
 */
export function propertyList(people, records) {
  return records.filter((x) => x.kind === 'property').map((x) => {
    const owners = x.heldBy === 'company' ? [] : people.some((p) => p.id === x.heldBy) ? [x.heldBy] : people.map((p) => p.id);
    return {
      id: x.id, name: x.name || 'Property',
      company: x.heldBy === 'company', owners,
      rent: (num(x.rent) + num(x.otherIncome)) * 12 * (1 - pct(propertyCosts(x).voidPct)),
      // The letting fee and any average costs are all a share of the rent collected.
      mgmtPct: pct(x.mgmtPct) + pct(propertyCosts(x).maintPct) + pct(propertyCosts(x).runPct),
      fixed: num(x.insurance) + num(x.maintenance) + num(x.serviceCharge) + num(x.otherCosts),
      mortgage: { balance: num(x.mortgageBalance), rate: pct(x.mortgageRate), repayment: x.mortgageType === 'repayment', years: num(x.mortgageYears), payment: num(x.mortgagePayment) },
      value: num(x.value),
      growth: x.growth === undefined || x.growth === '' || x.growth === null ? null : num(x.growth),
    };
  });
}

/**
 * The property business in year `t` from now (nominal pounds): what the properties are
 * worth (each rising at its own rate, or `growth` %), the mortgages left, the equity,
 * and the cash it makes that year after running costs, mortgage payments and
 * corporation tax (before personal tax). Rents rise at `rentGrowth` %, costs at `infl` %.
 */
export function propertyYear(list, t, { growth = 3, rentGrowth = 2.5, infl = 2.5 } = {}) {
  let value = 0, debt = 0;
  for (const x of list) {
    value += x.value * (1 + pct(x.growth ?? growth)) ** t;
    debt += mortgageBalance(x.mortgage, t);
  }
  const cash = t > 0 ? businessYear({ props: list }, t, { rentF: (1 + pct(rentGrowth)) ** t, costF: (1 + pct(infl)) ** t }).cash
    : businessYear({ props: list }, 1, {}).cash;
  return { value, debt, equity: value - debt, cash };
}

/**
 * What the company owes each person on their director's loan accounts (positive
 * balances only; a joint one is shared equally). Taking this back is tax-free.
 */
export function dlaOwed(people, records) {
  const out = Object.fromEntries(people.map((p) => [p.id, 0]));
  for (const r of records.filter((x) => x.kind === 'account' && x.scope === 'business' && x.type === 'dla' && num(x.balance) > 0)) {
    const owners = people.some((p) => p.id === r.owner) ? [r.owner] : people.map((p) => p.id);
    for (const id of owners) out[id] += num(r.balance) / owners.length;
  }
  return out;
}

/**
 * Money taken out of the company: repays what it owes you on director's loan accounts
 * first (tax-free, to whoever it is owed), and only the rest is paid as dividends,
 * shared equally. `left` = { id: DLA still owed } and is reduced. Returns
 * { repaid: { id }, dividends: { id }, repaidTotal }.
 */
export function companyDraw(amount, left, ids) {
  const owed = ids.reduce((t, id) => t + Math.max(0, left[id] || 0), 0);
  const repaidTotal = Math.min(Math.max(0, amount), owed);
  const repaid = {}, dividends = {};
  for (const id of ids) {
    repaid[id] = owed > 0 ? (repaidTotal * Math.max(0, left[id] || 0)) / owed : 0;
    left[id] = Math.max(0, (left[id] || 0) - repaid[id]);
    dividends[id] = (Math.max(0, amount) - repaidTotal) / (ids.length || 1);
  }
  return { repaid, dividends, repaidTotal };
}

/** What is left on a buy-to-let mortgage after `t` years (interest-only: all of it). */
export function mortgageBalance(m, t) {
  if (!m || !m.balance) return 0;
  if (!m.repayment || !(m.years > 0)) return m.balance;
  const r = m.rate / 12;
  const n = m.years * 12;
  const k = Math.min(n, Math.round(t * 12));
  if (k >= n) return 0;
  const P = m.payment > 0 ? m.payment : (r ? (m.balance * r) / (1 - (1 + r) ** -n) : m.balance / n);
  return Math.max(0, r ? m.balance * (1 + r) ** k - (P * ((1 + r) ** k - 1)) / r : m.balance - P * k);
}

/**
 * Year-by-year projection for the household.
 *
 * people: [{id, name, dob, retireAge, salary, bonus, bonusPensionable, statePension, spa}]
 * records: pensions, accounts (inRetirement), bucket-list items (cost, year, done)
 * a: assumptions (DEFAULT_ASSUMPTIONS) plus optional overrides:
 *    retireAges {personId: age}, extraPct (extra % of salary into each person's pension),
 *
 * Model (kept simple and explained in the app):
 * - Each pension grows at (growth - its fee). Until its owner retires, contributions are
 *   added monthly; salary-based contributions rise with salary growth.
 * - Savings accounts marked "count towards retirement" grow at their own rate (or the
 *   default) with their monthly saving until the last person retires.
 * - Once everyone has retired, the household spends `targetIncome` a year (rising with
 *   inflation). State pensions and DB pensions pay first; the rest comes from savings,
 *   then from the pension pots of people who have reached `accessAge`.
 * - Bucket-list items with a year are paid in that year from savings, then accessible pots.
 * - Tax (unless `afterTax` is false): the spending target is after tax. Each year once
 *   you've both retired, each person's income tax is worked out (State Pension, DB
 *   pensions, the taxable 75% of pension withdrawals, rental profit, company dividends and
 *   returns on savings outside ISAs) and enough extra is drawn to pay it. Withdrawals are
 *   shared to keep both taxable incomes level. Thresholds are frozen to 2031, then rise
 *   with inflation. `a.business` = businessFlows() (before personal tax): rents rise by
 *   `a.rentGrowth` % a year (default: inflation), costs with inflation, mortgage
 *   payments stay fixed until a repayment mortgage ends. Without it
 *   `a.businessIncome` is used as an after-tax amount.
 * `real` values are in today's money.
 */
export function project(people, records, assumptions = {}, now = new Date()) {
  const a = { ...DEFAULT_ASSUMPTIONS, ...assumptions };
  const year0 = now.getFullYear();
  const infl = pct(a.inflation);
  const ppl = people.map((p) => {
    const age = ageOn(p.dob, now) ?? 40;
    const retireAge = num(a.retireAges?.[p.id]) || num(p.retireAge) || 67;
    return { ...p, age0: age, retireAge, spa: num(p.spa) || statePensionAge(p.dob)?.age || 67, statePension: p.statePension === undefined || p.statePension === '' ? 12548 : num(p.statePension) };
  });
  if (!ppl.length) return { years: [], people: [], summary: null };
  // "If one of us died": `a.death` = { id, year, spendPct, dbPct }. From that year the
  // survivor carries on alone (see below).
  const death = a.death && ppl.length > 1 && ppl.some((p) => p.id === a.death.id) ? { spendPct: 70, dbPct: 50, ...a.death, year: num(a.death.year) } : null;
  const survivor = death ? ppl.find((p) => p.id !== death.id) : null;
  const dead = (p, yr) => !!death && p.id === death.id && yr >= death.year;
  const life = lifePolicies(records);
  let deathEvent = null;

  const pots = records.filter((r) => r.kind === 'pension' && r.type !== 'db').map((p) => ({
    owner: ppl.some((x) => x.id === p.owner) ? p.owner : ppl[0].id,
    balance: num(p.value),
    growth: (a.growthOverride !== undefined ? num(a.growthOverride) : (p.growth !== undefined && p.growth !== '' ? num(p.growth) : num(a.growth))) - num(p.fee),
    rec: p,
  }));
  const dbs = records.filter((r) => r.kind === 'pension' && r.type === 'db').map((p) => ({
    owner: p.owner, income: num(p.dbIncome), from: num(p.dbAge) || 67,
  }));
  const savings = records.filter((r) => r.kind === 'account' && r.inRetirement && !BELONGINGS.includes(r.type) && r.type !== 'dla').map((s) => ({
    balance: num(s.balance), monthly: num(s.monthly), taxFree: TAX_FREE_ACCOUNTS.includes(s.type),
    growth: s.growth !== undefined && s.growth !== '' ? num(s.growth) : Math.min(num(a.growth), 3),
  }));
  const bucket = records.filter((r) => r.kind === 'bucket' && !r.done && num(r.year) >= year0);
  // Mortgage and loan payments still running once you've both retired, and lump sums
  // due on interest-only mortgages (paid from savings and pensions).
  const debtList = a.includeDebts === false ? [] : records.filter((r) => r.kind === 'liability' && num(r.balance) > 0)
    .map((d) => ({ d, sched: debtSchedule([d], now, year0 + 80), cleared: false }));
  // Tax-free lump sums: a % of each person's pots, taken when they retire (or when
  // they reach the pension access age, if later), capped at the lump sum allowance.
  const lumpPct = a.lumpPct || {};
  // When: at the age chosen in `a.lumpAge` (default: retirement, or the access age if
  // later), never before the minimum pension age (55, or 57 from 6 April 2028).
  const lumpDue = (p, yEnd) => {
    const age = ageIn(p, yEnd);
    const want = num(a.lumpAge?.[p.id]) || Math.max(p.retireAge, num(a.accessAge));
    return age >= want && pensionAgeOk(age, yEnd);
  };
  const lumpCap = num(a.lumpSumCap) || 268275;
  const lumps = {};

  const ageIn = (p, y) => p.age0 + (y - year0);
  const lastRetireYear = Math.max(...ppl.map((p) => Math.min(year0 + Math.max(0, Math.ceil(p.retireAge - p.age0)), death && p.id === death.id ? Math.max(year0, death.year) : Infinity)));
  const endYear = Math.max(...ppl.filter((p) => !death || p.id !== death.id).map((p) => year0 + Math.ceil(num(a.endAge) - p.age0)), lastRetireYear + 1);
  const extra = pct(a.extraPct);

  const years = [];
  let ranOut = null;
  let shortfallYears = 0;
  let saved = savings.reduce((s, x) => s + x.balance, 0);
  let savedGrowth = savings.length ? savings.reduce((s, x) => s + x.growth * Math.max(x.balance, 1), 0) / savings.reduce((s, x) => s + Math.max(x.balance, 1), 0) : 0;
  const savedMonthly = savings.reduce((s, x) => s + x.monthly, 0);
  // Share of savings outside ISAs and Premium Bonds, whose returns are taxed.
  const savedAll = savings.reduce((s, x) => s + Math.max(0, x.balance), 0);
  const taxedShare = savedAll > 0 ? savings.filter((x) => !x.taxFree).reduce((s, x) => s + Math.max(0, x.balance), 0) / savedAll : 0;
  const afterTax = a.afterTax !== false;
  const biz = a.business || null; // rental business before personal tax (today's money)
  const rentGrowth = pct(a.rentGrowth ?? a.inflation);
  const lumpTaxFree = (id) => (lumps[id] ? lumps[id].taxFreeLeft : 0.25);
  // Rental properties: what they're worth and the income they make, every year
  // (whether or not the income is counted towards retirement).
  const propList = propertyList(people, records);
  // Director's loans: the first money taken from the company repays them, tax-free.
  const dlaLeft = dlaOwed(ppl, records);
  const dlaStart = Object.values(dlaLeft).reduce((t, v) => t + v, 0);
  let dlaRepaidReal = 0, dlaClearedYear = null;
  let companyKept = 0; // cash built up in the company (nominal)
  const companyMode = ['needed', 'all', 'fixed'].includes(a.companyMode) ? a.companyMode
    : a.companyDraw !== undefined && a.companyDraw !== null && a.companyDraw !== '' ? 'fixed' : 'needed';
  // Interest on the company's cash: the savings rate (at most 3%), less corporation tax.
  const companyRate = pct(Math.min(num(a.growth), 3)) * (1 - 0.25);
  // Everything else you own, for the assets view: other savings and investments (not
  // counted towards retirement) grow at their own rate with their monthly saving
  // until you've both retired; your home rises with property values; cars lose value;
  // personal debts are paid down (or cleared by tax-free cash).
  const rate = (r, dflt) => (r.growth !== undefined && r.growth !== '' && r.growth !== null ? num(r.growth) : dflt);
  const others = records.filter((r) => r.kind === 'account' && !r.inRetirement && !BELONGINGS.includes(r.type) && r.type !== 'dla')
    .map((r) => ({ business: isBusinessAccount(r), balance: assetValue(r, now), monthly: num(r.monthly), growth: rate(r, Math.min(num(a.growth), 3)) }));
  let homes = records.filter((r) => r.kind === 'account' && r.type === 'home').map((r) => ({ value: num(r.balance), growth: valueGrowth(r, a) }));
  const cars = records.filter((r) => r.kind === 'account' && r.type === 'vehicle').map((r) => ({ value: assetValue(r, now), dep: r.depreciation === undefined || r.depreciation === '' ? 15 : Math.min(Math.max(num(r.depreciation), 0), 100) }));
  const allDebts = records.filter((r) => r.kind === 'liability' && num(r.balance) > 0);
  // Selling the home: in `a.homeSale.year`, at its projected value, less selling costs
  // and the mortgages on it; buying somewhere cheaper (or renting) and the rest into savings.
  const hs = a.homeSale && ['downsize', 'rent'].includes(a.homeSale.mode) && homes.length ? a.homeSale : null;
  let homeSale = null;
  const soldDebts = new Set();
  let rentMonthly = 0; // today's money, once sold to rent
  const assetsAt = (y, pensions) => {
    const t = y - year0;
    const cleared = new Set(debtList.filter((x) => x.cleared).map((x) => x.d));
    const on = new Date(`${y}-01-01T00:00:00`);
    const prop = propAt(t);
    const out = {
      pensions, savings: saved,
      otherSavings: others.filter((o) => !o.business).reduce((s, o) => s + o.balance, 0),
      home: homes.reduce((s, h) => s + h.value * (1 + pct(h.growth)) ** t, 0),
      vehicles: cars.reduce((s, c) => s + c.value * (1 - c.dep / 100) ** t, 0),
      debts: allDebts.reduce((s, d) => s + (cleared.has(d) || soldDebts.has(d) ? 0 : t === 0 ? num(d.balance) : debtBalanceOn(d, on, now)), 0),
      dla: Object.values(dlaLeft).reduce((s, v) => s + v, 0),
      propertyValue: prop ? prop.value : 0, propertyDebt: prop ? prop.debt : 0,
      businessCash: others.filter((o) => o.business).reduce((s, o) => s + o.balance, 0) + companyKept,
    };
    out.personal = out.pensions + out.savings + out.otherSavings + out.home + out.vehicles + out.dla - out.debts;
    out.business = out.propertyValue - out.propertyDebt + out.businessCash - out.dla;
    out.total = out.personal + out.business;
    return out;
  };
  const propAt = (t) => (propList.length ? propertyYear(propList, t, { growth: num(a.propertyGrowth ?? 3), rentGrowth: num(a.rentGrowth ?? a.inflation), infl: num(a.inflation) }) : null);
  let lifetimeTax = 0;
  let lifetimeTaxNominal = 0;
  // Living abroad (Simulations tab): `a.abroad` = { country (from countries.js), from
  // (year you move), spend (a year there, today's £), regime, status {id: ...}, remit,
  // fxShift (0.1 = the pound 10% weaker), letRent (UK home let out, £ a month) }.
  const abroadPlan = a.abroad && a.abroad.country ? { fxShift: 0, remit: 1, ...a.abroad, from: num(a.abroad.from) } : null;
  let ukTaxAbroad = 0, localTaxAbroad = 0, statePensionLost = 0, abroadExtras = 0;
  // Money from the company over the plan (today's money): dividends, director's loans
  // repaid, and the tax the dividends add (UK at home, the new country's abroad).
  let coDivReal = 0, coLoanReal = 0, coDivTaxReal = 0, coWindowYears = 0;
  // Abroad, the years company dividends are tax-free or taxed at 10% or less there
  // (e.g. Israel's exemption years, Malaysia to 2036, the UAE, Italy's 7% regime).
  const divLow = (y) => {
    if (!abroadPlan || y < abroadPlan.from || y > endYear) return false;
    const c = abroadPlan.country;
    const live = ppl.filter((p) => !dead(p, y));
    return live.length > 0 && live.every((p) => {
      const ctx = { age: ageIn(p, y), years: y - abroadPlan.from, year: y, regime: abroadPlan.regime, status: abroadPlan.status?.[p.id], remit: abroadPlan.remit, fx: c.fx / (1 + num(abroadPlan.fxShift)) };
      return c.local({ pension: 0, lump: 0, rent: 0, divs: 20000, interest: 0 }, ctx) <= 2000;
    });
  };
  const windowLeft = (y) => { let k = 0; while (divLow(y + k)) k += 1; return k; };
  const atRetire = {};

  const snapshot = (y, extraInfo = {}) => {
    const byPerson = {};
    for (const p of ppl) byPerson[p.id] = 0;
    for (const pot of pots) byPerson[pot.owner] += pot.balance;
    const total = Object.values(byPerson).reduce((s, v) => s + v, 0) + saved;
    const deflate = (1 + infl) ** (y - year0);
    years.push({ year: y, byPerson, savings: saved, total, real: total / deflate, deflate, ages: Object.fromEntries(ppl.map((p) => [p.id, ageIn(p, y)])), property: propAt(y - year0), assets: assetsAt(y, total - saved), ...extraInfo });
  };
  snapshot(year0);

  for (let y = year0; y < endYear; y += 1) {
    const yrs = y - year0;
    if (death && y + 1 === Math.max(year0 + 1, death.year) && !deathEvent) {
      // Their pensions pass to the survivor: tax-free if they die before 75 (shown here
      // as tax-free savings), otherwise taxed as the survivor's income; either way
      // they can be drawn at any age. Life cover on them is paid out, tax-free.
      const p = ppl.find((x) => x.id === death.id);
      const under75 = ageIn(p, death.year) < 75;
      let passed = 0;
      for (const pot of pots.filter((x) => x.owner === death.id)) {
        passed += pot.balance;
        if (under75) { saved += pot.balance; pot.balance = 0; }
        pot.owner = survivor.id; pot.inherited = true;
      }
      const cover = life.filter((l) => (l.covered === death.id || (l.covered === 'joint' && l.paysOn === 'first')) && lifeRunning(l, death.year)).reduce((t, l) => t + l.cover, 0);
      saved += cover;
      if (dlaLeft[death.id]) { dlaLeft[survivor.id] = (dlaLeft[survivor.id] || 0) + dlaLeft[death.id]; dlaLeft[death.id] = 0; }
      deathEvent = { id: death.id, year: death.year, age: Math.floor(ageIn(p, death.year)), survivor: survivor.id, survivorAge: Math.floor(ageIn(survivor, death.year)), pensions: passed, taxFree: under75, cover, deflate: (1 + infl) ** (death.year - year0) };
    }
    // Grow pots monthly with contributions while the owner works.
    for (const pot of pots) {
      const owner = ppl.find((p) => p.id === pot.owner);
      const working = !pot.inherited && !dead(owner, y + 1) && ageIn(owner, y) < owner.retireAge;
      const rm = (1 + pct(pot.growth)) ** (1 / 12) - 1;
      let monthly = 0;
      if (working) {
        const base = pensionMonthly(pot.rec, people);
        const salaryRise = pot.rec.contribMode === 'fixed' ? 1 : (1 + pct(a.salaryGrowth)) ** yrs;
        const salary = pensionablePay(pot.rec, owner);
        monthly = base * salaryRise;
        // Extra % of salary (slider) goes into the person's first pot.
        if (extra && pots.find((x) => x.owner === owner.id) === pot) monthly += (salary * (1 + pct(a.salaryGrowth)) ** yrs * extra) / 12;
      }
      // Part year when retiring mid-year.
      const workMonths = working ? Math.min(12, Math.max(0, Math.round((owner.retireAge - ageIn(owner, y)) * 12))) : 0;
      for (let m = 0; m < 12; m += 1) pot.balance = pot.balance * (1 + rm) + (m < workMonths ? monthly : 0);
    }
    const allRetiredBefore = ppl.every((p) => dead(p, y) || ageIn(p, y) >= p.retireAge);
    const savedReturn = Math.max(0, saved * pct(savedGrowth));
    saved = saved * (1 + pct(savedGrowth)) + (allRetiredBefore ? 0 : savedMonthly * 12);
    for (const o of others) o.balance = o.balance * (1 + pct(o.growth)) + (allRetiredBefore ? 0 : o.monthly * 12);

    const yEnd = y + 1;
    // Record pots at each person's retirement.
    for (const p of ppl) {
      if (atRetire[p.id] === undefined && !dead(p, yEnd) && ageIn(p, yEnd) >= p.retireAge) {
        const v = pots.filter((x) => x.owner === p.id).reduce((s, x) => s + x.balance, 0);
        atRetire[p.id] = { year: yEnd, pot: v, real: v / (1 + infl) ** (yEnd - year0) };
      }
    }

    // Spending in retirement and bucket-list costs.
    const deflate = (1 + infl) ** (yEnd - year0);
    const allRetired = ppl.every((p) => dead(p, yEnd) || ageIn(p, yEnd) >= p.retireAge);
    const alive = ppl.filter((p) => !dead(p, yEnd));
    const n = alive.length;
    const ab = abroadPlan && yEnd >= abroadPlan.from ? abroadPlan : null;
    const lumpBy = {};
    // Each person's income before tax this year (nominal): State Pension, DB pensions,
    // and once you've both retired the rental business; plus returns on taxed savings.
    const base = {};
    let fixedIncome = 0; // cash that arrives without touching savings or pensions
    // The rental business this year: rents rise at `rentGrowth` (default: inflation).
    const bizNow = !allRetired || !biz ? null
      : biz.props ? businessYear(biz, yEnd - year0, { rentF: (1 + rentGrowth) ** (yEnd - year0), costF: deflate })
        : { cash: num(biz.cash) * deflate, companyCash: num(biz.companyCash) * deflate, byPerson: Object.fromEntries(Object.entries(biz.byPerson || {}).map(([k, v]) => [k, { profit: num(v.profit) * deflate, interest: num(v.interest) * deflate }])) };
    // The limited company. Only its rental income comes out: the properties stay in it.
    // Until you've both retired (or if rental income isn't counted) its profit after
    // corporation tax stays in it as cash, earning interest (taxed in the company).
    // In retirement `a.companyMode` says what you take:
    // - 'needed' (default): only what your spending needs after State Pensions, final
    //   salary pensions and personally owned rents (worked out below, with its tax);
    //   pensions and savings cover anything more than the company has;
    // - 'all': this year's profit plus an equal share of what built up, so it's used up
    //   by the end of the plan without one big, highly taxed year;
    // - 'fixed': `a.companyDraw` a year in today's money.
    // The first money out repays your director's loans (tax-free), the rest is dividends.
    let coTaken = 0, coDraw = null, coAvail = 0, coForced = false;
    companyKept *= 1 + companyRate;
    const applyCo = (W) => {
      coTaken = W;
      companyKept = coAvail - W;
      coDraw = companyDraw(W, dlaLeft, alive.map((p) => p.id));
      if (coDraw.repaidTotal > 0) {
        dlaRepaidReal += coDraw.repaidTotal / deflate;
        if (dlaClearedYear === null && Object.values(dlaLeft).every((v) => v < 0.5)) dlaClearedYear = yEnd;
      }
    };
    if (bizNow) {
      const made = Math.max(0, num(bizNow.companyCash));
      coAvail = made + companyKept;
      // Option: empty the company over the low-tax years abroad (`a.abroad.coWindow`).
      const win = abroadPlan?.coWindow && ab ? windowLeft(yEnd) : 0;
      if (win > 0) { coForced = true; coWindowYears += 1; applyCo(Math.min(coAvail, made + companyKept / win)); } else if (companyMode === 'all') applyCo(Math.min(coAvail, made + companyKept / Math.max(1, endYear - yEnd + 1)));
      else if (companyMode === 'fixed') applyCo(Math.min(coAvail, Math.max(0, num(a.companyDraw)) * deflate));
      else companyKept = coAvail; // 'needed': decided once this year's spending is known
    } else if (propList.some((x) => x.company)) {
      const t = yEnd - year0;
      companyKept += Math.max(0, businessYear({ props: propList }, t, { rentF: (1 + rentGrowth) ** t, costF: deflate }).companyCash);
    }
    let stateIn = 0, dbIn = 0, workIn = 0;
    for (const p of ppl) {
      if (dead(p, yEnd)) { base[p.id] = { earned: 0, work: 0, property: 0, interest: 0, dividends: 0, savings: 0 }; continue; }
      // Working after retiring (`a.workIncome` a year before tax, today's money, from the
      // retirement age until `a.workUntil`), counted once you've both retired. It stops
      // if you move abroad: retirement visas usually don't allow work.
      const work = allRetired && !ab && ageIn(p, yEnd) >= p.retireAge && ageIn(p, yEnd) < num(a.workUntil?.[p.id]) ? Math.max(0, num(a.workIncome?.[p.id])) * deflate : 0;
      workIn += work;
      let earned = ageIn(p, yEnd) >= p.spa ? p.statePension * deflate : 0;
      // A State Pension paid in a "frozen" country stays at the rate when you left (or
      // first claimed there) and never rises again.
      if (earned && ab && ab.country.frozen) {
        const fy = Math.max(ab.from, year0 + Math.ceil(p.spa - p.age0));
        const frozen = p.statePension * (1 + infl) ** (Math.min(fy, yEnd) - year0);
        statePensionLost += (earned - frozen) / deflate;
        earned = frozen;
      }
      stateIn += earned;
      for (const d of dbs) if ((d.owner || ppl[0].id) === p.id && ageIn(p, yEnd) >= d.from) { earned += d.income * deflate; dbIn += d.income * deflate; }
      const bp = { profit: 0, interest: 0, ...(bizNow?.byPerson?.[p.id] || {}) };
      if (death && p.id === survivor.id && yEnd >= death.year) {
        // The survivor gets a share of the other's final-salary pension, and their rental share.
        const other = ppl.find((x) => x.id === death.id);
        for (const d of dbs) if (d.owner === death.id && ageIn(other, yEnd) >= Math.min(d.from, ageIn(other, death.year))) { const v = d.income * deflate * pct(death.dbPct); earned += v; dbIn += v; }
        const ob = bizNow?.byPerson?.[death.id] || {};
        bp.profit += num(ob.profit); bp.interest += num(ob.interest);
      }
      // Your UK home let out while you live abroad: its rent, shared between you.
      if (ab && num(ab.letRent) > 0) bp.profit += (num(ab.letRent) * 12 * deflate) / n;
      base[p.id] = {
        earned, work, property: num(bp.profit), interest: num(bp.interest),
        dividends: coDraw ? coDraw.dividends[p.id] || 0 : 0,
        savings: afterTax ? (savedReturn * taxedShare) / n : 0,
      };
      fixedIncome += earned + work;
    }
    if (allRetired) {
      if (bizNow) fixedIncome += bizNow.cash - Math.max(0, num(bizNow.companyCash)) + coTaken;
      else if (num(a.businessIncome)) fixedIncome += num(a.businessIncome) * deflate; // already after tax
    }
    const rules = rulesForYear(yEnd, infl);
    const date = new Date(`${yEnd}-06-01T00:00:00`);
    // One person's income tax: UK rules, or once you've moved abroad the UK tax that's
    // still due (on UK rents; Thailand: pensions too) plus the new country's tax, less
    // credit for the UK tax on income both countries tax.
    const taxOf = (pid, b, taxable = 0, free = 0) => {
      const p = ppl.find((x) => x.id === pid);
      const wk = num(b.work);
      if (!ab) {
        // Earnings are taxed like other income, plus National Insurance before State Pension age.
        const r = personIncomeTax({ ...b, earned: b.earned + wk + taxable, date }, rules);
        const ni = wk > 0 && ageIn(p, yEnd) < p.spa ? employeeNI(wk, rules) : 0;
        return ni ? { ...r, tax: r.tax + ni, ni, income: r.income } : r;
      }
      const c = ab.country;
      const ukPension = c.ukTaxes.includes('pension');
      const uk = personIncomeTax({ earned: ukPension ? b.earned + taxable : 0, property: b.property, date }, rules);
      const inc = {
        pension: (b.earned + taxable) / deflate,
        lump: taxesLump(c, ab.regime) ? (free + (lumpBy[pid] || 0)) / deflate : 0,
        rent: b.property / deflate, divs: b.dividends / deflate, interest: b.savings / deflate,
      };
      const ctx = { age: ageIn(p, yEnd), years: yEnd - ab.from, year: yEnd, regime: ab.regime, status: ab.status?.[pid], remit: ab.remit, fx: c.fx / (1 + num(ab.fxShift)) };
      const all = c.local(inc, ctx) * deflate;
      const notUk = c.local({ ...inc, rent: 0, pension: ukPension ? 0 : inc.pension }, ctx) * deflate;
      const local = Math.max(notUk, all - uk.tax);
      const income = b.earned + taxable + free + b.property + b.dividends + b.savings;
      return { ...uk, tax: uk.tax + local, uk: uk.tax, local, income };
    };
    // Tax for everyone given pension withdrawals { id: gross }.
    const taxFor = (draws = {}) => {
      const byPerson = {};
      let total = 0;
      for (const p of ppl) {
        const b = base[p.id];
        const w = draws[p.id] || 0;
        const taxable = w * (1 - lumpTaxFree(p.id));
        const r = taxOf(p.id, b, taxable, w - taxable);
        byPerson[p.id] = { ...r, income: ab ? r.income : r.income + (w - taxable), pension: w };
        total += r.tax;
      }
      return { total, byPerson };
    };
    // Die with Zero spending pattern: spend most in the active "go-go" years, less
    // in the "slow-go" years (75+) and the "no-go" years (85+), by the older person's age.
    const oldest = Math.max(...alive.map((p) => ageIn(p, yEnd)));
    const phase = spendPhase(a, oldest);
    // Care in the last years of the plan (today's money a year), on top of spending.
    const careYears = Math.max(0, Math.round(num(a.careYears ?? 3)));
    const careCost = allRetired && num(a.careCost) > 0 && yEnd > endYear - careYears ? num(a.careCost) * deflate : 0;
    const bucketCost = bucket.filter((b) => num(b.year) === yEnd).reduce((s, b) => s + num(b.cost) * deflate, 0);
    // Tax-free lump sums this year.
    let lumpThisYear = 0;
    for (const p of ppl) {
      const share = Math.min(25, Math.max(0, num(lumpPct[p.id]))) / 100;
      if (!share || lumps[p.id] || dead(p, yEnd) || !lumpDue(p, yEnd)) continue;
      const own = pots.filter((x) => x.owner === p.id);
      const total = own.reduce((t, x) => t + x.balance, 0);
      const amount = Math.min(total * share, lumpCap); // the allowance is a fixed sum, not raised with inflation
      if (amount <= 0) continue;
      for (const pot of own) pot.balance -= amount * (pot.balance / total);
      // What is left of the 25% tax-free entitlement for later withdrawals.
      lumps[p.id] = { year: yEnd, amount, real: amount / deflate, taxFreeLeft: Math.max(0, 0.25 - amount / total) / (1 - amount / total || 1) };
      lumpThisYear += amount;
      lumpBy[p.id] = amount;
    }
    let lumpToDebts = 0;
    if (lumpThisYear > 0) {
      let left = lumpThisYear;
      if (a.lumpUse === 'debts') {
        // Clear whole debts, highest interest rate first, as far as the lump sums go.
        const on = new Date(`${yEnd}-01-01T00:00:00`);
        for (const x of debtList.filter((x) => !x.cleared).sort((p, q) => num(q.d.rate) - num(p.d.rate))) {
          const bal = debtBalanceOn(x.d, on, now);
          if (bal > 0 && bal <= left) { left -= bal; lumpToDebts += bal; x.cleared = true; }
        }
      }
      if (a.lumpUse !== 'spend') saved += left; // the rest goes into savings
    }
    if (hs && yEnd === Math.max(year0 + 1, num(hs.year))) {
      const t = yEnd - year0;
      const value = homes.reduce((s, h) => s + h.value * (1 + pct(h.growth)) ** t, 0);
      const g = homes[0].growth;
      const costs = value * SELLING_COSTS;
      const on = new Date(`${yEnd}-01-01T00:00:00`);
      let mortgage = 0;
      for (const x of debtList.filter((x) => !x.cleared && x.d.type === 'mortgage')) { mortgage += debtBalanceOn(x.d, on, now); x.cleared = true; }
      // Mortgages not in the plan's debts (when debts are left out) are still paid off from the sale.
      if (!debtList.length) mortgage = allDebts.filter((d) => d.type === 'mortgage').reduce((s2, d) => s2 + debtBalanceOn(d, on, now), 0);
      for (const d of allDebts.filter((d) => d.type === 'mortgage')) soldDebts.add(d);
      const newHome = hs.mode === 'downsize' ? Math.max(0, num(hs.newHome)) * (1 + pct(g)) ** t : 0;
      const sdlt = newHome ? stampDuty(newHome) : 0;
      const buyCosts = newHome ? newHome * BUYING_COSTS : 0;
      const released = value - costs - mortgage - newHome - sdlt - buyCosts;
      saved += released;
      homes = newHome ? [{ value: Math.max(0, num(hs.newHome)), growth: g }] : [];
      if (hs.mode === 'rent') rentMonthly = Math.max(0, num(hs.rent));
      homeSale = { year: yEnd, mode: hs.mode, value, costs, mortgage, newHome, stampDuty: sdlt, buyCosts, released, deflate, rent: rentMonthly, ages: Object.fromEntries(ppl.map((p) => [p.id, Math.floor(ageIn(p, yEnd))])) };
    }
    const rentCost = rentMonthly && allRetired ? rentMonthly * 12 * deflate : 0;
    // Life insurance premiums still running once you've both retired (before that they
    // come out of salaries). Premiums usually stay the same in money terms.
    const insuranceCost = allRetired ? life.filter((l) => lifeRunning(l, yEnd) && !(death && yEnd >= death.year && (l.covered === death.id || l.covered === 'joint'))).reduce((t, l) => t + l.premium, 0) : 0;
    const debt = { payments: 0, lumpSum: 0 };
    for (const x of debtList) {
      if (x.cleared) continue;
      const row = x.sched[yEnd];
      if (row) { debt.payments += row.payments; debt.lumpSum += row.lumpSum; }
    }
    const debtCost = (allRetired ? debt.payments : 0) + debt.lumpSum + rentCost + insuranceCost; // rent and life insurance premiums count here too
    // Once you've both retired the spending target is after tax, so the tax on your
    // income is part of what has to be paid for.
    const taxOn = afterTax && allRetired;
    let tax0 = afterTax ? taxFor().total : 0;
    const alone = death && yEnd >= death.year ? pct(death.spendPct) : 1; // a survivor spends less than a couple
    // Abroad: the cost of living there instead (a weaker pound makes it dearer), plus
    // health insurance for each of you and flights home. Travelling from a UK base:
    // the extra cost of the trips each year, until the older of you reaches `until`.
    let extras = 0;
    if (allRetired && ab) {
      const fxF = 1 + num(ab.fxShift);
      extras = (alive.reduce((s, p) => s + healthCost(ab.country, ageIn(p, yEnd)), 0) + num(ab.country.flights)) * fxF * deflate;
      abroadExtras += extras / deflate;
    }
    const travel = allRetired && a.travel && oldest < num(a.travel.until || 200) ? num(a.travel.amount) * deflate : 0;
    const abroadLiving = !!(ab && ab.spend !== undefined);
    const living = abroadLiving ? num(ab.spend) * (1 + num(ab.fxShift)) : num(a.targetIncome);
    // The spending you set is everything you spend in a year: mortgage and loan payments,
    // life insurance and rent come out of it, and what's left is for living. (Abroad, the
    // country's cost of living is living only, so UK payments are on top.) If the payments
    // are more than it, they're still paid: overBudget says by how much.
    const budget = allRetired ? living * phase * alone * deflate : 0;
    const committed = allRetired && !abroadLiving ? debt.payments + rentCost + insuranceCost : 0;
    const overBudget = Math.max(0, committed - budget);
    const spend = allRetired ? Math.max(0, budget - committed) + careCost + extras + travel : 0;
    // What's left of this year's spending after the income that comes in anyway (State
    // Pensions, final salary pensions, work, rent, and the company if it pays out All or a
    // set amount) is taken from the company (when "As needed"), pensions and savings, in
    // the order or split you choose (a.drawPlan), each up to its yearly limit.
    const coFlex = !!(bizNow && companyMode === 'needed' && !coForced);
    const ids = ppl.map((p) => p.id);
    let pensionDrawn = {};
    const setDividends = (W) => {
      const d = W > 0 ? companyDraw(W, { ...dlaLeft }, ids) : null;
      for (const p of ppl) base[p.id].dividends = d ? d.dividends[p.id] || 0 : 0;
    };
    const taxNow = () => (afterTax ? taxFor(pensionDrawn).total : 0);
    if (coFlex) setDividends(0);
    tax0 = afterTax ? taxFor().total : 0;
    let need = allRetired
      ? Math.max(0, spend + (taxOn ? tax0 : 0) - fixedIncome) + bucketCost + debtCost
      : bucketCost + debtCost;
    let drawn = 0;
    let fromSavings = 0;
    let coW = 0;
    const takenBy = { company: 0, pensions: 0, savings: 0 };
    const openPots = () => pots.filter((pot) => { const o = ppl.find((p) => p.id === pot.owner); return (pot.inherited || ageIn(o, yEnd) >= a.accessAge) && pot.balance > 0; });
    const withPrev = (d) => { const o = { ...pensionDrawn }; for (const [k, v] of Object.entries(d)) o[k] = (o[k] || 0) + v; return o; };
    // Gross pension withdrawals (at most `capGross`) that leave `net` after the extra tax,
    // shared between you so your taxable incomes stay as level as the pots allow.
    const pensionFor = (net, capGross) => {
      const avail = {};
      for (const pot of openPots()) avail[pot.owner] = (avail[pot.owner] || 0) + pot.balance;
      const cap = Math.min(capGross, Object.values(avail).reduce((s, v) => s + v, 0));
      const split = (W) => splitDraw(W, Object.keys(avail).map((id) => {
        const b = base[id];
        return { id, avail: avail[id], level: b.earned + b.property + b.dividends + b.savings + (pensionDrawn[id] || 0) * (1 - lumpTaxFree(id)), f: 1 - lumpTaxFree(id) };
      }));
      const before = taxNow();
      let W = Math.min(net, cap);
      if (taxOn) {
        for (let i = 0; i < 30; i += 1) {
          const next = Math.min(cap, net + taxFor(withPrev(split(W))).total - before);
          if (Math.abs(next - W) < 0.5) { W = next; break; }
          W = next;
        }
      }
      W = Math.max(0, W);
      const draws = W > 0 ? split(W) : {};
      const extra = taxOn ? taxFor(withPrev(draws)).total - before : 0;
      return { draws, gross: W, net: W - extra };
    };
    const takePensions = (target, capGross) => {
      if (target <= 0.5 || capGross <= 0.5) return 0;
      const r = pensionFor(target, capGross);
      for (const [id, w] of Object.entries(r.draws)) {
        const own = openPots().filter((pot) => pot.owner === id);
        const total = own.reduce((s, x) => s + x.balance, 0);
        for (const pot of own) pot.balance -= w * (pot.balance / total || 0);
      }
      pensionDrawn = withPrev(r.draws);
      drawn += r.gross; takenBy.pensions += r.gross;
      return r.net;
    };
    const takeSavings = (target, cap) => {
      const t = Math.max(0, Math.min(Math.max(0, saved), target, cap));
      saved -= t; drawn += t; fromSavings += t; takenBy.savings += t;
      return t;
    };
    // The company: the director's loan comes back first (tax-free), then dividends.
    const takeCompany = (target, cap) => {
      if (!coFlex || target <= 0.5) return 0;
      const room = Math.min(cap, coAvail - coW);
      if (room <= 0.5) return 0;
      const before = taxNow();
      const taxWith = (X) => { setDividends(coW + X); const t = taxNow(); setDividends(coW); return t; };
      let X = Math.min(target, room);
      for (let i = 0; i < 40; i += 1) {
        const next = Math.min(room, Math.max(0, target + (taxOn ? taxWith(X) - before : 0)));
        if (Math.abs(next - X) < 0.5) { X = next; break; }
        X = next;
      }
      coW += X; setDividends(coW); takenBy.company += X;
      return X - (taxOn ? taxNow() - before : 0);
    };
    const plan = drawPlanOf(a, coFlex);
    const capOf = (k) => (plan.caps[k] > 0 ? plan.caps[k] * deflate : Infinity) - takenBy[k];
    const take = (k, target) => {
      const got = k === 'company' ? takeCompany(target, capOf(k)) : k === 'pensions' ? takePensions(target, capOf(k)) : takeSavings(target, capOf(k));
      need -= got;
      return got;
    };
    if (need > 0) {
      if (plan.mode === 'split') {
        // Each source pays its share; what one can't pay (empty, capped, or a pension
        // that can't be touched yet) comes from the others, biggest share first.
        const total = need;
        for (const k of plan.order) take(k, total * plan.split[k]);
        for (const k of plan.order.slice().sort((x, y) => plan.split[y] - plan.split[x])) if (need > 0.5) take(k, need);
      } else {
        for (const k of plan.order) if (need > 0.5) take(k, need);
      }
    }
    if (coFlex) {
      applyCo(coW);
      for (const p of ppl) base[p.id].dividends = coDraw.dividends[p.id] || 0;
      fixedIncome += coW;
    }
    tax0 = afterTax ? taxFor().total : 0;
    if (need > 1 && (allRetired || debt.lumpSum > 0)) { shortfallYears += 1; if (ranOut === null) ranOut = yEnd; }
    // Tax this year. Before you've both retired only tax on savings returns is counted
    // here (paid from savings); salaries are taxed before they reach the plan.
    const t = afterTax ? taxFor(pensionDrawn) : { total: 0, byPerson: {} };
    // What the dividends added to tax: tax with them less tax without them.
    let divTax = 0;
    if (coDraw && coTaken - coDraw.repaidTotal > 0.5) {
      coDivReal += (coTaken - coDraw.repaidTotal) / deflate;
      if (afterTax) {
        for (const p of ppl) {
          const b = base[p.id];
          if (!b || !b.dividends) continue;
          const w = pensionDrawn[p.id] || 0;
          const taxable = w * (1 - lumpTaxFree(p.id));
          divTax += taxOf(p.id, b, taxable, w - taxable).tax - taxOf(p.id, { ...b, dividends: 0 }, taxable, w - taxable).tax;
        }
        coDivTaxReal += divTax / deflate;
      }
    }
    if (coDraw) coLoanReal += coDraw.repaidTotal / deflate;
    let tax = 0;
    let taxBy = null;
    if (taxOn) {
      tax = t.total;
      taxBy = t.byPerson;
      lifetimeTax += tax / deflate;
      lifetimeTaxNominal += tax;
      if (ab) for (const r of Object.values(taxBy)) { ukTaxAbroad += (r.uk || 0) / deflate; localTaxAbroad += (r.local || 0) / deflate; }
    } else if (afterTax) {
      for (const p of ppl) {
        const working = ageIn(p, yEnd) < p.retireAge;
        const earned = working ? Math.max(0, num(p.salary) + num(p.bonus)) * (1 + pct(a.salaryGrowth)) ** (yEnd - year0) : base[p.id].earned + (pensionDrawn[p.id] || 0) * (1 - lumpTaxFree(p.id));
        const withSav = personIncomeTax({ earned, savings: base[p.id].savings, date }, rules).tax;
        tax += withSav - personIncomeTax({ earned, date }, rules).tax;
      }
      saved = Math.max(0, saved - tax);
    }
    // Taxable retirement income per person (nominal).
    const taxable = {};
    for (const p of ppl) {
      const b = base[p.id];
      const inc = b.earned + (pensionDrawn[p.id] || 0) * (1 - lumpTaxFree(p.id)) + (allRetired ? b.property + b.dividends : 0) + b.savings;
      taxable[p.id] = ageIn(p, yEnd) >= p.retireAge ? inc : null;
    }
    const pensionGross = Object.values(pensionDrawn).reduce((s, v) => s + v, 0);
    const gross = allRetired ? fixedIncome + pensionGross + fromSavings : 0;
    // Income left over after tax and spending (e.g. rents and pensions paying more than
    // you spend) goes into savings rather than disappearing.
    const surplus = allRetired ? Math.max(0, gross - (taxOn ? tax : 0) - spend - bucketCost - debtCost) : 0;
    if (surplus > 1) saved += surplus;
    // Where the year's income came from (nominal, before tax), once you've both retired.
    const rentals = bizNow ? Math.max(0, bizNow.cash - Math.max(0, num(bizNow.companyCash))) : 0;
    const income = allRetired ? {
      work: workIn, state: stateIn, db: dbIn, pension: pensionGross, savings: fromSavings, rentals,
      loan: coDraw ? coDraw.repaidTotal : 0, dividends: coDraw ? coTaken - coDraw.repaidTotal : 0,
      business: !bizNow && num(a.businessIncome) ? num(a.businessIncome) * deflate : 0,
    } : null;
    snapshot(yEnd, { budget, committed, overBudget, abroad: !!ab, abroadCost: extras, travel, rentCost, insuranceCost, careCost, phase, income, surplus, companyKept, drawn, fixedIncome, bucketCost, debtCost, lumpSum: debt.lumpSum, taxFreeCash: lumpThisYear, lumpToDebts, dlaRepaid: coDraw ? coDraw.repaidTotal : 0, pensionDrawn, fromSavings, taxable, tax, taxBy, gross, net: gross - (taxOn ? tax : 0), spend, shortfall: need > 1 ? need : 0 });
  }

  const retireYear = lastRetireYear;
  const atLast = years.find((y) => y.year === retireYear) || years[years.length - 1];
  const potsAtLast = atLast.total;
  // Years where the mortgage, loans, insurance and rent are more than the spending you
  // set (which is meant to cover them): the first, how much, and the least that covers them all.
  const over = years.filter((y) => y.overBudget > 0.5);
  const overBudget = over.length ? {
    year: over[0].year, years: over.length,
    committedReal: over[0].committed / over[0].deflate, budgetReal: over[0].budget / over[0].deflate,
    needed: Math.ceil(Math.max(...over.map((y) => (y.budget > 0 ? num(a.targetIncome) * (y.committed / y.budget) : 0))) / 1000) * 1000,
  } : null;
  const summary = {
    overBudget,
    retireYear,
    atRetire,
    totalAtRetire: potsAtLast,
    totalAtRetireReal: potsAtLast / atLast.deflate,
    // A rough sustainable income: 4% of the pot plus state and DB pensions, today's money.
    incomeReal: (potsAtLast / atLast.deflate) * 0.04
      + ppl.reduce((s, p) => s + p.statePension, 0)
      + dbs.reduce((s, d) => s + d.income, 0)
      + (biz ? num(biz.cash) : num(a.businessIncome)),
    ranOut,
    ranOutAges: ranOut ? Object.fromEntries(ppl.map((p) => [p.id, Math.floor(ageIn(p, ranOut))])) : null,
    shortfallYears,
    homeSale,
    death: deathEvent,
    lumps,
    // Income and tax in the first year you've both retired, and tax over retirement.
    retiredTax: (() => {
      const y = years.find((x) => x.taxBy);
      if (!y) return null;
      const income = Object.values(y.taxBy).reduce((s, v) => s + v.income, 0);
      return { year: y.year, gross: y.gross, tax: y.tax, net: y.net, grossReal: y.gross / y.deflate, taxReal: y.tax / y.deflate, netReal: y.net / y.deflate, income, effective: income > 0 ? y.tax / income : 0, byPerson: y.taxBy };
    })(),
    lifetimeTax,
    abroad: abroadPlan ? { ukTax: ukTaxAbroad, localTax: localTaxAbroad, statePensionLost, extras: abroadExtras, windowYears: coWindowYears, ...(() => { for (let y = abroadPlan.from; y <= endYear; y += 1) if (divLow(y)) return { lowTaxFrom: y, lowTaxYears: windowLeft(y) }; return { lowTaxFrom: null, lowTaxYears: 0 }; })() } : null,
    company: { dividendsReal: coDivReal, loanReal: coLoanReal, dividendTaxReal: coDivTaxReal, keptAtEndReal: companyKept / ((1 + infl) ** (endYear - year0)) },
    lifetimeTaxNominal,
    companyKeptAtEnd: companyKept,
    // Director's loans repaid tax-free from the company's cash in retirement.
    dla: dlaStart > 0 ? { owed: dlaStart, repaidReal: dlaRepaidReal, clearedYear: dlaClearedYear, left: Object.values(dlaLeft).reduce((t, v) => t + v, 0) } : null,
    // Everything you own, personal and business: now, when you've both retired and at
    // the end of the plan (nominal, and `real` in today's money).
    assets: (() => {
      const at = (y) => ({ year: y.year, ...y.assets, real: Object.fromEntries(Object.entries(y.assets).map(([k, v]) => [k, v / y.deflate])) });
      return { now: at(years[0]), atRetire: at(atLast), atEnd: at(years[years.length - 1]) };
    })(),
    // The property business: now, when you've both retired and at the end of the plan
    // (nominal and today's money), and the cash it makes over your retirement.
    property: propList.length ? (() => {
      const at = (y) => (y && y.property ? { year: y.year, ...y.property, real: Object.fromEntries(Object.entries(y.property).map(([k, v]) => [k, v / y.deflate])) } : null);
      const last = years[years.length - 1];
      const retired = years.filter((y) => y.year > retireYear);
      return {
        count: propList.length,
        now: at(years[0]),
        atRetire: at(atLast),
        atEnd: at(last),
        incomeInRetirementReal: retired.reduce((t, y) => t + Math.max(0, y.property.cash) / y.deflate, 0),
        incomeInRetirement: retired.reduce((t, y) => t + Math.max(0, y.property.cash), 0),
        growth: num(a.propertyGrowth ?? 3),
      };
    })() : null,
    // What is left at the end of the plan, in today's money.
    leftAtEnd: years[years.length - 1].real,
    leftPensionsAtEnd: Object.values(years[years.length - 1].byPerson).reduce((s, v) => s + v, 0) / years[years.length - 1].deflate,
  };
  const out = { years, people: ppl, summary };
  summary.shortfall = shortfallInfo(out, num(a.accessAge) || 57);
  return out;
}

/** A buy-to-let mortgage in year `t` from now: payments made and the interest in them. */
function mortgageYear(m, t) {
  if (!m || !m.balance) return { paid: 0, interest: 0 };
  const r = m.rate / 12;
  if (m.repayment && m.years > 0) {
    const n = m.years * 12;
    const P = m.payment > 0 ? m.payment : (r ? (m.balance * r) / (1 - (1 + r) ** -n) : m.balance / n);
    const bal = (k) => (k >= n ? 0 : Math.max(0, r ? m.balance * (1 + r) ** k - (P * ((1 + r) ** k - 1)) / r : m.balance - P * k));
    const from = 12 * (t - 1);
    const to = Math.min(12 * t, n);
    if (from >= n) return { paid: 0, interest: 0 }; // paid off
    const paid = P * (to - from);
    return { paid, interest: Math.max(0, paid - (bal(from) - bal(to))) };
  }
  const P = m.payment > 0 ? m.payment : m.balance * r;
  return { paid: P * 12, interest: P * 12 }; // interest only: the payment stays the same
}

/**
 * The rental business in year `t` from now (nominal pounds), from businessFlows():
 * rents (and the management fee) rise by `rentF`, other running costs by `costF`
 * (inflation), and mortgage payments stay as they are until a repayment mortgage is
 * paid off. A company pays corporation tax on its profit after mortgage interest.
 * Returns { cash, companyCash, byPerson: { id: { profit, interest } } }.
 */
export function businessYear(biz, t, { rentF = 1, costF = 1 } = {}) {
  const byPerson = {};
  let personalCash = 0, coProfit = 0, coCash = 0;
  for (const x of biz.props || []) {
    const rent = x.rent * rentF;
    const costs = rent * x.mgmtPct + x.fixed * costF;
    const mg = mortgageYear(x.mortgage, t);
    if (x.company) { coProfit += rent - costs - mg.interest; coCash += rent - costs - mg.paid; continue; }
    personalCash += rent - costs - mg.paid;
    for (const id of x.owners) {
      const b = byPerson[id] || (byPerson[id] = { profit: 0, interest: 0 });
      b.profit += (rent - costs) / x.owners.length;
      b.interest += mg.interest / x.owners.length;
    }
  }
  const companyCash = Math.max(0, coCash - corporationTax(coProfit));
  return { cash: personalCash + companyCash, companyCash, byPerson };
}

/**
 * Share a gross pension withdrawal `W` between people so their taxable incomes are as
 * level as possible: `people` = [{ id, level (taxable income before it), f (taxable
 * share of a withdrawal), avail (most that can come from their pots) }].
 */
/**
 * Where the rest of retirement spending comes from, after income that comes in anyway:
 * { mode: 'order' | 'split', order: [...], caps: { source: today's money a year or 0 },
 *   split: { source: share 0..1 } } over 'company' (only when it pays "As needed"),
 * 'pensions' and 'savings'. Without a plan: the company first, then pensions or savings
 * as `drawOrder` says (pensions first by default).
 */
export const DRAW_SOURCES = ['company', 'pensions', 'savings'];
export function drawPlanOf(a, withCompany = true) {
  const dp = a.drawPlan || {};
  const def = ['company', ...(a.drawOrder === 'savings' ? ['savings', 'pensions'] : ['pensions', 'savings'])];
  let order = Array.isArray(dp.order) ? dp.order.filter((k) => DRAW_SOURCES.includes(k)) : def;
  for (const k of def) if (!order.includes(k)) order.push(k);
  order = [...new Set(order)];
  if (!withCompany) order = order.filter((k) => k !== 'company');
  const caps = Object.fromEntries(DRAW_SOURCES.map((k) => [k, Math.max(0, num(dp.caps?.[k]))]));
  const raw = Object.fromEntries(order.map((k) => [k, Math.max(0, num(dp.split?.[k] ?? (k === 'company' ? 40 : k === 'pensions' ? 40 : 20)))]));
  const sum = Object.values(raw).reduce((t, v) => t + v, 0) || 1;
  const split = Object.fromEntries(order.map((k) => [k, raw[k] / sum]));
  return { mode: dp.mode === 'split' ? 'split' : 'order', order, caps, split };
}

export function splitDraw(W, people) {
  const cap = people.reduce((s, p) => s + p.avail, 0);
  if (W >= cap) return Object.fromEntries(people.map((p) => [p.id, p.avail]));
  const f = (p) => Math.max(0.01, p.f);
  const at = (L) => Object.fromEntries(people.map((p) => [p.id, Math.min(p.avail, Math.max(0, (L - p.level) / f(p)))]));
  const total = (o) => Object.values(o).reduce((s, v) => s + v, 0);
  let lo = 0;
  let hi = Math.max(...people.map((p) => p.level + f(p) * Math.min(p.avail, W)));
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (total(at(mid)) < W) lo = mid; else hi = mid;
  }
  const out = at(hi);
  const sum = total(out);
  return sum > 0 ? Object.fromEntries(Object.entries(out).map(([k, v]) => [k, (v * W) / sum])) : out;
}

/**
 * Tax calculator: the income tax on what you take a year in retirement (today's money,
 * today's thresholds, property rates from April 2027):
 * - `gross` from pensions, shared between you to use both allowances (25% tax-free,
 *   or what's left of it after tax-free cash);
 * - `savings` taken from savings and ISAs: the withdrawal isn't taxed, but the
 *   interest on savings outside ISAs and Premium Bonds is (after the savings allowances);
 * - `business` taken from the rental business (null = its whole cash flow): from
 *   personally owned rentals it's taxed as property income, from a company as dividends
 *   (shared equally), in proportion to where the cash comes from;
 * - State Pensions (if `statePension`) and DB pensions.
 * Tax is put against each source in the UK order: pensions, then rentals, savings
 * interest, dividends. Returns { gross, tax, net, income, effective, marginal (on the
 * next £1,000 from pensions), sources: { state, pension, savings, business: { gross,
 * tax, net } }, savingsInterest, byPerson: { id: { pension, taxable, income, tax,
 * effective, marginal, band, sources, savings, cash, net } } }.
 * `perPerson` = { id: { pension, savings } } sets each person's withdrawals instead
 * (then `gross` and `savings` are their totals).
 */
export function drawdownTax(people, records, a = {}, { gross = 0, savings = 0, business = null, statePension = true, perPerson = null, now = new Date() } = {}) {
  const date = new Date(Math.max(now, new Date(`${RULES.propertyRates.from}T00:00:00`)));
  const n = people.length || 1;
  const biz = a.business || null;
  const lumpPct = a.lumpPct || {};
  const potsBy = {};
  for (const r of records.filter((x) => x.kind === 'pension' && x.type !== 'db')) {
    const id = people.some((p) => p.id === r.owner) ? r.owner : people[0]?.id;
    potsBy[id] = (potsBy[id] || 0) + num(r.value);
  }
  const anyPots = Object.values(potsBy).some((v) => v > 0);
  // Interest on savings outside ISAs, by owner (joint accounts shared equally).
  const interestBy = Object.fromEntries(people.map((p) => [p.id, 0]));
  for (const r of records.filter((x) => x.kind === 'account' && x.inRetirement && !BELONGINGS.includes(x.type) && x.scope !== 'business' && !TAX_FREE_ACCOUNTS.includes(x.type))) {
    const g = r.growth !== undefined && r.growth !== '' ? num(r.growth) : Math.min(num(a.growth ?? DEFAULT_ASSUMPTIONS.growth), 3);
    const amt = Math.max(0, num(r.balance)) * pct(g);
    const owners = people.some((p) => p.id === r.owner) ? [r.owner] : people.map((p) => p.id);
    for (const id of owners) interestBy[id] += amt / owners.length;
  }
  // Where business money comes from: personally owned rentals or the company.
  const bizCash = biz ? num(biz.cash) : 0;
  const coCash = biz ? Math.max(0, num(biz.companyCash)) : 0;
  const personalCash = Math.max(0, bizCash - coCash);
  const B = business === null || business === undefined ? Math.max(0, bizCash) : Math.max(0, num(business));
  const fromCo = personalCash + coCash > 0 ? coCash / (personalCash + coCash) : 1;
  const scaleP = personalCash > 0 ? (B * (1 - fromCo)) / personalCash : 0;
  // From the company: repays your director's loans first (tax-free), then dividends.
  const coDraw = companyDraw(B * fromCo, a.dlaOwed ? { ...a.dlaOwed } : dlaOwed(people, records), people.map((p) => p.id));
  const info = people.map((p) => {
    const retireAge = num(a.retireAges?.[p.id]) || num(p.retireAge) || 67;
    let earned = statePension ? (p.statePension === undefined || p.statePension === '' ? 12548 : num(p.statePension)) : 0;
    for (const d of records.filter((x) => x.kind === 'pension' && x.type === 'db' && (x.owner || people[0].id) === p.id)) {
      if (statePension || (num(d.dbAge) || 67) <= retireAge) earned += num(d.dbIncome);
    }
    const bp = biz?.byPerson?.[p.id] || {};
    const s = Math.min(25, Math.max(0, num(lumpPct[p.id]))) / 100;
    const taxFree = s ? Math.max(0, 0.25 - s) / (1 - s) : 0.25;
    const b = { earned, property: Math.max(0, num(bp.profit)) * scaleP, interest: Math.max(0, num(bp.interest)) * scaleP, savings: interestBy[p.id], dividends: coDraw.dividends[p.id] };
    return { p, b, f: 1 - taxFree, avail: anyPots ? potsBy[p.id] || 0 : Infinity };
  });
  const stateGross = info.reduce((t, x) => t + x.b.earned, 0);
  const manual = perPerson && typeof perPerson === 'object';
  if (manual) {
    gross = people.reduce((t, p) => t + Math.max(0, num(perPerson[p.id]?.pension)), 0);
    savings = people.reduce((t, p) => t + Math.max(0, num(perPerson[p.id]?.savings)), 0);
  }
  const sav = Math.max(0, num(savings));
  // Each person's share of the business cash (rentals by ownership, dividends equally).
  const profitAll = info.reduce((t, x) => t + x.b.property, 0);
  const bizCashOf = (x) => (profitAll > 0 ? (B * (1 - fromCo) * x.b.property) / profitAll : 0) + x.b.dividends + coDraw.repaid[x.p.id];
  const run = (W, bump = null) => {
    const draws = manual
      ? Object.fromEntries(people.map((p) => [p.id, Math.max(0, num(perPerson[p.id]?.pension)) + (bump === p.id ? 1000 : 0)]))
      : splitDraw(W, info.map((x) => ({ id: x.p.id, avail: x.avail === Infinity ? W : x.avail, level: x.b.earned + x.b.property + x.b.dividends + x.b.savings, f: x.f })));
    const byPerson = {};
    const src = { state: 0, pension: 0, savings: 0, business: 0 };
    let tax = 0, income = 0;
    for (const x of info) {
      const w = draws[x.p.id] || 0;
      const e = x.b.earned + w * x.f;
      // Tax put against each source in turn.
      const t1 = personIncomeTax({ earned: x.b.earned, date }).tax;
      const t2 = personIncomeTax({ earned: e, date }).tax;
      const t3 = personIncomeTax({ earned: e, property: x.b.property, interest: x.b.interest, date }).tax;
      const t4 = personIncomeTax({ earned: e, property: x.b.property, interest: x.b.interest, savings: x.b.savings, date }).tax;
      const r = personIncomeTax({ ...x.b, earned: e, date });
      const sources = { state: t1, pension: t2 - t1, business: t3 - t2 + (r.tax - t4), savings: t4 - t3 };
      for (const k of Object.keys(src)) src[k] += sources[k];
      const taxable = r.income;
      const all = taxable + w * (1 - x.f);
      const band = taxable > RULES.additionalRateStart ? 'additional' : taxable > RULES.higherRateStart ? 'higher' : taxable > RULES.personalAllowance ? 'basic' : 'none';
      const savTaken = manual ? Math.max(0, num(perPerson[x.p.id]?.savings)) : sav / n;
      const cash = x.b.earned + w + savTaken + bizCashOf(x);
      byPerson[x.p.id] = { pension: w, taxable, income: all, tax: r.tax, effective: all > 0 ? r.tax / all : 0, marginal: r.marginal, band, sources, savings: savTaken, cash, net: cash - r.tax };
      tax += r.tax; income += all;
    }
    return { tax, income, byPerson, src };
  };
  const g = Math.max(0, num(gross));
  const r = run(g);
  // Next £1,000: shared as usual, or (set by hand) taken by whoever pays least on it.
  const next = manual
    ? people.map((p) => run(g, p.id)).reduce((m, x) => (x.tax < m.tax ? x : m), { tax: Infinity })
    : run(g + 1000);
  const row = (grossAmt, t) => ({ gross: grossAmt, tax: t, net: grossAmt - t });
  const sources = {
    state: row(stateGross, r.src.state),
    pension: row(g, r.src.pension),
    savings: row(sav, r.src.savings),
    business: row(B, r.src.business),
  };
  const total = stateGross + g + sav + B;
  return {
    gross: total, drawn: g, tax: r.tax, net: total - r.tax, income: r.income,
    effective: total > 0 ? r.tax / total : 0, marginal: (next.tax - r.tax) / 1000,
    sources, dlaRepaid: coDraw.repaidTotal, savingsInterest: Object.values(interestBy).reduce((t, v) => t + v, 0), businessDefault: Math.max(0, bizCash), byPerson: r.byPerson,
  };
}

/**
 * Die with Zero: the most the household could spend each year (today's money, at the
 * go-go level when spendPattern is 'dwz') and still not run out before endAge.
 */
export function maxSpend(people, records, assumptions = {}, now = new Date()) {
  let lo = 0, hi = 500000;
  if (project(people, records, { ...assumptions, targetIncome: 0 }, now).summary?.ranOut) return 0;
  for (let i = 0; i < 26; i += 1) {
    const mid = (lo + hi) / 2;
    if (project(people, records, { ...assumptions, targetIncome: mid }, now).summary.ranOut) hi = mid; else lo = mid;
  }
  return Math.floor(lo / 100) * 100;
}

/**
 * Die with Zero ("buy back time"): the earliest you could both retire, moving both
 * retirement ages by the same number of years, without running out at your current
 * spending. Returns the change in years (negative = earlier), or null if even five
 * years later is not enough.
 */
export function earliestRetirement(people, records, assumptions = {}, now = new Date()) {
  const base = Object.fromEntries(people.map((p) => [p.id, Number(assumptions.retireAges?.[p.id]) || Number(p.retireAge) || 67]));
  const minAge = (p) => Math.ceil(ageOn(p.dob, now) ?? 40) + 1;
  for (let d = -15; d <= 5; d += 1) {
    const ages = Object.fromEntries(people.map((p) => [p.id, Math.max(minAge(p), base[p.id] + d)]));
    if (people.some((p) => base[p.id] + d < minAge(p)) && d < 0) continue;
    if (!project(people, records, { ...assumptions, retireAges: ages }, now).summary.ranOut) return { years: d, ages };
  }
  return null;
}

/**
 * When the plan can't pay the full spending: which years are short, how much of
 * the spending is covered from the first short year on, and pensions that still
 * have money but can't be touched yet that year.
 */
/**
 * How much of the spending target is spent, by the older person's age:
 * 'dwz' steps down to 85% at 75 and 70% at 85; 'gradual' falls by `spendDecline`% a
 * year (after inflation) from `spendDeclineFrom`, never below half; 'flat' stays at 100%.
 */
export function spendPhase(a, oldest) {
  if (a.spendPattern === 'dwz') return oldest >= 85 ? 0.7 : oldest >= 75 ? 0.85 : 1;
  if (a.spendPattern === 'gradual') {
    const from = num(a.spendDeclineFrom ?? 70);
    const k = Math.max(0, Math.floor(oldest) - from);
    return Math.max(0.5, (1 - num(a.spendDecline ?? 1.5) / 100) ** k);
  }
  return 1;
}

/** Life insurance policies, with when they end (null = whole of life). */
export function lifePolicies(records) {
  return records.filter((r) => r.kind === 'policy' && r.scope !== 'business' && r.type === 'life').map((r) => ({
    r, covered: r.covered || 'joint', cover: num(r.cover), premium: annualPremium(r),
    whole: r.lifeTerm === 'whole',
    endYear: r.lifeTerm === 'whole' ? null : (r.lifeEnd ? Number(String(r.lifeEnd).slice(0, 4)) : null),
    paysOn: r.paysOn === 'second' ? 'second' : 'first',
    inTrust: r.inTrust === 'yes' ? 'yes' : r.inTrust === 'no' ? 'no' : 'unsure',
  }));
}
/** Is the policy still running in `year`? (A term policy with no end date counts as running.) */
export const lifeRunning = (l, year) => l.whole || !l.endYear || year <= l.endYear;

export const SELLING_COSTS = 0.02; // estate agent and solicitor, about 2% of the price
export const BUYING_COSTS = 0.01; // solicitor, survey and moving, about 1%

export function shortfallInfo(proj, accessAge = 57) {
  const s = proj.summary;
  if (!s || !s.ranOut) return null;
  const yrs = proj.years.filter((y) => y.income);
  const out = (y) => y.spend + (y.bucketCost || 0) + (y.debtCost || 0);
  const shortYrs = yrs.filter((y) => y.shortfall > 0.5);
  const from = yrs.filter((y) => y.year >= s.ranOut);
  const want = from.reduce((t, y) => t + out(y), 0);
  const missing = from.reduce((t, y) => t + (y.shortfall || 0), 0);
  const wantReal = from.reduce((t, y) => t + out(y) / y.deflate, 0);
  const missingReal = from.reduce((t, y) => t + (y.shortfall || 0) / y.deflate, 0);
  const ranges = [];
  for (const y of shortYrs) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === y.year - 1) last[1] = y.year; else ranges.push([y.year, y.year]);
  }
  const first = proj.years.find((y) => y.year === s.ranOut);
  const locked = first ? proj.people.filter((p) => first.byPerson[p.id] > 1000 && first.ages[p.id] < accessAge)
    .map((p) => ({ id: p.id, name: p.name, age: Math.floor(first.ages[p.id]), from: s.ranOut + Math.ceil(accessAge - first.ages[p.id]) })) : [];
  return {
    from: s.ranOut, years: shortYrs.length, of: yrs.length, ranges,
    cover: want > 0 ? Math.max(0, 1 - missing / want) : 1,
    missing, missingReal, wantReal,
    avgShortReal: from.length ? missingReal / from.length : 0,
    locked,
    // short in the first gap only, and fine afterwards (e.g. waiting for a pension to open)
    gapOnly: ranges.length >= 1 && ranges[ranges.length - 1][1] < yrs[yrs.length - 1].year,
  };
}

/** "2036", "2036–2038", "2036 and 2039–2075" */
export function rangesText(ranges) {
  const r = ranges.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
  return r.length <= 1 ? (r[0] || '') : `${r.slice(0, -1).join(', ')} and ${r[r.length - 1]}`;
}

/**
 * What you spend now, as entered on the Personal tab (`a.currentSpend`, a year), split
 * the same way as spending in retirement: mortgage and loan payments and life
 * insurance come out of it, and the rest is for living. Null when not entered.
 */
export function spendingNow(records, a = {}, now = new Date()) {
  const total = num(a.currentSpend);
  if (!(total > 0)) return null;
  const payments = records.filter((r) => r.kind === 'liability' && num(r.balance) > 0).reduce((t, d) => t + debtPayment(d, now) * 12, 0);
  const life = lifePolicies(records).filter((l) => lifeRunning(l, now.getFullYear())).reduce((t, l) => t + l.premium, 0);
  return { total, payments, life, living: Math.max(0, total - payments - life), per: a.currentSpendPer === 'month' ? 'month' : 'year' };
}
