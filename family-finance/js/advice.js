// The family's "adviser": turns the figures and UK rules into recommendations.
// Pure functions (no DOM). Inspired by Die with Zero (Bill Perkins): spend your money
// on experiences while you can enjoy them, give to children when it helps most, and
// plan to run down your savings rather than leave them unspent and taxed.
//
// This is guidance to help you plan and ask the right questions. It is not regulated
// financial advice: check big decisions with an adviser or accountant.

import { RULES, incomeTax, annualAllowance, inheritanceTax, marginalRate, corporationTax, dividendTax, statePensionAge, ageLabel } from './rules.js';
import { project, maxSpend, earliestRetirement, personalSummary, propertyMetrics, portfolioSummary, ageOn, isBusinessAccount, isInterestOnly, debtPayment, debtBalanceOn, propertyList, spendingNow } from './calc.js';

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const pct = (v) => num(v) / 100;

/** Mortgage interest a year on a property (the part relieved only as a tax credit). */
function mortgageInterest(p) {
  const bal = num(p.mortgageBalance);
  if (!bal) return 0;
  if (p.mortgageType !== 'repayment' && num(p.mortgagePayment) > 0) return num(p.mortgagePayment) * 12;
  return bal * pct(p.mortgageRate);
}

/** Each person's share of rental profit (before mortgage interest) and interest. */
export function propertyShares(people, properties) {
  const out = Object.fromEntries(people.map((p) => [p.id, { profit: 0, interest: 0 }]));
  let company = 0;
  for (const prop of properties) {
    const m = propertyMetrics(prop);
    const profit = m.income - m.expenses; // before mortgage costs
    const interest = mortgageInterest(prop);
    if (prop.heldBy === 'company') { company += profit - interest; continue; }
    const owners = people.some((p) => p.id === prop.heldBy) ? [prop.heldBy] : people.map((p) => p.id);
    for (const id of owners) {
      out[id].profit += profit / owners.length;
      out[id].interest += interest / owners.length;
    }
  }
  return { byPerson: out, company };
}

/**
 * The rental business's money before personal tax, a year, in today's money, for the
 * retirement projection (which works out the personal tax year by year):
 * `cash` = what reaches you (cash flow of personal properties plus the company's cash
 * after corporation tax), `byPerson` = each person's taxable rental profit and mortgage
 * interest, `companyCash` = paid out as dividends, shared equally.
 */
export function businessFlows(people, records) {
  const props = records.filter((x) => x.kind === 'property');
  const shares = propertyShares(people, props);
  const ct = corporationTax(shares.company);
  let personalCash = 0, companyCash = 0;
  for (const x of props) {
    const m = propertyMetrics(x);
    if (x.heldBy !== 'company') { personalCash += m.net; continue; }
    const share = shares.company > 0 ? Math.max(0, m.income - m.expenses - mortgageInterest(x)) / shares.company : 0;
    companyCash += Math.max(0, m.net - ct * share);
  }
  // Each property's parts, so the projection can raise rents at their own rate.
  const list = propertyList(people, records);
  return { cash: personalCash + companyCash, companyCash, byPerson: shares.byPerson, props: list };
}

/**
 * Income from the rental business after tax, a year, in today's money.
 * `retired`: work the tax out as it would be in retirement (other income = State
 * Pension, 2027 property rates); otherwise on today's salaries.
 * Properties held personally: the extra income tax each owner pays on their share.
 * Properties in a limited company: business tax (corporation tax on the company's
 * profit after mortgage interest). Today the money stays in the company, so that is
 * all. In retirement (`retired`) it is drawn as income, so it is also taxed at
 * personal rates: paid out as dividends, shared equally, on top of each person's
 * State Pension and rental profit.
 * Returns { cashFlow, tax, net, rows: [{id, name, heldBy, cashFlow, tax, net}] }.
 */
export function businessIncome(people, records, { retired = true, now = new Date() } = {}) {
  const props = records.filter((x) => x.kind === 'property');
  const shares = propertyShares(people, props);
  const date = retired ? new Date(Math.max(now, new Date(`${RULES.propertyRates.from}T00:00:00`))) : now;
  const baseIncome = (p) => (retired ? (p.statePension === undefined || p.statePension === '' ? RULES.statePensionFull : num(p.statePension)) : Math.max(0, num(p.salary) + num(p.bonus)));
  const extraTax = {};
  for (const p of people) {
    const sh = shares.byPerson[p.id];
    const base = baseIncome(p);
    extraTax[p.id] = incomeTax({ earned: base, property: sh.profit, interest: sh.interest, date }).tax - incomeTax({ earned: base, date }).tax;
  }
  const companyProfit = shares.company;
  const ct = corporationTax(companyProfit);
  // In retirement the company's cash after corporation tax is drawn as dividends.
  const companyCash = props.filter((x) => x.heldBy === 'company').reduce((t, x) => {
    const share = companyProfit > 0 ? Math.max(0, propertyMetrics(x).income - propertyMetrics(x).expenses - mortgageInterest(x)) / companyProfit : 0;
    return t + Math.max(0, propertyMetrics(x).net - ct * share);
  }, 0);
  let divTax = 0;
  if (retired && companyCash > 0 && people.length) {
    for (const p of people) divTax += dividendTax(companyCash / people.length, baseIncome(p) + Math.max(0, shares.byPerson[p.id].profit));
  }
  const rows = props.map((prop) => {
    const m = propertyMetrics(prop);
    const profit = m.income - m.expenses;
    let tax = 0;
    if (prop.heldBy === 'company') {
      const share = companyProfit > 0 ? Math.max(0, profit - mortgageInterest(prop)) / companyProfit : 0;
      tax = ct * share;
      const cash = Math.max(0, m.net - tax);
      if (companyCash > 0) tax += divTax * (cash / companyCash);
    } else {
      const owners = people.some((p) => p.id === prop.heldBy) ? [prop.heldBy] : people.map((p) => p.id);
      for (const id of owners) {
        const total = shares.byPerson[id].profit;
        if (total > 0) tax += extraTax[id] * (profit / owners.length) / total;
      }
    }
    return { id: prop.id, name: prop.name, heldBy: prop.heldBy || 'joint', cashFlow: m.net, tax, net: m.net - tax };
  });
  const sum = (k) => rows.reduce((t, x) => t + x[k], 0);
  return { cashFlow: sum('cashFlow'), tax: sum('tax'), net: sum('net'), rows };
}

/**
 * One person's tax and pension picture this year.
 * Workplace pensions are treated as net pay / salary sacrifice (they reduce taxable pay);
 * SIPPs and personal pensions as relief at source (the amount entered is gross).
 */
export function personPicture(person, records, shares, extraPct = 0, now = new Date()) {
  const salary = num(person.salary);
  const bonus = num(person.bonus);
  const pensionable = salary + (person.bonusPensionable ? bonus : 0);
  let netPay = pensionable * pct(extraPct);
  let ras = 0;
  let employer = 0;
  for (const p of records.filter((r) => r.kind === 'pension' && r.owner === person.id && r.type !== 'db')) {
    const pay = (num(p.salary) || salary) + (person.bonusPensionable ? bonus : 0);
    const mine = p.contribMode === 'fixed' ? num(p.monthly) * 12 : pay * pct(p.employeePct);
    const theirs = p.contribMode === 'fixed' ? num(p.employerMonthly) * 12 : pay * pct(p.employerPct);
    if (p.type === 'workplace') netPay += mine; else ras += mine;
    employer += theirs;
  }
  const prop = shares.byPerson[person.id] || { profit: 0, interest: 0 };
  const earned = Math.max(0, salary + bonus - netPay);
  const taxArgs = { earned, property: prop.profit, interest: prop.interest, reliefAtSource: ras, date: now };
  const t = incomeTax(taxArgs);
  const contributions = netPay + ras + employer;
  const thresholdIncome = earned + prop.profit - ras;
  const adjustedIncome = salary + bonus + prop.profit + employer;
  const aa = annualAllowance(thresholdIncome, adjustedIncome);
  return {
    person, salary, bonus, earnings: salary + bonus, netPay, ras, employer, contributions,
    property: prop.profit, interest: prop.interest, ani: t.ani, tax: t.tax, pa: t.pa, aa, taxArgs,
    marginal: marginalRate(taxArgs),
  };
}

/**
 * All recommendations for the household.
 * Returns { items: [{id, level, area, title, text, who}], dwz: {...}, estate: {...} }.
 * level: 'act' (do something), 'consider', 'good' (on track), 'info' (good to know).
 */
export function advise({ people, records, assumptions, now = new Date(), money }) {
  const items = [];
  const add = (level, area, id, title, text, who = '') => items.push({ level, area, id, title, text, who });
  if (!people.length) return { items, dwz: null, estate: null };
  const r = RULES;
  const props = records.filter((x) => x.kind === 'property');
  const shares = propertyShares(people, props);
  const pics = people.map((p) => personPicture(p, records, shares, assumptions.extraPct, now));
  const proj = project(people, records, assumptions, now);
  const s = proj.summary;
  const hasDC = records.some((x) => x.kind === 'pension' && x.type !== 'db');

  // ---------- this year's tax: thresholds where pension saving pays most ----------
  for (const pic of pics) {
    const name = pic.person.name;
    if (pic.ani > r.paTaperStart && pic.ani <= r.additionalRateStart + 5000) {
      const extra = Math.ceil(pic.ani - r.paTaperStart);
      const after = incomeTax({ ...pic.taxArgs, earned: Math.max(0, pic.taxArgs.earned - extra) }).tax;
      add('act', 'Tax', `trap-${pic.person.id}`, `${name}: avoid the 60% tax trap`,
        `${name}'s adjusted net income is about ${money(pic.ani)}. Between £100,000 and £125,140 you lose £1 of personal allowance for every £2 earned, so that slice is taxed at about 60%. `
        + `Paying an extra ${money(extra)} a year into ${name}'s pension (ideally by salary or bonus sacrifice) brings it back to £100,000 and saves about ${money(pic.tax - after)} of income tax: the pension gets ${money(extra)} for a real cost of about ${money(extra - (pic.tax - after))}.`, name);
    } else if (pic.ani > r.additionalRateStart) {
      add('consider', 'Tax', `add-${pic.person.id}`, `${name}: pension saving gets 45% relief`,
        `${name} pays 45% tax on income above £125,140. Every £1 paid into a pension from that slice costs 55p (less with salary sacrifice, which also saves 2% National Insurance). Watch the annual allowance below.`, name);
    } else if (pic.ani > r.higherRateStart) {
      const room = Math.ceil(pic.ani - r.higherRateStart);
      add('consider', 'Tax', `hr-${pic.person.id}`, `${name}: up to ${money(room)} a year gets 40% relief`,
        `${name} is a higher-rate taxpayer. Pension contributions on the ${money(room)} of income above £50,270 get 40% tax relief, so £1,000 in the pension costs £600. `
        + `${pic.ras ? 'For a SIPP or personal pension the provider adds only 20%: claim the other 20% through Self Assessment. ' : ''}A bonus paid into the pension (bonus sacrifice) is a simple way to do this.`, name);
    }

    // Annual allowance and the earnings cap.
    if (pic.contributions > pic.aa) {
      add('act', 'Pension limits', `aa-${pic.person.id}`, `${name}: over the annual allowance`,
        `Total contributions to ${name}'s pensions (you, your employer and any extra) are about ${money(pic.contributions)} this year, above the ${money(pic.aa)} annual allowance${pic.aa < r.annualAllowance ? ' (reduced by the taper for incomes over £260,000)' : ''}. `
        + `The excess, about ${money(pic.contributions - pic.aa)}, is added to ${name}'s income and taxed at ${Math.round(pic.marginal * 100)}%, which cancels the relief. Unused allowance from the last ${r.carryForwardYears} tax years can be carried forward to cover it: check before paying in more.`, name);
    } else if (pic.contributions > pic.aa * 0.8 && pic.contributions > 0) {
      add('info', 'Pension limits', `aa-near-${pic.person.id}`, `${name}: close to the annual allowance`,
        `${name} is paying in about ${money(pic.contributions)} of the ${money(pic.aa)} allowed this year. Above it the excess is taxed. Unused allowance from the last 3 years can be carried forward.`, name);
    }
    if (pic.aa < r.annualAllowance) {
      add('info', 'Pension limits', `taper-${pic.person.id}`, `${name}: tapered annual allowance`,
        `Because ${name}'s income is over £260,000 (including employer contributions), the annual allowance falls by £1 for every £2, to about ${money(pic.aa)} (never below £10,000).`, name);
    }
    const personal = pic.netPay + pic.ras;
    if (personal > Math.max(pic.earnings, r.noEarningsMax)) {
      add('act', 'Pension limits', `cap-${pic.person.id}`, `${name}: paying in more than earnings`,
        `Tax relief is only given on personal contributions up to 100% of earnings (salary and bonus; rental income does not count), or £3,600 a year with no earnings. ${name} pays in about ${money(personal)} against earnings of ${money(pic.earnings)}: the excess gets no relief.`, name);
    }
    if (!pic.earnings && hasDC) {
      add('consider', 'Pension limits', `noearn-${pic.person.id}`, `${name}: £2,880 a year becomes £3,600`,
        `With no earnings (rental profit doesn't count), ${name} can still pay £2,880 a year into a personal pension or SIPP and the government adds £720. It also builds a pot to use ${name}'s own tax-free allowances in retirement.`, name);
    }
    if (num(pic.person.retireAge) && num(pic.person.retireAge) < r.minPensionAge.from2028) {
      add('act', 'Retirement', `access-${pic.person.id}`, `${name}: pensions can't be touched before 57`,
        `${name} plans to retire at ${pic.person.retireAge}, but from April 2028 private pensions can't be accessed until 57. Bridge the gap with ISAs and savings, and keep enough there to cover those years.`, name);
    }
  }

  // ---------- tax-free cash and balancing pots ----------
  for (const p of proj.people) {
    const at = s.atRetire[p.id];
    if (at && at.pot * 0.25 > r.lumpSumAllowance) {
      add('consider', 'Pension limits', `lsa-${p.id}`, `${p.name}: tax-free cash will hit the cap`,
        `${p.name}'s pots could reach about ${money(at.pot)} by ${at.year}. Only ${money(r.lumpSumAllowance)} in total can be taken tax-free (25% would be ${money(at.pot * 0.25)}); the rest is taxed as income when drawn. `
        + 'Consider putting new savings into ISAs or your partner\'s pension instead once the higher-rate relief has been used, and plan to draw it down steadily.', p.name);
    }
  }
  // The tax-free cash chosen on the sliders.
  const use = assumptions.lumpUse || 'savings';
  for (const p of proj.people) {
    const l = s.lumps?.[p.id];
    if (!l) continue;
    const yr = proj.years.find((y) => y.year === l.year);
    const what = use === 'debts'
      ? `It pays off ${money(yr?.lumpToDebts || 0)} of debts${(yr?.taxFreeCash || 0) - (yr?.lumpToDebts || 0) > 1 ? ' and the rest goes into savings' : ''}. Clearing a mortgage at 4–5% is a guaranteed, tax-free return, and it lowers what you need to live on. `
      : use === 'spend'
        ? 'You plan to spend it straight away. That is very Die with Zero: the go-go years are when it buys the most. Just check the "Will it last?" figure still holds. '
        : 'It moves into savings. Outside a pension its growth can be taxed, so put £20,000 a year each into ISAs, and use it first for the years before the State Pension, when your personal allowance is otherwise unused. ';
    const lumpAgeNow = Math.floor(yr?.ages?.[p.id] ?? 0);
    const pp = proj.people.find((x) => x.id === p.id);
    const early = pp && lumpAgeNow && lumpAgeNow < pp.retireAge
      ? `That's before ${p.name} retires at ${pp.retireAge}: you can keep working and paying in, but the cash then grows outside the pension (where growth can be taxed and it counts as savings), so take it early only for a clear use such as clearing a mortgage. `
      : '';
    add('info', 'Retirement', `lump-${p.id}`, `${p.name}: ${money(l.amount)} tax-free cash in ${l.year}${lumpAgeNow ? ` (age ${lumpAgeNow})` : ''}`,
      `${p.name} takes ${money(l.amount)} (about ${money(l.real)} in today's money) tax-free from the pension. ${early}${what}`
      + `After that, later withdrawals from ${p.name}'s pension are ${l.taxFreeLeft > 0 ? `only ${Math.round(l.taxFreeLeft * 100)}% tax-free` : 'fully taxed as income'}. Taking only tax-free cash does not trigger the ${money(r.mpaa)} money purchase annual allowance. `
      + 'Since pensions face inheritance tax from April 2027, taking cash out doesn\'t cost you an IHT shelter any more; the reason to leave it in is tax-free growth.', p.name);
  }
  const debtsAtRetire = records.filter((x) => x.kind === 'liability').reduce((t, d) => t + debtBalanceOn(d, new Date(`${s.retireYear}-01-01T00:00:00`), now), 0);
  if (!Object.keys(s.lumps || {}).length && hasDC && debtsAtRetire > 5000) {
    add('consider', 'Retirement', 'lump-debts', `Clear the ${money(debtsAtRetire)} still owed at retirement with tax-free cash`,
      `About ${money(debtsAtRetire)} of mortgages and debts are still owed when you have both retired in ${s.retireYear}. Up to 25% of each pension can be taken tax-free. Try the "Tax-free cash at retirement" sliders above, with tax-free cash going to "Paying off mortgages and debts", to see the effect.`);
  }
  if (proj.people.length === 2) {
    const [a, b] = proj.people.map((p) => s.atRetire[p.id]?.pot || 0);
    const [hi, lo] = a >= b ? [0, 1] : [1, 0];
    const big = Math.max(a, b);
    if (big > 300000 && Math.min(a, b) < big * 0.5) {
      const ph = proj.people[hi], pl = proj.people[lo];
      add('consider', 'Retirement', 'balance', 'Balance your pensions between the two of you',
        `${ph.name}'s pots are heading for about ${money(big)} and ${pl.name}'s for ${money(Math.min(a, b))}. Each of you has a personal allowance (£12,570), a basic-rate band and up to £268,275 of tax-free cash. `
        + `Drawing from two balanced pots keeps more of the income tax-free or at 20%. Consider paying some of the household's saving into ${pl.name}'s pension (the earnings rules still apply).`);
    }
  }

  // ---------- State Pension age ----------
  for (const p of people) {
    const legal = statePensionAge(p.dob);
    const entered = num(p.spa);
    if (!legal || !entered || Math.abs(entered - legal.age) < 0.05) continue;
    const sp = p.statePension === undefined || p.statePension === '' ? r.statePensionFull : num(p.statePension);
    if (entered < legal.age) {
      add('act', 'Retirement', `spa-${p.id}`, `${p.name}: State Pension from ${legal.label}, not ${ageLabel(entered)}`,
        `Under current law ${p.name}'s State Pension starts on ${legal.date.split('-').reverse().join('/')}, at ${legal.label}. It depends only on the date of birth: it's the same for men and women. `
        + `The plan uses ${ageLabel(entered)}, so it counts about ${money(sp * (legal.age - entered))} of State Pension (today's money) that won't be paid. Change it in Settings → People (the form offers the right age). The government reviews this regularly and the rise to 68 could come sooner, so check gov.uk/state-pension-age and your forecast.`, p.name);
    } else {
      add('info', 'Retirement', `spa-${p.id}`, `${p.name}: State Pension age set later than the law`,
        `The plan starts ${p.name}'s State Pension at ${ageLabel(entered)}; under current law it starts at ${legal.label} (${legal.date.split('-').reverse().join('/')}). That's fine if you plan to defer it (it grows by about 5.8% for each year you wait) or want a safety margin; otherwise change it in Settings → People.`, p.name);
    }
  }

  // ---------- tax in retirement ----------
  for (const p of proj.people) {
    const rows = proj.years.filter((y) => y.taxable?.[p.id] !== null && y.taxable?.[p.id] !== undefined);
    if (!rows.length) continue;
    const higher = rows.filter((y) => y.taxable[p.id] / y.deflate > r.higherRateStart);
    const bridge = rows.filter((y) => y.ages[p.id] < p.spa && y.taxable[p.id] / y.deflate < r.personalAllowance * 0.9);
    if (higher.length) {
      add('consider', 'Retirement', `rtax-${p.id}`, `${p.name}: higher-rate tax in ${higher.length} retirement year${higher.length > 1 ? 's' : ''}`,
        `On this plan ${p.name}'s taxable income goes above £50,270 (today's money) in ${higher[0].year}${higher.length > 1 ? ` and ${higher.length - 1} other year${higher.length > 2 ? 's' : ''}` : ''}, so some withdrawals are taxed at 40%. Spread withdrawals more evenly, draw more from ISAs in those years, or start drawing earlier.`, p.name);
    }
    if (bridge.length && hasDC) {
      add('consider', 'Retirement', `bridge-${p.id}`, `${p.name}: use the tax-free years before the State Pension`,
        `Between retiring and State Pension age (${ageLabel(p.spa)}), ${p.name}'s personal allowance is largely unused. Drawing about ${money(r.personalAllowance / 0.75)} a year from pensions in those years is tax-free (25% tax-free cash plus the £12,570 allowance). `
        + 'Once the State Pension starts it uses almost the whole allowance, so later withdrawals are taxed at 20% or more.', p.name);
    }
  }

  // ---------- inheritance tax ----------
  const ps = personalSummary(records, now);
  const biz = portfolioSummary(props, records);
  const estateNow = ps.netWorth - ps.pensions + biz.netAssets;
  const ihtNow = inheritanceTax({ estate: estateNow, pensions: ps.pensions, home: ps.home, couple: people.length > 1, date: new Date(Math.max(now, new Date(`${r.iht.pensionsIncludedFrom}T00:00:00`))) });
  const last = proj.years[proj.years.length - 1];
  // At the end of the plan: what isn't part of the retirement money (home, other assets
  // and the business, less debts, kept at today's values) plus what the plan has left.
  const retirementSavingsNow = records.filter((x) => x.kind === 'account' && x.inRetirement && !['home', 'vehicle', 'dla'].includes(x.type)).reduce((t, x) => t + num(x.balance), 0);
  // Debts paid off by then (repayment mortgages and loans, and interest-only mortgages
  // repaid from savings, which the plan has already paid) no longer reduce the estate.
  const endDate = new Date(`${last.year}-06-01T00:00:00`);
  const debtsAtEnd = records.filter((x) => x.kind === 'liability').reduce((t, d) => t + (isInterestOnly(d) && (d.repayFrom || 'savings') !== 'savings' ? num(d.balance) : debtBalanceOn(d, endDate, now)), 0);
  const keptAssets = Math.max(0, estateNow - retirementSavingsNow - ps.vehicles + ps.debt - debtsAtEnd);
  const leftPensions = s.leftPensionsAtEnd;
  const leftSavings = s.leftAtEnd - leftPensions;
  const ihtEnd = inheritanceTax({ estate: keptAssets + leftSavings, pensions: leftPensions, home: ps.home, couple: people.length > 1, date: new Date(`${last.year}-06-01T00:00:00`) });
  const estate = { now: ihtNow, end: ihtEnd, endYear: last.year, leftAtEnd: s.leftAtEnd, leftPensions };
  if (ihtNow.fromPensions > 0) {
    add('act', 'Inheritance tax', 'iht-pensions', 'From April 2027 your pensions count for inheritance tax',
      `From 6 April 2027 unused pensions are part of your estate. Your estate today (home, savings, pensions and the property business, less debts) is about ${money(ihtNow.total)}, against tax-free allowances of about ${money(ihtNow.threshold)} for the two of you. `
      + `If you both died today the bill would be about ${money(ihtNow.tax)}, of which ${money(ihtNow.fromPensions)} comes from the pensions. If the second of you dies after 75, your children also pay income tax when they draw what's left, so up to two-thirds of an unspent pension could go in tax. `
      + 'That turns the old advice around: spend pensions first and keep ISAs (the plan below now does this by default), give money away while you are alive, and keep your pension nomination forms up to date.');
  } else if (ihtNow.tax > 0) {
    add('consider', 'Inheritance tax', 'iht', `Inheritance tax of about ${money(ihtNow.tax)} today`,
      `Your estate of about ${money(ihtNow.total)} is above the ${money(ihtNow.threshold)} you can pass on tax-free between you. Gifts out of regular surplus income, £3,000 a year each, and larger gifts that you survive by 7 years all reduce it.`);
  } else {
    add('good', 'Inheritance tax', 'iht-ok', 'No inheritance tax expected on today\'s figures',
      `Your estate of about ${money(ihtNow.total)} (pensions included, as they will be from April 2027) is within the ${money(ihtNow.threshold)} you can pass on tax-free between you. The allowances are frozen until April 2031, so check again as your home and properties rise in value.`);
  }

  // ---------- Die with Zero ----------
  const target = num(assumptions.targetIncome);
  const max = maxSpend(people, records, assumptions, now);
  const earliest = earliestRetirement(people, records, assumptions, now);
  const dwz = { target, max, earliest, leftAtEnd: s.leftAtEnd, ranOut: s.ranOut };
  if (s.ranOut) {
    const sf = s.shortfall;
    const lock = sf?.locked?.length ? sf.locked.map((l) => `${l.name} is ${l.age} and can't take their pensions until ${l.from}`).join(', and ') : '';
    add('act', 'Die with Zero', 'dwz-short', `Not enough to spend ${money(target)} a year from ${s.ranOut}`,
      `From ${s.ranOut}, when ${proj.people.map((p) => `${p.name} is ${s.ranOutAges[p.id]}`).join(' and ')}, your pensions and savings can't pay all of it`
      + (sf ? `: you'd be short in ${sf.years} of ${sf.of} years, and from then on your income covers about ${Math.round(sf.cover * 100)}% of what you plan to spend` : '') + '. '
      + (lock ? `Part of the reason: ${lock}, so there's a gap until then. ` : '')
      + `You could spend up to ${money(max)} a year instead${earliest && earliest.years > 0 ? `, or both retire ${earliest.years} year${earliest.years > 1 ? 's' : ''} later` : ''}, or save more now. `
      + 'Your home is the backstop: downsizing or equity release later can top up the final years.');
  } else if (max > target * 1.08 && max - target > 2000) {
    add('consider', 'Die with Zero', 'dwz-more', `You could spend about ${money(max - target)} more every year`,
      `On this plan you'd still have about ${money(s.leftAtEnd)} (today's money) when the younger of you reaches ${assumptions.endAge || 95}, plus your home and the property business. `
      + `Die with Zero's point is that money left at the end is time and experiences you never had. You could spend up to ${money(max)} a year and still not run out. Spend it while you're healthy, on the things on your bucket list.`);
  } else {
    add('good', 'Die with Zero', 'dwz-ok', 'Your spending plan uses your money well',
      `At ${money(target)} a year the plan spends most of your savings by the end while keeping your home as a reserve.`);
  }
  // Compared with what you spend now (Personal tab): living the same way once retired.
  const nowSpend = spendingNow(records, assumptions, now);
  const firstRet = proj.years.find((y) => y.budget > 0);
  if (nowSpend && firstRet && nowSpend.living > 0) {
    const then = firstRet.committed / firstRet.deflate;
    const living = Math.max(0, target - then);
    const same = Math.round((nowSpend.living + then) / 1000) * 1000;
    if (living < nowSpend.living * 0.8) {
      add('consider', 'Spending', 'spend-now-less', `You'd live on ${Math.round((1 - living / nowSpend.living) * 100)}% less than now`,
        `You spend about ${money(nowSpend.total)} a year now, ${money(nowSpend.living)} of it for living after mortgage, loan and life insurance payments. The plan's ${money(target)} leaves ${money(living)} for living in ${firstRet.year} (today's money). `
        + `Some costs do fall in retirement (commuting, work clothes, pension contributions), but most people's spending drops less than they expect in the active years. Living as you do now would need about ${money(same)} a year${max >= same ? `, which your money could pay (you could spend up to ${money(max)})` : `, more than the ${money(max)} your money could pay for life`}.`);
    } else if (living > nowSpend.living * 1.3) {
      add('good', 'Spending', 'spend-now-more', `You'd have ${Math.round((living / nowSpend.living - 1) * 100)}% more to live on than now`,
        `The plan's ${money(target)} a year leaves ${money(living)} for living in ${firstRet.year}, against about ${money(nowSpend.living)} now. Room for travel and the bucket list while you're both healthy.`);
    }
  }
  if (s.overBudget) {
    const ob = s.overBudget;
    add('act', 'Spending', 'over-budget', `Your spending doesn't cover your mortgage and other payments in ${ob.year}`,
      `The ${money(target)} a year you've set is everything you spend, including mortgage and loan payments, life insurance and rent. In ${ob.year} those alone are ${money(ob.committedReal)} (today's money), so nothing is left for food, bills or anything else. `
      + `The plan still pays them, but set your spending to at least ${money(ob.needed)} a year, plus what you need to live on.`);
  }
  if (earliest && earliest.years < 0) {
    add('consider', 'Die with Zero', 'dwz-earlier', `You could both retire ${-earliest.years} year${earliest.years < -1 ? 's' : ''} earlier`,
      `At ${money(target)} a year the money would still last if you retired at ${proj.people.map((p) => `${earliest.ages[p.id]} (${p.name})`).join(' and ')}. Die with Zero calls this buying back time: healthy years in your 50s and 60s are worth far more than extra money in your 90s.`);
  }
  if (!assumptions.spendPattern || assumptions.spendPattern === 'flat') {
    add('consider', 'Die with Zero', 'dwz-pattern', 'Spend more in your active years',
      'Most retirees spend most in their first 10–15 years ("go-go"), less from about 75 ("slow-go") and less again after 85 ("no-go"). Choose "More in the active years" or "Gradually less" to plan that way: it lets you spend more early on for the same pot.');
  }
  const bucket = records.filter((x) => x.kind === 'bucket' && !x.done);
  const late = bucket.filter((b) => num(b.year) && proj.people.some((p) => (ageOn(p.dob, now) ?? 40) + (num(b.year) - now.getFullYear()) >= 75));
  const noYear = bucket.filter((b) => !num(b.year));
  if (late.length) {
    add('consider', 'Die with Zero', 'dwz-late', `Move ${late.length === 1 ? `“${late[0].name}”` : `${late.length} bucket-list items`} earlier`,
      `${late.map((b) => `“${b.name}” (${b.year})`).join(', ')} ${late.length === 1 ? 'is' : 'are'} planned for when one of you is 75 or older. Die with Zero's "time buckets": active trips and adventures get harder with age, so do them in your 50s and 60s and keep the gentler ones for later.`);
  }
  if (noYear.length) {
    add('consider', 'Die with Zero', 'dwz-noyear', `Give ${noYear.length === 1 ? `“${noYear[0].name}”` : `${noYear.length} bucket-list items`} a year`,
      'An item with a year is planned and paid for in the projection; without one it tends to stay a someday.');
  }
  if (!bucket.length) {
    add('consider', 'Die with Zero', 'dwz-list', 'Write your bucket list',
      'List the experiences you want, with a rough cost and the age you want to do them by. Then check the plan can pay for them.');
  }
  if (ihtNow.tax > 0 || s.leftAtEnd > 100000) {
    add('consider', 'Die with Zero', 'dwz-give', 'Give to your children when it helps them most',
      'Die with Zero suggests giving when it makes the biggest difference (often between 26 and 35: a house deposit, a wedding, young children), not when you die and they are in their 60s. '
      + 'Gifts out of regular surplus income are free of inheritance tax straight away, each of you can give £3,000 a year (plus last year\'s if unused), and larger gifts are free of it after 7 years.');
  }
  add('info', 'Die with Zero', 'annuity', 'Insure against living a long time',
    'Running your savings down only works if you can\'t run out. Around 75, consider using part of the pots to buy an annuity: a guaranteed income for life. Combined with the State Pension it covers the essentials, so you can spend the rest freely.');

  // ---------- property business ----------
  if (props.length) {
    const withProp = pics.filter((x) => x.property > 0);
    add('info', 'Business', 'prop-rates', 'Rental income tax rises in April 2027',
      `From 6 April 2027 rental profit is taxed at 22%, 42% or 47% (2 points more than other income) and mortgage interest relief becomes a 22% credit. Rental profit doesn't count as earnings for pension tax relief, and it can push salaries into higher bands. ${shares.company ? 'Properties in a company pay corporation tax instead; how you take money out matters.' : ''}`);
    if (pics.length === 2 && withProp.length) {
      const [x, y] = pics;
      const total = (pi, profit, interest) => incomeTax({ ...pi.taxArgs, property: profit, interest }).tax;
      const nowTax = x.tax + y.tax;
      const toX = total(x, x.property + y.property, x.interest + y.interest) + total(y, 0, 0);
      const toY = total(x, 0, 0) + total(y, x.property + y.property, x.interest + y.interest);
      const best = Math.min(toX, toY);
      if (nowTax - best > 750) {
        const who = toX < toY ? x.person.name : y.person.name;
        add('consider', 'Business', 'prop-split', `Up to ${money(nowTax - best)} a year less tax by changing who owns the rentals`,
          `${who} pays a lower rate of tax. If more of the rental profit were in ${who}'s name, the household would pay about ${money(nowTax - best)} less income tax a year. Joint owners can split profits unequally with a declaration of trust and HMRC Form 17. `
          + 'Moving a mortgaged property can trigger Stamp Duty and lender consent, so ask your accountant first.');
      }
    }
  }

  // ---------- the business: income, cash and the director's loan ----------
  const bizAccounts = records.filter(isBusinessAccount);
  const dla = bizAccounts.filter((x) => x.type === 'dla').reduce((t, x) => t + num(x.balance), 0);
  if (dla > 0) {
    add('consider', 'Business', 'dla', `Draw your ${money(dla)} director's loan tax-free`,
      `The business owes you ${money(dla)} on the director's loan account. Repaying it is tax-free, because it is your own money coming back, so take it before salary or dividends. `
      + (s.dla && assumptions.business && s.dla.repaidReal > 0 ? `The retirement plan does this: the first ${money(s.dla.repaidReal)} the company pays out (today's money) repays the loan tax-free${s.dla.clearedYear ? `, cleared by ${s.dla.clearedYear}` : ''}, and only what's taken above it is taxed as dividends. ` : '')
      + 'Good times to draw it: the years between retiring and the State Pension, or to pay for bucket-list items. It is already yours, so it counts in your net worth (and your estate). Keep the company\'s records up to date with your accountant.');
  } else if (dla < 0) {
    add('act', 'Business', 'dla-owed', `You owe the company ${money(-dla)}`,
      `The director's loan account is overdrawn by ${money(-dla)}. If it is not repaid within 9 months of the company's year end, the company pays ${Math.round(RULES.s455Rate * 1000) / 10}% tax on it (refunded when repaid), and a loan over £10,000 can be a taxable benefit. Talk to your accountant about clearing it, for example by declaring a dividend.`);
  }
  const bizCashOut = bizAccounts.filter((x) => x.type !== 'dla' && !x.inRetirement).reduce((t, x) => t + num(x.balance), 0);
  if (bizCashOut > 5000) {
    add('consider', 'Business', 'biz-cash', `${money(bizCashOut)} in the business isn't in your retirement plan`,
      `Money held by the business isn't yours until you take it out. Repaying a director's loan is tax-free; dividends are taxed at ${RULES.dividendRates.basic * 100}% in the basic-rate band and ${RULES.dividendRates.higher * 100}% above it (after a £500 allowance each). `
      + 'Plan to take it in low-income years after you retire, using each person\'s allowances, and tick “Count towards retirement” on the accounts you mean to spend.');
  }
  const income = businessIncome(people, records, { retired: true, now });
  if (props.length && assumptions.businessIncome) {
    add('good', 'Business', 'biz-income', `Your rentals add about ${money(income.net)} a year to retirement income`,
      `After mortgage payments, running costs and an estimated ${money(income.tax)} of tax, the properties bring in about ${money(income.net)} a year (today's money). The plan counts this once you have both retired, which means less has to come out of your pensions.`);
  }
  if (biz.equity > 150000) {
    add('consider', 'Die with Zero', 'biz-exit', `Plan what happens to ${money(biz.equity)} of property equity`,
      'Equity in rental properties is money you can only spend by selling, remortgaging or handing them on. Die with Zero would say: decide now when to sell some (perhaps in your 70s, to fund the slow-go years and avoid managing tenants at 85) or pass them to your children while they can use them. '
      + 'Selling means Capital Gains Tax (18% / 24% on residential property); giving them away counts as a sale for CGT and is free of inheritance tax only after 7 years. Ask your accountant to model both.');
  }

  // ---------- tax in retirement ----------
  const rt = s.retiredTax;
  if (rt && rt.tax > 0) {
    const ppl = proj.people;
    const by = rt.byPerson;
    const d = proj.years.find((y) => y.year === rt.year)?.deflate || 1;
    add('info', 'Tax in retirement', 'ret-tax', `About ${money(rt.taxReal)} a year of income tax in retirement (${Math.round(rt.effective * 1000) / 10}%)`,
      `In ${rt.year}, your first year both retired, the plan draws about ${money(rt.grossReal)} (today's money) to leave ${money(rt.netReal)} to spend after tax. `
      + ppl.map((p) => `${p.name}: ${money(by[p.id].tax / d)} tax, top rate ${Math.round(by[p.id].marginal * 100)}%`).join('; ')
      + `. Over the whole plan that's about ${money(s.lifetimeTax)} in today's money. Use the tax calculator on the Retirement tab to see how the rate changes with the amount you take.`);
    const high = ppl.filter((p) => by[p.id].marginal >= 0.4);
    if (high.length) {
      const names = high.map((p) => p.name).join(' and ');
      add('consider', 'Tax in retirement', 'ret-tax-high', `${names}: higher-rate tax in retirement`,
        `Taking this much means ${names} would pay ${high.some((p) => by[p.id].marginal >= 0.55) ? 'up to 60% (where the personal allowance is lost above £100,000)' : '40%'} on the top slice. Ways to bring it down: `
        + 'take more from ISAs (tax-free) in the high-spending years; take tax-free cash in stages rather than all at once, so each withdrawal stays 25% tax-free; spread big costs (like bucket-list trips) across tax years; '
        + 'and draw a little more in earlier years (between retiring and the State Pension) when your income is lower.');
    }
    if (ppl.length === 2) {
      const [x, y] = ppl;
      const tx = proj.years.find((yr) => yr.year === rt.year)?.taxable || {};
      const gap = Math.abs((tx[x.id] || 0) - (tx[y.id] || 0));
      const lowP = (tx[x.id] || 0) < (tx[y.id] || 0) ? x : y;
      const lowPot = s.atRetire[lowP.id]?.real ?? 0;
      if (gap > 10000 && by[x.id].marginal !== by[y.id].marginal) {
        add('consider', 'Tax in retirement', 'ret-tax-balance', 'Even out your retirement incomes',
          `One of you will have about ${money(gap / d)} more taxable income than the other, so you pay a higher rate than you need to as a couple. `
          + `Building up ${lowP.name}'s pension (about ${money(lowPot)} at retirement) helps: pay some of the higher earner's savings into ${lowP.name}'s pension or ISA (you can pay into a partner's pension; ${money(RULES.noEarningsMax)} a year gross even without earnings). `
          + 'Each of you then uses your own personal allowance and basic-rate band, which can save thousands a year.');
      }
    }
  }

  // ---------- money left in the company ----------
  const lastY = proj.years[proj.years.length - 1];
  const keptReal = (s.companyKeptAtEnd || 0) / (lastY?.deflate || 1);
  if (keptReal > 25000) {
    add('consider', 'Property business', 'company-kept', `${money(keptReal)} would be left in the company`,
      `${assumptions.companyMode === 'fixed' || (assumptions.companyMode === undefined && assumptions.companyDraw !== undefined && assumptions.companyDraw !== null && assumptions.companyDraw !== '') ? `On this plan you take ${money(num(assumptions.companyDraw))} a year from the company` : 'On this plan you take from the company only what your spending needs'}, so about ${money(keptReal)} (today's money) is still in it at the end of the plan. `
      + 'Money left in a property company counts towards your estate for inheritance tax (letting businesses usually don\'t get Business Relief), and taking it out later as dividends is taxed then. '
      + 'In the spirit of Die with Zero, think about drawing more of it while you can enjoy it, giving some to the children (dividends paid to them as shareholders can use their own allowances), or talk to your accountant about how best to extract it.');
  }

  // ---------- the property business over time ----------
  const P = s.property;
  if (P && P.now.value > 0) {
    const e = P.atEnd.real;
    add('info', 'Property business', 'prop-growth', `Your properties could be worth ${money(P.atRetire.real.value)} when you've both retired`,
      `At ${P.growth}% a year (shown in today's money, after inflation) the ${P.count === 1 ? 'property' : `${P.count} properties`} go from ${money(P.now.value)} now to about ${money(P.atRetire.real.value)} in ${P.atRetire.year}, with ${money(P.atRetire.real.debt)} of mortgages left, and ${money(e.value)} by the end of the plan (equity ${money(e.equity)}). `
      + `Rental income after costs and mortgage payments goes from ${money(P.now.cash)} a year now to about ${money(P.atRetire.real.cash)} in ${P.atRetire.year}, roughly ${money(P.incomeInRetirementReal)} over your retirement. `
      + 'That equity is a reserve the plan doesn\'t spend: selling a property later (or downsizing the portfolio) could pay for big costs or care, but brings Capital Gains Tax and selling costs, and whatever you keep counts towards inheritance tax.');
  }

  // ---------- mortgages & debts ----------
  const lastRetire = Math.max(...proj.people.map((p) => now.getFullYear() + Math.max(0, Math.ceil(p.retireAge - p.age0))));
  for (const d of records.filter((x) => x.kind === 'liability' && num(x.balance) > 0)) {
    const name = d.name || 'Your mortgage';
    const endYear = d.endDate ? Number(String(d.endDate).slice(0, 4)) : null;
    if (isInterestOnly(d)) {
      const from = d.repayFrom || 'savings';
      if (!endYear) {
        add('act', 'Mortgage', `io-noend-${d.id}`, `${name}: add the end of the interest-only term`,
          `On an interest-only mortgage the whole ${money(num(d.balance))} is due when the term ends. Add the end date so the plan can show how it will be repaid.`);
      } else if (from === 'savings') {
        add(endYear >= lastRetire ? 'act' : 'consider', 'Mortgage', `io-${d.id}`, `${name}: ${money(num(d.balance))} due in ${endYear}`,
          `It's interest only (${money(debtPayment(d, now))} a month), so the whole balance is due in ${endYear}. The plan pays it from your savings and pensions that year${endYear >= lastRetire ? ', after you have retired' : ''}. `
          + 'Ways to soften it: overpay while you are working (most lenders allow 10% a year without a charge), switch part of it to repayment at the next deal, or use tax-free cash from a pension (up to 25%). Paying a 4–5% mortgage off is a guaranteed return; compare it with what your savings earn after tax.');
      } else {
        add('info', 'Mortgage', `io-${d.id}`, `${name}: ${money(num(d.balance))} due in ${endYear}, repaid ${from === 'sell' ? 'by selling or downsizing' : 'another way'}`,
          `It's interest only, so the whole balance is due in ${endYear}. You plan to repay it ${from === 'sell' ? 'by selling or downsizing the home, so plan where you will live and allow for moving costs and Stamp Duty' : 'from money not in the app (such as an endowment); check every year that it is on track to cover it'}. The retirement plan doesn't pay it from your savings.`);
      }
    } else if (endYear && endYear > lastRetire && debtPayment(d, now) > 0) {
      add('consider', 'Mortgage', `debt-late-${d.id}`, `${name}: payments carry on ${endYear - lastRetire} year${endYear - lastRetire > 1 ? 's' : ''} into retirement`,
        `${money(debtPayment(d, now))} a month runs until ${endYear}, after you have both retired. The plan pays it on top of your spending. Overpaying while you still earn, or using some tax-free pension cash when you retire, would free that money for the active years.`);
    }
  }

  // ---------- always worth knowing ----------
  if (hasDC) {
    add('info', 'Pension limits', 'mpaa', 'Taking pension income can cut what you may pay in',
      'Once you take taxable income from a pension (beyond the 25% tax-free cash), the yearly limit for paying into pensions drops from £60,000 to £10,000 (the money purchase annual allowance). Don\'t start drawing while you still want to pay in more than that.');
  }
  if (records.some((x) => x.kind === 'pension' && x.type === 'workplace' && x.contribMode !== 'fixed' && num(x.employeePct) > 0)) {
    add('info', 'Tax', 'sacrifice', 'Salary sacrifice changes in April 2029',
      'From April 2029 only the first £2,000 a year of salary-sacrifice pension contributions will be free of National Insurance. The income tax saving stays, so sacrifice is still worth it, just a little less.');
  }
  add('info', 'Retirement', 'state-pension', 'Check your State Pension forecasts',
    `The full new State Pension is ${money(r.statePensionFull)} a year in 2026/27. You need 35 qualifying years for the full amount. Check each forecast at gov.uk/check-state-pension; filling gaps in your National Insurance record with voluntary contributions is often one of the best-value purchases there is.`);
  add('info', 'Inheritance tax', 'wishes', 'Wills and pension nominations',
    'Make sure you each have an up-to-date will and that every pension has an "expression of wish" naming who should get it. Pensions left to a husband, wife or civil partner remain free of inheritance tax.');

  const order = { act: 0, consider: 1, good: 2, info: 3 };
  items.sort((x, y) => order[x.level] - order[y.level]);
  return { items, dwz, estate, pictures: pics };
}
