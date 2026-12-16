// UK tax and pension rules used by the adviser (England, Wales and Northern Ireland
// income tax; Scotland has its own income tax bands).
//
// Checked December 2026 for the 2026/27 tax year, plus changes already announced:
// - Unused pensions count for inheritance tax for deaths from 6 April 2027.
// - Property income rates 22% / 42% / 47% from 6 April 2027.
// - Income tax thresholds and the inheritance tax nil-rate bands frozen to April 2031.
// - Salary-sacrifice pension contributions above £2,000 a year pay National
//   Insurance from April 2029.
// - Minimum pension age rises from 55 to 57 on 6 April 2028.
// - Autumn Budget 2026: a Pension Tax Allowance from April 2027 to April 2030 so
//   pensioners with income up to the full new State Pension pay no income tax.
// Update these figures each April (and after each Budget). The app shows RULES.checked.

export const RULES = {
  taxYear: '2026/27',
  checked: '2026-12-15',
  personalAllowance: 12570,
  paTaperStart: 100000, // allowance falls £1 for every £2 above this
  basicBand: 37700, // above the personal allowance: higher rate starts at £50,270
  higherRateStart: 50270,
  additionalRateStart: 125140,
  rates: { basic: 0.20, higher: 0.40, additional: 0.45 },
  propertyRates: { basic: 0.22, higher: 0.42, additional: 0.47, from: '2027-04-06' },
  financeCostCredit: { before: 0.20, after: 0.22 }, // Section 24 mortgage interest credit
  niMainRate: 0.08, niUpperRate: 0.02, niUpperLimit: 50270,

  annualAllowance: 60000,
  taperThresholdIncome: 200000,
  taperAdjustedIncome: 260000,
  taperMinimum: 10000,
  mpaa: 10000, // money purchase annual allowance once taxable pension income is taken
  noEarningsMax: 3600, // gross a year (you pay £2,880) with no relevant UK earnings
  carryForwardYears: 3,

  lumpSumAllowance: 268275, // most tax-free cash you can take
  lumpSumDeathAllowance: 1073100,
  minPensionAge: { now: 55, from2028: 57, date: '2028-04-06' },

  statePensionFull: 12547.60, // a year, 2026/27 (£241.30 a week)
  statePensionAge: 67, // for most people born after March 1961 (68 is legislated for 2044–46)

  salarySacrificeNiCap: { amount: 2000, from: '2029-04-06' },

  iht: {
    nilRateBand: 325000,
    residenceNilRateBand: 175000, // home left to children or grandchildren
    rnrbTaperStart: 2000000,
    rate: 0.40,
    pensionsIncludedFrom: '2027-04-06',
    annualExemption: 3000,
    frozenUntil: '2031-04-05',
  },
  isaAllowance: 20000,
  // Interest on savings outside ISAs: the first £5,000 above the personal allowance is
  // tax-free when other income is low (starting rate), then the personal savings allowance.
  savingsStartingRate: 5000,
  savingsAllowance: { basic: 1000, higher: 500, additional: 0 },
  thresholdsFrozenUntil: 2031, // income tax thresholds rise with inflation after this (assumed)

  // Companies (for properties held in a limited company).
  corporationTax: { small: 0.19, main: 0.25, lower: 50000, upper: 250000 },
  dividendRates: { allowance: 500, basic: 0.1075, higher: 0.3575, additional: 0.3935 }, // from April 2026
  s455Rate: 0.3375, // tax on an overdrawn director's loan not repaid within 9 months of the year end

  sources: [
    ['Tax on your private pension (annual allowance)', 'https://www.gov.uk/tax-on-your-private-pension/annual-allowance'],
    ['Lump sum allowance', 'https://www.gov.uk/tax-on-your-private-pension/lump-sum-allowance'],
    ['Inheritance tax on pensions from April 2027', 'https://www.gov.uk/government/publications/inheritance-tax-on-pensions-liability-reporting-and-payment'],
    ['Income tax rates and allowances', 'https://www.gov.uk/income-tax-rates'],
    ['Check your State Pension forecast', 'https://www.gov.uk/check-state-pension'],
    ['Free guidance from Pension Wise (MoneyHelper)', 'https://www.moneyhelper.org.uk/en/pensions-and-retirement/pension-wise'],
  ],
};

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/** Personal allowance after the taper above £100,000. */
export function personalAllowance(adjustedNetIncome, r = RULES) {
  const cut = Math.max(0, (adjustedNetIncome - r.paTaperStart) / 2);
  return Math.max(0, r.personalAllowance - cut);
}

/**
 * Income tax for a year. `earned` is employment and pension income (after net-pay
 * pension contributions), `property` is rental profit before mortgage interest,
 * `interest` is the mortgage interest on it (relieved only as a tax credit),
 * `reliefAtSource` is gross personal contributions to SIPPs/personal pensions
 * (they extend the basic-rate band and reduce adjusted net income).
 * Property income is taxed after earned income, at property rates from April 2027.
 */
export function incomeTax({ earned = 0, property = 0, interest = 0, reliefAtSource = 0, date = new Date() } = {}, r = RULES) {
  earned = Math.max(0, num(earned));
  property = Math.max(0, num(property));
  const total = earned + property;
  const ani = Math.max(0, total - num(reliefAtSource));
  const pa = personalAllowance(ani, r);
  const ext = num(reliefAtSource);
  const basicTop = pa + r.basicBand + ext;
  const higherTop = r.additionalRateStart + ext;
  const propertyRatesApply = date >= new Date(`${r.propertyRates.from}T00:00:00`);
  const pr = propertyRatesApply ? r.propertyRates : r.rates;
  // Tax a slice of income [from, to) using the given rates.
  const slice = (from, to, rates) => {
    let tax = 0;
    const bands = [[pa, basicTop, rates.basic], [basicTop, higherTop, rates.higher], [higherTop, Infinity, rates.additional]];
    for (const [lo, hi, rate] of bands) tax += Math.max(0, Math.min(to, hi) - Math.max(from, lo)) * rate;
    return tax;
  };
  let tax = slice(0, earned, r.rates) + slice(earned, total, pr);
  const credit = propertyRatesApply ? r.financeCostCredit.after : r.financeCostCredit.before;
  tax -= Math.min(num(interest), property) * credit;
  return { tax: Math.max(0, tax), pa, ani };
}

/** Marginal tax rate on the next £1,000 of earned income. */
export function marginalRate(args, r = RULES) {
  const a = incomeTax(args, r).tax;
  const b = incomeTax({ ...args, earned: num(args.earned) + 1000 }, r).tax;
  return (b - a) / 1000;
}

/** Annual allowance after the taper for high earners. */
export function annualAllowance(thresholdIncome, adjustedIncome, r = RULES) {
  if (thresholdIncome <= r.taperThresholdIncome || adjustedIncome <= r.taperAdjustedIncome) return r.annualAllowance;
  return Math.max(r.taperMinimum, r.annualAllowance - (adjustedIncome - r.taperAdjustedIncome) / 2);
}

/**
 * Inheritance tax on the second death of a married couple (allowances pass to the
 * survivor). `pensions` are counted only for deaths from 6 April 2027.
 * `home` is the value of the family home left to children or grandchildren.
 */
export function inheritanceTax({ estate = 0, pensions = 0, home = 0, couple = true, date = new Date() }, r = RULES) {
  const withPensions = date >= new Date(`${r.iht.pensionsIncludedFrom}T00:00:00`);
  const total = num(estate) + (withPensions ? num(pensions) : 0);
  const people = couple ? 2 : 1;
  let rnrb = Math.min(num(home), r.iht.residenceNilRateBand * people);
  rnrb = Math.max(0, rnrb - Math.max(0, (total - r.iht.rnrbTaperStart) / 2));
  const threshold = r.iht.nilRateBand * people + rnrb;
  const tax = Math.max(0, total - threshold) * r.iht.rate;
  const taxWithout = Math.max(0, total - (withPensions ? num(pensions) : 0) - threshold) * r.iht.rate;
  return { total, threshold, tax, fromPensions: tax - taxWithout, withPensions };
}

/**
 * Personal tax on dividends, taken on top of `otherIncome` (dividends are the top
 * slice): the unused personal allowance, then the £500 dividend allowance, then
 * dividend rates by band.
 */
export function dividendTax(dividends, otherIncome = 0, r = RULES) {
  const div = Math.max(0, num(dividends));
  const other = Math.max(0, num(otherIncome));
  const pa = personalAllowance(other + div, r);
  const basicTop = pa + r.basicBand;
  const d = r.dividendRates;
  let from = Math.max(other, pa); // dividends covered by the personal allowance are tax-free
  const to = other + div;
  from = Math.min(to, from + d.allowance); // the dividend allowance (still uses up the band)
  const bands = [[0, basicTop, d.basic], [basicTop, r.additionalRateStart, d.higher], [r.additionalRateStart, Infinity, d.additional]];
  let tax = 0;
  for (const [lo, hi, rate] of bands) tax += Math.max(0, Math.min(to, hi) - Math.max(from, lo)) * rate;
  return tax;
}

/**
 * Tax on savings interest, taken on top of `otherIncome` (earned and property income):
 * the unused personal allowance, the £5,000 starting rate, the personal savings
 * allowance (£1,000 basic rate, £500 higher rate, none additional rate), then bands.
 */
export function savingsTax(interest, otherIncome = 0, r = RULES) {
  const sav = Math.max(0, num(interest));
  if (!sav) return 0;
  const other = Math.max(0, num(otherIncome));
  const pa = personalAllowance(other + sav, r);
  const basicTop = pa + r.basicBand;
  const to = other + sav;
  const psa = to > r.additionalRateStart ? r.savingsAllowance.additional : to > basicTop ? r.savingsAllowance.higher : r.savingsAllowance.basic;
  let from = Math.max(other, pa + (r.savingsStartingRate ?? 5000));
  from = Math.min(to, from + psa);
  const bands = [[0, basicTop, r.rates.basic], [basicTop, r.additionalRateStart, r.rates.higher], [r.additionalRateStart, Infinity, r.rates.additional]];
  let tax = 0;
  for (const [lo, hi, rate] of bands) tax += Math.max(0, Math.min(to, hi) - Math.max(from, lo)) * rate;
  return tax;
}

/**
 * Employee National Insurance on earnings (Class 1, 2026/27: 8% between the primary
 * threshold and the upper earnings limit, 2% above). Not due from State Pension age.
 * The thresholds match the personal allowance and the top of the basic-rate band.
 */
export function employeeNI(earnings, r = RULES) {
  const e = Math.max(0, num(earnings));
  const pt = r.personalAllowance;
  const uel = r.personalAllowance + r.basicBand;
  return Math.max(0, Math.min(e, uel) - pt) * 0.08 + Math.max(0, e - uel) * 0.02;
}

/**
 * One person's income tax for a year in retirement, in pounds of that year:
 * `earned` = State Pension, DB pensions and the taxable part of pension withdrawals;
 * `property` = rental profit before mortgage interest (`interest`, relieved as a credit);
 * `savings` = interest and returns on savings outside ISAs; `dividends` = from a company.
 * Returns { tax, income, effective, marginal } where `marginal` is the rate on the next
 * £1,000 of taxable pension income.
 */
export function personIncomeTax({ earned = 0, property = 0, interest = 0, savings = 0, dividends = 0, date = new Date() } = {}, r = RULES) {
  const calc = (e) => {
    const base = Math.max(0, num(e)) + Math.max(0, num(property));
    return incomeTax({ earned: e, property, interest, date }, r).tax + savingsTax(savings, base, r) + dividendTax(dividends, base + Math.max(0, num(savings)), r);
  };
  const tax = calc(num(earned));
  const income = Math.max(0, num(earned)) + Math.max(0, num(property)) + Math.max(0, num(savings)) + Math.max(0, num(dividends));
  return { tax, income, effective: income > 0 ? tax / income : 0, marginal: (calc(num(earned) + 1000) - tax) / 1000 };
}

/**
 * The rules for a later tax year: thresholds frozen until April 2031, then assumed to
 * rise with inflation (`infl` as a fraction). Rates and the fixed allowances stay put.
 */
export function rulesForYear(year, infl = 0.025, r = RULES) {
  const k = year - (r.thresholdsFrozenUntil || 2031);
  if (k <= 0 || !infl) return r;
  const f = (1 + infl) ** k;
  return { ...r, personalAllowance: r.personalAllowance * f, paTaperStart: r.paTaperStart * f, basicBand: r.basicBand * f, higherRateStart: r.higherRateStart * f, additionalRateStart: r.additionalRateStart * f };
}

/**
 * State Pension age under current law (Pensions Acts 2011, 2014 and 2007), the same for
 * men and women, from the date of birth (ISO yyyy-mm-dd). Returns { age (years, with
 * months as a fraction), date (ISO), label } or null without a date of birth.
 * - born before 6 Apr 1960: 66
 * - 6 Apr 1960 to 5 Mar 1961: 66 and 1 to 11 months
 * - 6 Mar 1961 to 5 Apr 1977: 67
 * - 6 Apr 1977 to 5 Apr 1978: a date between 6 May 2044 and 6 Mar 2046
 * - from 6 Apr 1978: 68
 * The government reviews this regularly; the rise to 68 could be brought forward.
 */
export function statePensionAge(dob) {
  if (!dob || !/^\d{4}-\d{2}-\d{2}/.test(dob)) return null;
  const [y, m, d] = dob.slice(0, 10).split('-').map(Number);
  const born = Date.UTC(y, m - 1, d);
  const on = (yy, mm, dd) => Date.UTC(yy, mm - 1, dd);
  const addYM = (years, months) => { const t = new Date(born); t.setUTCFullYear(t.getUTCFullYear() + years); t.setUTCMonth(t.getUTCMonth() + months); return t; };
  let date;
  if (born < on(1960, 4, 6)) date = addYM(66, 0);
  else if (born < on(1961, 3, 6)) {
    // One more month for each month born after 6 April 1960.
    const months = (y - 1960) * 12 + (m - 4) + (d >= 6 ? 1 : 0);
    date = addYM(66, Math.min(11, Math.max(1, months)));
  } else if (born < on(1977, 4, 6)) date = addYM(67, 0);
  else if (born < on(1978, 4, 6)) {
    // Fixed dates, two months apart, for each month of birth.
    const k = (y - 1977) * 12 + (m - 4) - (d < 6 ? 1 : 0); // 0 for 6 Apr–5 May 1977
    const t = new Date(on(2044, 5, 6));
    t.setUTCMonth(t.getUTCMonth() + 2 * Math.min(11, Math.max(0, k)));
    date = t;
  } else date = addYM(68, 0);
  // Whole years and months from birth to that date (calendar months).
  let total = (date.getUTCFullYear() - y) * 12 + (date.getUTCMonth() - (m - 1));
  if (date.getUTCDate() < d) total -= 1;
  const days = (date - addYM(0, total)) / 864e5;
  const whole = Math.floor(total / 12);
  const months = total % 12;
  return { age: Math.round((total / 12 + days / 365.25) * 1000) / 1000, date: date.toISOString().slice(0, 10), label: months ? `${whole} and ${months} month${months > 1 ? 's' : ''}` : String(whole) };
}

/** An age in years (months as a fraction) as words: 67.92 → "67 and 11 months". */
export function ageLabel(age) {
  const total = Math.floor(Number(age) * 12 + 0.05); // whole months (67.98 is 67 and 11 months)
  const whole = Math.floor(total / 12), months = total % 12;
  return months ? `${whole} and ${months} month${months > 1 ? 's' : ''}` : String(whole);
}

/** Corporation tax on a year's profit (small profits rate, marginal relief, main rate). */
export function corporationTax(profit, r = RULES) {
  const p = Math.max(0, num(profit));
  const c = r.corporationTax;
  if (p <= c.lower) return p * c.small;
  if (p >= c.upper) return p * c.main;
  return p * c.main - (3 / 200) * (c.upper - p); // marginal relief
}

/**
 * Stamp Duty Land Tax on buying a home in England or Northern Ireland (from 1 April
 * 2025, not a first-time buyer, no other home kept).
 */
export const SDLT_BANDS = [[125000, 0], [250000, 0.02], [925000, 0.05], [1500000, 0.10], [Infinity, 0.12]];
export function stampDuty(price) {
  let tax = 0, from = 0;
  for (const [to, rate] of SDLT_BANDS) {
    if (price > from) tax += (Math.min(price, to) - from) * rate;
    from = to;
  }
  return tax;
}
