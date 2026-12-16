// Countries for the Simulations tab: living costs, visas, how long you can stay, and
// how your UK income would be taxed there. Researched December 2026 from tax and visa
// guides (see `sources`); rules abroad change often and several sources disagree, so
// every figure is an estimate to compare options, not advice. Check with the country's
// tax authority / embassy (and a cross-border adviser) before moving.
//
// Money: `cost`, `health` and `flights` are in pounds, today's money. Tax bands are in
// the local currency, assumed to rise with inflation. `fx` is local currency per £1
// (approximate, December 2026).

export const CHECKED = 'December 2026';

// Progressive tax on `x` with bands [[upTo, rate], ...] (last upTo = Infinity).
export function bands(x, table) {
  let tax = 0, lo = 0;
  for (const [hi, rate] of table) {
    if (x > lo) tax += (Math.min(x, hi) - lo) * rate;
    lo = hi;
  }
  return tax;
}
const INF = Infinity;

/*
 * Each country's `local(inc, ctx)` returns the tax it charges, in £ (today's money),
 * for one person's year. inc (today's £): { pension (State Pension, final salary and
 * the taxable part of pension withdrawals), lump (tax-free cash and the tax-free part
 * of withdrawals; UK tax-free, often not abroad), rent (UK rental profit), divs
 * (company dividends), interest (returns on savings and investments) }.
 * ctx: { age, years (full years since moving, 0 = the first), year, regime, status,
 * remit (Thailand: share brought in), fx (local per £) }.
 *
 * ukTaxes: which incomes the UK still taxes when you live there ('rent' always; under
 * most UK treaties pensions are taxed only where you live, Thailand's treaty has no
 * pensions article so the UK keeps taxing them; dividends and interest from the UK
 * are "disregarded income" for non-residents, so no UK tax beyond what's withheld).
 */
export const COUNTRIES = [
  {
    id: 'th', name: 'Thailand', flag: '🇹🇭', currency: 'THB', fx: 43,
    places: 'Chiang Mai, Hua Hin, Bangkok, Phuket',
    cost: { modest: 1200, comfortable: 1900, generous: 3000 },
    health: [2500, 5000, 8000], flights: 2000,
    frozen: true, schengen: false,
    ukTaxes: ['rent', 'pension'],
    tourist: 'UK passport: 30 days visa-free (cut from 60 days on 15 September 2026), extendable once by 30 days at an immigration office. Longer stays need a visa.',
    visas: [
      { name: 'Retirement extension (Non-O, then yearly)', who: 'Age 50+', need: '฿800,000 in a Thai bank account, or income of ฿65,000 a month, or a mix adding to ฿800,000 a year. The money must sit in the bank 2–3 months before applying and stay above ฿400,000.', stay: '1 year at a time, renewed in Thailand; report your address every 90 days. No work.' },
      { name: 'Non-O-A (applied for from the UK)', who: 'Age 50+', need: 'Same money as above, plus health insurance (sources differ: ฿40,000 outpatient / ฿400,000 inpatient up to ฿3 million cover) and police and medical certificates.', stay: '1 year, multiple entries; renewable in Thailand.' },
      { name: 'Long-Term Resident (LTR) "Wealthy Pensioner"', who: 'Age 50+', need: 'A pension or passive income of about US$80,000 a year (or US$40,000 plus US$250,000 invested in Thailand), plus health insurance. Check the Board of Investment’s current rules.', stay: '10 years (5 + 5); report once a year. Foreign income you bring in is free of Thai tax.' },
    ],
    regimes: [{ id: 'none', label: 'Ordinary retirement visa' }, { id: 'ltr', label: 'LTR visa (foreign income tax-free)' }],
    // Personal income tax (THB), on foreign income brought into Thailand in a year you're resident (180+ days).
    local(inc, ctx) {
      if (ctx.regime === 'ltr') return 0;
      const remit = ctx.remit ?? 1;
      const x = (inc.pension + inc.lump + inc.rent + inc.divs + inc.interest) * remit * ctx.fx;
      const allow = 60000 + (ctx.age >= 65 ? 190000 : 0);
      const t = bands(Math.max(0, x - allow), [[150000, 0], [300000, 0.05], [500000, 0.10], [750000, 0.15], [1000000, 0.20], [2000000, 0.25], [5000000, 0.30], [INF, 0.35]]);
      return t / ctx.fx;
    },
    taxNote: 'Thailand taxes foreign income only when you bring it into the country in a year you live there 180+ days (since 2024). Under the 1981 UK–Thailand treaty the UK keeps taxing your pensions and rents; Thailand then gives credit for the UK tax on what you bring in.',
    tips: [
      'Take your tax-free cash (and any savings you want to live on) <b>before you move</b>: money you saved before becoming Thai resident isn’t taxed when you bring it in. Keep it in a separate account so you can show where it came from.',
      'Bring in only what you need each year; income left abroad isn’t taxed in Thailand.',
      'If your pensions and income reach the LTR "Wealthy Pensioner" level, that visa makes foreign income you bring in free of Thai tax and lasts 10 years.',
      'Your UK State Pension will be <b>frozen</b>: it stays at the amount when you leave (or first claim) and never rises.',
      'Health insurance gets expensive after 70 and may exclude existing conditions: buy it before you go, while you’re healthy.',
    ],
    risks: ['Property: foreigners can’t own land (a condo, or a long lease, instead).', 'Visa-free and visa rules have changed several times since 2024.'],
    sources: ['https://globaltaxconsulting.co.uk/blog/moving-to-thailand-from-uk', 'https://terms.law/Thai/tax/remittance-tax-2024.html', 'https://anglosiamlaw.com/legal-guides/retirement-visa-thailand-2026-complete-guide', 'https://www.thaipod101.com/blog/2026/11/27/thailand-visa-rules-2026/'],
  },
  {
    id: 'pt', name: 'Portugal', flag: '🇵🇹', currency: 'EUR', fx: 1.17,
    places: 'Algarve, Silver Coast, Lisbon, Porto',
    cost: { modest: 1800, comfortable: 2600, generous: 3800 },
    health: [1200, 2000, 3000], flights: 700,
    frozen: false, schengen: true,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days in any 180 across the whole Schengen area (Portugal, Spain, France, Italy and others together).',
    visas: [
      { name: 'D7 passive income visa', who: 'Any age', need: 'Regular passive income (pensions count) of at least the Portuguese minimum wage, about €920 a month, plus 50% for a spouse; a place to live; Portuguese bank account and tax number.', stay: '4-month entry visa, then a 2-year residence permit renewed for 3 years; permanent residence after 5 years. Expect to live there most of the year.' },
    ],
    regimes: [{ id: 'none', label: 'Standard rates (NHR closed to newcomers)' }],
    local(inc, ctx) {
      const e = ctx.fx;
      const pen = Math.max(0, (inc.pension + inc.lump) * e - 4462);
      const general = bands(pen + inc.rent * e, [[8342, 0.125], [12587, 0.157], [17838, 0.212], [23089, 0.241], [29397, 0.311], [43090, 0.349], [46566, 0.431], [86634, 0.446], [INF, 0.48]]);
      return (general + (inc.divs + inc.interest) * e * 0.28) / e;
    },
    taxNote: 'Pensions (private and State) are taxed in Portugal at its standard rates, up to 48%; the old NHR regime is closed and its replacement (IFICI) doesn’t cover pensions. Dividends and interest: 28%. UK rents stay taxed in the UK, with credit in Portugal.',
    tips: [
      'Take your tax-free cash <b>before you move</b>: Portugal can tax UK lump sums as income.',
      'ISAs aren’t tax-free in Portugal: their interest and gains become taxable.',
      'Register an S1 once you get your State Pension: the UK then pays for your Portuguese healthcare.',
    ],
    risks: ['Long waits for residence appointments (AIMA) have been common.', 'Rents in Lisbon and the Algarve have risen fast.'],
    sources: ['https://www.countrytaxcalc.com/tax-guides/compare/uk-vs-portugal-retirement/', 'https://globallawexperts.com/news/d7-vs-nhr-portugal-2026', 'https://www.fedfinance.pt/en/news/irs-tax-tables-2026-in-portugal-how-much-will-you-actually-take-home-this-year'],
  },
  {
    id: 'es', name: 'Spain', flag: '🇪🇸', currency: 'EUR', fx: 1.17,
    places: 'Valencia, Alicante, Málaga, Mallorca',
    cost: { modest: 1800, comfortable: 2600, generous: 3800 },
    health: [1300, 2200, 3200], flights: 700,
    frozen: false, schengen: true,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days in any 180 across the Schengen area.',
    visas: [
      { name: 'Non-lucrative visa', who: 'Any age, no work (not even remote work)', need: 'Income or savings of €28,800 a year for the main applicant plus €7,200 for a spouse (€36,000 for a couple, 2026), private health insurance with no co-payments, clean criminal record.', stay: '1 year, then 2-year renewals; you must spend 183+ days a year in Spain (which makes you tax resident). Permanent residence after 5 years.' },
    ],
    regimes: [{ id: 'none', label: 'Standard rates' }],
    local(inc, ctx) {
      const e = ctx.fx;
      const allow = 5550 + (ctx.age >= 65 ? 1150 : 0) + (ctx.age >= 75 ? 1400 : 0);
      const gen = (inc.pension + inc.lump + inc.rent) * e;
      const general = Math.max(0, bands(gen, [[12450, 0.19], [20200, 0.24], [35200, 0.30], [60000, 0.37], [300000, 0.45], [INF, 0.47]]) - bands(allow, [[12450, 0.19], [INF, 0.24]]));
      const sav = bands((inc.divs + inc.interest) * e, [[6000, 0.19], [50000, 0.21], [200000, 0.23], [300000, 0.27], [INF, 0.30]]);
      return (general + sav) / e;
    },
    taxNote: 'Pensions are taxed in Spain at 19%–47% (state and regional rates; regions differ); dividends and interest at 19%–30%. UK rents stay taxed in the UK, with credit in Spain. Spain also has a wealth tax in some regions above about €700,000 each (not included).',
    tips: [
      'Take your tax-free cash <b>before you move</b>: Spain taxes UK pension lump sums as income.',
      'Wealth tax: some regions charge it on assets above about €700,000 each (plus €300,000 for a main home). Compare regions (e.g. Andalucía and Madrid give large reliefs).',
      'Register an S1 once you get your State Pension: the UK then pays for your Spanish healthcare.',
    ],
    risks: ['The visa income figure is set each year (from IPREM).', 'Wealth tax and inheritance tax depend on the region.'],
    sources: ['https://www.pellicerheredia.com/en/non-lucrative-visa-spain/', 'https://www.spainnonlucrativevisa.com/financial-requirements/'],
  },
  {
    id: 'fr', name: 'France', flag: '🇫🇷', currency: 'EUR', fx: 1.17,
    places: 'Dordogne, Provence, Brittany, Côte d’Azur',
    cost: { modest: 2000, comfortable: 2900, generous: 4200 },
    health: [800, 1200, 1500], flights: 700,
    frozen: false, schengen: true,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days in any 180 across the Schengen area.',
    visas: [
      { name: 'Long-stay visitor visa (VLS-TS visiteur)', who: 'Any age, no work', need: 'Passive income of at least the French minimum wage, about €1,450–€1,550 a month per person (pensions count), health insurance, somewhere to live.', stay: '1 year, then multi-year residence cards; permanent residence after 5 years.' },
    ],
    regimes: [{ id: 'none', label: 'Standard rates' }],
    local(inc, ctx) {
      const e = ctx.fx;
      const pen = (inc.pension + inc.lump) * e;
      const ded = Math.min(4399, Math.max(450, pen * 0.1));
      const it = bands(Math.max(0, pen - ded + inc.rent * e), [[11600, 0], [29579, 0.11], [84577, 0.30], [181917, 0.41], [INF, 0.45]]);
      // Dividends and interest: 12.8% flat tax plus 7.5% social charges for S1 holders.
      return (it + (inc.divs + inc.interest) * e * (0.128 + 0.075)) / e;
    },
    taxNote: 'Pensions are taxed in France (0%–45%, after a 10% allowance). Couples are taxed together (the app works each of you out separately, which is close). With an S1 (UK State Pension), you pay no French social charges on pensions and 7.5% on investment income.',
    tips: [
      'Take your tax-free cash <b>before you move</b>: France taxes UK lump sums (often at a reduced flat 7.5% if claimed, but not tax-free).',
      'Get an S1 when you claim the State Pension: it covers French healthcare and removes most social charges on your pensions.',
      'Assurance-vie is France’s tax-efficient savings wrapper and passes on with good inheritance-tax allowances.',
    ],
    risks: ['French inheritance rules (forced heirship) can override your will unless you choose UK law in it.'],
    sources: ['https://www.skyboundwealth.com/technical-guides/uk-pension-in-france-how-much-tax-you-ll-pay-dta-csg-crds-explained', 'https://www.nexco-expertise.com/en/france-income-tax-brackets-2026', 'https://getwherenext.com/retirement-visas/fr'],
  },
  {
    id: 'it', name: 'Italy', flag: '🇮🇹', currency: 'EUR', fx: 1.17,
    places: 'Puglia, Sicily, Calabria, Abruzzo (7% towns); Tuscany, the lakes',
    cost: { modest: 1700, comfortable: 2500, generous: 3600 },
    health: [900, 1500, 2200], flights: 700,
    frozen: false, schengen: true,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days in any 180 across the Schengen area.',
    visas: [
      { name: 'Elective residence visa', who: 'Any age, no work', need: 'Passive income (pensions, rents, dividends) of about €31,000 a year for one person and €38,000–€40,000 for a couple; set by each consulate. A home (owned or rented) in Italy.', stay: '1 year, then renewable permits; permanent residence after 5 years.' },
    ],
    regimes: [{ id: 'none', label: 'Standard rates' }, { id: 'flat7', label: '7% flat tax (southern town under 30,000 people)' }],
    local(inc, ctx) {
      const e = ctx.fx;
      const all = inc.pension + inc.lump + inc.rent + inc.divs + inc.interest;
      if (ctx.regime === 'flat7' && ctx.years < 10) return all * 0.07;
      const pen = (inc.pension + inc.lump + inc.rent) * e;
      const it = Math.max(0, bands(pen, [[28000, 0.23], [50000, 0.33], [INF, 0.43]]) * 1.08 - 1955);
      return (it + (inc.divs + inc.interest) * e * 0.26) / e;
    },
    taxNote: 'Standard Italian tax is 23%–43% plus regional and town surcharges. If you move to a qualifying town in the south (under 30,000 people, 8 regions) and haven’t lived in Italy for 5 years, all foreign income can be taxed at a flat 7% for 10 years.',
    tips: [
      'The 7% regime is the big one: pick a qualifying southern town (the list grew in April 2026) and apply in your first tax return.',
      'Take your tax-free cash before you move unless you’ll be on the 7% regime (then it’s 7%).',
      'Register an S1 once you get your State Pension for Italian public healthcare.',
    ],
    risks: ['Bureaucracy: residence registration and the codice fiscale take time.', 'The 7% regime needs you to really live in the town.'],
    sources: ['https://italianrealestatelawyers.com/investment-news/italy-7-flat-tax-foreign-retirees/', 'https://www.retire-in-europe.com/italy/visas/elective-residence-visa/'],
  },
  {
    id: 'cy', name: 'Cyprus', flag: '🇨🇾', currency: 'EUR', fx: 1.17,
    places: 'Paphos, Limassol, Larnaca',
    cost: { modest: 1900, comfortable: 2800, generous: 4000 },
    health: [600, 900, 1200], flights: 800,
    frozen: false, schengen: false,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days in any 180 in Cyprus (counted separately from the Schengen area).',
    visas: [
      { name: 'Category F permit ("pink slip")', who: 'Any age, no work', need: 'A secure income from abroad (pensions count) of roughly €9,600 a year plus about €4,600 for a spouse, health insurance, a home in Cyprus.', stay: '1 year at first, then longer; permanent residence available.' },
    ],
    regimes: [{ id: 'none', label: 'Standard (picks the 5% pension option when cheaper)' }],
    local(inc, ctx) {
      const e = ctx.fx;
      const pen = (inc.pension + inc.lump) * e;
      // Pensions: the lower of the normal bands or 5% above €5,000 (chosen each year).
      const scale = (x) => bands(x, [[22000, 0], [32000, 0.20], [42000, 0.25], [72000, 0.30], [INF, 0.35]]);
      const normal = scale(pen + inc.rent * e);
      const option = Math.max(0, pen - 5000) * 0.05 + scale(inc.rent * e);
      const gesy = (pen + inc.rent * e) * 0.0265;
      // Non-domiciled residents: no tax on dividends and interest.
      return (Math.min(normal, option) + gesy) / e;
    },
    taxNote: 'From 2026 the first €22,000 is tax-free (then 20%–35%). Foreign pensions can instead be taxed at 5% above €5,000 a year. As non-domiciled residents, dividends and interest are tax-free for 17 years. 2.65% health contribution (GESY). Lump sums from foreign pensions: tax-free (2026 law).',
    tips: [
      'The 5% pension option usually wins above about €28,000 of pension each.',
      'Non-dom status makes company dividends and interest tax-free: drawing from your company there could be very efficient (check UK rules on dividends from a UK company).',
      'Cyprus has no inheritance tax.',
    ],
    risks: ['Summer heat; property prices in Limassol are high.'],
    sources: ['https://www.evidentrust.com/retiring-to-cyprus-foreign-pension-tax-2026/', 'https://www.taxesforexpats.com/country-guides/cy/taxes-in-cyprus.html'],
  },
  {
    id: 'my', name: 'Malaysia', flag: '🇲🇾', currency: 'MYR', fx: 5.6,
    places: 'Penang, Kuala Lumpur, Langkawi, Ipoh',
    cost: { modest: 1200, comfortable: 1900, generous: 3000 },
    health: [2500, 5000, 8000], flights: 2000,
    frozen: true, schengen: false,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days visa-free.',
    visas: [
      { name: 'MM2H Silver', who: 'Age 25+', need: 'US$150,000 fixed deposit in Malaysia, and buy a home worth at least RM600,000 (can’t sell for 10 years).', stay: '5 years, renewable; at least 90 days a year in Malaysia.' },
      { name: 'MM2H Gold / Platinum', who: 'Age 25+', need: 'US$500,000 (Gold) or US$1 million (Platinum) deposit, and a home from RM1 million / RM2 million.', stay: '15 / 20 years, renewable.' },
      { name: 'Sarawak MM2H (Borneo)', who: 'Age 50+ for the cheaper route', need: 'Lower deposit (about RM150,000) and income of about RM7,000 a month; check Sarawak’s current rules.', stay: '5 years, renewable; mainly for living in Sarawak.' },
    ],
    regimes: [{ id: 'none', label: 'Standard' }],
    local(inc, ctx) {
      // Foreign income received by resident individuals is exempt until 31 December 2036.
      if (ctx.year <= 2036) return 0;
      const x = (inc.pension + inc.rent + inc.divs + inc.interest) * ctx.fx;
      return Math.max(0, bands(Math.max(0, x - 9000), [[5000, 0], [20000, 0.01], [35000, 0.03], [50000, 0.06], [70000, 0.11], [100000, 0.19], [400000, 0.25], [600000, 0.26], [2000000, 0.28], [INF, 0.30]])) / ctx.fx;
    },
    taxNote: 'Malaysia doesn’t tax foreign income brought in by resident individuals until 31 December 2036 (it must have been taxed where it came from). After that the app assumes Malaysia’s normal rates (0%–30%) on what you bring in.',
    tips: [
      'Until 2036 your UK pensions and dividends are free of Malaysian tax; plan for the rule to change after that.',
      'Your UK State Pension will be <b>frozen</b> at the amount when you leave.',
      'Buy health insurance before you go: premiums rise steeply after 70.',
    ],
    risks: ['MM2H needs a large deposit tied up in Malaysia.'],
    sources: ['https://theedgemalaysia.com/node/730798', 'https://mm2hinsider.com/mm2h-requirements-costs-2026/'],
  },
  {
    id: 'ae', name: 'UAE (Dubai, Abu Dhabi)', flag: '🇦🇪', currency: 'AED', fx: 4.9,
    places: 'Dubai, Abu Dhabi, Ras Al Khaimah',
    cost: { modest: 3800, comfortable: 5500, generous: 8000 },
    health: [3500, 7000, 10000], flights: 1200,
    frozen: true, schengen: false,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 30 days on arrival (free).',
    visas: [
      { name: 'Retirement visa', who: 'Age 55+ (some emirates also ask for 15 years’ work history)', need: 'One of: income of about AED 20,000 a month (AED 15,000 in Dubai), AED 1 million in savings (often a 3-year deposit), or a UAE property worth AED 1 million; plus UAE health insurance.', stay: '5 years, renewable.' },
    ],
    regimes: [{ id: 'none', label: 'No income tax' }],
    local() { return 0; },
    taxNote: 'No personal income tax. Under the UK–UAE treaty pensions are taxed only where you live (claim it from HMRC with a UAE tax residence certificate). UK rents are still taxed in the UK.',
    tips: [
      'No income tax at all, but living costs (and health insurance) are among the highest of these options.',
      'Get a UAE tax residence certificate and claim treaty relief so HMRC stops taxing your pensions.',
      'Your UK State Pension will be <b>frozen</b>.',
    ],
    risks: ['Residence depends on keeping the visa conditions; no route to citizenship.', 'Very hot summers.'],
    sources: ['https://diac.ae/blog/uae-retirement-visa/', 'https://uaeroadmap.com/residency-visa/uae-retirement-visa-guide-2026/'],
  },
  {
    id: 'il', name: 'Israel', flag: '🇮🇱', currency: 'ILS', fx: 4.5,
    places: 'Tel Aviv, Jerusalem, Haifa, Netanya, Ra’anana',
    cost: { modest: 2800, comfortable: 3900, generous: 5600 },
    health: [400, 400, 400], flights: 900,
    frozen: false, schengen: false,
    ukTaxes: ['rent'],
    tourist: 'UK passport: 90 days visa-free; an ETA-IL travel authorisation is needed before flying.',
    visas: [
      { name: 'Israeli citizens: returning resident (Toshav Chozer)', who: 'Citizens who lived abroad', need: 'No visa. Register your return with the Ministry of Aliyah and Integration to get returning-resident benefits (customs, tax).', stay: 'Unlimited.' },
      { name: 'New immigrant (Aliyah)', who: 'Under the Law of Return (Jewish, with a Jewish parent or grandparent, or spouse)', need: 'Apply through the Jewish Agency / Nefesh B’Nefesh; you become a citizen on arrival.', stay: 'Unlimited; Sal Klita grant for the first months (about ₪31,850 for a retired couple).' },
      { name: 'Spouse of an Israeli (not eligible for Aliyah)', who: 'Non-Jewish spouse', need: 'Spousal residence process ("graduated procedure") with the Population Authority.', stay: 'Temporary residence, then permanent after several years.' },
    ],
    regimes: [{ id: 'none', label: 'Standard rates' }],
    statuses: [
      { id: 'none', label: 'No special status' },
      { id: 'veteran', label: 'Returning citizen, abroad 10+ years (10 years tax-free on foreign income)' },
      { id: 'returning', label: 'Returning citizen, abroad 6–10 years (5 years tax-free on pensions, rent and investment income from abroad)' },
      { id: 'oleh', label: 'New immigrant (10 years tax-free on foreign income)' },
    ],
    local(inc, ctx) {
      const st = ctx.status || 'none';
      if ((st === 'veteran' || st === 'oleh') && ctx.years < 10) return 0;
      if (st === 'returning' && ctx.years < 5) return 0;
      const e = ctx.fx;
      const credit = 2.25 * 2904;
      const it = Math.max(0, bands((inc.pension + inc.lump + inc.rent) * e, [[84120, 0.10], [120720, 0.14], [193800, 0.20], [269280, 0.31], [560280, 0.35], [721560, 0.47], [INF, 0.50]]) - credit);
      return (it + (inc.divs + inc.interest) * e * 0.25) / e;
    },
    taxNote: 'Israel taxes residents on worldwide income (10%–50%; dividends and interest 25%). Returning citizens who lived abroad 10+ years and new immigrants pay no Israeli tax on foreign income (pensions, dividends, rents) for 10 years; those abroad 6–10 years get 5 years on passive foreign income. From 2026 that income must still be reported. The UK State Pension rises each year in Israel (social security agreement).',
    tips: [
      'If you lived abroad 10+ years, your UK pensions, dividends and rents are free of Israeli tax for your first 10 years: draw more in those years (for example from pensions, ahead of the UK’s inheritance tax on pensions from 2027).',
      'Plan big withdrawals (pension lump sums, company dividends) inside the exemption years.',
      'Israel has no inheritance tax.',
      'Health: you join a Kupat Holim (health fund) once resident; returning residents may face a waiting period unless they pay arrears.',
    ],
    risks: ['Security situation; check travel advice and insurance cover.', 'Living costs in Tel Aviv are close to London’s.'],
    sources: ['https://info.shivat-zion.com/portal/en/kb/articles/2026-tax-reform-benefits-for-new-olim-and-returning-residents-en-501000361627', 'https://www.shaulian.co.il/en/post/tax-benefits-for-new-immigrants-and-veteran-returning-residents', 'https://jurisdb.org/country/israel/income-tax', 'https://www.easyaliyah.com/blog/the-complete-guide-to-aliyah-financial-benefits-amp-tax-exemptions-2026'],
  },
];

export const countryOf = (id) => COUNTRIES.find((c) => c.id === id) || null;

/** Health insurance for one person a year (today's £) at an age. */
export function healthCost(c, age) {
  return age >= 80 ? c.health[2] : age >= 70 ? c.health[1] : c.health[0];
}

/** Countries whose tax charges UK pension lump sums (tax-free in the UK). */
export const taxesLump = (c, regime) => !['cy', 'my', 'ae'].includes(c.id) && !(c.id === 'th' && regime === 'ltr');

/*
 * UK base and travel: what a year of travelling costs on top of living in the UK
 * (today's £). trips: [{country, months}], style: modest|comfortable|generous.
 * Short lets cost more than long ones (+20%); each trip adds return flights; travel
 * insurance for two rises with age; while away you save part of your UK spending.
 */
export function travelCost({ trips = [], style = 'comfortable', ukMonthly = 0, savePct = 25, age = 65 }) {
  let away = 0, flights = 0, months = 0;
  const lines = [];
  for (const t of trips) {
    const c = countryOf(t.country);
    const m = Math.max(0, Number(t.months) || 0);
    if (!c || !m) continue;
    const monthly = (c.cost[style] || c.cost.comfortable) * 1.2;
    lines.push({ country: c, months: m, monthly, cost: m * monthly, flights: c.flights });
    away += m * monthly;
    flights += c.flights;
    months += m;
  }
  const insurance = months ? (age >= 75 ? 2400 : age >= 70 ? 1500 : 700) : 0;
  const saved = months * ukMonthly * (savePct / 100);
  const total = Math.max(0, away + flights + insurance - saved);
  // The whole year: months at home, UK bills that keep going while away, and the trips.
  const homeMonths = Math.max(0, 12 - months);
  const year = {
    homeMonths, home: homeMonths * ukMonthly,
    bills: Math.min(months, 12) * ukMonthly * (1 - savePct / 100),
    ukOnly: 12 * ukMonthly,
  };
  year.total = year.ukOnly + total;
  return { away, flights, insurance, saved, months, total, lines, year };
}

/*
 * UK tax residence while travelling (statutory residence test, simplified for people
 * who lived in the UK before and keep a home here): with a UK home, family here and
 * 90+ days in each of the last two years, you stay UK resident above about 45–90 days
 * a year in the UK. Schengen: 90 days in any 180 for UK visitors.
 */
export function travelChecks(trips) {
  const months = trips.reduce((s, t) => s + (Number(t.months) || 0), 0);
  const ukDays = Math.max(0, Math.round(365 - months * 30.4));
  const schengenMonths = trips.filter((t) => countryOf(t.country)?.schengen).reduce((s, t) => s + (Number(t.months) || 0), 0);
  const notes = [];
  if (ukDays >= 183) notes.push({ ok: true, text: `About ${ukDays} days a year in the UK: you stay UK tax resident (183+ days), so nothing changes for tax, the NHS or your State Pension.` });
  else if (ukDays > 90) notes.push({ ok: true, text: `About ${ukDays} days a year in the UK. With your UK home and family here you’d normally stay UK tax resident (the statutory residence test’s “ties”), so your tax stays the same. Keep a record of your days.` });
  else notes.push({ ok: false, text: `Only about ${ukDays} days a year in the UK: you could stop being UK tax resident, which changes your tax, NHS access and ISAs. Check the statutory residence test before planning this.` });
  if (schengenMonths > 3) notes.push({ ok: false, text: `${schengenMonths} months in Schengen countries a year: UK visitors may stay only 90 days in any 180 across the whole area. Split the time (e.g. 3 months in spring and 3 in autumn) or get a residence visa.` });
  for (const t of trips) {
    const c = countryOf(t.country);
    if (!c) continue;
    const m = Number(t.months) || 0;
    const limit = { th: 1, my: 3, ae: 1, il: 3, cy: 3 }[c.id];
    if (limit && m > limit) notes.push({ ok: false, text: `${c.flag} ${c.name}: ${m} months is longer than a visitor can stay (${c.tourist.replace(/^UK passport: /, '')}).` });
  }
  return { months, ukDays, schengenMonths, notes };
}
