// Landlord Hub: pure helpers (dates, money, cash flow, backup). No DOM here, so it can be unit-tested in Node.

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------- dates (stored as 'YYYY-MM-DD' strings, local calendar days) ----------
const pad = (n) => String(n).padStart(2, '0');
export const isDateKey = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export function dateKey(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
const toUTC = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export function addDays(key, n) {
  const d = new Date(toUTC(key) + n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
/** Adds calendar months; the 31st becomes the last day of a shorter month. */
export function addMonths(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}
export const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);
export function monthsBetween(a, b) {
  const [ay, am] = a.split('-').map(Number), [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + (bm - am);
}
export function fmtDate(key, style = 'medium') {
  if (!isDateKey(key)) return '';
  const d = new Date(`${key}T12:00`);
  if (style === 'short') return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  if (style === 'month') return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
/** "in 12 days", "today", "3 days ago", "in 4 months". */
export function relDays(key, today) {
  const n = daysBetween(today, key);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  const abs = Math.abs(n);
  const months = Math.round(abs / 30.44);
  const years = Math.floor(months / 12), rest = months % 12;
  const unit = months >= 24 ? `${years} years${rest ? ` ${rest} month${rest === 1 ? '' : 's'}` : ''}`
    : abs >= 60 ? `${months} months` : abs >= 14 ? `${Math.round(abs / 7)} weeks` : `${abs} days`;
  return n > 0 ? `in ${unit}` : `${unit} ago`;
}
/** 'overdue' | 'due' (within warnDays) | 'ok'. */
export function dueStatus(dueKey, today, warnDays = 60) {
  if (!isDateKey(dueKey)) return 'missing';
  const n = daysBetween(today, dueKey);
  if (n < 0) return 'overdue';
  if (n <= warnDays) return 'due';
  return 'ok';
}
/** Next occurrence on/after `today` of a yearly date (e.g. a renewal that repeats). */
export function nextYearly(key, today) {
  if (!isDateKey(key)) return null;
  let k = key;
  let guard = 0;
  while (k < today && guard++ < 200) k = addMonths(k, 12);
  return k;
}

// ---------- money ----------
export const num = (v) => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[£,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
export function fmtMoney(n, dp = 0) {
  const v = num(n);
  const s = Math.abs(v).toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  return `${v < 0 ? '−' : ''}£${s}`;
}
export const fmtPct = (x, dp = 1) => `${(num(x) * 100).toFixed(dp)}%`;
const PER_YEAR = { week: 52, month: 12, quarter: 4, year: 1, once: 0 };
export const annualise = (amount, freq = 'year') => num(amount) * (PER_YEAR[freq] ?? 1);

/** Monthly mortgage payment: the figure entered, else worked out from balance, rate and type. */
export function mortgagePayment(m, today, rateOverride) {
  const rate = (rateOverride ?? num(m.rate)) / 100;
  if (rateOverride == null && num(m.payment) > 0) return num(m.payment);
  const bal = num(m.balance);
  if (!bal) return 0;
  if (m.type !== 'repayment') return (bal * rate) / 12;
  const n = isDateKey(m.termEnd) ? Math.max(1, monthsBetween(today, m.termEnd)) : 300;
  const r = rate / 12;
  return r ? (bal * r) / (1 - (1 + r) ** -n) : bal / n;
}

// ---------- remortgaging ----------
// Each mortgage can carry a remortgage plan: progress (reStatus…), the deals being compared (reOptions)
// and the one chosen (reChosen). When the new deal starts, completeRemortgage() moves the old deal into history.
export const REMO_STATUS = { '': 'Not started', looking: 'Comparing deals', applied: 'Applied', offer: 'Offer received' };
export const REMO_ROUTE = { pt: 'Product transfer (same lender)', remortgage: 'Remortgage (new lender)' };

/** Interest paid over `months` (repayment mortgages pay the balance down as they go). */
export function interestOver(balance, ratePct, months, type, monthsLeft = 300) {
  const r = num(ratePct) / 100 / 12;
  let bal = num(balance), total = 0;
  const pay = type === 'repayment' ? (r ? (bal * r) / (1 - (1 + r) ** -Math.max(1, monthsLeft)) : bal / Math.max(1, monthsLeft)) : 0;
  for (let i = 0; i < months && bal > 0; i++) {
    const int = bal * r;
    total += int;
    if (type === 'repayment') bal -= pay - int;
  }
  return total;
}
/** When a new deal would start: when the current one ends, or today if it already has. */
export const remoStart = (m, today) => (isDateKey(m.dealEnd) && m.dealEnd > today ? m.dealEnd : today);
/** What a deal costs: monthly payment, and interest plus fees over the deal and per year (to compare deals of different lengths). */
export function dealCost(m, o, today) {
  const start = remoStart(m, today);
  const months = isDateKey(o.dealEnd) && o.dealEnd > start ? Math.max(1, monthsBetween(start, o.dealEnd)) : Math.round(num(o.years) * 12) || 24;
  const fee = num(o.fee), other = num(o.other);
  const balance = num(m.balance) + (o.feeAdded ? fee : 0);
  const left = isDateKey(m.termEnd) ? Math.max(1, monthsBetween(start, m.termEnd)) : 300;
  const payment = num(o.payment) || mortgagePayment({ ...m, balance, rate: o.rate, payment: '' }, start);
  const interest = interestOver(balance, o.rate, months, m.type, left);
  // A fee added to the loan still counts: you owe it, and pay interest on it too.
  const total = interest + fee + other;
  return { start, months, payment, interest, fees: fee + other, total, perYear: (total / months) * 12, upfront: (o.feeAdded ? 0 : fee) + other, balance, end: isDateKey(o.dealEnd) ? o.dealEnd : addMonths(start, months) };
}
export const chosenDeal = (m) => (m.reOptions || []).find((o) => o.id === m.reChosen) || null;
/** The rate after the current deal ends if nothing is arranged: the lender's revert rate, or the assumption in Settings. */
export const revertRate = (m, settings) => num(m.svr) || num(settings?.refinanceRate);
/** The monthly payment once the current deal ends: the chosen new deal, or else the revert rate. */
export function nextPayment(m, today, settings) {
  const o = chosenDeal(m);
  return o ? dealCost(m, o, today).payment : mortgagePayment(m, today, revertRate(m, settings));
}
/** Deals being compared, cheapest first, plus "do nothing" (the revert rate for two years). */
export function compareDeals(m, today, settings) {
  const now = mortgagePayment(m, today);
  const list = (m.reOptions || []).map((o) => ({ o, ...dealCost(m, o, today) }));
  list.sort((a, b) => a.perYear - b.perYear);
  const revert = { o: { id: 'revert', lender: m.lender, product: 'Revert rate (do nothing)', rate: revertRate(m, settings), years: 2 } };
  Object.assign(revert, dealCost(m, revert.o, today));
  for (const x of [...list, revert]) x.change = x.payment - now;
  return { now, list, revert, cheapest: list[0]?.o.id || null };
}
/** The new deal has started: record the old one in history and make the chosen deal the current one. */
export function completeRemortgage(m, today) {
  const o = chosenDeal(m);
  if (!o) return false;
  const c = dealCost(m, o, today);
  m.history = [...(m.history || []), { lender: m.lender || '', product: m.product || '', rate: m.rate ?? '', from: m.dealStart || '', to: c.start }];
  Object.assign(m, {
    lender: o.lender || m.lender, product: o.product || '', rate: o.rate, payment: num(o.payment) || '', balance: Math.round(c.balance),
    dealStart: c.start, dealEnd: c.end, ercEnd: isDateKey(o.ercEnd) ? o.ercEnd : '', lastFee: num(o.fee) || '',
  });
  for (const k of ['reOptions', 'reChosen', 'reStatus', 'reRoute', 'reBrokerId', 'reOfferExpires', 'reCompletion', 'reNotes']) delete m[k];
  return true;
}

// ---------- data ----------
export const NATIONS = { england: 'England', wales: 'Wales', scotland: 'Scotland', ni: 'Northern Ireland' };
export const OWNERSHIP = { me: 'Me', partner: 'Partner', joint: 'Joint', company: 'Company' };

export function defaultData() {
  return {
    version: 1,
    settings: {
      people: [{ name: 'You', otherIncome: 0 }, { name: 'Partner', otherIncome: 0 }],
      defaultNation: 'england',
      warnDays: 60,
      leadDays: [90, 30, 7],
      voidPct: 4,
      maintPct: 8,
      refinanceRate: 5.5,
      stressRate: 5.5,
      notify: false,
      notified: {},
      lastBackup: null,
      onboarded: false,
    },
    properties: [],
    mortgages: [],
    insurances: [],
    records: [],   // certificates, licences, checks (gas, EICR, EPC, HMO licence…)
    dates: [],     // your own key dates and reminders
    costs: [],     // running costs (service charge, ground rent, bills…)
    contacts: [],  // contractors, agents and advisers, with their trades and the properties they work on
    jobs: [],      // maintenance jobs: what, where, who's on it, status
    tenants: [],   // people living in each property (room, move-in/out, contact, Right to Rent)
    companies: [], // limited companies that own properties (year end, filing dates)
    todos: [],     // your own to-do list: anything else you need to do, with an optional date and property
    done: {},      // one-off portfolio checks ticked off: { ruleId: 'YYYY-MM-DD' }
  };
}

const LISTS = ['properties', 'mortgages', 'insurances', 'records', 'dates', 'costs', 'contacts', 'jobs', 'tenants', 'companies', 'todos'];
export function parseBackup(text) {
  const raw = typeof text === 'string' ? JSON.parse(text) : text;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.properties)) throw new Error('This file is not a Landlord Hub backup.');
  const base = defaultData();
  const out = { ...base, ...raw, settings: { ...base.settings, ...(raw.settings || {}) } };
  for (const k of LISTS) out[k] = Array.isArray(raw[k]) ? raw[k].filter((x) => x && typeof x === 'object' && x.id) : [];
  out.done = raw.done && typeof raw.done === 'object' ? raw.done : {};
  if (!Array.isArray(out.settings.leadDays) || !out.settings.leadDays.length) out.settings.leadDays = base.settings.leadDays;
  return out;
}

/** Removes a property and everything linked to it. */
export function removeProperty(data, id) {
  data.properties = data.properties.filter((p) => p.id !== id);
  for (const k of ['mortgages', 'records', 'dates', 'costs', 'jobs', 'tenants']) data[k] = data[k].filter((x) => x.propertyId !== id);
  for (const i of data.insurances) if (i.propertyIds) i.propertyIds = i.propertyIds.filter((x) => x !== id);
  data.insurances = data.insurances.filter((i) => i.scope === 'portfolio' || (i.propertyIds && i.propertyIds.length));
  for (const c of data.contacts || []) if (c.propertyIds) c.propertyIds = c.propertyIds.filter((x) => x !== id);
  for (const x of data.todos || []) if (x.propertyId === id) x.propertyId = '';
}

// ---------- to-do ----------
/** How far ahead a to-do reminds you (days before; the day itself always counts). */
export const TODO_REMIND = { day: 'On the day', '1': 'The day before', '7': 'A week before', '30': 'A month before' };
export const todoLead = (x) => (x.remind && x.remind !== 'day' ? [Number(x.remind)] : []);
/** Open first: by date (undated last), urgent ones first on the same day; then done, most recent first. */
export function sortTodos(list) {
  const open = list.filter((x) => !x.done).sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999'))
    || (b.priority === 'high') - (a.priority === 'high') || String(a.added || '').localeCompare(String(b.added || '')));
  const done = list.filter((x) => x.done).sort((a, b) => String(b.done).localeCompare(String(a.done)));
  return [...open, ...done];
}

// ---------- tenants ----------
/** Living there on `today`: moved in (or no date) and not yet moved out. */
export const isCurrentTenant = (t, today) => (!isDateKey(t.moveIn) || t.moveIn <= addDays(today, 30)) && (!isDateKey(t.moveOut) || t.moveOut >= today);
export const tenantsOf = (data, pid, today) => (data.tenants || []).filter((t) => t.propertyId === pid && isCurrentTenant(t, today))
  .sort(byRoom);
/** Room order (Room 2 before Room 10); tenants without a room come last. */
export const byRoom = (a, b) => (!a.room - !b.room) || String(a.room || '').localeCompare(String(b.room || ''), undefined, { numeric: true }) || String(a.name).localeCompare(String(b.name));

// ---------- WhatsApp ----------
/** A phone number in the international digits-only form WhatsApp's click-to-chat links use (UK numbers by default), or ''. */
export function waNumber(phone) {
  const raw = String(phone || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  let d;
  if (raw.startsWith('+')) d = raw.slice(1).replace(/\D/g, '');
  else if (raw.startsWith('00')) d = raw.slice(2);
  else if (raw.startsWith('0')) d = `44${raw.slice(1)}`;
  else d = raw;
  return d.length >= 10 && d.length <= 15 ? d : '';
}
/** UK landlines usually can't use WhatsApp: only offer it for mobiles (07…) and numbers outside the UK. */
export const waCapable = (phone) => { const d = waNumber(phone); return !!d && (!d.startsWith('44') || /^447\d{9}$/.test(d)); };
/** The number to WhatsApp a contact or tenant on: their WhatsApp number if given, else their phone if it's a mobile. */
export function waFor(c) {
  if (!c || c.noWa) return '';
  if (c.whatsapp && waNumber(c.whatsapp)) return waNumber(c.whatsapp);
  return waCapable(c.phone) ? waNumber(c.phone) : '';
}
export const waLink = (num, text) => (num ? `https://wa.me/${num}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '');

// ---------- maintenance ----------
export const JOB_STATUS = { reported: 'Reported', booked: 'Booked', progress: 'In progress', done: 'Done' };
export const JOB_PRIORITY = { urgent: 'Urgent', normal: 'Normal', low: 'When convenient' };
export const isOpenJob = (j) => j.status !== 'done';
/** Open jobs first (urgent, then oldest), then done jobs (most recent first). */
export function sortJobs(jobs) {
  const pr = { urgent: 0, normal: 1, low: 2 };
  return [...jobs].sort((a, b) => (isOpenJob(b) - isOpenJob(a))
    || (isOpenJob(a) ? (pr[a.priority] ?? 1) - (pr[b.priority] ?? 1) || String(a.reported || '').localeCompare(String(b.reported || ''))
      : String(b.doneDate || '').localeCompare(String(a.doneDate || ''))));
}
/** What was spent on finished jobs in the 12 months to `today`. */
export function jobSpend(jobs, today) {
  const from = addMonths(today, -12);
  return jobs.filter((j) => j.status === 'done' && isDateKey(j.doneDate) && j.doneDate > from && j.doneDate <= today).reduce((a, j) => a + num(j.cost), 0);
}

// ---------- contacts ----------
export const TRADES = {
  gas: 'Gas engineer (Gas Safe)',
  electrician: 'Electrician (NICEIC / NAPIT)',
  plumber: 'Plumber / heating',
  epc: 'EPC assessor',
  fire: 'Fire safety / alarms',
  legionella: 'Legionella assessor',
  chimney: 'Chimney sweep',
  builder: 'Builder / handyman',
  roofer: 'Roofer',
  locksmith: 'Locksmith',
  damp: 'Damp & mould specialist',
  pest: 'Pest control',
  cleaner: 'Cleaner',
  gardener: 'Gardener',
  inventory: 'Inventory clerk',
  agent: 'Letting agent',
  managing: 'Managing agent / freeholder',
  council: 'Council (licensing / HMO)',
  solicitor: 'Solicitor',
  accountant: 'Accountant',
  broker: 'Mortgage broker',
  insurance: 'Insurance broker',
  other: 'Other',
};
/** Which trades usually do each certificate or check. */
export const RECORD_TRADES = {
  gas: ['gas'], boiler: ['gas', 'plumber'], eicr: ['electrician'], pat: ['electrician'], epc: ['epc'],
  'fire-risk': ['fire'], 'fire-alarm': ['fire', 'electrician'], 'emergency-lighting': ['fire', 'electrician'],
  legionella: ['legionella', 'plumber'], chimney: ['chimney'], alarms: ['electrician', 'fire', 'agent'],
  'right-to-rent': ['agent'], 'hmo-licence': ['council'], 'additional-licence': ['council'], 'selective-licence': ['council'],
  'landlord-reg': ['council'], ico: ['accountant'], ated: ['accountant'],
};
/** Contacts for a trade, those who already work on `propertyId` first. */
export function contactsFor(data, trades, propertyId) {
  const want = new Set(trades || []);
  const list = (data.contacts || []).filter((c) => !want.size || (c.trades || []).some((t) => want.has(t)));
  const here = (c) => (c.propertyIds || []).includes(propertyId) || !(c.propertyIds || []).length;
  return list.sort((a, b) => (here(b) - here(a)) || String(a.name).localeCompare(String(b.name)));
}
/** Removes a contact, keeping their name on certificates they did. */
export function removeContact(data, id) {
  const c = data.contacts.find((x) => x.id === id);
  for (const r of [...data.records, ...data.jobs]) if (r.contactId === id) { r.by = r.by || c?.name || ''; delete r.contactId; }
  data.contacts = data.contacts.filter((x) => x.id !== id);
}

export const insurancesFor = (data, pid) => data.insurances.filter((i) => i.scope !== 'portfolio' && (i.propertyIds || []).includes(pid));

// ---------- cash flow ----------
/**
 * Yearly cash flow for one property, before tax. High level: rent less an allowance for empty periods,
 * agent fees, maintenance, mortgage payments, insurance, certificates and other running costs.
 */
export function propertyCashflow(p, data, today) {
  const s = data.settings;
  const gross = num(p.rent) * 12;
  const voidPct = p.voidPct === '' || p.voidPct == null ? num(s.voidPct) : num(p.voidPct);
  const maintPct = p.maintPct === '' || p.maintPct == null ? num(s.maintPct) : num(p.maintPct);
  const voids = gross * voidPct / 100;
  const income = gross - voids;
  const agent = income * num(p.agentPct) / 100;
  const maintenance = gross * maintPct / 100;
  const morts = data.mortgages.filter((m) => m.propertyId === p.id);
  const mortgage = morts.reduce((a, m) => a + mortgagePayment(m, today) * 12, 0);
  const balance = morts.reduce((a, m) => a + num(m.balance), 0);
  // Policies covering several properties are shared equally between them.
  const insurance = data.insurances.filter((i) => i.scope !== 'portfolio' && (i.propertyIds || []).includes(p.id))
    .reduce((a, i) => a + num(i.premium) / Math.max(1, (i.propertyIds || []).length), 0);
  // Certificates and licences: the last cost spread over how long it lasts.
  const compliance = complianceYearly(data.records.filter((r) => r.propertyId === p.id));
  const other = data.costs.filter((c) => c.propertyId === p.id).reduce((a, c) => a + annualise(c.amount, c.freq), 0);
  const costs = agent + maintenance + mortgage + insurance + compliance + other;
  const net = income - costs;
  const value = num(p.value);
  // Refinance view: what mortgages whose deal ends in the next 12 months would cost at the assumed new rate.
  const refi = morts.reduce((a, m) => {
    const ends = isDateKey(m.dealEnd) && daysBetween(today, m.dealEnd) <= 365;
    return a + (ends ? nextPayment(m, today, s) : mortgagePayment(m, today)) * 12;
  }, 0);
  const interestAtStress = morts.reduce((a, m) => a + num(m.balance) * num(s.stressRate) / 100, 0);
  return {
    gross, voids, income, agent, maintenance, mortgage, insurance, compliance, other, costs, net,
    monthlyNet: net / 12, value, balance, equity: value - balance,
    ltv: value ? balance / value : 0,
    grossYield: value ? gross / value : 0,
    netYield: value ? (net + mortgage) / value : 0, // before finance costs
    refiNet: net + mortgage - refi,
    refiChange: refi - mortgage,
    icr: interestAtStress ? gross / interestAtStress : null,
  };
}

const RECORD_MONTHS = { gas: 12, eicr: 60, epc: 120, 'hmo-licence': 60, 'selective-licence': 60, 'additional-licence': 60, legionella: 24, 'fire-risk': 12, 'fire-alarm': 6, 'emergency-lighting': 12, pat: 12, boiler: 12, chimney: 12 };
export function complianceYearly(records) {
  const latest = {};
  for (const r of records) if (num(r.cost) > 0 && (!latest[r.type] || (r.issued || '') > (latest[r.type].issued || ''))) latest[r.type] = r;
  return Object.values(latest).reduce((a, r) => {
    let months = RECORD_MONTHS[r.type] || 12;
    if (isDateKey(r.issued) && isDateKey(r.expires)) months = Math.max(1, monthsBetween(r.issued, r.expires));
    return a + num(r.cost) * 12 / months;
  }, 0);
}

export function portfolioCashflow(data, today) {
  const rows = data.properties.map((p) => ({ p, cf: propertyCashflow(p, data, today) }));
  const sum = (k) => rows.reduce((a, r) => a + r.cf[k], 0);
  const portfolioInsurance = data.insurances.filter((i) => i.scope === 'portfolio').reduce((a, i) => a + num(i.premium), 0);
  const t = {};
  for (const k of ['gross', 'voids', 'income', 'agent', 'maintenance', 'mortgage', 'insurance', 'compliance', 'other', 'costs', 'net', 'value', 'balance', 'equity', 'refiNet']) t[k] = sum(k);
  t.insurance += portfolioInsurance;
  t.costs += portfolioInsurance;
  t.net -= portfolioInsurance;
  t.refiNet -= portfolioInsurance;
  t.portfolioInsurance = portfolioInsurance;
  t.monthlyNet = t.net / 12;
  t.ltv = t.value ? t.balance / t.value : 0;
  t.grossYield = t.value ? t.gross / t.value : 0;
  return { rows, total: t };
}

/**
 * Month-by-month outlook for the next `months` months: rent in, steady costs out, and the lumps
 * (annual premiums at renewal, certificates when they expire, yearly costs) in the month they fall.
 * Mortgage payments switch to the assumed new rate after a deal ends.
 */
export function forecast(data, today, months = 12) {
  const start = `${today.slice(0, 7)}-01`;
  const out = [];
  for (let i = 0; i < months; i++) {
    const m0 = addMonths(start, i), m1 = addMonths(start, i + 1);
    const inMonth = (k) => isDateKey(k) && k >= m0 && k < m1;
    const row = { month: m0.slice(0, 7), income: 0, out: 0, net: 0, events: [] };
    for (const p of data.properties) {
      const cf = propertyCashflow(p, data, today);
      row.income += cf.income / 12;
      row.out += (cf.agent + cf.maintenance) / 12;
      for (const m of data.mortgages.filter((x) => x.propertyId === p.id)) {
        const after = isDateKey(m.dealEnd) && m.dealEnd < m1 && m.dealEnd >= start;
        row.out += after ? nextPayment(m, today, data.settings) : mortgagePayment(m, today);
        const o = chosenDeal(m);
        if (inMonth(m.dealEnd)) row.events.push(`${p.name}: mortgage deal ends${o ? ` (new rate ${num(o.rate)}%)` : ''}`);
        if (o) {
          // Fees paid up front fall in the month the new deal is arranged.
          const c = dealCost(m, o, today);
          const when = isDateKey(m.reCompletion) ? m.reCompletion : c.start;
          if (c.upfront && (inMonth(when) || (i === 0 && when < m0))) { row.out += c.upfront; row.events.push(`${p.name}: remortgage fees ${fmtMoney(c.upfront)}`); }
        }
      }
      for (const c of data.costs.filter((x) => x.propertyId === p.id)) {
        if (c.freq === 'month') row.out += num(c.amount);
        else if (c.freq === 'week') row.out += num(c.amount) * 52 / 12;
        else if (c.freq === 'quarter' || c.freq === 'year') {
          const step = c.freq === 'quarter' ? 3 : 12;
          if (!isDateKey(c.due)) row.out += annualise(c.amount, c.freq) / 12;
          else {
            let k = c.due, g = 0;
            while (k < m0 && g++ < 400) k = addMonths(k, step);
            if (inMonth(k)) { row.out += num(c.amount); row.events.push(`${p.name}: ${c.label || 'cost'}`); }
          }
        }
      }
    }
    for (const ins of data.insurances) {
      const due = nextYearly(ins.renewal, m0);
      if (ins.paid === 'monthly') row.out += num(ins.premium) / 12;
      else if (inMonth(due)) { row.out += num(ins.premium); row.events.push(`${ins.provider || 'Insurance'} renewal`); }
      else if (!isDateKey(ins.renewal)) row.out += num(ins.premium) / 12;
    }
    // Certificates: the next one costs about what the last one did, paid when the current one runs out.
    const latest = {};
    for (const r of data.records) {
      const k = `${r.propertyId}|${r.type}`;
      if (!latest[k] || (r.issued || '') > (latest[k].issued || '')) latest[k] = r;
    }
    for (const r of Object.values(latest)) if (num(r.cost) > 0 && inMonth(r.expires)) {
      row.out += num(r.cost);
      const p = data.properties.find((x) => x.id === r.propertyId);
      row.events.push(`${p ? `${p.name}: ` : ''}${r.type.toUpperCase()} renewal`);
    }
    row.net = row.income - row.out;
    out.push(row);
  }
  return out;
}

// ---------- CSV ----------
export function toCSV(rows) {
  const q = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}

// ---------- shared portfolio (sync) ----------
// Each property, mortgage, policy, certificate, date and cost is its own document, so two people editing
// different things never overwrite each other. `_k` says which list a document belongs to.
export const SYNC_KINDS = { properties: 'property', mortgages: 'mortgage', insurances: 'insurance', records: 'record', dates: 'date', costs: 'cost', contacts: 'contact', jobs: 'job', tenants: 'tenant', companies: 'company' };
/** Settings that belong to this device, not the shared portfolio. */
// Email reminders are per person: each of you can have your own address and time.
export const DEVICE_SETTINGS = ['notify', 'notified', 'lastBackup', 'onboarded', 'mailOn', 'mailTo', 'mailHour', 'mailDetail', 'mailSent', 'mailState'];
const clean = (o) => JSON.parse(JSON.stringify(o)); // drops undefined, which Firestore refuses

export function sharedMeta(data) {
  const settings = {};
  for (const [k, v] of Object.entries(data.settings)) if (!DEVICE_SETTINGS.includes(k)) settings[k] = v;
  return clean({ settings, done: data.done || {} });
}
export function toDocs(data) {
  const docs = {};
  for (const [list, kind] of Object.entries(SYNC_KINDS)) for (const x of data[list] || []) docs[x.id] = clean({ ...x, _k: kind });
  // To-dos are stored as 'date' documents marked todo, so the database rules already published accept them.
  for (const x of data.todos || []) docs[x.id] = clean({ ...x, todo: true, _k: 'date' });
  return docs;
}
/** What to write to make the shared copy match `next`, given it last matched `prev`. */
export function diffData(prev, next) {
  const a = prev ? toDocs(prev) : {}, b = toDocs(next);
  const sets = [], deletes = [];
  for (const [id, doc] of Object.entries(b)) if (JSON.stringify(a[id]) !== JSON.stringify(doc)) sets.push({ id, doc });
  for (const id of Object.keys(a)) if (!(id in b)) deletes.push(id);
  const meta = !prev || JSON.stringify(sharedMeta(prev)) !== JSON.stringify(sharedMeta(next)) ? sharedMeta(next) : null;
  return { sets, deletes, meta };
}
/** The app's data from the shared copy, keeping this device's own settings. */
export function fromShared(meta, docs, device = {}) {
  const base = defaultData();
  const d = { ...base, settings: { ...base.settings, ...(meta?.settings || {}) }, done: meta?.done || {} };
  for (const k of DEVICE_SETTINGS) if (device[k] !== undefined) d.settings[k] = device[k];
  const byKind = Object.fromEntries(Object.entries(SYNC_KINDS).map(([list, kind]) => [kind, list]));
  for (const doc of docs) {
    const list = byKind[doc._k];
    if (!list) continue;
    const { _k, ...x } = doc;
    if (_k === 'date' && x.todo) { delete x.todo; d.todos.push(x); continue; }
    d[list].push(x);
  }
  // Properties in name order on every device.
  d.properties.sort((x, y) => String(x.name).localeCompare(String(y.name)));
  return d;
}

/** `base` with a diff applied (local edits on top of the latest shared copy). */
export function applyDiff(base, { sets, deletes, meta }) {
  const d = clean(base);
  const byKind = Object.fromEntries(Object.entries(SYNC_KINDS).map(([list, kind]) => [kind, list]));
  const gone = new Set(deletes);
  for (const list of Object.keys(SYNC_KINDS)) d[list] = d[list].filter((x) => !gone.has(x.id));
  for (const { id, doc } of sets) {
    const list = byKind[doc._k];
    if (!list) continue;
    const { _k, ...x } = doc;
    for (const l of Object.keys(SYNC_KINDS)) d[l] = d[l].filter((y) => y.id !== id);
    d[list].push(x);
  }
  if (meta) {
    d.settings = { ...d.settings, ...meta.settings };
    d.done = meta.done || {};
  }
  return d;
}

// ---------- projection ----------
export const PROJ_DEFAULTS = { capital: 3, rent: 3, costs: 3, rate: null, years: 10 };
/** Projection assumptions: saved ones, else the defaults (the mortgage rate defaults to the Settings rate). */
export function projAssumptions(settings) {
  const p = { ...PROJ_DEFAULTS, ...(settings?.proj || {}) };
  if (p.rate == null || p.rate === '') p.rate = num(settings?.refinanceRate) || 5.5;
  for (const k of Object.keys(PROJ_DEFAULTS)) p[k] = num(p[k]);
  p.years = Math.min(30, Math.max(1, Math.round(p.years)));
  return p;
}
/**
 * How the portfolio (or one property) might develop, year by year, before tax.
 * Values grow at `capital`% a year; rent, empty periods, agent and repairs at `rent`%; insurance,
 * certificates and running costs at `costs`%. Mortgages keep their rate until the deal ends (or the
 * chosen new deal's rate until that ends), then move to `rate`%. Repayment mortgages pay down;
 * interest-only balances stay, and are assumed refinanced when the term ends.
 * Row 0 is today; each later row is the position a year on, with that year's rent and cash flow.
 */
export function projectPortfolio(data, today, a, propertyId = '') {
  const props = data.properties.filter((p) => !propertyId || p.id === propertyId);
  const cfs = props.map((p) => propertyCashflow(p, data, today));
  const sum = (k) => cfs.reduce((s, c) => s + c[k], 0);
  const base = {
    value: sum('value'), gross: sum('gross'),
    rentLinked: sum('voids') + sum('agent') + sum('maintenance'),
    fixed: sum('insurance') + sum('compliance') + sum('other')
      + (propertyId ? 0 : data.insurances.filter((i) => i.scope === 'portfolio').reduce((s, i) => s + num(i.premium), 0)),
  };
  const morts = data.mortgages.filter((m) => props.some((p) => p.id === m.propertyId))
    .map((m) => ({ m, bal: num(m.balance), chosen: chosenDeal(m) }));
  const g = 1 + a.capital / 100, r = 1 + a.rent / 100, c = 1 + a.costs / 100;
  const notes = [];
  const rows = [{ year: 0, date: today, value: base.value, debt: morts.reduce((s, x) => s + x.bal, 0) }];
  let cumulative = 0;
  for (let y = 1; y <= a.years; y++) {
    const from = addMonths(today, (y - 1) * 12);
    let payments = 0;
    for (const x of morts) {
      const { m } = x;
      const chosenEnd = x.chosen ? dealCost(m, x.chosen, today).end : '';
      const current = isDateKey(m.dealEnd) && from < m.dealEnd;
      const rate = current ? num(m.rate) : x.chosen && from < chosenEnd ? num(x.chosen.rate) : a.rate;
      const ended = isDateKey(m.termEnd) && from >= m.termEnd;
      if (m.type === 'repayment') {
        if (ended || x.bal <= 0) { x.bal = 0; continue; }
        const left = isDateKey(m.termEnd) ? Math.max(1, monthsBetween(from, m.termEnd)) : 300;
        const mr = rate / 100 / 12;
        const pay = mr ? (x.bal * mr) / (1 - (1 + mr) ** -left) : x.bal / left;
        for (let i = 0; i < 12 && x.bal > 0; i++) { x.bal -= pay - x.bal * mr; payments += pay; }
        x.bal = Math.max(0, x.bal);
      } else {
        payments += current && num(m.payment) ? num(m.payment) * 12 : (x.bal * rate) / 100;
        if (ended && !x.flagged) { x.flagged = true; notes.push({ year: y, text: `${m.lender || 'An interest-only mortgage'}: term ends ${m.termEnd}, with ${fmtMoney(x.bal)} still owed. Assumed refinanced.` }); }
      }
    }
    const rent = base.gross * r ** (y - 1);
    const costs = base.rentLinked * r ** (y - 1) + base.fixed * c ** (y - 1);
    const cash = rent - costs - payments;
    cumulative += cash;
    const value = base.value * g ** y;
    const debt = morts.reduce((s, x) => s + x.bal, 0);
    rows.push({ year: y, date: addMonths(today, y * 12), value, debt, rent, costs, payments, cash, cumulative });
  }
  for (const row of rows) { row.equity = row.value - row.debt; row.ltv = row.value ? row.debt / row.value : 0; }
  return { rows, notes, assumptions: a };
}
