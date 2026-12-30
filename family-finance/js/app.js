// Family Finance planner: screens, forms and routing.
import {
  ACCOUNT_TYPES, PENSION_TYPES, LIABILITY_TYPES, POLICY_TYPES, DEFAULT_ASSUMPTIONS,
  personalSummary, assetValue, BELONGINGS, BUSINESS_ACCOUNT_TYPES, isBusinessAccount, NOT_RETIREMENT_BY_DEFAULT, propertyMetrics, portfolioSummary, renewals, renewalStatus, pensionMonthly, spendingNow,
  annualPremium, project, ageOn, mortgagePayment, isInterestOnly, debtPayment, drawdownTax, earliestPensionAge, valueGrowth, futureValue, dlaOwed, rangesText, maxSpend, lifePolicies, lifeRunning, drawPlanOf, DRAW_SOURCES, setPropertyCostDefaults, PROPERTY_COST_DEFAULTS, propertyCosts } from './calc.js';
import { stackedArea, stackedBars } from './chart.js';
import { advise, businessIncome, businessFlows } from './advice.js';
import { RULES, statePensionAge, ageLabel, inheritanceTax } from './rules.js';
import { getSettings, setSettings, cloudConfigured, backend, newId, idToken, lastBackup, markBackup, forgetDevice, carryOver } from './store.js';
import { buildContext, ask, renderMarkdown, answerFrom, errorText, emptyAnswerText } from './chat.js';
import { aiProxyUrl } from './config.js';
import { COUNTRIES, countryOf, travelCost, travelChecks, taxesLump, CHECKED } from './countries.js';
import { lockSettings, saveLockSettings, biometricsAvailable, biometricName, createLock, verifyUser, cancelVerify } from './applock.js';
import { vget, vset, vremove, vaultOn, vaultOpen, vaultInfo, enableVault, disableVault, unlockWithPass, unlockWithBiometric, cancelBiometric, addBiometric, removeBiometric, changePass, setAfter, lockVault, eraseVault, purgeSyncCache, vflush } from './vault.js';

const $ = (s, root = document) => root.querySelector(s);

// ----- keeping your place when part of the page is redrawn -----
// Buttons and sliders redraw whole cards. Left alone, some browsers (Safari) lose
// their place when that happens. holdPlace() remembers where the control you last
// touched (or else the first card on screen) sits, redraws, then scrolls so it's
// in the same spot. Sections you'd opened (tables, plan groups) stay open.
let lastTouched = null;
for (const ev of ['pointerdown', 'input', 'change', 'keydown']) document.addEventListener(ev, (e) => { if (e.target instanceof Element) lastTouched = e.target; }, true);
function placeKey(el) {
  if (el.id) return { sel: `#${CSS.escape(el.id)}` };
  if (el.name && el.matches('input, select, textarea')) return { sel: `[name="${CSS.escape(el.name)}"]${el.type === 'radio' || el.type === 'checkbox' ? `[value="${CSS.escape(el.value)}"]` : ''}` };
  // Otherwise: its position among the same tag inside the nearest parent with an id.
  const root = el.parentElement?.closest('[id]');
  if (!root) return null;
  const tag = el.tagName.toLowerCase();
  return { root: `#${CSS.escape(root.id)}`, tag, i: [...root.querySelectorAll(tag)].indexOf(el) };
}
function findPlace(k) {
  if (!k) return null;
  if (k.sel) return document.querySelector(k.sel);
  return document.querySelector(k.root)?.querySelectorAll(k.tag)[k.i] || null;
}
const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > 0 && r.top < innerHeight; };
// Each folding section by its title (and which one, when titles repeat).
function foldList(root) {
  const seen = {};
  return [...root.querySelectorAll('details')].map((d) => {
    const t = d.querySelector(':scope > summary')?.textContent.trim() || '';
    seen[t] = (seen[t] || 0) + 1;
    return [`${t}#${seen[t]}`, d];
  });
}
const foldStates = (root) => new Map(root ? foldList(root).map(([k, d]) => [k, d.open]) : []);
const pinned = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) if (/sticky|fixed/.test(getComputedStyle(e).position)) return e; return null; };
let holding = false;
function holdPlace(redraw) {
  if (holding) return redraw(); // already inside one: the outer one keeps the place
  holding = true;
  try { holdPlaceNow(redraw); } finally { holding = false; }
}
// The panel an element scrolls inside (the plan panel on a computer scrolls on its own).
const scroller = (el) => {
  for (let e = el?.parentElement; e && e !== document.body; e = e.parentElement) {
    const o = getComputedStyle(e).overflowY;
    if ((o === 'auto' || o === 'scroll') && e.scrollHeight > e.clientHeight) return e;
  }
  return null;
};
function holdPlaceNow(redraw) {
  const root = document.getElementById('main');
  // The control itself if it's visible (a slider), else its label (switch buttons
  // hide the radio inside), else the card it's in.
  const t = lastTouched?.isConnected ? lastTouched : null;
  let anchor = [t?.closest('input, select, textarea, button, summary'), t?.closest('label'), t?.closest('section, details')].find((el) => el && onScreen(el)) || null;
  if (!anchor && root) anchor = [...root.querySelectorAll('section, .tiles')].find((el) => onScreen(el) && !pinned(el)) || null;
  const key = anchor && placeKey(anchor);
  const top = anchor?.getBoundingClientRect().top;
  const folds = foldStates(root);
  const y = scrollY;
  // Panels that scroll on their own keep their place too (rebuilding them would
  // put them back at the top).
  const panels = root ? [...root.querySelectorAll('[id]')].filter((e) => e.scrollTop > 0).map((e) => [e.id, e.scrollTop]) : [];
  const sc = anchor ? scroller(anchor) : null;
  // A panel that stays put while the page scrolls (sticky): if the page gets shorter
  // it would be pushed up, so its layout keeps its height.
  const pin = anchor ? pinned(anchor) : null;
  const holder = pin && root?.contains(pin) ? pin.parentElement : null;
  const holderH = holder?.offsetHeight || 0;
  const pinTop = pin?.getBoundingClientRect().top;
  // Don't let the page shrink while the cards are rebuilt (charts are drawn after),
  // or the browser has to move up.
  if (root) root.style.minHeight = `${root.offsetHeight}px`;
  redraw();
  if (root) root.style.minHeight = '';
  if (root) for (const [k, d] of foldList(root)) if (folds.has(k) && d.open !== folds.get(k)) d.open = folds.get(k);
  for (const [id, st] of panels) { const e = document.getElementById(id); if (e) e.scrollTop = st; }
  const now = findPlace(key);
  let target = y;
  if (now && top != null && now.getBoundingClientRect().height > 0) {
    const d = now.getBoundingClientRect().top - top;
    const box = sc?.id ? document.getElementById(sc.id) : null;
    // What you touched is in a panel with its own scroll: move the panel, not the page.
    if (box && box.contains(now)) {
      const want = box.scrollTop + d;
      // Shorter than where you were: space at its bottom rather than moving back.
      let pad = box.querySelector(':scope > .hold-pad-inner');
      if (!pad) { pad = document.createElement('div'); pad.className = 'hold-pad-inner'; pad.setAttribute('aria-hidden', 'true'); box.append(pad); }
      pad.style.height = '0px';
      pad.style.height = `${Math.max(0, Math.ceil(want - (box.scrollHeight - box.clientHeight)))}px`;
      box.scrollTop = want;
    }
    else target = scrollY + d; // (a full redraw may already have scrolled)
  }
  // If the redraw made the page shorter than where you are, add space at the bottom
  // rather than jump up (it goes again on the next redraw or page).
  if (root) {
    let pad = document.getElementById('hold-pad');
    if (!pad) { pad = document.createElement('div'); pad.id = 'hold-pad'; pad.setAttribute('aria-hidden', 'true'); }
    root.append(pad);
    const without = document.documentElement.scrollHeight - pad.offsetHeight;
    pad.style.height = `${Math.max(0, Math.ceil(target + innerHeight - without))}px`;
  }
  window.scrollTo(0, target);
  // (A full redraw replaces the panel and its layout, so find them again.)
  const pin2 = holder && pin.id ? document.getElementById(pin.id) : null;
  const holder2 = pin2?.parentElement;
  if (holder2 && pinTop != null && pin2.getBoundingClientRect().top < pinTop - 0.5 && holder2.offsetHeight < holderH) holder2.style.minHeight = `${holderH}px`;
}
const main = $('#main');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- state ----------

const state = {
  meta: {}, records: [], status: { state: 'connecting' }, ready: false, member: true,
  locked: false, encrypted: false, // an encrypted shared household, and whether this device can open it
  whatIf: null, // retirement sliders (not saved until "Save as our plan")
  realMoney: localStorage.getItem('ff-money') !== 'actual', // today's money unless this device chose actual prices
};
let store = null;
let stopListening = null;

const people = () => state.meta.people || [];
const assumptions = () => ({ ...DEFAULT_ASSUMPTIONS, ...(state.meta.assumptions || {}) });
const aiOff = () => !!state.meta.aiOff;
const ofKind = (k) => state.records.filter((r) => r.kind === k);
const personName = (id) => (id === 'joint' ? 'Joint' : id === 'company' ? 'Limited company' : people().find((p) => p.id === id)?.name || '—');
const ownerLabel = (id) => (id === 'joint' || !id ? `Joint${people().length > 1 ? ` · ${people().map((p) => p.name).join(' & ')}` : ''}` : id === 'company' ? 'Limited company' : `${personName(id)} only`);

// ---------- formatting ----------

const currency = () => state.meta.currency || 'GBP';
const money = (v, dp = 0) => new Intl.NumberFormat(undefined, { style: 'currency', currency: currency(), maximumFractionDigits: dp, minimumFractionDigits: dp }).format(Number(v) || 0);
const moneyShort = (v) => {
  const a = Math.abs(v);
  const sym = money(0).replace(/[\d.,\s]/g, '');
  if (a >= 1e6) return `${sym}${(v / 1e6).toFixed(a >= 1e7 ? 0 : 1)}m`;
  if (a >= 1e3) return `${sym}${Math.round(v / 1e3)}k`;
  return money(v);
};
const pctFmt = (v, dp = 1) => `${(v * 100).toFixed(dp)}%`;
const dateFmt = (iso) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const whenText = (days) => (days < 0 ? `${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'today' : days < 60 ? `in ${days} day${days === 1 ? '' : 's'}` : `in ${Math.round(days / 30.4)} months`);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------- sync status ----------

function showStatus() {
  const s = state.status;
  const elS = $('#sync');
  const label = { synced: '● Synced', pending: '◌ Saving…', offline: '○ Offline', connecting: '◌ Connecting…', local: 'This device only', copy: '○ Offline copy', error: '⚠ Sync problem' }[s.state] || '';
  elS.textContent = label;
  elS.className = `sync ${s.state}`;
  elS.title = s.message || '';
  elS.hidden = !getSettings().household;
}

// ---------- forms ----------

// Field spec: {k, label, type, options, show(rec), hint, step, placeholder}
const ownerOptions = (joint = true) => [...people().map((p) => [p.id, `${p.name} only`]), ...(joint ? [['joint', people().length > 1 ? `Joint (${people().map((p) => p.name).join(' & ')})` : 'Joint']] : [])];

const FORMS = {
  account: {
    title: (r) => (r.scope === 'business' ? (r.type === 'dla' ? 'Director’s loan account' : 'Business account or asset') : 'Saving, investment or asset'),
    fields: (r) => (r.scope === 'business' ? [
      { k: 'name', label: 'Name', placeholder: r.type === 'dla' ? 'e.g. Director’s loan – Alex' : 'e.g. Business reserve account' },
      { k: 'type', label: 'Type', type: 'select', options: Object.entries(BUSINESS_ACCOUNT_TYPES) },
      { k: 'owner', label: r.type === 'dla' ? 'Owed to' : 'Held by', type: 'select', options: r.type === 'dla' ? ownerOptions() : [['company', 'The limited company'], ...ownerOptions()] },
      { k: 'provider', label: 'Bank / provider', show: (x) => x.type !== 'dla' },
      { k: 'balance', label: r.type === 'dla' ? 'Amount the business owes you' : 'Current balance / value', type: 'money', hint: r.type === 'dla' ? 'Money you have lent to or left in the company (from its accounts or your accountant). Enter a minus figure if you owe the company.' : '' },
      { k: 'monthly', label: 'Added each month', type: 'money', show: (x) => x.type !== 'dla' },
      { k: 'growth', label: 'Interest or growth (% a year)', type: 'pct', show: (x) => x.type !== 'dla' },
      { k: 'inRetirement', label: 'Count towards retirement', type: 'check', show: (x) => x.type !== 'dla', hint: 'Tick if you plan to take this money out of the business to spend in retirement.' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ] : [
      { k: 'name', label: 'Name', placeholder: 'e.g. Marcus easy access' },
      { k: 'type', label: 'Type', type: 'select', options: Object.entries(ACCOUNT_TYPES) },
      { k: 'owner', label: 'Owned by', type: 'select', options: ownerOptions(), hint: 'Joint for anything you own together (joint accounts, the family home). Pick one of you for things in a single name (ISAs, cars, sole accounts).' },
      { k: 'provider', label: 'Provider / bank' },
      { k: 'balance', label: 'Current value', type: 'money', hint: 'For a car: what it would sell for today (e.g. a free online valuation).' },
      { k: 'depreciation', label: 'Loses value each year (%)', type: 'pct', show: (r) => r.type === 'vehicle', hint: 'Leave blank for 15%, typical for a car a few years old. The value shown goes down from the date you enter it.' },
      { k: 'monthly', label: 'Paying in each month', type: 'money', show: (r) => !BELONGINGS.includes(r.type) },
      { k: 'growth', label: 'Expected growth or interest (% a year)', type: 'pct', show: (r) => !BELONGINGS.includes(r.type), hint: 'Leave blank to use 3% (or your default growth if lower).' },
      { k: 'valueGrowth', label: 'Value grows (% a year)', type: 'pct', show: (r) => r.type === 'home', hint: 'Leave blank to use the property increase in Settings → Assumptions.' },
      { k: 'inRetirement', label: 'Count towards retirement', type: 'check', show: (r) => !BELONGINGS.includes(r.type), hint: 'Tick for long-term savings you’d use in retirement or for the bucket list. Leave unticked for everyday money and your emergency fund.' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ]),
  },
  pension: {
    title: 'Pension',
    fields: () => [
      { k: 'name', label: 'Name', placeholder: 'e.g. Aviva workplace pension' },
      { k: 'type', label: 'Type', type: 'select', options: Object.entries(PENSION_TYPES) },
      { k: 'owner', label: 'Whose pension', type: 'select', options: ownerOptions(false) },
      { k: 'provider', label: 'Provider' },
      { k: 'value', label: 'Current pot value', type: 'money', show: (r) => r.type !== 'db' },
      { k: 'contribMode', label: 'Contributions', type: 'select', options: [['percent', '% of gross salary'], ['fixed', 'Fixed amount a month']], show: (r) => r.type !== 'db' },
      { k: 'salary', label: 'Gross salary for this pension (a year)', type: 'money', show: (r) => r.type !== 'db' && r.contribMode !== 'fixed', hint: 'Leave blank to use the salary in Settings → People (plus the bonus, if it is pensionable).' },
      { k: 'employeePct', label: 'Your contribution (% of gross)', type: 'pct', show: (r) => r.type !== 'db' && r.contribMode !== 'fixed' },
      { k: 'employerPct', label: 'Employer contribution (% of gross)', type: 'pct', show: (r) => r.type !== 'db' && r.contribMode !== 'fixed' },
      { k: 'monthly', label: 'You pay in a month (incl. tax relief)', type: 'money', show: (r) => r.type !== 'db' && r.contribMode === 'fixed' },
      { k: 'employerMonthly', label: 'Employer pays in a month', type: 'money', show: (r) => r.type !== 'db' && r.contribMode === 'fixed' },
      { k: 'growth', label: 'Expected growth (% a year)', type: 'pct', show: (r) => r.type !== 'db', hint: 'Leave blank to use the default in Settings.' },
      { k: 'fee', label: 'Annual fees (%)', type: 'pct', show: (r) => r.type !== 'db' },
      { k: 'dbIncome', label: 'Expected pension a year (today’s money)', type: 'money', show: (r) => r.type === 'db' },
      { k: 'dbAge', label: 'Paid from age', type: 'number', show: (r) => r.type === 'db' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
  liability: {
    title: 'Mortgage or debt',
    fields: () => [
      { k: 'name', label: 'Name', placeholder: 'e.g. Home mortgage' },
      { k: 'type', label: 'Type', type: 'select', options: Object.entries(LIABILITY_TYPES) },
      { k: 'owner', label: 'Owed by', type: 'select', options: ownerOptions() },
      { k: 'lender', label: 'Lender' },
      { k: 'repayType', label: 'Repayment type', type: 'select', options: [['repayment', 'Repayment (capital and interest)'], ['interest', 'Interest only']], show: (r) => r.type === 'mortgage', hint: 'Repayment: the balance goes down each month and is cleared by the end of the term. Interest only: you pay just the interest and owe the whole amount at the end.' },
      { k: 'balance', label: 'Amount outstanding', type: 'money' },
      { k: 'rate', label: 'Interest rate (%)', type: 'pct' },
      { k: 'payment', label: 'Monthly payment', type: 'money', hint: 'Leave blank to work it out from the balance, rate and end date.' },
      { k: 'dealEnd', label: 'Fixed rate / deal ends (renewal date)', type: 'date' },
      { k: 'endDate', label: 'Mortgage term ends / paid off by', type: 'date', hint: 'For interest only, the whole balance is due on this date.' },
      { k: 'repayFrom', label: 'How you will repay the balance', type: 'select', options: [['savings', 'From savings and pensions (counted in the retirement plan)'], ['sell', 'By selling or downsizing the home'], ['other', 'Something else (an endowment, investment or inheritance not in the app)']], show: (r) => r.type === 'mortgage' && r.repayType === 'interest' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
  policy: {
    title: 'Insurance policy',
    fields: (r) => {
      const scope = r.scope === 'business' ? 'business' : 'personal';
      return [
        { k: 'scope', label: 'For', type: 'select', options: [['personal', 'Personal'], ['business', 'Business (rental)']] },
        { k: 'type', label: 'Type', type: 'select', options: Object.entries(POLICY_TYPES[scope]) },
        { k: 'propertyId', label: 'Property', type: 'select', options: [['', '— All / none —'], ...ofKind('property').map((p) => [p.id, p.name || 'Property'])], show: (x) => x.scope === 'business' },
        { k: 'covered', label: 'Who / what is covered', type: 'select', options: [['', '—'], ...ownerOptions()], show: (x) => x.scope !== 'business' },
        { k: 'provider', label: 'Insurer' },
        { k: 'policyNo', label: 'Policy number' },
        { k: 'cover', label: 'Amount of cover', type: 'money' },
        { k: 'lifeTerm', label: 'How long it runs', type: 'select', options: [['term', 'Until a set date (term)'], ['whole', 'Whole of life']], show: (x) => x.type === 'life' },
        { k: 'lifeEnd', label: 'Cover ends', type: 'date', show: (x) => x.type === 'life' && x.lifeTerm !== 'whole' },
        { k: 'paysOn', label: 'Pays out', type: 'select', options: [['first', 'When the person covered dies (or the first of you, if joint)'], ['second', 'When the second of you dies (joint, second death)']], show: (x) => x.type === 'life' },
        { k: 'inTrust', label: 'Written in trust', type: 'select', options: [['unsure', 'Not sure'], ['yes', 'Yes'], ['no', 'No']], show: (x) => x.type === 'life' },
        { k: 'premium', label: 'Premium', type: 'money' },
        { k: 'frequency', label: 'Paid', type: 'select', options: [['annual', 'Yearly'], ['monthly', 'Monthly']] },
        { k: 'renewal', label: 'Renewal date', type: 'date' },
        { k: 'autoRenew', label: 'Renews automatically', type: 'check' },
        { k: 'phone', label: 'Claims phone number' },
        { k: 'notes', label: 'Notes', type: 'textarea' },
      ];
    },
  },
  property: {
    title: 'Rental property',
    fields: () => [
      { k: 'name', label: 'Name', placeholder: 'e.g. 12 High Street, Flat 2' },
      { k: 'address', label: 'Address', type: 'textarea' },
      { k: 'heldBy', label: 'Owned by', type: 'select', options: [...ownerOptions().map(([v, l]) => [v, v === 'joint' ? `${l}, profits split 50/50` : l]), ['company', 'Limited company']], hint: 'Used to work out each person’s tax on the rental profit.' },
      { k: 'value', label: 'Current value', type: 'money' },
      { k: 'growth', label: 'Value grows (% a year)', type: 'pct', hint: 'For the retirement projection. Leave blank to use the plan’s rate for all properties.' },
      { k: 'purchasePrice', label: 'Purchase price', type: 'money' },
      { k: 'purchaseDate', label: 'Bought on', type: 'date' },
      { section: 'Mortgage' },
      { k: 'lender', label: 'Lender' },
      { k: 'mortgageBalance', label: 'Outstanding mortgage', type: 'money' },
      { k: 'mortgageRate', label: 'Interest rate (%)', type: 'pct' },
      { k: 'mortgageType', label: 'Type', type: 'select', options: [['interest', 'Interest only'], ['repayment', 'Repayment']] },
      { k: 'mortgageYears', label: 'Years left (repayment)', type: 'number', show: (r) => r.mortgageType === 'repayment' },
      { k: 'mortgagePayment', label: 'Monthly payment', type: 'money', hint: 'Leave blank to work it out from the balance and rate.' },
      { k: 'mortgageEnd', label: 'Fixed rate / deal ends (renewal date)', type: 'date' },
      { section: 'Income' },
      { k: 'tenant', label: 'Tenant' },
      { k: 'rent', label: 'Rent a month', type: 'money' },
      { k: 'otherIncome', label: 'Other income a month', type: 'money', hint: 'e.g. parking, bills you recharge to tenants. Leave blank if none.' },
      { k: 'tenancyEnd', label: 'Tenancy ends', type: 'date' },
      { k: 'voidPct', label: 'Allow for empty periods (% of the year)', type: 'pct', hint: `e.g. 4% ≈ 2 weeks a year. Leave blank to use the average (${propCostAvg().voidPct}%, set on the Business page).` },
      { section: 'Expenses (estimated)' },
      { k: 'mgmtPct', label: 'Letting agent fee (% of rent)', type: 'pct', hint: 'Leave blank or 0 if you manage it yourselves.' },
      { k: 'insurance', label: 'Insurance a year', type: 'money' },
      { k: 'maintenance', label: 'Repairs & maintenance a year', type: 'money', hint: `Leave blank to use the average (${propCostAvg().maintPct}% of the rent, including a reserve for big items like a boiler or kitchen).` },
      { k: 'serviceCharge', label: 'Service charge / ground rent a year', type: 'money' },
      { k: 'otherCosts', label: 'Other costs a year (certificates, accountant…)', type: 'money', hint: `Leave this and insurance blank to use the average running costs (${propCostAvg().runPct}% of the rent).` },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
  bucket: {
    title: 'Bucket list',
    fields: () => [
      { k: 'name', label: 'What would you like to do?', placeholder: 'e.g. Drive Route 66' },
      { k: 'cost', label: 'Estimated cost (today’s money)', type: 'money' },
      { k: 'year', label: 'Target year', type: 'number', hint: 'Shown on the retirement chart and paid from savings that year.' },
      { k: 'who', label: 'Who', type: 'select', options: [['joint', 'Both of us'], ...people().map((p) => [p.id, p.name])] },
      { k: 'priority', label: 'Priority', type: 'select', options: [['must', 'Must do'], ['want', 'Would love to'], ['maybe', 'Maybe']] },
      { k: 'done', label: 'Done!', type: 'check' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ],
  },
};

const DEFAULTS = {
  account: () => ({ type: 'savings', owner: people()[0]?.id || 'joint', inRetirement: true }),
  pension: () => ({ type: 'workplace', owner: people()[0]?.id, contribMode: 'percent' }),
  liability: () => ({ type: 'mortgage', owner: 'joint', repayType: 'repayment', repayFrom: 'savings' }),
  policy: () => ({ scope: 'personal', type: 'home', frequency: 'annual' }),
  property: () => ({ heldBy: 'joint', mortgageType: 'interest' }),
  bucket: () => ({ who: 'joint', priority: 'want', year: new Date().getFullYear() + 2 }),
};

function fieldHtml(f, rec) {
  if (f.section) return `<h3 class="fsec">${esc(f.section)}</h3>`;
  const v = rec[f.k];
  const id = `f-${f.k}`;
  const hidden = f.show && !f.show(rec) ? ' hidden' : '';
  const hint = f.hint ? `<small>${esc(f.hint)}</small>` : '';
  if (f.type === 'check') {
    return `<label class="field check"${hidden} data-k="${f.k}"><input type="checkbox" name="${f.k}" ${v ? 'checked' : ''}> <span>${esc(f.label)}</span>${hint}</label>`;
  }
  let input;
  if (f.type === 'select') {
    input = `<select id="${id}" name="${f.k}">${f.options.map(([val, lab]) => `<option value="${esc(val)}" ${String(v ?? '') === String(val) ? 'selected' : ''}>${esc(lab)}</option>`).join('')}</select>`;
  } else if (f.type === 'textarea') {
    input = `<textarea id="${id}" name="${f.k}" rows="2">${esc(v)}</textarea>`;
  } else {
    const type = f.type === 'date' ? 'date' : ['money', 'pct', 'number'].includes(f.type) ? 'number' : 'text';
    const step = f.type === 'money' ? '0.01' : f.type === 'pct' ? '0.01' : 'any';
    const extra = type === 'number' ? ` inputmode="decimal" step="${step}"` : '';
    input = `<input id="${id}" name="${f.k}" type="${type}"${extra} value="${esc(v)}" placeholder="${esc(f.placeholder || '')}">`;
  }
  return `<label class="field"${hidden} data-k="${f.k}" for="${id}"><span>${esc(f.label)}</span>${input}${hint}</label>`;
}

function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.section) continue;
    const input = form.elements[f.k];
    if (!input) continue;
    if (f.type === 'check') out[f.k] = input.checked;
    else if (['money', 'pct', 'number'].includes(f.type)) out[f.k] = input.value === '' ? '' : Number(input.value);
    else out[f.k] = input.value.trim();
  }
  return out;
}

const sheet = $('#sheet');
const sheetBody = $('#sheet-body');
function openSheet(html) {
  sheetBody.innerHTML = html;
  if (!sheet.open) sheet.showModal();
  sheetBody.scrollTop = 0;
}
function closeSheet() { sheet.close(); }
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });

const titleOf = (spec, rec) => (typeof spec.title === 'function' ? spec.title(rec) : spec.title);

function editRecord(kind, existing, preset = {}) {
  const spec = FORMS[kind];
  let rec = existing ? { ...existing } : { ...DEFAULTS[kind](), ...preset };
  const render = () => {
    const fields = spec.fields(rec);
    openSheet(`<form class="form" novalidate>
      <header class="sheet-head"><h2>${existing ? 'Edit' : 'Add'} ${esc(titleOf(spec, rec).toLowerCase())}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></header>
      ${fields.map((f) => fieldHtml(f, rec)).join('')}
      ${existing?.by ? `<p class="muted small">Last changed by ${esc(existing.by)} · ${dateFmt(existing.at)}</p>` : ''}
      <div class="actions">
        ${existing ? '<button type="button" class="btn danger" data-del>Delete</button>' : ''}
        <span class="grow"></span>
        <button type="button" class="btn" data-close>Cancel</button>
        <button type="submit" class="btn primary">Save</button>
      </div></form>`);
    const form = $('form', sheetBody);
    // Show/hide dependent fields; re-render when a select changes which fields exist.
    form.addEventListener('change', (e) => {
      rec = { ...rec, ...readForm(form, fields) };
      if (e.target.name === 'scope') { rec.type = Object.keys(POLICY_TYPES[rec.scope])[0]; render(); return; }
      if (kind === 'account' && e.target.name === 'type' && rec.scope === 'business') {
        if (!existing) rec.inRetirement = false;
        render();
        return;
      }
      if (kind === 'account' && e.target.name === 'type' && !existing) {
        rec.inRetirement = !NOT_RETIREMENT_BY_DEFAULT.includes(rec.type);
        const box = form.elements.inRetirement;
        if (box) box.checked = rec.inRetirement;
      }
      for (const f of fields) {
        if (!f.show) continue;
        const row = form.querySelector(`[data-k="${f.k}"]`);
        if (row) row.hidden = !f.show(rec);
      }
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = { ...rec, ...readForm(form, fields) };
      for (const f of fields) if (f.show && !f.show(data)) delete data[f.k];
      if (kind === 'account') {
        if (BELONGINGS.includes(data.type) || data.type === 'dla') data.inRetirement = false;
        if (data.type === 'vehicle' && (!existing?.valuedOn || existing.balance !== data.balance || existing.type !== 'vehicle')) data.valuedOn = new Date().toISOString().slice(0, 10);
        if (data.type !== 'vehicle') delete data.valuedOn;
      }
      if (!data.name && ['account', 'pension', 'liability', 'property', 'bucket'].includes(kind)) {
        $('[name="name"]', form)?.focus();
        toast('Please give it a name');
        return;
      }
      await saveRecord({ ...data, kind, id: existing?.id || newId() });
      closeSheet();
    });
    form.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
    $('[data-del]', form)?.addEventListener('click', async () => {
      if (!confirm(`Delete “${existing.name || titleOf(spec, existing)}”?`)) return;
      await deleteRecord(existing.id);
      closeSheet();
    });
  };
  render();
}

async function saveRecord(rec) {
  const full = { ...rec, at: new Date().toISOString(), by: getSettings().name || '' };
  // Update the screen straight away; Firestore queues the write when offline.
  state.records = [...state.records.filter((r) => r.id !== full.id), full];
  route();
  // Don't wait for the server: offline, Firestore keeps the change and sends it later.
  store.saveRecord(getSettings().household, full).catch((err) => toast(`Not saved: ${err.message}`));
}
async function deleteRecord(id) {
  const old = state.records.find((r) => r.id === id);
  state.records = state.records.filter((r) => r.id !== id);
  route();
  store.deleteRecord(getSettings().household, id).catch((err) => toast(`Not deleted: ${err.message}`));
  if (old) toast('Deleted');
}
async function saveMeta(patch) {
  state.meta = { ...state.meta, ...patch };
  route();
  store.saveMeta(getSettings().household, patch).catch((err) => toast(`Not saved: ${err.message}`));
}

// ---------- shared pieces ----------

// Which kind of amounts the retirement page is showing.
const modeText = () => (state.realMoney ? 'today’s money' : 'actual prices');
// What the two ways of showing money mean, with an example from your own plan.
function moneyNote() {
  const a = assumptions();
  const infl = Number(a.inflation) || 2.5;
  const w = state.whatIf || {};
  const spend = Number(w.targetIncome ?? a.targetIncome) || 40000;
  const y0 = new Date().getFullYear();
  const yr = people().length ? Math.max(y0 + 10, Math.min(y0 + 40, bothRetiredYear() || y0 + 10)) : y0 + 20;
  const later = spend * (1 + infl / 100) ** (yr - y0);
  return state.realMoney
    ? `Every amount is what it would buy now. Your ${money(spend)} a year is about ${money(later)} in ${yr} in actual prices.`
    : `The pounds you’ll see in each year, with ${infl}% a year inflation built in: your ${money(spend)} a year (today’s money) is about ${money(later)} in ${yr}.`;
}
// A small label on charts saying which kind of money they show.
const modeChip = () => `<span class="mode-chip ${state.realMoney ? 'today' : 'actual'}">${state.realMoney ? 'Today’s money' : 'Actual prices'}</span>`;

// The year you've both retired on the saved plan, and a home or property's value then.
const bothRetiredYear = () => {
  const y0 = new Date().getFullYear();
  const ppl = people();
  if (!ppl.length) return null;
  return Math.max(...ppl.map((p) => y0 + Math.max(0, Math.ceil((Number(p.retireAge) || 67) - (ageOn(p.dob) ?? 40)))));
};
const valueLater = (r, value) => {
  const yr = bothRetiredYear();
  if (!yr || !(Number(value) > 0)) return '';
  const g = valueGrowth(r, assumptions());
  return `≈ ${money(futureValue(value, g, yr - new Date().getFullYear()))} by ${yr} (${g}% a year)`;
};
const tile = (label, value, sub = '', cls = '') => `<div class="tile ${cls}"><span class="tl">${label}</span><b class="tv">${value}</b>${sub ? `<span class="ts">${sub}</span>` : ''}</div>`;
const sectionHead = (title, kind, preset = {}) => `<div class="sec-head"><h2>${title}</h2>${kind ? `<button class="btn small" data-add="${kind}" data-preset='${esc(JSON.stringify(preset))}'>＋ Add</button>` : ''}</div>`;
const empty = (text) => `<p class="empty">${text}</p>`;

function renewalRow(r) {
  const st = renewalStatus(r.days);
  return `<li class="row ren ${st}" data-edit="${r.id}">
    <div class="rmain"><b>${esc(r.what)}</b><span class="muted">${esc(r.detail)}${r.detail ? ' · ' : ''}${r.scope === 'business' ? 'Business' : 'Personal'}</span></div>
    <div class="rside"><b>${dateFmt(r.date)}</b><span class="badge ${st}">${st === 'overdue' ? '⚠ ' : ''}${whenText(r.days)}</span></div></li>`;
}

// ---------- screens ----------

// The Home page's retirement summary: the saved plan's own answer, in today's money.
function homeRetireText(proj, a) {
  const s = proj.summary;
  const ppl = proj.people;
  const ry = proj.years.find((y) => y.year === s.retireYear);
  const ages = ry ? ` (${ppl.map((p) => `${esc(p.name)} ${Math.floor(ry.ages[p.id])}`).join(', ')})` : '';
  const max = maxSpend(ppl, state.records, a);
  const more = max ? ` You could spend up to <b>${money(max)}</b> a year and last to ${a.endAge || 95}.` : '';
  let verdict;
  if (s.ranOut && s.shortfall) {
    const sf = s.shortfall;
    const n = proj.years.filter((y) => y.income && y.year >= sf.from).length || 1;
    const covered = (sf.wantReal - sf.missingReal) / n;
    verdict = `<span class="warn">⚠ Enough until ${sf.from - 1}; after that your income covers about ${Math.round(sf.cover * 100)}% of it (about ${money(covered)} a year in today’s money).</span>${more}`;
  } else verdict = `<span class="good">✓ Lasts to age ${a.endAge || 95}.</span>${max > a.targetIncome * 1.02 ? more : ''}`;
  return `<p>Our saved plan: <b>${money(a.targetIncome)}</b> a year to spend (after tax, today’s money) once you’ve both retired in ${s.retireYear}${ages}. ${verdict}</p>
    <p class="muted small">Pensions & savings then: ${money(s.totalAtRetireReal)} in today’s money, plus the home and the property business.</p>`;
}

function viewHome() {
  const ps = personalSummary(state.records);
  const bs = portfolioSummary(ofKind('property'), state.records);
  const ren = renewals(state.records);
  const soon = ren.filter((r) => r.days <= 90);
  // The saved plan, worked out exactly as the planner does (rental income, the company, the home...).
  const planA = people().length ? whatIfAssumptions(planOf(null)) : assumptions();
  const proj = project(people(), state.records, planA);
  const s = proj.summary;
  const bucket = ofKind('bucket');
  const done = bucket.filter((b) => b.done).length;
  const hello = getSettings().name ? `Hi ${esc(getSettings().name)}` : 'Overview';
  return `<h1>${hello}</h1>
  ${backupNag()}
  <div class="tiles">
    ${tile('Personal net worth', money(ps.netWorth), `Savings ${moneyShort(ps.cash)} · Pensions ${moneyShort(ps.pensions)}`)}
    ${tile('Business net assets', money(bs.netAssets), `${bs.count} propert${bs.count === 1 ? 'y' : 'ies'} · LTV ${pctFmt(bs.ltv, 0)}`)}
    ${tile('Rental cash flow', `${money(bs.netMonth)}<small>/month</small>`, 'after mortgages & costs', bs.net < 0 ? 'neg' : '')}
    ${tile('Everything together', money(ps.netWorth + bs.netAssets), 'net of all debts')}
  </div>
  <a class="card link" href="#/retire">
    <h2>Retirement</h2>
    ${s && people().length ? homeRetireText(proj, planA) : '<p>Add the two of you in Settings → People to see your retirement projection.</p>'}
    <span class="more">Open the planner →</span>
  </a>
  <section class="card">
    <div class="sec-head"><h2>Renewals coming up</h2><button class="btn small" data-ics>📅 Add to calendar</button></div>
    ${soon.length ? `<ul class="list">${soon.map(renewalRow).join('')}</ul>` : empty('Nothing due in the next 90 days.')}
    ${ren.length > soon.length ? `<details><summary>Later (${ren.length - soon.length})</summary><ul class="list">${ren.filter((r) => r.days > 90).map(renewalRow).join('')}</ul></details>` : ''}
    ${!ren.length ? '<p class="muted small">Add insurance policies and mortgage deal-end dates to see them here.</p>' : ''}
  </section>
  <a class="card link" href="#/retire/bucket"><h2>Bucket list</h2><p>${bucket.length ? `${done} of ${bucket.length} done · still to do ${money(bucket.filter((b) => !b.done).reduce((t, b) => t + (Number(b.cost) || 0), 0))}` : 'Start your list of things you’d love to do.'}</p><span class="more">See the list →</span></a>`;
}

function listRows(items, rowFn) { return items.length ? `<ul class="list">${items.map(rowFn).join('')}</ul>` : ''; }

function viewPersonal() {
  const ps = personalSummary(state.records);
  const accounts = ofKind('account').filter((a) => !isBusinessAccount(a));
  const pensions = ofKind('pension');
  const debts = ofKind('liability');
  const pols = ofKind('policy').filter((p) => p.scope !== 'business');
  const byOwner = (list) => {
    const groups = {};
    for (const r of list) (groups[r.owner || 'joint'] ||= []).push(r);
    return groups;
  };
  const accRow = (a) => `<li class="row" data-edit="${a.id}"><div class="rmain"><b>${esc(a.name)}</b><span class="muted">${esc(ACCOUNT_TYPES[a.type] || '')}${a.provider ? ` · ${esc(a.provider)}` : ''}${a.monthly ? ` · +${money(a.monthly)}/mo` : ''}</span></div><div class="rside"><b>${money(assetValue(a))}</b>${a.type === 'vehicle' && a.valuedOn && Math.round(assetValue(a)) !== Math.round(Number(a.balance) || 0) ? `<span class="muted">was ${money(a.balance)} on ${dateFmt(a.valuedOn)}</span>` : ''}${a.type === 'home' && valueLater(a, a.balance) ? `<span class="muted">${valueLater(a, a.balance)}</span>` : ''}${a.inRetirement && !BELONGINGS.includes(a.type) ? '<span class="badge">retirement</span>' : ''}</div></li>`;
  const penRow = (p) => `<li class="row" data-edit="${p.id}"><div class="rmain"><b>${esc(p.name)}</b><span class="muted">${esc(personName(p.owner))} · ${esc(PENSION_TYPES[p.type] || '')}${p.type !== 'db' ? ` · +${money(pensionMonthly(p, people()))}/mo` : ''}</span></div><div class="rside"><b>${p.type === 'db' ? `${money(p.dbIncome)}/yr` : money(p.value)}</b>${p.type === 'db' ? `<span class="muted">from ${esc(p.dbAge || 67)}</span>` : ''}</div></li>`;
  const debtRow = (d) => {
    const io = isInterestOnly(d);
    const kind = d.type === 'mortgage' ? (io ? 'Interest-only mortgage' : 'Repayment mortgage') : LIABILITY_TYPES[d.type] || '';
    const pay = debtPayment(d);
    const end = d.endDate ? (io ? `${money(d.balance)} due ${dateFmt(d.endDate)}` : `paid off ${dateFmt(d.endDate)}`) : '';
    return `<li class="row" data-edit="${d.id}"><div class="rmain"><b>${esc(d.name)}</b><span class="muted"><span class="own ${d.owner === 'joint' || !d.owner ? 'joint' : ''}">${esc(ownerLabel(d.owner))}</span> · ${esc(kind)}${d.lender ? ` · ${esc(d.lender)}` : ''}${d.rate ? ` · ${d.rate}%` : ''}${pay ? ` · ${money(pay)}/mo${d.payment ? '' : ' (est.)'}` : ''}</span></div><div class="rside"><b>${money(d.balance)}</b>${end ? `<span class="muted">${end}</span>` : ''}${d.dealEnd ? `<span class="muted">deal ends ${dateFmt(d.dealEnd)}</span>` : ''}</div></li>`;
  };
  const groups = byOwner(accounts);
  const order = [...people().map((p) => p.id), 'joint'].filter((k) => groups[k]);
  return `<h1>Personal</h1>
  <div class="tiles">
    ${tile('Net worth', money(ps.netWorth), [ps.debt ? `after ${money(ps.debt)} of mortgage & debts` : '', ps.dla ? `incl. ${money(ps.dla)} the business owes you` : ''].filter(Boolean).join(' · '))}
    ${tile('Savings & investments', money(ps.cash))}
    ${tile('Pensions', money(ps.pensions))}
    ${tile('Home & cars', money(ps.home + ps.vehicles), ps.vehicles ? `Home ${moneyShort(ps.home)} · Cars ${moneyShort(ps.vehicles)}` : '')}
  </div>
  ${spendNowCard()}
  <section class="card">${sectionHead('Savings, investments & assets', 'account')}
    <p class="muted small">Bank accounts, ISAs and investments, plus things you own such as your home and cars, grouped by who owns them.</p>
    ${order.length ? `<div class="owners">${order.map((k) => `<span class="own ${k === 'joint' ? 'joint' : ''}">${esc(ownerLabel(k))}<b>${money(groups[k].reduce((s, a) => s + assetValue(a), 0))}</b></span>`).join('')}</div>` : ''}
    ${order.map((k) => `<h3 class="grp">${k === 'joint' ? 'Owned jointly' : `${esc(personName(k))}’s own`} · ${money(groups[k].reduce((s, a) => s + assetValue(a), 0))}</h3>${listRows(groups[k], accRow)}`).join('') || empty('Add current accounts, savings, ISAs, investments, your home and cars.')}
  </section>
  <section class="card">${sectionHead('Pensions', 'pension')}
    ${listRows(pensions, penRow) || empty('Add each pension pot. Use “% of gross salary” for workplace pensions.')}
    ${pensions.length ? '<a class="more" href="#/retire">See the retirement projection →</a>' : ''}
  </section>
  <section class="card">${sectionHead('Mortgage & debts', 'liability')}
    ${listRows(debts, debtRow) || empty('Add your home mortgage and any loans. The deal-end date shows up in Renewals.')}
  </section>
  <section class="card">${sectionHead('Personal insurance', 'policy', { scope: 'personal', type: 'home' })}
    ${policyList(pols) || empty('Add home, life, car and other policies with their renewal dates.')}
  </section>`;
}

// What you spend now, a month or a year: compared with spending in retirement.
function spendNowCard() {
  const a = state.meta.assumptions || {};
  const n = spendingNow(state.records, a);
  const per = a.currentSpendPer === 'month' ? 'month' : 'year';
  const shown = n ? Math.round(per === 'month' ? n.total / 12 : n.total) : '';
  const both = (v) => `${money(v / 12)} a month (${money(v)} a year)`;
  const plan = Number(a.targetIncome) || 0;
  let body = '<p class="muted small">Add roughly what the two of you spend now, to compare with what you plan to spend in retirement.</p>';
  if (n) {
    const parts = [n.payments > 0.5 ? `${money(n.payments / 12)} mortgage & loan payments` : '', n.life > 0.5 ? `${money(n.life / 12)} life insurance` : ''].filter(Boolean);
    body = `<p>${both(n.total)}${parts.length ? `: ${parts.join(' and ')} a month come out of it, leaving <b>${both(n.living)}</b> for living` : ', all of it for living (no mortgage, loans or life insurance added)'}.</p>
    <p class="small">${plan ? `Your plan spends <b>${money(plan)}</b> a year in retirement (today’s money), ${plan >= n.total ? `${money(plan - n.total)} more than now` : `${money(n.total - plan)} less than now`}. ` : ''}<a href="#/retire">The retirement plan</a> shows what living the same way would cost once you’ve retired, when some payments may have ended.</p>`;
  }
  return `<section class="card spend-now"><h2>Spending now</h2>
    <div class="spend-now-in"><label class="field"><span>Everything you spend, after tax</span><input type="number" inputmode="decimal" min="0" step="100" data-spend-now value="${shown}" placeholder="e.g. ${per === 'month' ? '4,000' : '48,000'}"></label>
    <div class="seg" role="radiogroup" aria-label="Per">${[['month', 'a month'], ['year', 'a year']].map(([v, l]) => `<label><input type="radio" name="spend-per" value="${v}" ${per === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
    <small class="muted">For the two of you: bills, food, cars, holidays, your mortgage and loans, insurance. Leave out pension contributions and money you put into savings.</small>
    ${body}
  </section>`;
}

function policyList(pols) {
  if (!pols.length) return '';
  const total = pols.reduce((s, p) => s + annualPremium(p), 0);
  const props = Object.fromEntries(ofKind('property').map((p) => [p.id, p.name]));
  return `<ul class="list">${pols.sort((a, b) => String(a.renewal || '9').localeCompare(String(b.renewal || '9'))).map((p) => {
    const scope = p.scope === 'business' ? 'business' : 'personal';
    const days = p.renewal ? renewals([p])[0]?.days : null;
    const st = days === null || days === undefined ? '' : renewalStatus(days);
    return `<li class="row" data-edit="${p.id}"><div class="rmain"><b>${esc(POLICY_TYPES[scope][p.type] || 'Insurance')}</b><span class="muted">${esc(p.provider || '')}${p.propertyId && props[p.propertyId] ? ` · ${esc(props[p.propertyId])}` : ''}${p.covered ? ` · ${esc(personName(p.covered))}` : ''}${p.policyNo ? ` · #${esc(p.policyNo)}` : ''}</span></div>
    <div class="rside"><b>${money(p.premium, 2)}<small>/${p.frequency === 'monthly' ? 'mo' : 'yr'}</small></b>${p.renewal ? `<span class="badge ${st}">renews ${dateFmt(p.renewal)}</span>` : '<span class="muted">no renewal date</span>'}</div></li>`;
  }).join('')}</ul><p class="muted small right">Premiums: ${money(total)} a year</p>`;
}

function viewBusiness() {
  const props = ofKind('property');
  const t = portfolioSummary(props, state.records);
  const pols = ofKind('policy').filter((p) => p.scope === 'business');
  const bizAccounts = ofKind('account').filter(isBusinessAccount).sort((a, b) => (a.type === 'dla') - (b.type === 'dla'));
  const incNow = businessIncome(people(), state.records, { retired: false });
  const incRet = businessIncome(people(), state.records, { retired: true });
  const accRow = (a) => {
    const dla = a.type === 'dla';
    const v = Number(a.balance) || 0;
    return `<li class="row" data-edit="${a.id}"><div class="rmain"><b>${esc(a.name)}</b><span class="muted"><span class="own ${a.owner === 'joint' ? 'joint' : ''}">${esc(dla ? `Owed to ${a.owner === 'joint' ? 'you both' : personName(a.owner)}` : ownerLabel(a.owner || 'company'))}</span> · ${esc(BUSINESS_ACCOUNT_TYPES[a.type] || '')}${a.provider ? ` · ${esc(a.provider)}` : ''}</span></div>
      <div class="rside"><b class="${dla && v < 0 ? 'neg' : ''}">${dla ? (v < 0 ? `you owe ${money(-v)}` : money(v)) : money(v)}</b>${dla ? '<span class="muted">tax-free to take out</span>' : a.inRetirement ? '<span class="badge">retirement</span>' : ''}</div></li>`;
  };
  const card = (p) => {
    const m = propertyMetrics(p);
    const d = p.mortgageEnd ? renewals([p])[0] : null;
    return `<article class="prop" data-edit="${p.id}">
      <header><h3>${esc(p.name)}</h3><span class="muted"><span class="own ${!p.heldBy || p.heldBy === 'joint' ? 'joint' : ''}">${esc(ownerLabel(p.heldBy || 'joint'))}</span>${p.tenant ? ` · Tenant: ${esc(p.tenant)}` : ''}</span></header>
      <div class="kv">
        <span>Value</span><b>${money(m.value)}${valueLater(p, m.value) ? ` <small>${valueLater(p, m.value)}</small>` : ''}</b>
        <span>Mortgage</span><b>${money(m.debt)} <small>${p.mortgageRate ? `@ ${p.mortgageRate}%` : ''}</small></b>
        <span>Equity</span><b>${money(m.equity)} <small>LTV ${pctFmt(m.ltv, 0)}</small></b>
        <span>Rent</span><b>${money((Number(p.rent) || 0) + (Number(p.otherIncome) || 0))}<small>/mo${p.otherIncome ? ' incl. other' : ''} · gross yield ${pctFmt(m.grossYield)}</small></b>
        <span>Costs</span><b>${money(m.expenses / 12)}<small>/mo + mortgage ${money(mortgagePayment(p))}/mo</small></b>
        ${(() => {
          const c = m.costs;
          const avg = [!c.own.voids && `${c.voidPct}% empty periods`, !c.own.maint && `${c.maintPct}% maintenance`, !c.own.run && `${c.runPct}% running costs`].filter(Boolean);
          const agent = Number(p.mgmtPct) > 0 ? `agent fee ${p.mgmtPct}%` : '';
          return avg.length || agent ? `<small class="muted cost-basis">${avg.length ? `Uses the averages: ${avg.join(', ')}` : ''}${avg.length && agent ? ' · ' : ''}${agent ? `includes an ${agent}: set it to 0 if you don’t use an agent` : ''}</small>` : '';
        })()}
        <span>Cash flow</span><b class="${m.net < 0 ? 'neg' : 'pos'}">${money(m.netMonth)}<small>/mo · ${money(m.net)}/yr</small></b>
      </div>
      ${d ? `<p class="badge ${renewalStatus(d.days)}">Mortgage deal ends ${dateFmt(d.date)} (${whenText(d.days)})</p>` : ''}
    </article>`;
  };
  return `<h1>Business <small>rental property</small></h1>
  <div class="tiles">
    ${tile('Portfolio value', money(t.value), `${t.count} propert${t.count === 1 ? 'y' : 'ies'}`)}
    ${tile('Mortgages', money(t.debt), `LTV ${pctFmt(t.ltv, 0)}`)}
    ${tile('Net assets', money(t.netAssets), `equity ${moneyShort(t.equity)}${t.cash ? ` + cash ${moneyShort(t.cash)}` : ''}${t.dla ? ` − owed to you ${moneyShort(t.dla)}` : ''}`)}
    ${tile('Net cash flow', `${money(t.netMonth)}<small>/mo</small>`, `Rent ${moneyShort(t.rentYear)}/yr · gross yield ${pctFmt(t.grossYield)}`, t.net < 0 ? 'neg' : '')}
  </div>
  <section class="card">${sectionHead('Properties', 'property')}
    ${props.length ? `<div class="props">${props.map(card).join('')}</div>` : empty('Add each rental property with its value, mortgage, rent and costs.')}
  </section>
  ${props.length ? (() => {
    const a = propCostAvg();
    const uses = props.map((p) => propertyCosts(p).own);
    const n = (k) => uses.filter((u) => !u[k]).length;
    const f = (k, label, hint) => `<label class="field"><span>${label}</span><span class="pct-in"><input type="number" inputmode="decimal" min="0" max="50" step="0.5" data-propcost="${k}" value="${esc(a[k])}">%</span><small class="muted">${hint}</small></label>`;
    return `<section class="card prop-costs"><h2>Average costs</h2>
    <p class="muted small">As a share of the rent, for each property that has no figure of its own. Typical for properties you manage yourselves: 5% empty periods, 8% repairs and maintenance (with a reserve for big items), 3% running costs, about 16% before mortgages.</p>
    <div class="grid3">
      ${f('voidPct', 'Empty periods', `${n('voids')} of ${props.length} use this`)}
      ${f('maintPct', 'Repairs & maintenance', `${n('maint')} of ${props.length} use this`)}
      ${f('runPct', 'Running costs', `insurance, certificates, accountant · ${n('run')} of ${props.length} use this`)}
    </div></section>`;
  })() : ''}
  ${props.length ? `<section class="card span2"><h2>Income from the business</h2>
    <div class="tscroll"><table class="tbl"><thead><tr><th>Property</th><th>Income</th><th>Costs</th><th>Mortgage</th><th>Cash flow</th><th>Est. tax</th><th>After tax</th></tr></thead><tbody>
    ${props.map((p) => {
      const m = propertyMetrics(p);
      const row = incNow.rows.find((x) => x.id === p.id) || { tax: 0, net: m.net };
      return `<tr><td>${esc(p.name)}<br><small>${esc(ownerLabel(p.heldBy || 'joint'))}</small></td><td>${money(m.income)}</td><td>−${money(m.expenses)}</td><td>−${money(m.mortgageYear)}</td><td>${money(m.net)}</td><td>−${money(row.tax)}</td><td><b>${money(row.net)}</b></td></tr>`;
    }).join('')}
    <tr class="sum"><td>Total a year</td><td>${money(t.income)}</td><td>−${money(t.expenses)}</td><td>−${money(t.mortgageYear)}</td><td>${money(t.net)}</td><td>−${money(incNow.tax)}</td><td>${money(incNow.net)}</td></tr>
    </tbody></table></div>
    <div class="tiles inc-tiles">
      ${tile('After tax now', `${money(incNow.net / 12)}<small>/mo</small>`, `${money(incNow.net)} a year on top of your salaries`)}
      ${tile('After tax in retirement', `${money(incRet.net / 12)}<small>/mo</small>`, `${money(incRet.net)} a year: used in the <a href="#/retire">retirement plan</a>`)}
    </div>
    <details class="small-how"><summary class="muted small">How the tax is estimated</summary><p class="muted small">Income is the rent (and other income) less an allowance for empty periods. Costs are each property’s own figures, or the average costs above where it has none. Tax is an estimate: properties in your names pay income tax at your rates (rental rates rise to 22/42/47% from April 2027; mortgage interest gets a tax credit, not a deduction); properties in a limited company pay corporation tax (19% up to £50,000 profit, 25% above £250,000, marginal relief between) while the money stays in the company; in retirement, when you draw it as income, it is also taxed at your personal dividend rates (after your personal and £500 dividend allowances). In retirement your other income is lower, so less tax. Check with your accountant.</p></details></section>` : ''}
  <section class="card">${sectionHead('Business accounts & assets', 'account', { scope: 'business', type: 'biz_savings', owner: 'company', inRetirement: false })}
    <p class="muted small">Business bank and savings accounts, investments and other assets, plus your director’s loan account (money the business owes you).</p>
    ${listRows(bizAccounts, accRow) || empty('Add the business’s bank and savings accounts. For a director’s loan account, choose that type.')}
    ${bizAccounts.length ? `<p class="muted small right">Business cash & assets ${money(t.cash)}${t.dla ? ` · owed to you ${money(t.dla)}` : ''}</p>` : ''}
    <div class="actions"><button class="btn small" data-add="account" data-preset='${esc(JSON.stringify({ scope: 'business', type: 'dla', owner: people()[0]?.id || 'joint', inRetirement: false }))}'>＋ Add director’s loan account</button></div>
  </section>
  <section class="card">${sectionHead('Business insurance', 'policy', { scope: 'business', type: 'landlord' })}
    ${policyList(pols) || empty('Add landlord, rent guarantee and liability policies with renewal dates.')}
  </section>`;
}

// ----- retirement -----

// What "short" means: which years, how much of the spending is covered, and why.
function shortText(sf, target, ppl) {
  if (!sf) return '';
  const yrs = sf.years === 1 ? `in ${sf.from} only` : `in ${sf.years} of ${sf.of} years (${rangesText(sf.ranges)})`;
  const cover = sf.gapOnly && sf.years <= 3 ? '' : ` · from ${sf.from} your income covers about ${Math.round(sf.cover * 100)}% of the ${money(target)} a year`;
  const lock = sf.locked.length ? ` · ${sf.locked.map((l) => `${esc(l.name)} can’t take their pensions until ${l.from}`).join(', ')}` : '';
  return `Not enough for your spending ${yrs}${cover}${lock}. Spend less, retire later or save more.`;
}

// What "Gradually less" means in practice.
function declineNote(w) {
  const f = (age) => Math.max(0.5, (1 - w.spendDecline / 100) ** Math.max(0, age - w.spendDeclineFrom));
  return `About ${Math.round(f(85) * 100)}% of your spending at 85 and ${Math.round(f(95) * 100)}% at 95 (never below half).`;
}

// One-line summaries shown on the folded plan sections.
// Where retirement money comes from after income that comes in anyway.
const DRAW_SHORT = { company: 'Company', pensions: 'Pensions', savings: 'Savings' };
const DRAW_LABEL = { company: 'Company: director’s loan, then dividends', pensions: 'Pensions (25% tax-free, the rest taxed)', savings: 'Savings & ISAs' };
function drawGroup(w, coIn, slider) {
  const d = drawPlanOf({ drawPlan: w.drawPlan, drawOrder: w.drawOrder }, coIn);
  const raw = w.drawPlan?.split || {};
  const rows = d.order.map((k, i) => d.mode === 'split'
    ? `<li class="draw-row">${slider(`split:${k}`, DRAW_LABEL[k], 0, 100, 5, raw[k] ?? Math.round(d.split[k] * 100), (v) => `${v}%${Math.round(d.split[k] * 100) !== +v ? ` <small class="muted">(${Math.round(d.split[k] * 100)}% of it)</small>` : ''}`)}</li>`
    : `<li class="draw-row"><div class="draw-head"><b>${i + 1}. ${DRAW_LABEL[k]}</b><span class="draw-move"><button type="button" class="btn small" data-draw-move="${k}:${d.order[i - 1] || ''}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">↑</button><button type="button" class="btn small" data-draw-move="${k}:${d.order[i + 1] || ''}" ${i === d.order.length - 1 ? 'disabled' : ''} aria-label="Move down">↓</button></span></div>
      ${slider(`cap:${k}`, 'Up to a year (today’s money)', 0, 150000, 1000, d.caps[k] || 0, (v) => (Number(v) ? money(v) : 'no limit'))}</li>`).join('');
  const coNote = ofKind('property').some((x) => x.heldBy === 'company') && !coIn
    ? `<small class="muted">The company isn’t in this list because ${w.includeBusiness ? `it pays out ${w.companyMode === 'all' ? '“All”' : 'a set amount'} every year (choose “As needed” under Money from the company to put it here)` : 'the rental properties aren’t counted (tick the box below)'}.</small>` : '';
  return `<small class="muted">First, the money that comes in anyway: State Pensions, final salary pensions, work after retiring and rent from properties in your names. The rest of your spending comes from:</small>
    <div class="seg small-seg" role="radiogroup" aria-label="How">
      ${[['order', 'In order'], ['split', 'Split by %']].map(([v, l]) => `<label><input type="radio" name="draw-mode" value="${v}" ${d.mode === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
    </div>
    <ol class="draw-list">${rows}</ol>
    <small class="muted">${d.mode === 'split'
    ? 'Each pays its share each year. If one runs out, or a pension can’t be touched yet (before 57), the others make up the difference.'
    : 'Each is used until it runs out or reaches its limit, then the next. A limit on pensions can keep you in the basic-rate tax band.'} Pensions used later mean more inheritance tax on them (from April 2027).</small>
    ${coNote}`;
}

function planSummaries(w) {
  const co = w.companyMode === 'fixed' ? `${money(w.companyDraw ?? 0)} a year` : w.companyMode === 'all' ? 'all of it' : 'as needed';
  return {
    spend: `${money(w.targetIncome)} a year${w.spendPattern === 'flat' ? '' : ', less later'}${w.careCost ? ' + care' : ''}`,
    grow: `${w.growthOverride}% growth${w.extraPct ? ` · +${w.extraPct}% saving` : ''}`,
    company: !w.includeBusiness ? 'not counted' : ofKind('property').some((x) => x.heldBy === 'company') ? `counted · ${co}` : 'counted',
    draw: (() => {
      const coIn = ofKind('property').some((x) => x.heldBy === 'company') && w.includeBusiness && w.companyMode === 'needed';
      const d = drawPlanOf({ drawPlan: w.drawPlan, drawOrder: w.drawOrder }, coIn);
      return d.mode === 'split' ? d.order.map((k) => `${Math.round(d.split[k] * 100)}%`).join(' / ') + ' split' : d.order.map((k) => DRAW_SHORT[k]).join(' → ');
    })(),
    lump: (() => {
      const pc = people().map((p) => Number(w.lumpPct?.[p.id]) || 0);
      return pc.some((x) => x > 0) ? `${pc.map((x) => `${x}%`).join(' / ')}, ${{ savings: 'into savings', debts: 'pays off debts', spend: 'spent' }[w.lumpUse] || ''}` : 'none';
    })(),
    work: (() => {
      const on = people().filter((p) => Number(w.workIncome?.[p.id]) > 0);
      return on.length ? on.map((p) => `${p.name} ${money(w.workIncome[p.id])} to ${w.workUntil?.[p.id]}`).join(', ') : 'no';
    })(),
    home: !w.homeSale || w.homeSale.mode === 'keep' ? 'keep it' : `${w.homeSale.mode === 'rent' ? 'sell and rent' : 'move somewhere cheaper'} in ${w.homeSale.year}`,
  };
}

// Saved plans to compare: "Our plan" (the saved assumptions) plus named ones.
const savedPlans = () => (Array.isArray(state.meta.plans) ? state.meta.plans : []);
const activePlan = () => savedPlans().find((p) => p.id === state.activePlan) || null;
const planCopy = (w) => JSON.parse(JSON.stringify(w));
const stableJSON = (v) => JSON.stringify({ ...v, survivor: undefined }, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
function planPicker() {
  const plans = savedPlans();
  if (!plans.length) return '';
  return `<label class="field plan-pick"><span>Plan</span><select data-plan-pick>
    <option value="">Our plan</option>
    ${plans.map((p) => `<option value="${esc(p.id)}" ${state.activePlan === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select></label>`;
}
// A saved plan's settings, filling in anything added since it was saved.
const planOf = (id) => {
  const ppl = people();
  const a = assumptions();
  const base = fillPlan(planFrom(a, ppl), a, ppl);
  const p = savedPlans().find((x) => x.id === id);
  if (!p) return base;
  const w = { ...base, ...planCopy(p.plan) };
  for (const x of ppl) if (w.retireAges[x.id] === undefined) w.retireAges[x.id] = base.retireAges[x.id];
  return fillPlan(w, a, ppl);
};

// Fill in anything a plan doesn't say yet (newer settings, the home-sale details).
function fillPlan(w, a, ppl) {
  w.spendDecline ??= a.spendDecline ?? 1.5;
  w.spendDeclineFrom ??= a.spendDeclineFrom ?? 70;
  w.careCost ??= a.careCost ?? 0;
  w.careYears ??= a.careYears ?? 3;
  if (w.rentGrowth === undefined) w.rentGrowth = a.rentGrowth ?? a.inflation;
  if (w.propertyGrowth === undefined) w.propertyGrowth = a.propertyGrowth ?? 3;
  w.lumpPct ||= {};
  w.lumpAge ||= { ...(a.lumpAge || {}) };
  for (const p of ppl) if (w.retireAges[p.id] === undefined) w.retireAges[p.id] = Number(p.retireAge) || 67;
  w.workIncome = { ...(w.workIncome || {}) };
  w.workUntil = { ...(w.workUntil || {}) };
  for (const p of ppl) if (!w.workUntil[p.id]) w.workUntil[p.id] = Math.min(80, (Number(w.retireAges[p.id]) || 67) + 5);
  const homeNow = state.records.filter((r) => r.kind === 'account' && r.type === 'home' && Number(r.balance) > 0).reduce((t, r) => t + Number(r.balance), 0);
  const y0 = new Date().getFullYear();
  const bothRetiredYr = y0 + Math.max(...ppl.map((p) => Math.ceil((w.retireAges[p.id] ?? 67) - (ageOn(p.dob) ?? 40))));
  w.homeSale ||= { ...(a.homeSale || { mode: 'keep' }) };
  w.homeSale.year ||= Math.max(y0 + 1, bothRetiredYr);
  w.homeSale.newHome ??= Math.round((homeNow * 0.5) / 10000) * 10000;
  w.homeSale.rent ??= 2000;
  return w;
}

// The plan's sliders and choices, from saved assumptions (or the standard ones).
function planFrom(a, ppl, retireAge = (p) => Number(p.retireAge) || 67) {
  return {
    retireAges: Object.fromEntries(ppl.map((p) => [p.id, retireAge(p)])),
    extraPct: 0, growthOverride: a.growth, targetIncome: a.targetIncome,
    spendPattern: a.spendPattern || 'dwz', drawOrder: a.drawOrder || 'pensions',
    drawPlan: (() => { const d = drawPlanOf(a); return { mode: d.mode, order: d.order, caps: { ...d.caps }, split: { company: 40, pensions: 40, savings: 20, ...(a.drawPlan?.split || {}) } }; })(),
    includeBusiness: a.includeBusiness !== false,
    companyMode: a.companyMode || (a.companyDraw !== undefined && a.companyDraw !== null && a.companyDraw !== '' ? 'fixed' : 'needed'),
    companyDraw: a.companyDraw ?? null,
    lumpPct: { ...(a.lumpPct || {}) }, lumpAge: { ...(a.lumpAge || {}) }, lumpUse: a.lumpUse || 'savings',
    rentGrowth: a.rentGrowth ?? a.inflation,
    propertyGrowth: a.propertyGrowth ?? 3,
    homeSale: { ...(a.homeSale || { mode: 'keep' }) },
    spendDecline: a.spendDecline ?? 1.5, spendDeclineFrom: a.spendDeclineFrom ?? 70,
    workIncome: { ...(a.workIncome || {}) }, workUntil: { ...(a.workUntil || {}) },
    careCost: a.careCost ?? 0, careYears: a.careYears ?? 3,
  };
}

// Standard settings: everyone retires at their State Pension age, no tax-free cash
// taken early, 5% growth, £40,000 a year, the home kept, no care costs.
function standardPlan(ppl) {
  const a = assumptions();
  return planFrom({ ...DEFAULT_ASSUMPTIONS, inflation: a.inflation }, ppl, (p) => {
    const age = Math.floor(ageOn(p.dob) ?? 40);
    return Math.min(75, Math.max(age + 1, 50, Math.ceil(Number(p.spa) || statePensionAge(p.dob)?.age || 67)));
  });
}

function viewRetire() {
  const ppl = people();
  if (!ppl.length) return `<h1>Retirement</h1><section class="card">${empty('First add the two of you (date of birth, salary, retirement age) in <a href="#/settings">Settings → People</a>.')}</section>`;
  const a = assumptions();
  if (state.activePlan && !activePlan()) state.activePlan = null; // deleted on the other device
  const w = state.whatIf || (state.whatIf = state.activePlan ? planOf(state.activePlan) : planFrom(a, ppl));
  fillPlan(w, a, ppl);
  const hsale = w.homeSale;
  const homeRecs = state.records.filter((r) => r.kind === 'account' && r.type === 'home' && Number(r.balance) > 0);
  const homeNow = homeRecs.reduce((t, r) => t + Number(r.balance), 0);
  const y0 = new Date().getFullYear();
  const agesAt = (yr) => ppl.map((p) => `${esc(p.name)} ${Math.floor((ageOn(p.dob) ?? 40) + (yr - y0))}`).join(', ');
  const slider = (key, label, min, max, step, value, fmt) => `<label class="slider"><span>${label}<output>${fmt(value)}</output></span><input type="range" data-w="${key}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
  const bucket = ofKind('bucket').sort((x, y) => (x.done - y.done) || ((Number(x.year) || 9999) - (Number(y.year) || 9999)));
  const prioLabel = { must: 'Must do', want: 'Would love to', maybe: 'Maybe' };
  const lumpAgeOf = (p) => Number(w.lumpAge[p.id]) || Math.max(w.retireAges[p.id], Number(a.accessAge) || 57, earliestPensionAge(p.dob));
  const sel = (key, label, opts, hint) => `<label class="field"><span>${label}</span><select data-w="${key}">${opts.map(([v, l]) => `<option value="${v}" ${w[key] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${hint ? `<small>${hint}</small>` : ''}</label>`;
  const coProfit = ofKind('property').some((x) => x.heldBy === 'company') ? Math.max(0, businessFlows(ppl, state.records).companyCash) : 0;
  const coMax = coProfit > 0 && w.companyMode === 'all' ? companyMax() : Math.max(500, Math.ceil(coProfit * 3 / 500) * 500);
  const tab = state.retireTab || 'overview';
  const tabs = [['overview', 'Overview'], ['assets', 'Assets'], ['tax', 'Income & tax'], ['adviser', 'Adviser'], ['bucket', 'Bucket list']];
  const gs = planSummaries(w);
  const dlaTotal = Object.values(dlaOwed(ppl, state.records)).reduce((t, v) => t + v, 0);
  state.planGroups ||= { spend: true };
  const group = (key, title, body) => `<details class="plan-group" data-group="${key}" ${state.planGroups[key] ? 'open' : ''}><summary><b>${title}</b><span class="gsum" data-gsum="${key}">${gs[key]}</span></summary><div class="gbody">${body}</div></details>`;
  return `<div class="page-head retire-head"><h1>Retirement planner</h1>
  <div class="money-mode" role="radiogroup" aria-label="Show amounts as" title="Actual prices: what things will cost or be worth in each year. Today’s money: future amounts shrunk by ${a.inflation}% a year inflation, so you can compare them with prices today.">
    <span class="muted small">Show amounts as</span>
    <div class="seg">
      <label><input type="radio" name="money-mode" value="today" ${state.realMoney ? 'checked' : ''}><span>Today’s money</span></label>
      <label><input type="radio" name="money-mode" value="actual" ${state.realMoney ? '' : 'checked'}><span>Actual prices</span></label>
    </div>
    <p class="muted small money-note" id="money-note">${moneyNote()}</p>
  </div></div>
  <div id="retire-summary"></div>
  <div class="retire-layout">
  <aside class="plan-side" id="plan-side">
  <details class="card plan" id="plan-panel" ${state.planOpen === false ? '' : 'open'}>
    <summary class="plan-sum"><span class="plan-title"><h2>Your plan</h2><span class="muted small">Change anything below: the results update straight away</span></span><span class="plan-cta">Change</span></summary>
    ${planPicker()}
    <div class="plan-bar">
      <span class="plan-state" data-plan-state>Saved</span>
      <button class="btn small primary" data-save-plan>${activePlan() ? `Save “${esc(activePlan().name)}”` : 'Save as our plan'}</button>
      <button class="btn small" data-undo-whatif title="Back to the plan as saved">Undo</button>
      <details class="plan-more" ${state.planMoreOpen ? 'open' : ''}><summary class="btn small" aria-label="More plan actions">More</summary>
        <div class="plan-menu">
          <button class="linkish small" data-plan-new>Save as a new plan…</button>
          ${activePlan() ? '<button class="linkish small" data-plan-main>Make this our plan</button>' : ''}
          <button class="linkish small" data-reset-whatif title="Standard settings: retire at State Pension age, 5% growth, £40,000 a year, keep the home">Reset to standard settings</button>
          ${activePlan() ? '<button class="linkish small danger" data-plan-del>Delete this plan</button>' : ''}
        </div>
      </details>
    </div>
    <form class="plan-new" data-plan-form hidden><input name="name" maxlength="40" placeholder="Name, e.g. Retire at 60" aria-label="Plan name" required><button class="btn small primary">Save</button><button type="button" class="btn small" data-plan-cancel>Cancel</button></form>
    <div class="plan-people">
      ${ppl.map((p, i) => {
        const age = Math.floor(ageOn(p.dob) ?? 40);
        return `<div class="plan-person"><h3><i class="sw s${i + 1}"></i>${esc(p.name)} <small>${p.dob ? `age ${age} now` : 'add a date of birth in Settings'}</small></h3>
          ${slider(`age:${p.id}`, 'Retires at', Math.max(age + 1, 50), 75, 1, w.retireAges[p.id], (v) => `${v}`)}
        </div>`;
      }).join('')}
    </div>
    <div class="plan-groups">
      ${group('spend', 'Spending', `
        ${slider('targetIncome', 'Everything you spend in a year (after tax, today’s money)', 10000, 300000, 1000, w.targetIncome, (v) => money(v))}
        <small class="muted">For the two of you, all of it: your mortgage and loan payments, life insurance and rent come out of this, and the rest is for living. Bucket-list items and care costs are extra.</small>
        <p class="small spend-split" data-spend-split></p>
        ${sel('spendPattern', 'Pattern', [['dwz', 'More in the active years'], ['gradual', 'Gradually less'], ['flat', 'The same every year']], { dwz: 'All of it until the older of you is 75, then 85%, and 70% from 85.', gradual: '', flat: 'The same amount (after inflation) every year.' }[w.spendPattern])}
        ${w.spendPattern === 'gradual' ? `
        ${slider('spendDecline', 'Less each year (after inflation)', 0.5, 4, 0.5, w.spendDecline, (v) => `${v}%`)}
        ${slider('spendDeclineFrom', 'From when the older of you is', 60, 90, 1, w.spendDeclineFrom, (v) => `${v}`)}
        <small class="muted" data-decline-note>${declineNote(w)}</small>` : ''}
        ${slider('careCost', 'Care in the last years (a year, today’s money)', 0, 200000, 5000, w.careCost, (v) => (v ? money(v) : 'none'))}
        ${slider('careYears', 'For the last … years of the plan', 1, 10, 1, w.careYears, (v) => `${v}`)}
        <small class="muted">A care home in England costs about £60,000–£80,000 a year each. It’s added on top of your spending.</small>
`)}
      ${group('draw', 'Where the money comes from', drawGroup(w, coProfit > 0 && w.includeBusiness && w.companyMode === 'needed', slider))}
      ${group('work', 'Working after retiring', `
        ${ppl.map((p) => `<div class="work-person"><b class="small">${esc(p.name)}</b>
          ${slider(`work:${p.id}`, 'Earns a year (before tax, today’s money)', 0, 100000, 1000, Number(w.workIncome[p.id]) || 0, (v) => (v ? money(v) : 'nothing'))}
          ${slider(`workUntil:${p.id}`, `Until age (retires at ${w.retireAges[p.id]})`, Math.min(80, Number(w.retireAges[p.id]) + 1), 80, 1, Math.max(Number(w.workUntil[p.id]) || 0, Math.min(80, Number(w.retireAges[p.id]) + 1)), (v) => `${v}`)}</div>`).join('')}
        <small class="muted">Part-time, consulting or other paid work after leaving your main job. It’s taxed as earnings (with National Insurance until State Pension age), covers spending before your pensions and savings, and anything left over goes into savings. Counted once you’ve both retired.</small>`)}
      ${ofKind('property').length ? group('company', coProfit > 0 ? 'Rental properties &amp; company' : 'Rental properties', `
        ${(() => {
        // Say how the rent really reaches you: from the company only as director's loan
        // repayments and dividends; from properties in your names directly, taxed as income.
        const bf = businessFlows(ppl, state.records);
        const parts = [];
        if (bf.companyCash > 0.5 || hasCompany()) parts.push(`<b>The property company</b> makes about ${money(Math.max(0, bf.companyCash))} a year after costs, mortgage payments and corporation tax. It stays in the company; you take it out only as director’s loan repayments (tax-free, while the loan lasts) and then dividends (taxed), as set below.`);
        if (bf.cash - bf.companyCash > 0.5) parts.push(`<b>Properties in your names</b> bring in about ${money(bf.cash - bf.companyCash)} a year after costs and mortgage payments, paid to you and taxed as income.`);
        return `<label class="check"><input type="checkbox" id="biz" ${w.includeBusiness ? 'checked' : ''}> Count the rental properties in this plan</label>
        <small class="muted biz-note">${parts.join(' ')}${w.includeBusiness ? '' : ' Unticked, the plan works as if you had no rental income.'}</small>`;
      })()}
        ${coProfit > 0 && w.includeBusiness ? `<h4 class="sub-h">Money from the company</h4>
        <div class="seg small-seg" role="radiogroup" aria-label="Money from the company">
          ${[['needed', 'As needed'], ['all', 'All'], ['fixed', 'Set amount']].map(([v, l]) => `<label><input type="radio" name="co-mode" value="${v}" ${w.companyMode === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        ${w.companyMode === 'fixed' ? slider('companyDraw', 'A year (today’s money)', 0, coMax, 500, Math.min(coMax, w.companyDraw ?? Math.round(coProfit / 500) * 500), (v) => money(v)) : ''}
        <small class="muted">${{
          needed: 'Only what your spending needs; the rest stays in the company.',
          all: `All the rental profit, plus a share of what built up (about ${money(coMax)} in your first year). Unspent money goes into savings.`,
          fixed: 'This much a year while the company has the cash.',
        }[w.companyMode]} The company keeps about ${money(coProfit)} a year of rental profit until you retire. ${dlaTotal ? `The first ${money(dlaTotal)} out repays your director’s loan tax-free; more is taxed as dividends.` : 'It’s taxed as dividends.'}</small>` : ''}`) : ''}
      ${homeRecs.length ? group('home', 'Our home', `
        <div class="seg small-seg" role="radiogroup" aria-label="Our home">
          ${[['keep', 'Keep it'], ['downsize', 'Move somewhere cheaper'], ['rent', 'Sell and rent']].map(([v, l]) => `<label><input type="radio" name="home-mode" value="${v}" ${hsale.mode === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        ${hsale.mode === 'keep' ? '' : `
        ${slider('homeYear', 'Sell in', y0 + 1, y0 + 45, 1, hsale.year, (v) => `${v}`)}
        <small class="muted" data-home-ages>${agesAt(hsale.year)}</small>
        ${hsale.mode === 'downsize'
          ? slider('newHome', 'New home costs (today’s money)', 50000, Math.max(100000, Math.ceil(homeNow / 10000) * 10000), 10000, Math.min(hsale.newHome, Math.max(100000, Math.ceil(homeNow / 10000) * 10000)), (v) => money(v))
          : slider('rent', 'Rent a month (today’s money)', 500, 8000, 100, hsale.rent, (v) => money(v))}
        <div class="home-sale-note small" id="home-sale-note"></div>`}`) : ''}
      ${group('grow', 'Saving &amp; growth', `
        ${slider('extraPct', 'Extra pension saving (% of salary each)', 0, 20, 0.5, w.extraPct, (v) => `+${v}%`)}
        ${slider('growthOverride', 'Investment growth (a year, before fees)', 0, 10, 0.5, w.growthOverride, (v) => `${v}%`)}
        ${ofKind('property').length ? slider('rentGrowth', 'Rent increases (a year)', 0, 8, 0.5, w.rentGrowth, (v) => `${v}%`) : ''}
        ${ofKind('property').length ? slider('propertyGrowth', 'Property values rise (a year)', -2, 8, 0.5, w.propertyGrowth, (v) => `${v}%`) : ''}`)}
      ${group('lump', 'Tax-free cash from pensions', `
        ${ppl.map((p) => `<div class="work-person"><b class="small">${esc(p.name)}</b>
          ${slider(`lump:${p.id}`, 'Take as tax-free cash', 0, 25, 1, Number(w.lumpPct[p.id]) || 0, (v) => `${v}%`)}
          ${slider(`lumpAge:${p.id}`, `At age (from ${earliestPensionAge(p.dob)})`, earliestPensionAge(p.dob), 75, 1, lumpAgeOf(p), (v) => `${v}`)}</div>`).join('')}
        ${sel('lumpUse', 'Goes to', [['savings', 'Savings'], ['debts', 'Paying off mortgages and debts'], ['spend', 'Spending straight away']], `Up to 25% of each pension (at most ${money(RULES.lumpSumAllowance)} each), from 55, or 57 from April 2028.`)}`)}
    </div>

  </details>
  </aside>
  <div class="retire-main">
  <nav class="subtabs" role="tablist" aria-label="Retirement">
    ${tabs.map(([k, l]) => `<button role="tab" class="subtab" data-rtab="${k}" aria-selected="${tab === k}">${l}<span class="tab-count" data-count="${k}"></span></button>`).join('')}
  </nav>
  <div class="rpanel" data-panel="overview" ${tab === 'overview' ? '' : 'hidden'}>
  <div id="retire-results"></div>
  </div>
  <div class="rpanel" data-panel="assets" ${tab === 'assets' ? '' : 'hidden'}><div id="assets-card"></div></div>
  <div class="rpanel" data-panel="tax" ${tab === 'tax' ? '' : 'hidden'}><div id="tax-card"></div></div>
  <div class="rpanel" data-panel="adviser" ${tab === 'adviser' ? '' : 'hidden'}><div id="adviser"></div></div>
  <div class="rpanel" data-panel="bucket" ${tab === 'bucket' ? '' : 'hidden'}>
  <section class="card">${sectionHead('Bucket list', 'bucket')}
    ${bucket.length ? `<ul class="list">${bucket.map((b) => `<li class="row bucket ${b.done ? 'done' : ''}" data-edit="${b.id}">
      <button class="tick" data-tick="${b.id}" aria-label="${b.done ? 'Mark not done' : 'Mark done'}">${b.done ? '✓' : ''}</button>
      <div class="rmain"><b>${esc(b.name)}</b><span class="muted">${esc(prioLabel[b.priority] || '')}${b.who && b.who !== 'joint' ? ` · ${esc(personName(b.who))}` : ''}${b.year ? ` · ${esc(b.year)}` : ''}</span></div>
      <div class="rside"><b>${b.cost ? money(b.cost) : ''}</b></div></li>`).join('')}</ul>
      <p class="muted small right">Still to do: ${money(bucket.filter((b) => !b.done).reduce((s, b) => s + (Number(b.cost) || 0), 0))} · items with a year are paid from savings in the projection (★ on the chart).</p>`
      : empty('What would you love to do? Add trips, experiences and big purchases, with a rough cost and year.')}
  </section>
  </div>
  <details class="card how"><summary><h2>How this is worked out</h2></summary>
    <ul class="small">
      <li>Each pension grows at the growth rate minus its fees. Contributions are added monthly until that person retires; ones based on % of salary rise ${a.salaryGrowth}% a year with salary.</li>
      <li>Savings marked “count towards retirement” grow at their own rate and keep their monthly saving until you have both retired.</li>
      <li>Once you have both retired, the household spends the amount above (rising with inflation; with “More in the active years”, 85% from when the older of you is 75 and 70% from 85; with “Gradually less”, a little less each year after inflation from the age you choose, never below half), plus any care costs you set for the last years of the plan. State pensions (from Settings → People) and final-salary pensions pay first; the rest comes from pension pots (once that person is ${a.accessAge}+) and savings, in the order you choose.</li>
      <li>Working after retiring: paid work after leaving your main job (a year before tax, in today’s money, rising with inflation) from the age you retire until the age you set, counted once you’ve both retired. It’s taxed as earnings, with National Insurance (8%, 2% above £50,270) until State Pension age, and pays towards spending before pensions and savings; any left over goes into savings. It stops in a Simulation once you move abroad.</li>
      <li>Bucket-list items with a year are paid that year the same way.</li>
      <li>Tax: the spending amount is what you have to spend after tax. Each year once you have both retired, each person’s income tax is worked out on their State Pension, final-salary pensions, the taxable part of pension withdrawals (normally 75%), their share of rental profit (property rates from April 2027), company dividends and the returns on savings outside ISAs and Premium Bonds (after the £1,000 / £500 personal savings allowance). Enough extra is drawn to pay it. Pension withdrawals are shared between you so your taxable incomes stay as level as your pots allow, using both personal allowances and basic-rate bands. Thresholds stay frozen until April ${RULES.thresholdsFrozenUntil}, then are assumed to rise with inflation. Before you retire, tax on savings returns is taken from savings; salaries are taxed before they reach the plan.</li>
      <li>Tax-free cash: the % you choose of each person’s pensions is taken at the age you choose (by default when they retire, or at ${a.accessAge || 57} if later; never before 55, or 57 from April 2028, even if you’re still working), capped at ${money(RULES.lumpSumAllowance)}. It goes into savings, pays off whole debts (highest interest rate first, the rest into savings), or is spent. Later pension withdrawals then carry only what’s left of the 25% tax-free part.</li>
      <li>Mortgages and loans: payments still running once you have both retired are paid on top of your spending (repayment mortgages until the end of the term; interest-only mortgages pay just the interest). An interest-only mortgage you plan to repay from savings is paid off in one go in its end year, from savings and pensions.</li>
      <li>With “Count the rental properties in this plan” ticked, the business’s cash flow after mortgage payments and costs (and corporation tax for a company) is counted every year once you have both retired. Rents rise by the “Rent increases” rate (${state.whatIf?.rentGrowth ?? a.rentGrowth ?? a.inflation}% a year), running costs with inflation, and mortgage payments stay the same until a repayment mortgage is paid off (interest-only ones carry on); the personal tax on it is worked out with your other income each year. Business accounts count only if you tick “Count towards retirement”. Money the company owes you on a director’s loan account comes out first and tax-free (it’s your own money coming back): only company money taken above the loan is taxed, as dividends.</li>
      <li>The adviser uses UK rules for the ${RULES.taxYear} tax year and changes already announced (checked ${dateFmt(RULES.checked)}). Income tax uses the rates for England, Wales and Northern Ireland.</li>
      <li>Pots and savings are shown before any tax due when they’re eventually drawn. This is an estimate to help you plan, not financial advice.</li>
    </ul></details>
  </div>
  </div>`;
}

function whatIfAssumptions(w = state.whatIf) {
  const on = w.includeBusiness && ofKind('property').length;
  const biz = on ? Math.max(0, businessIncome(people(), state.records, { retired: true }).net) : 0;
  return { ...assumptions(), retireAges: w.retireAges, extraPct: w.extraPct, growthOverride: w.growthOverride, targetIncome: w.targetIncome, spendPattern: w.spendPattern, drawOrder: w.drawOrder, drawPlan: w.drawPlan, businessIncome: biz, business: on ? businessFlows(people(), state.records) : null, lumpPct: w.lumpPct, lumpAge: w.lumpAge, lumpUse: w.lumpUse, lumpSumCap: RULES.lumpSumAllowance, rentGrowth: w.rentGrowth, propertyGrowth: w.propertyGrowth, companyMode: w.companyMode, companyDraw: w.companyMode === 'fixed' ? w.companyDraw ?? 0 : null, homeSale: w.homeSale, spendDecline: w.spendDecline, spendDeclineFrom: w.spendDeclineFrom, careCost: w.careCost, careYears: w.careYears, workIncome: w.workIncome, workUntil: w.workUntil };
}

// The top of the "Take from the company" slider: what "all" takes in the first year
// you've both retired (that year's rental income plus a share of what built up),
// in today's money, rounded up to £500.
function companyMax() {
  const flows = businessFlows(people(), state.records);
  const proj = project(people(), state.records, { ...whatIfAssumptions(), business: flows, companyMode: 'all' });
  const y = proj.years.find((x) => x.income);
  const first = y ? (y.income.loan + y.income.dividends) / y.deflate : 0;
  return Math.ceil(Math.max(first, flows.companyCash, 1) / 500) * 500;
}

// ----- the adviser -----

const LEVELS = { act: ['Do now', '⚠'], consider: ['Worth considering', '💡'], good: ['On track', '✓'], info: ['Good to know', 'ℹ'] };

function renderAdviser() { holdPlace(drawAdviser); }
function drawAdviser() {
  const host = $('#adviser');
  if (!host) return;
  const res = advise({ people: people(), records: state.records, assumptions: whatIfAssumptions(), money });
  const { dwz, estate } = res;
  const groups = Object.keys(LEVELS).map((lvl) => [lvl, res.items.filter((i) => i.level === lvl)]).filter(([, list]) => list.length);
  const ihtTile = estate.now.tax > 0
    ? tile('Inheritance tax if you both died today', money(estate.now.tax), estate.now.fromPensions > 0 ? `${money(estate.now.fromPensions)} of it from pensions (rules from Apr 2027)` : `estate ${moneyShort(estate.now.total)} · allowances ${moneyShort(estate.now.threshold)}`, 'neg')
    : tile('Inheritance tax today', money(0), `estate ${moneyShort(estate.now.total)} within ${moneyShort(estate.now.threshold)} allowances`, 'pos');
  const acts = res.items.filter((i) => i.level === 'act').length;
  const badge = $('[data-count="adviser"]');
  if (badge) badge.textContent = acts ? String(acts) : '';
  host.innerHTML = `<section class="card adviser">
    <h2>Your adviser</h2>
    <p class="muted small">Recommendations from your figures and the current UK rules (${RULES.taxYear}, checked ${dateFmt(RULES.checked)}), guided by <i>Die with Zero</i>: enjoy your money while you can, give when it helps most, and leave as little as possible to tax. They follow the sliders above.</p>
    <div class="tiles">
      ${tile('Most you could spend a year', `${money(dwz.max)}<small>/yr</small>`, `without running out before 95 · you plan ${moneyShort(dwz.target)}`, dwz.max < dwz.target ? 'neg' : '')}
      ${tile('Left over at the end', money(dwz.leftAtEnd), `savings & pensions in ${estate.endYear}, today’s money (plus your home and business)`)}
      ${dwz.earliest ? tile('Earliest you could both retire', dwz.earliest.years === 0 ? 'As planned' : `${Math.abs(dwz.earliest.years)} yr${Math.abs(dwz.earliest.years) > 1 ? 's' : ''} ${dwz.earliest.years < 0 ? 'earlier' : 'later'}`, people().map((p) => `${esc(p.name)} ${dwz.earliest.ages[p.id]}`).join(' · ')) : ''}
      ${ihtTile}
    </div>
    ${dwz.max > dwz.target + 1000 || dwz.max < dwz.target ? `<div class="actions"><button class="btn small" data-use-max>Try spending ${money(dwz.max)} a year</button>${dwz.earliest && dwz.earliest.years !== 0 ? `<button class="btn small" data-use-earliest>Try retiring at ${people().map((p) => dwz.earliest.ages[p.id]).join(' & ')}</button>` : ''}</div>` : ''}
    ${groups.map(([lvl, list]) => `<h3 class="adv-h ${lvl}">${LEVELS[lvl][1]} ${LEVELS[lvl][0]} <small>(${list.length})</small></h3>
      <div class="adv-list">${list.map((i) => `<details class="adv ${lvl}" ${lvl === 'act' ? 'open' : ''}><summary><b>${esc(i.title)}</b><span class="adv-area">${esc(i.area)}</span></summary><p>${esc(i.text)}</p></details>`).join('')}</div>`).join('')}
    <details class="rules"><summary>The rules this uses</summary>
      <ul class="small">
        <li>Personal allowance £12,570, lost £1 for every £2 over £100,000 (the “60% trap”). Higher rate from £50,270, additional rate from £125,140. Frozen to April 2031.</li>
        <li>Pension annual allowance £60,000 (or 100% of earnings), tapered to as little as £10,000 for incomes over £260,000; unused allowance carried forward 3 years. £10,000 once you take taxable pension income.</li>
        <li>Tax-free cash: 25%, capped at £268,275 for each person. Private pensions can be accessed from 57 from April 2028.</li>
        <li>Unused pensions count for inheritance tax from 6 April 2027 (except when left to a spouse or civil partner). Inheritance tax allowances £325,000 each plus £175,000 each for a home left to children, tapered above £2m; 40% above. Frozen to April 2031.</li>
        <li>Rental profit taxed at 22% / 42% / 47% from April 2027, with mortgage interest relieved as a 22% credit.</li>
        <li>Salary-sacrifice pension contributions above £2,000 a year pay National Insurance from April 2029.</li>
        <li>Autumn Budget 2026: from April 2027 to April 2030, pensioners whose income is no more than the full new State Pension (${money(RULES.statePensionFull)}) pay no income tax on it.</li>
      </ul>
      <p class="small">${RULES.sources.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)}</a>`).join(' · ')}</p>
      <p class="muted small">This is guidance to help you plan and to take to a regulated adviser, not personal financial advice. Pension Wise gives free, impartial guidance from age 50.</p>
    </details>
  </section>`;
  $('[data-use-max]', host)?.addEventListener('click', () => { state.whatIf.targetIncome = Math.min(150000, Math.max(10000, Math.floor(dwz.max / 1000) * 1000)); route(); toast('Spending updated: see how the chart changes'); });
  $('[data-use-earliest]', host)?.addEventListener('click', () => { state.whatIf.retireAges = { ...state.whatIf.retireAges, ...dwz.earliest.ages }; route(); toast('Retirement ages updated'); });
}
let adviserTimer = null;
// Redraw the chart at the new size when the window changes.
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (route.last === 'retire' && $('#chart')) renderRetireResults(); }, 200);
});

function scheduleAdviser() { clearTimeout(adviserTimer); adviserTimer = setTimeout(renderAdviser, 250); }

document.addEventListener('click', (e) => {
  const more = document.querySelector('.plan-more[open]');
  if (more && !more.contains(e.target)) { more.open = false; state.planMoreOpen = false; }
});
// Remember it open across redraws (sync updates redraw the page).
document.addEventListener('toggle', (e) => { if (e.target.classList?.contains('plan-more')) state.planMoreOpen = e.target.open; }, true);
function renderRetireResults() { holdPlace(drawRetireResults); }
// Same settings, whatever order the keys were added in.
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, stable(v[k])])) : v);
// Show whether what's on screen differs from the plan as saved.
function markPlanState() {
  const el = $('[data-plan-state]');
  if (!el || !state.whatIf) return;
  const a = assumptions();
  const saved = state.activePlan ? planOf(state.activePlan) : fillPlan(planFrom(a, people()), a, people());
  const key = (w) => JSON.stringify(stable({ ...w, survivor: undefined }));
  const dirty = key(state.whatIf) !== key(saved);
  el.textContent = dirty ? 'Unsaved changes' : 'Saved';
  $('#plan-panel')?.classList.toggle('dirty', dirty);
}
function drawRetireResults() {
  const host = $('#retire-results');
  if (!host) return;
  const w = state.whatIf;
  const a = whatIfAssumptions();
  const proj = project(people(), state.records, a);
  const s = proj.summary;
  const real = state.realMoney;
  const val = (y, v) => (real ? v / y.deflate : v);
  const ppl = proj.people;
  const pts = proj.years.map((y) => ({ x: y.year, label: `${y.year} · ${ppl.map((p) => `${esc(p.name)} ${Math.floor(y.ages[p.id])}`).join(', ')}` }));
  const series = [
    ...ppl.map((p, i) => ({ key: p.id, label: `${esc(p.name)}’s pensions`, cls: `s${i + 1}`, values: proj.years.map((y) => val(y, y.byPerson[p.id])) })),
    { key: 'savings', label: 'Savings', cls: 's3', values: proj.years.map((y) => val(y, y.savings)) },
  ];
  // Rental profit left in the company: its own colour, so it's clear the money hasn't gone.
  const coVals = proj.years.map((y) => val(y, y.companyKept || 0));
  if (coVals.some((v) => v > 1)) series.push({ key: 'company', label: 'Cash kept in the company', cls: 's4', values: coVals });
  const markers = [];
  ppl.forEach((p, i) => {
    const yr = new Date().getFullYear() + Math.ceil(p.retireAge - p.age0);
    markers.push({ x: yr, label: `${p.name} retires at ${p.retireAge}`, kind: 'retire', row: i });
  });
  if (s.ranOut) markers.push({ x: s.ranOut, label: `Short of money from ${s.ranOut}`, kind: 'out', row: 2 });
  if (s.homeSale) markers.push({ x: s.homeSale.year, label: s.homeSale.mode === 'rent' ? 'Home sold' : 'Home sold, moved', kind: 'retire', row: 3 });
  for (const b of ofKind('bucket').filter((x) => !x.done && x.year)) markers.push({ x: Number(b.year), label: `${b.name} (${money(b.cost)})`, kind: 'bucket' });

  const useLabel = { savings: 'into savings', debts: 'pays off debts', spend: 'spent' }[w.lumpUse] || '';
  const potTiles = ppl.map((p) => {
    const r = s.atRetire[p.id];
    if (!r) return '';
    const l = s.lumps[p.id];
    const lAge = l ? Math.floor(proj.years.find((y) => y.year === l.year)?.ages[p.id] ?? 0) : 0;
    const cash = l ? ` · ${money(real ? l.real : l.amount)} tax-free cash at ${lAge} ${useLabel}` : '';
    return `${esc(p.name)}’s pensions ${moneyShort(real ? r.real : r.pot)} at ${w.retireAges?.[p.id] ?? p.retireAge}${cash}`;
  }).filter(Boolean).join(' · ');
  const sumHost = $('#retire-summary');
  if (sumHost) sumHost.innerHTML = `<div class="tiles summary-tiles">
      ${tile('Will it last?', s.ranOut ? `Short from ${s.ranOut}` : `To age ${a.endAge || 95} ✓`, s.ranOut ? shortText(s.shortfall, w.targetIncome, ppl) : `spending ${money(w.targetIncome)} a year in today’s money${real && s.retiredTax ? '' : s.retiredTax ? ` (${money(s.retiredTax.net)} in ${s.retiredTax.year})` : ''}`, s.ranOut ? 'neg' : 'pos')}
      ${s.retiredTax ? (() => {
        const fy = proj.years.find((y) => y.year === s.retiredTax.year);
        const m = (x) => money(real ? x / fy.deflate : x);
        const out = fy.spend + (fy.bucketCost || 0) + (fy.debtCost || 0);
        return tile(`Your first year both retired (${fy.year})`, `${m(out)}<small>/yr to spend</small>`, `${fy.tax > 0.5 ? `after ${m(fy.tax)} income tax (${pctFmt(s.retiredTax.effective)} of your income)` : 'no income tax that year'}${fy.surplus > 0.5 ? ` · ${m(fy.surplus)} more comes in and goes into savings` : ''}`);
      })() : tile('Estimated income', `${money(s.incomeReal)}<small>/yr</small>`, `4% of pots + state & DB pensions${a.businessIncome ? ' + rental income' : ''}, today’s money`)}
      ${tile('Pots & savings when you’ve both retired', money(real ? s.totalAtRetireReal : s.totalAtRetire), `${s.retireYear}, ${modeText()}${potTiles ? `<br>${potTiles}` : ''}`)}
    </div>`;
  host.innerHTML = `${compareCard()}
    ${incomeCard(proj, a)}
    ${survivorCard()}
    <section class="card">
      <h2>Pots over time ${modeChip()}</h2>
      <div class="legend">${series.map((x) => `<span><i class="sw ${x.cls}"></i>${x.label}</span>`).join('')}<span><i class="sw star">★</i>Bucket list</span></div>
      <div class="chart-wrap" id="chart"></div>
      <details><summary>Table</summary><div class="tscroll"><table class="tbl"><thead><tr><th>Year</th>${ppl.map((p) => `<th>${esc(p.name)} age</th>`).join('')}${series.map((x) => `<th>${x.label}</th>`).join('')}<th>Total</th><th>Taken out</th><th>Tax</th></tr></thead><tbody>
      ${proj.years.map((y, i) => `<tr><td>${y.year}</td>${ppl.map((p) => `<td>${Math.floor(y.ages[p.id])}</td>`).join('')}${series.map((x) => `<td>${money(x.values[i])}</td>`).join('')}<td>${money(series.reduce((t, x) => t + x.values[i], 0))}</td><td>${y.drawn ? money(val(y, y.drawn)) : ''}</td><td>${y.tax ? money(val(y, y.tax)) : ''}</td></tr>`).join('')}
      </tbody></table></div></details>
    </section>`;
  if (!host.closest('[hidden]')) stackedArea($('#chart'), { points: pts, series, markers, fmt: (v) => money(v), fmtShort: moneyShort, ageRows: ppl.map((p, i) => ({ label: p.name, cls: `s${i + 1}`, values: proj.years.map((y) => Math.floor(y.ages[p.id])) })) });
  if (!host.closest('[hidden]')) drawIncomeChart(proj, val);
  host.querySelectorAll('input[name=income-view]').forEach((r) => r.addEventListener('change', () => { state.incomeView = r.value; renderRetireResults(); }));
  const split = $('[data-spend-split]');
  markPlanState();
  if (split) {
    split.innerHTML = spendSplit(proj, real);
    $('[data-use-now]', split)?.addEventListener('click', (e) => { state.whatIf.targetIncome = Math.min(300000, Math.max(10000, Number(e.currentTarget.dataset.useNow))); holdPlace(route); toast('Spending set to what you live on now'); });
  }
  const hsNote = $('#home-sale-note');
  if (hsNote) {
    const h = s.homeSale;
    hsNote.innerHTML = h ? `${h.released >= 0 ? `Releases <b>${money(real ? h.released / h.deflate : h.released)}</b> into savings in ${h.year}` : `<span class="neg">Costs ${money(real ? -h.released / h.deflate : -h.released)} more than the sale brings in (${h.year})</span>`}${real ? '' : ` (${money(h.released / h.deflate)} in today’s money)`}. <a href="#/retire/assets">See how</a>` : '';
  }
  renderAssets(proj, a, { pts, markers: markers.filter((m) => m.kind === 'retire'), val });
  renderTaxCard(proj, a);
  scheduleAdviser();
}

// Where your income comes from each year once you've both retired.
// Where retirement income comes from: [key, legend label, colour class, words for summaries].
const INCOME_SOURCES = [
  ['work', 'Work after retiring', 'inc-work', 'work'],
  ['state', 'State Pensions', 'inc-state', 'State Pensions'],
  ['db', 'Final salary pensions', 'inc-db', 'final salary pensions'],
  ['pension', 'Pension withdrawals', 'inc-pension', 'pension withdrawals'],
  ['savings', 'Savings & ISAs', 'inc-savings', 'savings and ISAs'],
  ['rentals', 'Rent (owned personally)', 'inc-rentals', 'rent'],
  ['business', 'Rental business', 'inc-rentals', 'the rental business'],
  ['loan', 'Company: loan repaid (tax-free)', 'inc-loan', 'the director’s loan repaid (tax-free)'],
  ['dividends', 'Company: dividends', 'inc-dividends', 'company dividends'],
];
// Where it goes: each year's income before tax is spent, paid in tax or saved.
const INCOME_USES = [
  ['spent', 'Spent', 'inc-spent'],
  ['tax', 'Income tax', 'inc-tax'],
  ['saved', 'Into savings (not needed that year)', 'inc-saved'],
];
const incomeUses = (y) => {
  const planned = y.spend + (y.bucketCost || 0) + (y.debtCost || 0);
  return { spent: Math.max(0, planned - (y.shortfall || 0)), tax: y.tax || 0, saved: Math.max(0, y.surplus || 0) };
};
// Under the spending slider: how the first year both retired splits, or a warning
// when the payments are more than the spending set.
function spendSplit(proj, real) {
  const y = proj.years.find((x) => x.budget > 0);
  if (!y) return '';
  return spendSplitText(proj, y, real) + nowLine(y);
}
// What you spend now (Personal tab), and what that would be in the first year both
// retired: what you live on now plus the payments still running then.
function nowLine(y) {
  const n = spendingNow(state.records, state.meta.assumptions || {});
  if (!n) return ' <span class="muted small">Add what you spend now on the <a href="#/personal">Personal</a> tab to compare.</span>';
  const o = outParts(y);
  const then = (o.debts + o.rent + o.insurance) / y.deflate;
  const use = Math.round((n.living + then) / 1000) * 1000;
  const cur = Number(state.whatIf?.targetIncome) || 0;
  return `<span class="now-line">Now you spend about <b>${money(n.total)}</b> a year, <b>${money(n.living)}</b> of it for living. Living the same way in ${y.year}${then > 0.5 ? `, with ${money(then)} of payments still running,` : ' (no payments left)'} is about <b>${money(use)}</b>${Math.abs(use - cur) >= 1000 ? ` <button type="button" class="btn small" data-use-now="${use}">Use ${money(use)}</button>` : ' ✓'}</span>`;
}
function spendSplitText(proj, y, real) {
  const m = (x) => money(real ? x / y.deflate : x);
  const o = outParts(y);
  const kinds = OUT_PARTS.filter(([k]) => ['debts', 'rent', 'insurance'].includes(k) && o[k] > 0.5);
  if (!kinds.length) return `<span class="muted">In ${y.year} there’s no mortgage, loan, life insurance or rent to pay, so all of it is for living.</span>`;
  const paid = kinds.map(([k, l]) => `${m(o[k])} ${l}`).join(' + ');
  const ob = proj.summary.overBudget;
  if (y.overBudget > 0.5) return `<span class="warn-text">⚠ <b>Too low:</b> in ${y.year}, ${paid} alone come to <b>${m(y.committed)}</b>, more than the ${m(y.budget)} you’ve set, so nothing is left for living. The plan still pays them, so you’d actually spend ${m(y.committed)}. Set it to at least <b>${money(ob?.needed || 0)}</b>, plus what you need to live on.</span>`;
  return `In ${y.year}: ${paid} come out of it, leaving <b>${m(o.living)}</b> for living.${ob ? ` <span class="warn-text">⚠ In ${ob.year} the payments are more than your spending: set at least ${money(ob.needed)}.</span>` : ''}`;
}

// What goes out each year, in parts: the dashed line on the income chart is all of it,
// not only the spending slider.
const OUT_PARTS = [
  ['living', 'living', 'living costs'],
  ['care', 'care', 'care costs'],
  ['debts', 'mortgage & loan payments', 'mortgage and loan payments'],
  ['rent', 'rent', 'rent'],
  ['insurance', 'life insurance', 'life insurance premiums'],
  ['bucket', 'bucket list', 'bucket-list items'],
];
const outParts = (y) => {
  const rent = y.rentCost || 0, insurance = y.insuranceCost || 0, care = y.careCost || 0;
  return { living: Math.max(0, y.spend - care), care, debts: Math.max(0, (y.debtCost || 0) - rent - insurance), rent, insurance, bucket: y.bucketCost || 0 };
};
const hasExtras = (yrs) => yrs.some((y) => { const o = outParts(y); return OUT_PARTS.slice(1).some(([k]) => o[k] > 0.5); });
const outText = (y, v) => { const o = outParts(y); return OUT_PARTS.filter(([k]) => o[k] > 0.5).map(([k, l]) => `${money(v(y, o[k]))} ${l}`).join(' + '); };
const listWords = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// Retirement split into a few phases by where the money mainly comes from.
function incomePhases(yrs, used) {
  const main = (amounts) => {
    const tot = used.reduce((t, [k]) => t + (amounts[k] || 0), 0) || 1;
    const top = used.filter(([k]) => (amounts[k] || 0) / tot >= 0.2).sort((x, y) => amounts[y[0]] - amounts[x[0]]).slice(0, 2);
    return (top.length ? top : [used.slice().sort((x, y) => (amounts[y[0]] || 0) - (amounts[x[0]] || 0))[0]]).map((x) => x[0]);
  };
  let phases = [];
  for (const y of yrs) {
    const key = main(y.income).sort().join('+');
    const last = phases[phases.length - 1];
    if (last && last.key === key) last.years.push(y);
    else phases.push({ key, years: [y] });
  }
  // Fold one-year blips into the phase before, and keep at most 5 phases.
  const merge = (i, j) => { phases[j].years = i < j ? [...phases[i].years, ...phases[j].years] : [...phases[j].years, ...phases[i].years]; phases.splice(i, 1); };
  for (let i = phases.length - 1; i > 0; i -= 1) if (phases[i].years.length === 1 && i < phases.length - 1) merge(i, i - 1);
  while (phases.length > 5) {
    let k = 1;
    for (let i = 1; i < phases.length; i += 1) if (phases[i].years.length < phases[k].years.length) k = i;
    merge(k, k - 1);
  }
  return phases.map((ph) => {
    const sum = {};
    for (const y of ph.years) for (const [k] of used) sum[k] = (sum[k] || 0) + y.income[k];
    return { first: ph.years[0], last: ph.years[ph.years.length - 1], sources: main(sum) };
  });
}

function incomeCard(proj, a) {
  const yrs = proj.years.filter((y) => y.income);
  if (!yrs.length) return '';
  const ppl = proj.people;
  const real = state.realMoney;
  const v = (y, x) => (real ? x / y.deflate : x);
  const used = INCOME_SOURCES.filter(([k]) => yrs.some((y) => y.income[k] > 0.5));
  const s = proj.summary;
  const view = state.incomeView === 'uses' ? 'uses' : 'sources';
  const kept = s.companyKeptAtEnd > 0.5 ? (real ? s.companyKeptAtEnd / proj.years[proj.years.length - 1].deflate : s.companyKeptAtEnd) : 0;
  const words = Object.fromEntries(INCOME_SOURCES.map(([k, , , w]) => [k, w]));
  const agesText = (f, l) => ppl.map((p) => `${esc(p.name)} ${Math.floor(f.ages[p.id])}${l !== f ? `–${Math.floor(l.ages[p.id])}` : ''}`).join(', ');
  // The story in a few lines.
  const phases = incomePhases(yrs, used);
  const story = phases.map((ph) => `<li><b>${ph.first.year}${ph.last !== ph.first ? `–${ph.last.year}` : ''}</b> <span class="muted">(${agesText(ph.first, ph.last)})</span>: mostly ${esc(listWords(ph.sources.map((k) => words[k])))}.</li>`);
  const peak = yrs.reduce((m, y) => ((y.tax || 0) / y.deflate > (m.tax || 0) / m.deflate ? y : m), yrs[0]);
  const gross = (y) => used.reduce((t, [k]) => t + y.income[k], 0);
  if ((peak.tax || 0) > 0.5) story.push(`<li>Income tax is highest in <b>${peak.year}</b>: ${money(v(peak, peak.tax))}, ${Math.round((peak.tax / Math.max(1, gross(peak))) * 100)}% of that year’s income. Over the whole retirement you pay ${money(s.lifetimeTax)} (today’s money).</li>`);
  const extra = yrs.filter((y) => incomeUses(y).saved > Math.max(1000, 0.1 * incomeUses(y).spent));
  if (extra.length) {
    const tot = extra.reduce((t, y) => t + incomeUses(y).saved / y.deflate, 0);
    const why = a.companyMode === 'all' && used.some(([k]) => k === 'dividends')
      ? ' Most of it is because the company is set to pay out <b>All</b> its profit: choose <b>As needed</b> under “Money from the company” in your plan to take only what you spend and pay less tax.'
      : ' That money is taxed when it comes in, then saved.';
    story.push(`<li>In ${extra.length} year${extra.length === 1 ? '' : 's'} (${extra[0].year}${extra.length > 1 ? `–${extra[extra.length - 1].year}` : ''}) more comes in than you spend: ${money(tot)} in all (today’s money) goes into savings.${why}</li>`);
  }
  // The dashed line is more than the spending slider when there are debts, premiums, rent or the bucket list.
  const extras = hasExtras(yrs);
  if (extras) {
    const y0 = yrs.find((y) => { const o = outParts(y); return OUT_PARTS.slice(1).some(([k]) => o[k] > 0.5); });
    const o = outParts(y0);
    const kinds = OUT_PARTS.slice(1).filter(([k]) => yrs.some((y) => outParts(y)[k] > 0.5)).map(([, , w]) => w);
    const fixed = OUT_PARTS.slice(1).some(([k]) => (k === 'debts' || k === 'insurance') && o[k] > 0.5);
    const ob = s.overBudget;
    const total = o.living + o.care + o.debts + o.rent + o.insurance + o.bucket;
    story.unshift(`<li class="out-note">The dashed line is <b>everything going out</b>. ${(() => {
      const onTop = kinds.filter((k) => ['bucket-list items', 'care costs'].includes(k));
      const covered = kinds.filter((k) => !onTop.includes(k));
      const top = onTop.length ? ` ${esc(listWords(onTop)).replace(/^./, (c) => c.toUpperCase())} ${onTop.length > 1 ? 'are' : 'is'} on top.` : '';
      return covered.length ? `Your ${money(a.targetIncome)} a year covers ${esc(listWords(covered))}, and what’s left is for living.${top}` : `Your ${money(a.targetIncome)} a year is for living.${top}`;
    })()} In ${y0.year}: ${outText(y0, v)} = <b>${money(v(y0, total))}</b>.${fixed && !ob ? ' As the mortgage, loans or insurance end, more is left for living.' : ''}</li>`);
    if (ob) story.unshift(`<li class="warn-text">⚠ <b>Your spending is too low for your payments.</b> In ${ob.year} your mortgage, loans, insurance and rent come to ${money(ob.committedReal)} (today’s money), more than the ${money(ob.budgetReal)} set${ob.years > 1 ? `, and they are in ${ob.years} years in all` : ''}. They’re still paid, so the line shows what you’d really spend, with nothing left for living. Set spending to at least ${money(ob.needed)}, plus what you need to live on.</li>`);
  }
  if (s.ranOut) story.push(`<li class="warn-text">${shortText(s.shortfall, a.targetIncome, ppl)}</li>`);
  const lineLabel = extras ? 'Everything going out' : 'Spending';
  const legend = view === 'uses'
    ? `${INCOME_USES.filter(([k]) => yrs.some((y) => incomeUses(y)[k] > 0.5)).map(([, l, c]) => `<span><i class="sw ${c}"></i>${l}</span>`).join('')}${s.ranOut ? '<span><i class="sw inc-short"></i>Not enough (short by)</span>' : ''}`
    : `${used.map(([, l, c]) => `<span><i class="sw ${c}"></i>${l}</span>`).join('')}${s.ranOut ? '<span><i class="sw inc-short"></i>Not enough (short by)</span>' : ''}<span><i class="sw inc-line"></i>${lineLabel}</span>`;
  return `<section class="card income-card">
    <h2>Your income in retirement ${modeChip()}</h2>
    <div class="seg small-seg income-view" role="radiogroup" aria-label="Show">
      <label><input type="radio" name="income-view" value="sources" ${view === 'sources' ? 'checked' : ''}><span>Where it comes from</span></label>
      <label><input type="radio" name="income-view" value="uses" ${view === 'uses' ? 'checked' : ''}><span>Where it goes</span></label>
    </div>
    <p class="muted small">${view === 'uses'
      ? 'Each year’s income before tax: what you spend, the income tax, and anything not needed that year (into savings).'
      : `Each year’s income before tax, by source. Bars above the dashed line (${extras ? 'everything going out' : 'your spending'}) are the tax and anything not needed that year.`} Tap or hover over a year for details.</p>
    <div class="legend">${legend}</div>
    <div class="chart-wrap" id="income-chart"></div>
    <p class="small income-year" id="income-year">${incomeYearText(yrs[0], used, v, ppl)}</p>
    <h3 class="story-h">In short</h3>
    <ul class="income-story">${story.join('')}</ul>
    ${kept ? `<p class="muted small">${money(kept)} is still in the company at the end of the plan (purple on the chart below). It counts towards inheritance tax.</p>` : ''}
    <details><summary>Year by year</summary><div class="tscroll"><table class="tbl"><thead><tr><th>Year</th>${ppl.map((p) => `<th>${esc(p.name)} age</th>`).join('')}${used.map(([, l]) => `<th>${l}</th>`).join('')}<th>Before tax</th><th>Tax</th><th>After tax</th>${extras ? '<th>Living</th><th>Payments</th><th>Going out</th>' : '<th>Spending</th>'}<th>Saved</th>${s.ranOut ? '<th>Short by</th>' : ''}</tr></thead><tbody>
      ${yrs.map((y) => {
        const tot = gross(y);
        return `<tr><td>${y.year}</td>${ppl.map((p) => `<td>${Math.floor(y.ages[p.id])}</td>`).join('')}${used.map(([k]) => `<td>${y.income[k] > 0.5 ? money(v(y, y.income[k])) : ''}</td>`).join('')}<td>${money(v(y, tot))}</td><td>${y.tax ? money(v(y, y.tax)) : ''}</td><td>${money(v(y, tot - (y.tax || 0)))}</td>${extras ? (() => { const o = outParts(y); return `<td>${money(v(y, o.living + o.care))}</td><td>${o.debts + o.rent + o.insurance + o.bucket > 0.5 ? money(v(y, o.debts + o.rent + o.insurance + o.bucket)) : ''}</td>`; })() : ''}<td>${money(v(y, y.spend + (y.bucketCost || 0) + (y.debtCost || 0)))}</td><td>${y.surplus > 0.5 ? money(v(y, y.surplus)) : ''}</td>${s.ranOut ? `<td class="neg">${y.shortfall > 0.5 ? money(v(y, y.shortfall)) : ''}</td>` : ''}</tr>`;
      }).join('')}
    </tbody></table></div></details>
  </section>`;
}
// One year in words, under the chart.
function incomeYearText(y, used, v, ppl) {
  const u = incomeUses(y);
  const tot = used.reduce((t, [k]) => t + y.income[k], 0);
  const from = used.filter(([k]) => y.income[k] > 0.5).sort((x, z) => y.income[z[0]] - y.income[x[0]]).map(([k, l, c]) => `<span class="nowrap"><i class="sw ${c}"></i>${l} ${money(v(y, y.income[k]))}</span>`).join(' · ');
  return `<b>${y.year}</b> <span class="muted">(${ppl.map((p) => `${esc(p.name)} ${Math.floor(y.ages[p.id])}`).join(', ')})</span>: ${money(v(y, tot))}${state.realMoney ? '' : ` <span class="muted">(${money(tot / y.deflate)} in today’s money)</span>`} comes in before tax: <b>${money(v(y, u.spent))}</b> spent${(() => { const o = outParts(y); return OUT_PARTS.slice(1).some(([k]) => o[k] > 0.5) ? ` <span class="muted">(${outText(y, v)})</span>` : ''; })()}, <b>${money(v(y, u.tax))}</b> income tax${u.saved > 0.5 ? `, <b>${money(v(y, u.saved))}</b> into savings` : ''}${y.shortfall > 0.5 ? `, <span class="warn-text">short by ${money(v(y, y.shortfall))}</span>` : ''}.<br><span class="muted">From:</span> ${from}`;
}
function drawIncomeChart(proj, val) {
  const host = $('#income-chart');
  if (!host) return;
  const yrs = proj.years.filter((y) => y.income);
  const ppl = proj.people;
  const used = INCOME_SOURCES.filter(([k]) => yrs.some((y) => y.income[k] > 0.5));
  const markers = [];
  ppl.forEach((p, i) => {
    const y = yrs.find((x) => x.ages[p.id] >= p.spa);
    if (y && y !== yrs[0]) markers.push({ x: y.year, label: `${p.name}’s State Pension`, kind: 'retire', row: i });
  });
  const s = proj.summary;
  const care = yrs.find((y) => y.careCost > 0.5);
  if (care) markers.push({ x: care.year, label: 'Care costs start', kind: 'retire', row: ppl.length + 1 });
  if (s.dla?.clearedYear && yrs.some((y) => y.year === s.dla.clearedYear + 1)) markers.push({ x: s.dla.clearedYear + 1, label: 'Director’s loan repaid', kind: 'retire', row: ppl.length });
  const uses = state.incomeView === 'uses';
  const v = (y, x) => val(y, x);
  const yearEl = $('#income-year');
  stackedBars(host, {
    points: yrs.map((y) => ({ x: y.year, label: `${y.year} · ${ppl.map((p) => `${esc(p.name)} ${Math.floor(y.ages[p.id])}`).join(', ')}` })),
    series: uses
      ? INCOME_USES.map(([k, l, c]) => ({ label: l, cls: c, values: yrs.map((y) => val(y, incomeUses(y)[k])) })).filter((x) => x.values.some((n) => n > 0.5))
      : used.map(([k, l, c]) => ({ label: l, cls: c, values: yrs.map((y) => val(y, y.income[k])) })),
    gap: s.ranOut ? { label: 'Short by', cls: 'inc-short', values: yrs.map((y) => val(y, y.shortfall || 0)) } : null,
    line: uses ? null : { label: hasExtras(yrs) ? 'Going out' : 'Spending', cls: 'inc-line', values: yrs.map((y) => val(y, y.spend + (y.bucketCost || 0) + (y.debtCost || 0))) },
    markers, fmt: (x) => money(x), fmtShort: moneyShort, title: uses ? 'Where retirement income goes each year' : 'Income in retirement by source',
    totalLabel: 'Comes in before tax',
    onPick: yearEl ? (i) => { yearEl.innerHTML = incomeYearText(yrs[i], used, v, ppl); } : null,
    ageRows: ppl.map((p, i) => ({ label: p.name, cls: `s${i + 1}`, values: yrs.map((y) => Math.floor(y.ages[p.id])) })),
  });
}

// Everything you own, personal and business, now and as the plan goes on.
function renderAssets(proj, a, { pts, markers, val }) {
  const host = $('#assets-card');
  if (!host) return;
  const s = proj.summary;
  const A = s.assets;
  const real = state.realMoney;
  const ppl = proj.people;
  const pick = (o) => (real ? o.real : o);
  const cols = [['Now', A.now], ['When you’ve both retired', A.atRetire], ['End of the plan', A.atEnd]];
  const agesIn = (yr) => ppl.map((p) => `${esc(p.name)} ${Math.floor(proj.years.find((y) => y.year === yr)?.ages[p.id] ?? 0)}`).join(', ');
  const any = (k) => cols.some(([, o]) => Math.abs(o[k]) > 0.5);
  const line = (label, k, { minus = false, cls = '', note = '' } = {}) => (any(k) || cls ? `<tr class="${cls}"><td>${label}${note ? `<small class="muted note">${note}</small>` : ''}</td>${cols.map(([, o]) => `<td>${minus && pick(o)[k] > 0.5 ? '−' : ''}${money(pick(o)[k])}</td>`).join('')}</tr>` : '');
  const ageRows = ppl.map((p, i) => ({ label: p.name, cls: `s${i + 1}`, values: proj.years.map((y) => Math.floor(y.ages[p.id])) }));
  const series = [
    { key: 'pensions', label: 'Pensions', cls: 's1', values: proj.years.map((y) => val(y, y.assets.pensions)) },
    { key: 'savings', label: 'Savings & investments', cls: 's3', values: proj.years.map((y) => val(y, y.assets.savings + y.assets.otherSavings + y.assets.businessCash)) },
    { key: 'home', label: 'Home & cars, after mortgages and debts', cls: 's6', values: proj.years.map((y) => val(y, Math.max(0, y.assets.home + y.assets.vehicles - y.assets.debts))) },
    { key: 'property', label: 'Rental property equity', cls: 's4', values: proj.years.map((y) => val(y, Math.max(0, y.assets.propertyValue - y.assets.propertyDebt))) },
  ].filter((x) => x.values.some((v) => v > 0.5));
  const rows = proj.years.filter((y, i) => i === 0 || i === proj.years.length - 1 || (y.year - proj.years[0].year) % 5 === 0 || y.year === A.atRetire.year);
  host.innerHTML = `<div class="tiles">
      ${cols.map(([l, o]) => tile(l === 'Now' ? 'Net worth now' : `Net worth ${l === 'End of the plan' ? 'at the end of the plan' : 'when you’ve both retired'}`, money(pick(o).total), `${o.year} (${agesIn(o.year)}) · personal ${money(pick(o).personal)} · business ${money(pick(o).business)}`)).join('')}
    </div>
    ${valuesCard(proj, a)}
    <section class="card assets-card">
      <h2>Everything you own ${modeChip()}</h2>
      <p class="muted small">Personal and business, as the plan goes on (${modeText()}): pensions and savings as in the projection (after what you spend), your home and rental properties rising ${a.propertyGrowth ?? 3}% a year, cars losing value, mortgages and debts paid down.</p>
      <div class="legend">${series.map((x) => `<span><i class="sw ${x.cls}"></i>${x.label}</span>`).join('')}</div>
      <div class="chart-wrap" id="assets-chart"></div>
      <div class="assets-wrap"><table class="tbl assets-tbl"><thead><tr><th></th>${cols.map(([l, o]) => `<th>${l}<br><small class="muted">${o.year}</small></th>`).join('')}</tr></thead><tbody>
        <tr class="grp"><th colspan="4">Personal</th></tr>
        ${line('Pensions', 'pensions')}
        ${line('Savings counted in the plan', 'savings')}
        ${line('Other savings &amp; investments', 'otherSavings', { note: 'not counted towards retirement' })}
        ${line('Home', 'home')}
        ${line('Cars', 'vehicles')}
        ${line('Owed to you by the company', 'dla', { note: 'director’s loan, tax-free to take out' })}
        ${line('Mortgages &amp; debts', 'debts', { minus: true })}
        ${line('<b>Personal total</b>', 'personal', { cls: 'sum' })}
        <tr class="grp"><th colspan="4">Business</th></tr>
        ${line('Rental properties', 'propertyValue')}
        ${line('Buy-to-let mortgages', 'propertyDebt', { minus: true })}
        ${line('Business cash &amp; investments', 'businessCash', { note: 'not counted towards retirement' })}
        ${line('Director’s loans owed', 'dla', { minus: true })}
        ${line('<b>Business total</b>', 'business', { cls: 'sum' })}
        ${line('<b>Net worth</b>', 'total', { cls: 'sum total' })}
      </tbody></table></div>
      <details><summary>Year by year</summary><div class="tscroll"><table class="tbl"><thead><tr><th>Year</th>${ppl.map((p) => `<th>${esc(p.name)} age</th>`).join('')}<th>Personal</th><th>Business</th><th>Net worth</th></tr></thead><tbody>
        ${rows.map((y) => `<tr><td>${y.year}</td>${ppl.map((p) => `<td>${Math.floor(y.ages[p.id])}</td>`).join('')}<td>${money(val(y, y.assets.personal))}</td><td>${money(val(y, y.assets.business))}</td><td>${money(val(y, y.assets.total))}</td></tr>`).join('')}
      </tbody></table></div></details>
      <p class="muted small">Values are before selling costs and tax (Capital Gains Tax on rental property and investments outside ISAs). Pensions, property and savings all count towards your estate for inheritance tax.</p>
    </section>
    ${estateCard(proj, a)}
    ${homeSaleCard(proj)}
    ${propertyCard(proj, a)}`;
  if (host.closest('[hidden]')) return;
  if (series.length) stackedArea($('#assets-chart'), { points: pts, series, markers, fmt: (v) => money(v), fmtShort: moneyShort, ageRows, title: 'Projected net worth by year' });
  const pc = $('#prop-chart');
  if (pc) {
    stackedArea(pc, {
      points: pts,
      series: [
        { key: 'equity', label: 'Your equity', cls: 's4', values: proj.years.map((y) => val(y, y.property.equity)) },
        { key: 'debt', label: 'Mortgages', cls: 's5', values: proj.years.map((y) => val(y, y.property.debt)) },
      ],
      markers, fmt: (v) => money(v), fmtShort: moneyShort, title: 'Projected property values by year', ageRows,
    });
  }
}

// Your home and each rental property: what they're worth now, when you've both retired
// and at the end of the plan, at their growth rate (actual prices, not today's money).
function valuesCard(proj, a) {
  const items = [
    ...state.records.filter((r) => r.kind === 'account' && r.type === 'home').map((r) => ({ r, name: r.name || 'Home', kind: 'Home', value: Number(r.balance) || 0 })),
    ...ofKind('property').map((r) => ({ r, name: r.name || 'Property', kind: 'Rental', value: Number(r.value) || 0 })),
  ].filter((x) => x.value > 0);
  if (!items.length) return '';
  const y0 = proj.years[0].year;
  const A = proj.summary.assets;
  const cols = [['Now', A.now.year], ['When you’ve both retired', A.atRetire.year], ['End of the plan', A.atEnd.year]];
  const defl = (yr) => proj.years.find((y) => y.year === yr)?.deflate || 1;
  const cell = (v, yr) => money(state.realMoney ? v / defl(yr) : v);
  const rowsFor = (list) => list.map((x) => {
    const g = valueGrowth(x.r, a);
    const hs = proj.summary.homeSale;
    const after = (yr) => x.kind === 'Home' && hs && yr >= hs.year;
    const valueIn = (yr) => (after(yr) ? (hs.mode === 'downsize' ? `${cell(proj.years.find((y) => y.year === yr)?.assets.home || 0, yr)}<br><small class="muted">new home</small>` : '<span class="muted">sold</span>') : cell(futureValue(x.value, g, yr - y0), yr));
    return `<tr><td>${esc(x.name)}<small class="muted note">${x.kind} · ${g}% a year${(x.kind === 'Home' ? x.r.valueGrowth : x.r.growth) !== undefined && (x.kind === 'Home' ? x.r.valueGrowth : x.r.growth) !== '' ? ' (its own rate)' : ''}${x.kind === 'Home' && hs ? ` · sold in ${hs.year}` : ''}</small></td>${cols.map(([, yr]) => `<td>${valueIn(yr)}</td>`).join('')}</tr>`;
  }).join('');
  const total = (yr) => items.reduce((t, x) => t + futureValue(x.value, valueGrowth(x.r, a), yr - y0), 0);
  return `<section class="card values-card">
    <h2>Home &amp; property values</h2>
    <p class="muted small">Rising ${a.propertyGrowth ?? 3}% a year (Settings → Assumptions, or the “Property values rise” slider in your plan), unless a home or property has its own rate. ${state.realMoney ? `<b>Today’s money</b>: after ${a.inflation}% a year inflation, so they grow only about ${Math.round(((1 + (a.propertyGrowth ?? 3) / 100) / (1 + a.inflation / 100) - 1) * 1000) / 10}% a year in real terms. Switch to “Actual prices” to see what they could sell for.` : '<b>Actual prices</b>: what they could sell for in each year.'}</p>
    <div class="assets-wrap"><table class="tbl assets-tbl"><thead><tr><th></th>${cols.map(([l, yr]) => `<th>${l}<br><small class="muted">${yr}</small></th>`).join('')}</tr></thead><tbody>
      ${rowsFor(items)}
      ${items.length > 1 && !proj.summary.homeSale ? `<tr class="sum"><td><b>Total</b></td>${cols.map(([, yr]) => `<td>${cell(total(yr), yr)}</td>`).join('')}</tr>` : ''}
    </tbody></table></div>
  </section>`;
}

// Your saved plans side by side, and what's on screen now if it isn't saved.
function compareCard() {
  const plans = savedPlans();
  if (!plans.length) return '';
  const ppl = people();
  const real = state.realMoney;
  const rows = [{ id: '', name: 'Our plan', w: planOf(null) }, ...plans.map((p) => ({ id: p.id, name: p.name, w: planOf(p.id) }))];
  const now = stableJSON(state.whatIf);
  const current = rows.find((r) => r.id === (state.activePlan || ''));
  if (current && stableJSON(current.w) !== now) rows.push({ id: null, name: 'On screen now (not saved)', w: state.whatIf });
  const line = (r) => {
    const a = whatIfAssumptions(r.w);
    const proj = project(ppl, state.records, a);
    const s = proj.summary;
    const fy = s.retiredTax ? proj.years.find((y) => y.year === s.retiredTax.year) : null;
    const m = (v, y) => money(real && y ? v / y.deflate : v);
    const endY = proj.years[proj.years.length - 1];
    const iht = estateAt(proj, a, s.assets.atEnd);
    const active = r.id === (state.activePlan || '') || (r.id === null);
    return `<tr class="${active ? 'on' : ''}" ${r.id !== null ? `data-plan-load="${esc(r.id)}"` : ''}>
      <td><b>${esc(r.name)}</b></td>
      <td>${ppl.map((p) => `${esc(p.name)} ${r.w.retireAges[p.id]}`).join(', ')}</td>
      <td>${money(r.w.targetIncome)}${r.w.spendPattern === 'flat' ? '' : '<small class="muted">, less later</small>'}${r.w.homeSale?.mode && r.w.homeSale.mode !== 'keep' ? `<small class="muted"> · sell home ${r.w.homeSale.year}</small>` : ''}</td>
      <td class="${s.ranOut ? 'neg' : 'pos'}">${s.ranOut ? `Short from ${s.ranOut}` : `To ${a.endAge || 95} ✓`}</td>
      <td>${fy ? m(fy.spend + (fy.bucketCost || 0) + (fy.debtCost || 0), fy) : ''}</td>
      <td>${money(real ? s.totalAtRetireReal : s.totalAtRetire)}</td>
      <td>${m(iht.tax, endY)}</td>
    </tr>`;
  };
  return `<section class="card compare-card">
    <h2>Compare your plans</h2>
    <p class="muted small">Amounts in ${modeText()}. Tap a plan to open it.</p>
    <div class="assets-wrap"><table class="tbl compare-tbl"><thead><tr><th>Plan</th><th>Retire at</th><th>Spending a year</th><th>Will it last?</th><th>First year both retired, to spend</th><th>Pots when both retired</th><th>Inheritance tax at the end</th></tr></thead><tbody>
      ${rows.map(line).join('')}
    </tbody></table></div>
  </section>`;
}

// "If one of us died": the survivor carrying on alone.
function survivorSettings() {
  const ppl = people();
  const w = state.whatIf;
  const sv = (w.survivor ||= {});
  if (!ppl.some((p) => p.id === sv.who)) sv.who = ppl[0]?.id;
  const p = ppl.find((x) => x.id === sv.who);
  const now = Math.floor(ageOn(p?.dob) ?? 40);
  if (!(sv.age > now && sv.age <= 100)) sv.age = Math.max(now + 1, 65);
  sv.spend ??= 70;
  return { ppl, sv, p, now };
}
function survivorCard() {
  if (people().length < 2) return '';
  const { ppl, sv, now } = survivorSettings();
  return `<details class="card survivor-card" ${state.survivorOpen ? 'open' : ''}>
    <summary><h2>If one of us died</h2><span class="muted small">Would the other have enough? Your life cover, pensions and State Pensions</span></summary>
    <div class="sv-controls">
      <div class="seg small-seg" role="radiogroup" aria-label="Who">
        ${ppl.map((p) => `<label><input type="radio" name="sv-who" value="${esc(p.id)}" ${sv.who === p.id ? 'checked' : ''}><span>If ${esc(p.name)} died</span></label>`).join('')}
      </div>
      <label class="slider"><span>At age<output data-sv-out="age">${sv.age}</output></span><input type="range" data-sv="age" min="${now + 1}" max="95" step="1" value="${sv.age}"></label>
      <label class="slider"><span>The other spends (of what you spend together)<output data-sv-out="spend">${sv.spend}%</output></span><input type="range" data-sv="spend" min="40" max="100" step="5" value="${sv.spend}"></label>
    </div>
    <div id="survivor-body">${state.survivorOpen ? survivorBody() : ''}</div>
  </details>`;
}
function survivorBody() {
  const { ppl, sv, p } = survivorSettings();
  const other = ppl.find((x) => x.id !== sv.who);
  const year = new Date().getFullYear() + (sv.age - Math.floor(ageOn(p.dob) ?? 40));
  const base = whatIfAssumptions();
  const a = { ...base, death: { id: sv.who, year, spendPct: sv.spend } };
  const proj = project(ppl, state.records, a);
  const s = proj.summary;
  const d = s.death;
  if (!d) return '';
  const real = state.realMoney;
  const m = (v) => money(real ? v / d.deflate : v);
  const max = maxSpend(ppl, state.records, a);
  const L = lifePolicies(state.records);
  const theirCover = L.filter((l) => l.covered === sv.who || (l.covered === 'joint' && l.paysOn === 'first'));
  const lapsed = theirCover.filter((l) => !lifeRunning(l, year));
  const dbs = state.records.filter((r) => r.kind === 'pension' && r.type === 'db' && r.owner === sv.who);
  const lasts = !s.ranOut;
  const sf = s.shortfall;
  return `<div class="tiles">
      ${tile(`Would ${esc(other.name)}’s money last?`, lasts ? `To age ${base.endAge || 95} ✓` : `Short from ${s.ranOut}`, lasts ? `spending ${sv.spend}% of your ${money(base.targetIncome)} a year` : `${sf ? `income covers about ${Math.round(sf.cover * 100)}% from then on · ` : ''}spending ${sv.spend}% of ${money(base.targetIncome)}`, lasts ? 'pos' : 'neg')}
      ${tile('Paid out', m(d.cover + d.pensions), `${year} (${esc(p.name)} ${d.age}, ${esc(other.name)} ${d.survivorAge}) · life cover ${m(d.cover)} + pensions ${m(d.pensions)}`)}
      ${tile(`${esc(other.name)} could spend`, `${money(max * sv.spend / 100)}<small>/yr</small>`, `after tax, today’s money, and last to ${base.endAge || 95}`)}
    </div>
    <ul class="small sv-list">
      <li><b>Life cover:</b> ${d.cover ? `${m(d.cover)} paid tax-free into savings` : 'none that would pay out'}${lapsed.length ? ` · <span class="warn">${lapsed.map((l) => esc(l.r.provider || 'a policy')).join(', ')} will have ended by then</span>` : ''}${!theirCover.length ? ` · <span class="warn">no life insurance on ${esc(p.name)}</span>` : ''}.</li>
      <li><b>${esc(p.name)}’s pensions</b> (${m(d.pensions)}) pass to ${esc(other.name)}, ${d.taxFree ? 'tax-free as they died before 75, and can be drawn at any age' : 'taxed as income when drawn, as they died after 75'}. There’s no inheritance tax between you.</li>
      <li><b>${esc(p.name)}’s State Pension stops</b>${dbs.length ? `; their final-salary pension${dbs.length > 1 ? 's pay' : ' pays'} ${esc(other.name)} about half` : ''}. ${esc(other.name)} has one tax-free personal allowance instead of two.</li>
      <li>Their share of rental income and money owed by the company go to ${esc(other.name)}; their life insurance premiums stop.</li>
    </ul>
    <p class="muted small">Amounts in ${modeText()}. Uses your plan as it is on screen, with ${esc(other.name)} spending ${sv.spend}% of what you’d spend together (single people typically need 60–75%). Life cover is only counted here, never in your main plan.</p>`;
}

// What we know about your life policies, for the estate card.
function lifeNote() {
  const L = lifePolicies(state.records);
  if (!L.length) return ' You haven’t added any life insurance (Personal → Insurance).';
  const name = (l) => esc(l.r.provider || 'life cover');
  const unsure = L.filter((l) => l.inTrust === 'unsure');
  const yes = L.filter((l) => l.inTrust === 'yes');
  return `${yes.length ? ` In trust: ${yes.map(name).join(', ')}.` : ''}${unsure.length ? ` <b>Check:</b> ${unsure.map(name).join(', ')} (set “Written in trust” on the policy).` : ''}`;
}

// Inheritance tax if the second of you died in the year of assets snapshot `o`.
function estateAt(proj, a, o) {
  const s = proj.summary;
  const A = s.assets;
  const couple = proj.people.length > 1;
  const pensionsFrom = new Date(`${RULES.iht.pensionsIncludedFrom}T00:00:00`);
  const yr = o.year;
  const defl = proj.years.find((y) => y.year === yr)?.deflate || 1;
  const date = yr === A.now.year ? new Date() : new Date(`${yr}-06-01T00:00:00`);
  // Allowances are frozen until April 2031; assumed to rise with inflation after that.
  const scale = (1 + (Number(a.inflation) || 0) / 100) ** Math.max(0, yr - 2031);
  const r = { ...RULES, iht: { ...RULES.iht, nilRateBand: RULES.iht.nilRateBand * scale, residenceNilRateBand: RULES.iht.residenceNilRateBand * scale, rnrbTaperStart: RULES.iht.rnrbTaperStart * scale } };
  const business = o.propertyValue - o.propertyDebt + o.businessCash; // shares in the company plus the loan to it
  const sold = s.homeSale && yr >= s.homeSale.year;
  // Life cover paid when the second of you dies, if the policy is still running then
  // (cover paid on the first death has already gone to the survivor). In trust it goes
  // straight to your family, outside the estate; otherwise it adds to the estate.
  const cover = lifePolicies(state.records).filter((l) => !(l.covered === 'joint' && l.paysOn === 'first') && lifeRunning(l, yr));
  const coverIn = cover.filter((l) => l.inTrust !== 'yes').reduce((t, l) => t + l.cover, 0);
  const coverTrust = cover.filter((l) => l.inTrust === 'yes').reduce((t, l) => t + l.cover, 0);
  const estate = o.home + o.savings + o.otherSavings + o.vehicles + business - o.debts + coverIn;
  // The residence allowance applies to a home left to children or grandchildren;
  // after selling, the "downsizing addition" usually keeps it.
  const homeForRnrb = sold ? Math.max(o.home, RULES.iht.residenceNilRateBand * scale * (couple ? 2 : 1)) : o.home;
  const t = inheritanceTax({ estate, pensions: o.pensions, home: homeForRnrb, couple, date }, r);
  return { o, yr, defl, date, business, estate, coverIn, coverTrust, pensionsIn: date >= pensionsFrom, ...t, nrb: r.iht.nilRateBand * (couple ? 2 : 1), rnrb: t.threshold - r.iht.nilRateBand * (couple ? 2 : 1) };
}

// Your estate for inheritance tax: what counts, the allowances, the tax, and what
// doesn't count. Worked out for the second of you to die (a married couple pays no
// inheritance tax on what they leave each other, and the survivor gets both allowances).
function estateCard(proj, a) {
  const s = proj.summary;
  const A = s.assets;
  const ppl = proj.people;
  const couple = ppl.length > 1;
  const real = state.realMoney;
  const cols = [['Now', A.now], ['When you’ve both retired', A.atRetire], ['End of the plan', A.atEnd]];
  const calc = cols.map(([, o]) => estateAt(proj, a, o));
  const m = (c, v) => money(real ? v / c.defl : v);
  const row = (label, f, { note = '', minus = false, cls = '' } = {}) => `<tr class="${cls}"><td>${label}${note ? `<small class="muted note">${note}</small>` : ''}</td>${calc.map((c) => { const v = f(c); return `<td>${typeof v === 'string' ? v : `${minus && v > 0.5 ? '−' : ''}${m(c, v)}`}</td>`; }).join('')}</tr>`;
  const any = (f) => calc.some((c) => Math.abs(f(c)) > 0.5);
  const end = calc[2];
  return `<section class="card estate-card">
    <h2>Your estate and inheritance tax</h2>
    <p class="muted small">If the second of you died in that year (${modeText()}). Nothing is due on what you leave each other${couple ? ', and the one who lives longer gets both your allowances' : ''}.</p>
    <div class="tiles">
      ${calc.map((c, i) => tile(`${['Inheritance tax now', 'When you’ve both retired', 'At the end of the plan'][i]}`, m(c, c.tax), `${c.yr} · estate ${m(c, c.total)}, tax-free up to ${m(c, c.threshold)}`, c.tax > 0.5 ? 'neg' : 'pos')).join('')}
    </div>
    <div class="assets-wrap"><table class="tbl assets-tbl estate-tbl"><thead><tr><th></th>${calc.map((c, i) => `<th>${cols[i][0]}<br><small class="muted">${c.yr}</small></th>`).join('')}</tr></thead><tbody>
      <tr class="grp"><th colspan="4">Counts towards your estate</th></tr>
      ${any((c) => c.o.home) ? row('Home', (c) => c.o.home, { note: s.homeSale ? `sold in ${s.homeSale.year}${s.homeSale.mode === 'downsize' ? ', then the new home' : ''}` : '' }) : ''}
      ${row('Savings, ISAs &amp; investments', (c) => c.o.savings + c.o.otherSavings, { note: 'ISAs are tax-free while you’re alive, but not for inheritance tax' })}
      ${any((c) => c.o.pensions) ? row('Pensions', (c) => (c.pensionsIn ? c.o.pensions : `<span class="muted">${m(c, c.o.pensions)}<br><small>not until 6 Apr 2027</small></span>`), { note: 'unused pensions count from 6 April 2027' }) : ''}
      ${any((c) => c.o.vehicles) ? row('Cars', (c) => c.o.vehicles) : ''}
      ${any((c) => c.business) ? row('Property business', (c) => c.business, { note: 'rental properties and company, after mortgages; no Business Relief for lettings' }) : ''}
      ${any((c) => c.coverIn) ? row('Life insurance not in trust', (c) => c.coverIn, { note: 'paid into the estate (check whether it’s in trust)' }) : ''}
      ${any((c) => c.o.debts) ? row('Mortgages &amp; debts', (c) => c.o.debts, { minus: true }) : ''}
      ${row('<b>Your estate</b>', (c) => c.total, { cls: 'sum' })}
      <tr class="grp"><th colspan="4">Passes on tax-free</th></tr>
      ${row('Nil-rate band', (c) => c.nrb, { note: couple ? '£325,000 each' : '£325,000' })}
      ${row('Residence allowance', (c) => c.rnrb, { note: `${couple ? '£175,000 each' : '£175,000'} if the home (or downsizing addition) goes to children or grandchildren; less above £2m` })}
      <tr class="grp"><th colspan="4">Taxed</th></tr>
      ${row('Above the allowances', (c) => Math.max(0, c.total - c.threshold))}
      ${row('<b>Inheritance tax at 40%</b>', (c) => c.tax, { cls: 'sum total' })}
      ${any((c) => c.fromPensions) ? row('… of which because of pensions', (c) => c.fromPensions) : ''}
      ${row('Left to your family', (c) => c.total - c.tax, { cls: 'sum' })}
      ${any((c) => c.coverTrust) ? `<tr class="grp"><th colspan="4">Outside the estate</th></tr>
      ${row('Life insurance in trust', (c) => c.coverTrust, { note: 'paid straight to your family, no inheritance tax' })}
      ${row('<b>Your family gets</b>', (c) => c.total - c.tax + c.coverTrust, { cls: 'sum' })}` : ''}
    </tbody></table></div>
    ${(() => {
      const e = calc[2];
      if (!(e.tax > 0.5) || !(e.coverTrust > 0.5)) return '';
      const share = e.coverTrust / e.tax;
      return `<p class="small">At the end of the plan, life cover in trust (${m(e, e.coverTrust)}) ${share >= 1 ? '<b>would pay the whole inheritance tax bill</b>' : `would pay about <b>${Math.round(share * 100)}%</b> of the inheritance tax bill (${m(e, e.tax)})`}.</p>`;
    })()}
    <h3>Not part of your estate</h3>
    <ul class="small estate-out">
      <li><b>What you leave each other</b>: no inheritance tax on the first death.</li>
      <li><b>What you spend</b>, and <b>gifts</b>: £3,000 a year each, regular gifts out of surplus income (no limit, if they don’t lower your standard of living), wedding gifts, and larger gifts once you’ve lived 7 years after giving them (less tax from 3 years).</li>
      <li><b>Life insurance written in trust</b>: it’s paid straight to the people you choose. Without a trust it adds to the estate.${lifeNote()}</li>
      <li><b>Allowances are assumed</b> to stay frozen until April 2031, then rise with inflation.</li>
    </ul>
    ${end.o.pensions > 0.5 ? `<p class="muted small">Pensions left when the second of you dies after 75 also carry income tax for whoever draws them, on top of inheritance tax: up to two-thirds of an unspent pension can go in tax. That’s why your plan spends pensions first.</p>` : ''}
  </section>`;
}

// Selling the home: what it sells for, what comes off, and what goes into savings.
function homeSaleCard(proj) {
  const h = proj.summary.homeSale;
  if (!h) return '';
  const real = state.realMoney;
  const m = (v) => money(real ? v / h.deflate : v);
  const ppl = proj.people;
  const row = (l, v, note = '', minus = true) => (v > 0.5 ? `<tr><td>${l}${note ? `<small class="muted note">${note}</small>` : ''}</td><td>${minus ? '−' : ''}${m(v)}</td></tr>` : '');
  return `<section class="card home-sale-card">
    <h2>Selling your home in ${h.year}</h2>
    <p class="muted small">${ppl.map((p) => `${esc(p.name)} ${h.ages[p.id]}`).join(', ')} · ${modeText()}. Its value is projected at the property-growth rate. There’s no Capital Gains Tax on selling your main home.</p>
    <div class="assets-wrap"><table class="tbl assets-tbl"><tbody>
      ${row('Sells for', h.value, '', false)}
      ${row('Estate agent and solicitor', h.costs, 'about 2%')}
      ${row('Mortgage paid off', h.mortgage)}
      ${h.mode === 'downsize' ? row('New home', h.newHome, 'what you chose in today’s money, risen with house prices') + row('Stamp duty on the new home', h.stampDuty, 'England & NI rates') + row('Solicitor, survey and moving', h.buyCosts, 'about 1%') : ''}
      <tr class="total"><td><b>${h.released >= 0 ? 'Released into savings' : 'Taken from savings'}</b></td><td><b>${m(Math.abs(h.released))}</b></td></tr>
    </tbody></table></div>
    ${h.mode === 'rent' ? `<p class="small">From then on rent of ${money(h.rent)} a month (today’s money, rising with inflation) is paid on top of your spending once you’ve both retired${proj.years.some((y) => y.year >= h.year && y.year < proj.summary.retireYear) ? '; while either of you still works it comes out of your salaries' : ''}.</p>` : ''}
    <p class="muted small">The money goes into your savings, grows with them and is spent as your plan needs it. It stays in your estate for inheritance tax; if you sell or move somewhere cheaper, the residence allowance can usually still be kept (the “downsizing addition”), as long as the home or other assets go to your children or grandchildren.</p>
  </section>`;
}

// The property business over time: what it's worth, the mortgages left and the cash
// it makes each year (after costs, mortgage payments and corporation tax).
function propertyCard(proj, a) {
  const P = proj.summary.property;
  if (!P) return '';
  const real = state.realMoney;
  const pick = (o) => (real ? o.real : o);
  const ppl = proj.people;
  const agesIn = (yr) => ppl.map((p) => `${esc(p.name)} ${Math.floor(proj.years.find((y) => y.year === yr)?.ages[p.id] ?? 0)}`).join(', ');
  const at = (label, o) => tile(label, money(pick(o).value), `${o.year} (${agesIn(o.year)}) · ${money(pick(o).equity)} yours after mortgages`);
  const cashNow = P.now.cash, cashRet = pick(P.atRetire).cash;
  const counted = !!a.business;
  const v = (y, x) => (real ? x / y.deflate : x);
  // Milestones for the table: every 5 years, plus the first and last.
  const rows = proj.years.filter((y, i) => i === 0 || i === proj.years.length - 1 || (y.year - proj.years[0].year) % 5 === 0 || y.year === P.atRetire.year);
  return `<section class="card prop-card">
    <h2>Your property business</h2>
    <p class="muted small">${P.count} ${P.count === 1 ? 'property' : 'properties'}, values rising ${a.propertyGrowth ?? 3}% a year (or each property’s own rate) and rents ${a.rentGrowth ?? a.inflation}% a year; ${modeText()}.</p>
    <div class="tiles">
      ${at('Worth now', P.now)}
      ${at('When you’ve both retired', P.atRetire)}
      ${at(`At the end of the plan`, P.atEnd)}
    </div>
    <div class="tiles two">
      ${tile('Rental income a year', `${money(cashNow)} → ${money(cashRet)}`, `now → ${P.atRetire.year}, after costs, mortgage payments${ofKind('property').some((x) => x.heldBy === 'company') ? ' and corporation tax' : ''}, before personal tax`)}
      ${tile('Income over your retirement', money(real ? P.incomeInRetirementReal : P.incomeInRetirement), `all years to ${a.endAge || 95}, ${modeText()} · ${counted ? 'counted in the plan' : 'not counted: tick “Count the rental properties” in the plan'}`)}
    </div>
    <div class="legend"><span><i class="sw s4"></i>Your equity</span><span><i class="sw s5"></i>Mortgages</span></div>
    <div class="chart-wrap" id="prop-chart"></div>
    <details><summary>Table</summary><div class="tscroll"><table class="tbl"><thead><tr><th>Year</th>${ppl.map((p) => `<th>${esc(p.name)} age</th>`).join('')}<th>Worth</th><th>Mortgages</th><th>Equity</th><th>Income that year</th></tr></thead><tbody>
      ${rows.map((y) => `<tr><td>${y.year}</td>${ppl.map((p) => `<td>${Math.floor(y.ages[p.id])}</td>`).join('')}<td>${money(v(y, y.property.value))}</td><td>${money(v(y, y.property.debt))}</td><td>${money(v(y, y.property.equity))}</td><td>${money(v(y, y.property.cash))}</td></tr>`).join('')}
    </tbody></table></div></details>
    <p class="muted small">Equity is before selling costs and tax: selling would bring Capital Gains Tax (18%/24% on gains for personally owned property; corporation tax for a company). Properties are part of your estate for inheritance tax.</p>
  </section>`;
}

const BAND = { none: 'No tax', basic: 'Basic rate', higher: 'Higher rate', additional: 'Additional rate' };
const rateText = (m) => (m >= 0.55 ? `${pctFmt(m, 0)} (allowance taper)` : pctFmt(m, 0));

// Income & tax in retirement, plus a calculator for "how much tax if we take £X".
function renderTaxCard(proj, a) {
  const host = $('#tax-card');
  if (!host) return;
  const s = proj.summary;
  const ppl = proj.people;
  const real = state.realMoney;
  const rows = proj.years.filter((y) => y.taxBy);
  if (!s.retiredTax) { host.innerHTML = ''; return; }
  const v = (y, x) => (real ? x / y.deflate : x);
  const first = rows[0];
  const firstDraw = ppl.reduce((t, p) => t + (first.pensionDrawn[p.id] || 0), 0) / first.deflate;
  const tc = state.taxCalc || (state.taxCalc = {});
  const hasBiz = ofKind('property').length > 0;
  const calcA = { ...a, business: hasBiz ? a.business || businessFlows(people(), state.records) : null };
  const bizDefault = hasBiz ? Math.max(0, calcA.business.cash) : 0;
  if (tc.gross === undefined) tc.gross = Math.round(firstDraw / 1000) * 1000;
  if (tc.savings === undefined) tc.savings = Math.round((first.fromSavings || 0) / first.deflate / 1000) * 1000;
  if (tc.business === undefined) tc.business = a.business ? Math.round(bizDefault / 500) * 500 : 0;
  if (tc.withState === undefined) tc.withState = ppl.every((p) => p.retireAge >= p.spa);
  tc.mode ||= 'auto';
  if (!tc.per) tc.per = Object.fromEntries(ppl.map((p) => [p.id, { pension: Math.round((first.pensionDrawn[p.id] || 0) / first.deflate / 1000) * 1000, savings: Math.round(tc.savings / ppl.length / 1000) * 1000 }]));
  const potOf = (id) => state.records.filter((r) => r.kind === 'pension' && r.type !== 'db' && r.owner === id).reduce((t, r) => t + (Number(r.value) || 0), 0);
  const perMax = (id) => tc.limit ? Math.max(STEP, Math.ceil(tc.budget / STEP) * STEP) : Math.max(50000, Math.ceil(Math.min(potOf(id) || 150000, 200000) / 10000) * 10000, (tc.per[id]?.pension || 0));
  // What the plan draws before tax from pensions, savings and the business in the first
  // year you've both retired (today's money): the sliders can share this out.
  const STEP = 500;
  const budget = Math.max(0, Math.round((firstDraw + (first.fromSavings || 0) / first.deflate + (a.business ? bizDefault : 0)) / STEP) * STEP);
  const target = first.spend / first.deflate;
  if (tc.limit === undefined) tc.limit = budget >= 1000;
  const keysFor = (mode) => [...(mode === 'manual' ? ppl.flatMap((p) => [`per:${p.id}:pension`, `per:${p.id}:savings`]) : ['gross', 'savings']), ...(hasBiz ? ['business'] : [])];
  const keys = () => keysFor(tc.mode);
  const getV = (k) => (k.startsWith('per:') ? tc.per[k.split(':')[1]]?.[k.split(':')[2]] : tc[k]) || 0;
  const setV = (k, val) => { if (k.startsWith('per:')) { const [, id, what] = k.split(':'); tc.per[id][what] = val; } else tc[k] = val; };
  const total = () => keys().reduce((t, k) => t + getV(k), 0);
  // Keep the total within the plan: take any excess off the other sliders, in proportion.
  const fit = (changed) => {
    const ks = keys();
    if (changed) setV(changed, Math.min(getV(changed), budget));
    let over = total() - budget;
    if (over <= 0) return;
    const others = ks.filter((k) => k !== changed && getV(k) > 0);
    const sum = others.reduce((t, k) => t + getV(k), 0);
    for (const k of others) setV(k, Math.max(0, Math.floor((getV(k) - (over * getV(k)) / sum) / STEP) * STEP));
    over = total() - budget;
    for (const k of [...others, ...(changed ? [changed] : [])].sort((x, y) => getV(y) - getV(x))) {
      if (over <= 0) break;
      const cut = Math.min(getV(k), Math.ceil(over / STEP) * STEP);
      setV(k, getV(k) - cut); over -= cut;
    }
  };
  // When the plan's spending changes, the amounts follow it.
  if (tc.limit && tc.budget > 0 && tc.budget !== budget) {
    const f = budget / tc.budget;
    for (const k of new Set([...keysFor('auto'), ...keysFor('manual')])) setV(k, Math.round((getV(k) * f) / STEP) * STEP);
  }
  tc.budget = budget;
  if (tc.limit) fit(null);
  const money0 = (k) => money(getV(k));
  const cap = Math.max(STEP, Math.ceil(budget / STEP) * STEP);
  const max = tc.limit ? cap : Math.max(150000, Math.ceil((tc.gross * 1.5) / 10000) * 10000);
  const savMax = tc.limit ? cap : Math.max(50000, Math.ceil((tc.savings * 1.5) / 10000) * 10000);
  const bizMax = tc.limit ? cap : Math.max(50000, Math.ceil((Math.max(bizDefault, tc.business) * 2) / 10000) * 10000);
  host.innerHTML = `<section class="card tax-summary">
    <h2>Income &amp; tax in retirement</h2>
    <p class="muted small">In ${first.year}, the first year you’ve both retired (${modeText()}). Your spending target is after tax; the plan draws enough extra to pay it.</p>
    <div class="tiles">
      ${tile('Money coming in', money(v(first, first.gross)), 'pensions, savings, rentals, before tax')}
      ${tile('Income tax', money(v(first, first.tax)), `${pctFmt(s.retiredTax.effective)} of your income`, first.tax > 0 ? 'neg' : '')}
      ${tile('To spend after tax', money(v(first, first.net)), `you planned ${money(v(first, first.spend))}`, first.net + 1 < first.spend ? 'neg' : 'pos')}
      ${tile('Tax over your retirement', money(real ? s.lifetimeTax : s.lifetimeTaxNominal), `all years to ${a.endAge || 95}, ${modeText()}`)}
    </div>
    <h3>Each of you in ${first.year}</h3>
    <div class="tscroll"><table class="tbl tax-people"><thead><tr><th></th><th>From pensions</th><th>Taxable income</th><th>Tax</th><th>Average rate</th><th>Top rate</th></tr></thead><tbody>
      ${ppl.map((p) => { const t = first.taxBy[p.id]; const taxable = first.taxable[p.id] || 0; return `<tr><td><b>${esc(p.name)}</b></td><td>${money(v(first, t.pension))}</td><td>${money(v(first, taxable))}</td><td>${money(v(first, t.tax))}</td><td>${pctFmt(t.effective)}</td><td>${rateText(t.marginal)}</td></tr>`; }).join('')}
    </tbody></table></div>
    <details><summary>Year by year</summary><div class="tscroll"><table class="tbl"><thead><tr><th>Year</th><th>Coming in</th><th>Tax</th><th>After tax</th>${ppl.map((p) => `<th>${esc(p.name)} rate</th>`).join('')}</tr></thead><tbody>
      ${rows.map((y) => `<tr><td>${y.year}</td><td>${money(v(y, y.gross))}</td><td>${money(v(y, y.tax))}</td><td>${money(v(y, y.net))}</td>${ppl.map((p) => `<td>${pctFmt(y.taxBy[p.id].effective)} · top ${pctFmt(y.taxBy[p.id].marginal, 0)}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div></details>
  </section>
  <section class="card tax-card">
    <h2>Tax calculator</h2>
    <p class="muted small">Choose how much you take a year from each place to see the tax on each, the total and what’s left (today’s money and today’s tax bands).</p>
    <div class="seg" role="radiogroup" aria-label="Who takes what">
      <label><input type="radio" name="tc-mode" value="auto" ${tc.mode === 'auto' ? 'checked' : ''}> Share it for least tax</label>
      <label><input type="radio" name="tc-mode" value="manual" ${tc.mode === 'manual' ? 'checked' : ''}> Set each person</label>
    </div>
    <div class="tc-sliders">
      ${tc.mode === 'manual'
        ? ppl.map((p, i) => `<div class="tc-person"><h4><i class="sw s${i + 1}"></i>${esc(p.name)}</h4>
            <label class="slider"><span>From pensions<output data-tc-out="per:${p.id}:pension">${money(tc.per[p.id].pension)}</output></span><input type="range" data-tc="per:${p.id}:pension" min="0" max="${perMax(p.id)}" step="${tc.limit ? STEP : 1000}" value="${tc.per[p.id].pension}"></label>
            <label class="slider"><span>From savings &amp; ISAs<output data-tc-out="per:${p.id}:savings">${money(tc.per[p.id].savings)}</output></span><input type="range" data-tc="per:${p.id}:savings" min="0" max="${savMax}" step="${tc.limit ? STEP : 1000}" value="${tc.per[p.id].savings}"></label>
          </div>`).join('')
        : `<label class="slider"><span>From pensions<output data-tc-out="gross">${money(tc.gross)}</output></span><input type="range" data-tc="gross" min="0" max="${max}" step="${tc.limit ? STEP : 1000}" value="${tc.gross}"></label>
      <label class="slider"><span>From savings &amp; ISAs<output data-tc-out="savings">${money(tc.savings)}</output></span><input type="range" data-tc="savings" min="0" max="${savMax}" step="${tc.limit ? STEP : 1000}" value="${tc.savings}"></label>`}
      ${hasBiz ? `<label class="slider"><span>From the business<output data-tc-out="business">${money(tc.business)}</output></span><input type="range" data-tc="business" min="0" max="${bizMax}" step="500" value="${tc.business}"></label>` : ''}
    </div>
    <label class="check"><input type="checkbox" id="tc-limit" ${tc.limit ? 'checked' : ''} ${budget < 1000 ? 'disabled' : ''}> Keep within our plan (${money(budget)} a year)</label>
    <p class="small tc-budget" id="tc-budget"></p>
    <label class="check"><input type="checkbox" id="tc-state" ${tc.withState ? 'checked' : ''}> Include State Pensions${ppl.some((p) => p.retireAge < p.spa) ? ` (from ${ppl.map((p) => `${esc(p.name)} ${ageLabel(p.spa)}`).join(', ')})` : ''}</label>
    <div id="tc-result"></div>
  </section>`;
  const potWarn = () => {
    if (tc.mode !== 'manual') return '';
    const over = ppl.filter((p) => potOf(p.id) > 0 && tc.per[p.id].pension * 20 > potOf(p.id) * 1.5);
    return over.length ? `<p class="muted small">⚠ ${over.map((p) => `${esc(p.name)} would take ${money(tc.per[p.id].pension)} a year from ${money(potOf(p.id))} of pensions today`).join('; ')}: check the chart above to see how long it lasts.</p>` : '';
  };
  const draw = () => {
    const r = drawdownTax(people(), state.records, calcA, { gross: tc.gross, savings: tc.savings, business: hasBiz ? tc.business : 0, statePension: tc.withState, perPerson: tc.mode === 'manual' ? tc.per : null });
    const src = [
      ['State & final-salary pensions', r.sources.state, tc.withState ? 'taxed first, using your personal allowances' : 'not included'],
      ['Pensions', r.sources.pension, `25% of each withdrawal is tax-free (less after taking tax-free cash)${tc.mode === 'auto' ? '; shared between you for the least tax' : ''}`],
      ['Savings & ISAs', r.sources.savings, r.savingsInterest > 0 ? `taking money out isn’t taxed; this is tax on about ${money(r.savingsInterest)} a year of interest on savings outside ISAs` : 'ISAs and Premium Bonds are tax-free'],
      ...(hasBiz ? [['Business', r.sources.business, calcA.business.companyCash > 0 && calcA.business.cash > calcA.business.companyCash ? 'rental profit taxed as property income; company money as dividends' : calcA.business.companyCash > 0 ? 'taken as dividends, shared between you' : 'rental profit, taxed as property income']].map(([l, x, note]) => [l, x, [calcA.business.cash > calcA.business.companyCash && x.gross > 0 && x.tax / x.gross > 0.3 ? `${note}. Tax is on the profit before mortgage interest (which only gets a 22% credit), so it can be high compared with the cash you take` : note, r.dlaRepaid > 0 ? `the first ${money(r.dlaRepaid)} from the company repays your director’s loan, tax-free` : ''].filter(Boolean).join('; ')]) : []),
    ].filter(([, x]) => x.gross > 0 || x.tax > 0);
    $('#tc-result').innerHTML = `<div class="tiles">
        ${tile('Total taken', `${money(r.gross)}<small>/yr</small>`, 'before tax')}
        ${tile('Total tax', money(r.tax), `${pctFmt(r.effective)} of what you take`, r.tax > 0 ? 'neg' : 'pos')}
        ${tile('Left after tax', `${money(r.net)}<small>/yr</small>`, `${money(r.net / 12)} a month · ${Math.abs(r.net - target) < 500 ? 'about your' : r.net > target ? `${money(r.net - target)} more than your` : `${money(target - r.net)} less than your`} ${money(target)} target`, r.net + 500 < target ? 'neg' : 'pos')}
        ${tile('Next £1,000 from pensions', `${pctFmt(r.marginal, 0)} tax`, `${tc.mode === 'manual' ? 'taken by whoever pays least on it; ' : ''}${r.marginal > 0.3 ? 'over a band threshold: consider taking more from ISAs instead' : 'still in the lower band'}`, r.marginal > 0.3 ? 'neg' : '')}
      </div>
      <div class="tscroll"><table class="tbl tax-sources"><thead><tr><th>Taken from</th><th>Before tax</th><th>Tax</th><th>After tax</th><th>Rate</th></tr></thead><tbody>
        ${src.map(([label, x, note]) => `<tr><td><b>${label}</b><small class="muted">${note}</small></td><td>${money(x.gross)}</td><td>${money(x.tax)}</td><td>${money(x.net)}</td><td>${x.gross > 0 ? pctFmt(x.tax / x.gross) : '—'}</td></tr>`).join('')}
        <tr class="sum"><td><b>Total</b></td><td><b>${money(r.gross)}</b></td><td><b>${money(r.tax)}</b></td><td><b>${money(r.net)}</b></td><td><b>${pctFmt(r.effective)}</b></td></tr>
      </tbody></table></div>
      <h4>Each of you</h4>
      <div class="tscroll"><table class="tbl tax-people"><thead><tr><th></th><th>From pensions</th><th>From savings</th><th>All coming in</th><th>Taxable income</th><th>Tax</th><th>After tax</th><th>Average rate</th><th>Band</th></tr></thead><tbody>
        ${people().map((p) => { const t = r.byPerson[p.id]; return `<tr><td><b>${esc(p.name)}</b></td><td>${money(t.pension)}</td><td>${money(t.savings)}</td><td>${money(t.cash)}</td><td>${money(t.taxable)}</td><td>${money(t.tax)}</td><td>${money(t.net)}</td><td>${pctFmt(t.effective)}</td><td>${BAND[t.band]} · ${rateText(t.marginal)}</td></tr>`; }).join('')}
        <tr class="sum"><td><b>Together</b></td><td>${money(people().reduce((x, p) => x + r.byPerson[p.id].pension, 0))}</td><td>${money(people().reduce((x, p) => x + r.byPerson[p.id].savings, 0))}</td><td>${money(r.gross)}</td><td></td><td>${money(r.tax)}</td><td>${money(r.net)}</td><td>${pctFmt(r.effective)}</td><td></td></tr>
      </tbody></table></div>
      ${potWarn(r)}`;
  };
  const showBudget = () => {
    const el = $('#tc-budget');
    if (!el) return;
    const t = total();
    const left = budget - t;
    el.innerHTML = tc.limit
      ? `To spend ${money(target)} a year after tax, your plan takes about <b>${money(budget)}</b> a year from pensions, savings and the business before tax (${first.year}, today’s money). Shared out: <b>${money(t)}</b>${left >= STEP ? ` · <span class="neg-text">${money(left)} not yet shared out</span>` : ' · all of it'}.`
      : 'Not limited to your plan: try any amounts to see the tax.';
  };
  const syncSliders = () => {
    for (const k of keys()) {
      const el = host.querySelector(`input[data-tc="${k}"]`);
      if (el) el.value = getV(k);
      const out = host.querySelector(`[data-tc-out="${k}"]`);
      if (out) out.textContent = money0(k);
    }
  };
  draw();
  showBudget();
  host.querySelectorAll('input[data-tc]').forEach((el) => el.addEventListener('input', () => {
    const k = el.dataset.tc;
    setV(k, Number(el.value));
    if (tc.limit) fit(k);
    syncSliders();
    showBudget();
    draw();
  }));
  $('#tc-limit')?.addEventListener('change', (e) => { tc.limit = e.target.checked; if (tc.limit) fit(null); renderTaxCard(proj, a); });
  host.querySelectorAll('input[name=tc-mode]').forEach((el) => el.addEventListener('change', () => {
    if (tc.mode === 'auto' && el.value === 'manual') {
      // Start from the current shared amounts.
      const r = drawdownTax(people(), state.records, calcA, { gross: tc.gross, savings: tc.savings, business: hasBiz ? tc.business : 0, statePension: tc.withState });
      for (const p of ppl) tc.per[p.id] = { pension: Math.round(r.byPerson[p.id].pension / 1000) * 1000, savings: Math.round(r.byPerson[p.id].savings / 1000) * 1000 };
    } else if (el.value === 'auto') {
      tc.gross = ppl.reduce((x, p) => x + tc.per[p.id].pension, 0);
      tc.savings = ppl.reduce((x, p) => x + tc.per[p.id].savings, 0);
    }
    tc.mode = el.value;
    renderTaxCard(proj, a);
  }));
  $('#tc-state').addEventListener('change', (e) => { tc.withState = e.target.checked; draw(); });
}

function bindRetire() {
  const panel = $('#plan-panel');
  // On phones the plan starts folded so the results come first.
  const wideScreen = window.matchMedia('(min-width: 1100px)').matches;
  if (panel && wideScreen) panel.open = true; // always shown beside the results
  else if (panel && state.planOpen === undefined) panel.open = false;
  panel?.addEventListener('toggle', () => { if (!wideScreen) state.planOpen = panel.open; });
  main.querySelectorAll('details.plan-group').forEach((d) => d.addEventListener('toggle', () => { state.planGroups[d.dataset.group] = d.open; }));
  main.querySelectorAll('[data-rtab]').forEach((b) => b.addEventListener('click', () => {
    const t = b.dataset.rtab;
    state.retireTab = t;
    main.querySelectorAll('[data-rtab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    main.querySelectorAll('.rpanel').forEach((x) => { x.hidden = x.dataset.panel !== t; });
    if (t === 'overview' || t === 'assets') renderRetireResults(); // charts need to be visible to draw
  }));
  renderRetireResults();
  main.querySelectorAll('input[type=range][data-w]').forEach((r) => r.addEventListener('input', () => holdPlace(() => {
    const v = Number(r.value);
    const k = r.dataset.w;
    if (k.startsWith('age:')) {
      const id = k.slice(4);
      state.whatIf.retireAges[id] = v;
      // Tax-free cash follows the retirement age until you set its own age.
      const la = main.querySelector(`input[data-w="lumpAge:${id}"]`);
      const p = people().find((x) => x.id === id);
      if (la && p && !state.whatIf.lumpAge[id]) {
        la.value = Math.max(v, Number(assumptions().accessAge) || 57, earliestPensionAge(p.dob));
        la.parentElement.querySelector('output').textContent = la.value;
      }
    }
    else if (k.startsWith('lump:')) state.whatIf.lumpPct[k.slice(5)] = v;
    else if (k.startsWith('lumpAge:')) state.whatIf.lumpAge[k.slice(8)] = v;
    else if (k.startsWith('work:')) state.whatIf.workIncome[k.slice(5)] = v;
    else if (k.startsWith('workUntil:')) state.whatIf.workUntil[k.slice(10)] = v;
    else if (k === 'companyDraw') state.whatIf.companyDraw = v;
    else if (k.startsWith('cap:')) state.whatIf.drawPlan = { ...state.whatIf.drawPlan, caps: { ...(state.whatIf.drawPlan?.caps || {}), [k.slice(4)]: v } };
    else if (k.startsWith('split:')) state.whatIf.drawPlan = { ...state.whatIf.drawPlan, split: { ...(state.whatIf.drawPlan?.split || {}), [k.slice(6)]: v } };
    else if (k === 'homeYear') {
      state.whatIf.homeSale.year = v;
      const el = main.querySelector('[data-home-ages]');
      if (el) el.textContent = people().map((p) => `${p.name} ${Math.floor((ageOn(p.dob) ?? 40) + (v - new Date().getFullYear()))}`).join(', ');
    }
    else if (k === 'newHome' || k === 'rent') state.whatIf.homeSale[k] = v;
    else state.whatIf[k] = v;
    const out = r.parentElement.querySelector('output');
    const gs = planSummaries(state.whatIf);
    main.querySelectorAll('[data-gsum]').forEach((el) => { el.textContent = gs[el.dataset.gsum]; });
    const dn = main.querySelector('[data-decline-note]');
    if (dn && (k === 'spendDecline' || k === 'spendDeclineFrom')) dn.textContent = declineNote(state.whatIf);
    out.textContent = k === 'careCost' ? (v ? money(v) : 'none') : k === 'spendDecline' ? `${v}%` : k.startsWith('work:') ? (v ? money(v) : 'nothing') : k.startsWith('cap:') ? (v ? money(v) : 'no limit') : k.startsWith('split:') ? `${v}%` : k === 'companyDraw' || k === 'newHome' || k === 'rent' ? money(v) : k === 'targetIncome' ? money(v) : k === 'extraPct' ? `+${v}%` : k === 'growthOverride' || k === 'rentGrowth' || k === 'propertyGrowth' || k.startsWith('lump:') ? `${v}%` : `${v}`;
    renderRetireResults();
  })));
  main.querySelectorAll('select[data-w]').forEach((sel) => sel.addEventListener('change', () => { state.whatIf[sel.dataset.w] = sel.value; holdPlace(route); }));
  main.querySelectorAll('input[name=draw-mode]').forEach((r) => r.addEventListener('change', () => { state.whatIf.drawPlan = { ...state.whatIf.drawPlan, mode: r.value }; holdPlace(route); }));
  main.querySelectorAll('[data-draw-move]').forEach((b) => b.addEventListener('click', () => {
    // Swap with the neighbour you can see (the company may be hidden from the list).
    const [k, nb] = b.dataset.drawMove.split(':');
    const order = [...drawPlanOf({ drawPlan: state.whatIf.drawPlan, drawOrder: state.whatIf.drawOrder }).order];
    const i = order.indexOf(k), j = order.indexOf(nb);
    if (i < 0 || j < 0) return;
    [order[i], order[j]] = [order[j], order[i]];
    state.whatIf.drawPlan = { ...state.whatIf.drawPlan, order };
    holdPlace(route);
  }));
  main.querySelectorAll('input[name=home-mode]').forEach((r) => r.addEventListener('change', () => { state.whatIf.homeSale.mode = r.value; holdPlace(route); }));
  main.querySelectorAll('input[name=co-mode]').forEach((r) => r.addEventListener('change', () => {
    state.whatIf.companyMode = r.value;
    if (r.value === 'fixed' && state.whatIf.companyDraw == null) state.whatIf.companyDraw = Math.round(Math.max(0, businessFlows(people(), state.records).companyCash) / 500) * 500;
    holdPlace(route);
  }));
  main.querySelectorAll('input[name=money-mode]').forEach((r) => r.addEventListener('change', () => {
    state.realMoney = r.value === 'today';
    localStorage.setItem('ff-money', r.value);
    holdPlace(() => {
      const note = $('#money-note');
      if (note) note.innerHTML = moneyNote();
      renderRetireResults();
    });
  }));
  $('#biz')?.addEventListener('change', (e) => { state.whatIf.includeBusiness = e.target.checked; renderRetireResults(); });
  $('[data-reset-whatif]')?.addEventListener('click', () => {
    state.whatIf = standardPlan(people());
    state.taxCalc = null;
    holdPlace(route);
    toast('Back to standard settings. Tap “Save as our plan” to keep them.');
  });
  // The "More" menu closes when you tap anywhere else.
  $('[data-undo-whatif]')?.addEventListener('click', () => {
    state.whatIf = state.activePlan ? planOf(state.activePlan) : null;
    state.taxCalc = null;
    holdPlace(route);
    toast(activePlan() ? `Back to “${activePlan().name}” as saved` : 'Back to your saved plan');
  });
  const results = $('#retire-results');
  const svDraw = () => { const b = $('#survivor-body'); if (b) b.innerHTML = survivorBody(); };
  results?.addEventListener('toggle', (e) => {
    if (!e.target.matches('.survivor-card')) return;
    state.survivorOpen = e.target.open;
    if (e.target.open) svDraw();
  }, true);
  results?.addEventListener('input', (e) => {
    const k = e.target.dataset?.sv;
    if (!k) return;
    state.whatIf.survivor[k] = Number(e.target.value);
    const out = results.querySelector(`[data-sv-out="${k}"]`);
    if (out) out.textContent = k === 'spend' ? `${e.target.value}%` : e.target.value;
    clearTimeout(svDraw.t);
    svDraw.t = setTimeout(svDraw, 120);
  });
  results?.addEventListener('change', (e) => {
    if (e.target.name !== 'sv-who') return;
    state.whatIf.survivor.who = e.target.value;
    state.whatIf.survivor.age = null;
    renderRetireResults();
  });
  results?.addEventListener('click', (e) => {
    const tr = e.target.closest('[data-plan-load]');
    if (!tr) return;
    state.activePlan = tr.dataset.planLoad || null;
    state.whatIf = state.activePlan ? planOf(state.activePlan) : null;
    state.taxCalc = null;
    holdPlace(route);
  });
  $('[data-plan-pick]')?.addEventListener('change', (e) => {
    state.activePlan = e.target.value || null;
    state.whatIf = state.activePlan ? planOf(state.activePlan) : null;
    state.taxCalc = null;
    holdPlace(route);
  });
  const form = $('[data-plan-form]');
  $('[data-plan-new]')?.addEventListener('click', () => { form.hidden = false; form.querySelector('input').focus(); });
  $('[data-plan-cancel]')?.addEventListener('click', () => { form.hidden = true; });
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = form.querySelector('input').value.trim().slice(0, 40);
    if (!name) return;
    const id = newId();
    state.activePlan = id;
    await saveMeta({ plans: [...savedPlans(), { id, name, savedAt: new Date().toISOString(), plan: planCopy(state.whatIf) }] });
    toast(`Saved “${name}”`);
  });
  main.querySelectorAll('.plan-menu button').forEach((b) => b.addEventListener('click', () => { state.planMoreOpen = false; const d = b.closest('details'); if (d) d.open = false; }));
  $('[data-plan-del]')?.addEventListener('click', async () => {
    const p = activePlan();
    if (!p || !confirm(`Delete the plan “${p.name}”?`)) return;
    state.activePlan = null;
    state.whatIf = null;
    await saveMeta({ plans: savedPlans().filter((x) => x.id !== p.id) });
    toast(`Deleted “${p.name}”`);
  });
  $('[data-plan-main]')?.addEventListener('click', () => { const n = activePlan().name; state.activePlan = null; saveOurPlan(state.whatIf, `“${n}” is now our plan`); });
  $('[data-save-plan]')?.addEventListener('click', async () => {
    const p = activePlan();
    if (p) {
      await saveMeta({ plans: savedPlans().map((x) => (x.id === p.id ? { ...x, savedAt: new Date().toISOString(), plan: planCopy(state.whatIf) } : x)) });
      toast(`Saved “${p.name}”`);
      return;
    }
    saveOurPlan(state.whatIf);
  });
}

async function saveOurPlan(w, msg) {
  {
    await saveMeta({
      people: people().map((p) => ({ ...p, retireAge: w.retireAges[p.id] })),
      assumptions: { ...(state.meta.assumptions || {}), growth: w.growthOverride, targetIncome: w.targetIncome, spendPattern: w.spendPattern, drawOrder: w.drawOrder, drawPlan: w.drawPlan, includeBusiness: w.includeBusiness, lumpPct: w.lumpPct, lumpAge: w.lumpAge, lumpUse: w.lumpUse, rentGrowth: w.rentGrowth, propertyGrowth: w.propertyGrowth, companyMode: w.companyMode, companyDraw: w.companyMode === 'fixed' ? w.companyDraw ?? 0 : null, homeSale: w.homeSale, spendDecline: w.spendDecline, spendDeclineFrom: w.spendDeclineFrom, careCost: w.careCost, careYears: w.careYears, workIncome: w.workIncome, workUntil: w.workUntil },
    });
    toast(msg || (w.extraPct ? 'Saved. Remember to raise your actual pension contributions too!' : 'Saved as your plan'));
  }
}

// ----- settings -----

function viewSettings() {
  const s = getSettings();
  const a = assumptions();
  const ppl = people();
  return `<h1>Settings</h1>
  <section class="card"><h2>On this device</h2>
    <label class="field"><span>Your name (shows who changed what)</span><input id="my-name" value="${esc(s.name)}"></label>
    <div id="applock-setting"></div>
    <div id="vault-setting"></div>
  </section>
  <section class="card"><div class="sec-head"><h2>People</h2><button class="btn small" data-person="">＋ Add person</button></div>
    ${ppl.length ? `<ul class="list">${ppl.map((p) => `<li class="row" data-person="${p.id}"><div class="rmain"><b>${esc(p.name)}</b><span class="muted">${p.dob ? `age ${Math.floor(ageOn(p.dob))}` : 'no date of birth'} · retires at ${esc(p.retireAge || 67)} · State Pension at ${esc(ageLabel(Number(p.spa) || statePensionAge(p.dob)?.age || 67))}${statePensionAge(p.dob) && Number(p.spa) && Math.abs(Number(p.spa) - statePensionAge(p.dob).age) >= 0.05 ? ` <span class="warn">(law says ${esc(statePensionAge(p.dob).label)})</span>` : ''}${p.salary ? ` · salary ${money(p.salary)}` : ''}${p.bonus ? ` · bonus ${money(p.bonus)}` : ''}</span></div><div class="rside">›</div></li>`).join('')}</ul>` : empty('Add the two of you.')}
  </section>
  <section class="card"><h2>Assumptions</h2>
    <form id="assume" class="form">
      <label class="field"><span>Currency</span><select name="currency">${['GBP', 'EUR', 'USD', 'AUD', 'CAD', 'NZD', 'CHF', 'ZAR'].map((c) => `<option ${currency() === c ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label class="field"><span>Investment growth (% a year, before fees)</span><input name="growth" type="number" step="0.1" value="${a.growth}"></label>
      <label class="field"><span>Inflation (% a year)</span><input name="inflation" type="number" step="0.1" value="${a.inflation}"></label>
      <label class="field"><span>Salary growth (% a year)</span><input name="salaryGrowth" type="number" step="0.1" value="${a.salaryGrowth}"></label>
      <label class="field"><span>Rent increases (% a year)</span><input name="rentGrowth" type="number" step="0.1" value="${a.rentGrowth ?? a.inflation}"></label>
      <label class="field"><span>Property values rise (% a year)</span><input name="propertyGrowth" type="number" step="0.1" value="${a.propertyGrowth ?? 3}"></label>
      <label class="field"><span>Spending in retirement (household, a year after tax, today’s money)</span><input name="targetIncome" type="number" step="500" value="${a.targetIncome}"></label>
      <label class="field"><span>Earliest age to take private pensions</span><input name="accessAge" type="number" value="${a.accessAge}"></label>
      <div class="actions"><span class="grow"></span><button class="btn primary">Save</button></div>
    </form>
  </section>
  ${shareCard()}
  ${storageCard()}
  <section class="card"><h2>Backup</h2>
    <p class="muted small">Download everything as a file, or load a backup (adds to and updates what’s here). Last downloaded on this device: <b>${lastBackup(s.household) ? dateFmt(lastBackup(s.household)) : 'never'}</b>.</p>
    <div class="actions"><button class="btn" data-export>⬇ Download backup</button><label class="btn">⬆ Load backup<input type="file" accept=".json,application/json" id="import" hidden></label></div>
  </section>
  <section class="card"><h2>AI adviser</h2>
    <label class="check"><input type="checkbox" id="ai-on" ${aiOff() ? '' : 'checked'}> Use the AI adviser<small>When it’s on, your question and a summary of your figures are sent to Claude (Anthropic) to answer it. Turn it off and nothing is sent: the Adviser tab is hidden${s.kind === 'cloud' ? ' on both your devices' : ''}. The app’s own suggestions (Retirement › Adviser) work on the device and stay.</small></label>
  </section>
  <section class="card"><h2>Household</h2>
    <p class="muted small">${esc(state.meta.name || 'Our household')} · ${s.kind === 'cloud' ? 'shared and synced' : 'saved on this device only'}</p>
    <div class="actions"><button class="btn danger" data-leave>Leave on this device</button></div>
  </section>
  <p class="muted small center">Family Finance · estimates only, not financial advice.</p>`;
}

function shareCard() {
  const s = getSettings();
  if (s.kind !== 'cloud') return '';
  return `<section class="card"><h2>Share with your partner</h2>
    <p class="muted small">Send this invite link to your partner (e.g. in a message to yourselves). Opening it adds their phone or computer to the household. Only devices that joined can see your figures.</p>
    <div class="invite"><input id="invite" readonly value="Loading…"><button class="btn small" data-copy>Copy</button></div>
    <div id="members" class="small"></div>
    <div class="actions"><button class="btn small" data-new-invite>Make a new invite link</button></div>
    <p class="muted small">A new link stops the old one working; devices that already joined stay in.</p>
  </section>`;
}

// Where the figures are kept: shared through Firebase (optionally encrypted) or on this device only.
function storageCard() {
  const s = getSettings();
  if (s.kind !== 'cloud') {
    return `<section class="card" id="storage"><h2>Where your data is kept</h2>
      <p><b>This device only.</b> Nothing is sent to the database: your figures are saved in this browser’s storage. Nobody else can see them, but they’re gone if this device is lost or its browser data is cleared, so download a backup now and then.</p>
      ${cloudConfigured() ? `<p class="muted small">Shared sync keeps the figures in Google Firebase so you both see and edit them, and you can encrypt them there with a passphrase.</p>
      <div class="actions"><button class="btn primary" data-move-cloud>Move to shared sync</button></div>` : ''}
    </section>`;
  }
  return `<section class="card" id="storage"><h2>Where your data is kept</h2>
    <p><b>Shared and synced.</b> Your figures are kept in Google Firebase so your devices see the same thing; each device also keeps a copy to work offline. Only devices that joined the household can read them through the app.</p>
    ${state.encrypted
    ? `<p class="lock-on">🔒 <b>Encrypted with your household passphrase.</b> Firebase holds only scrambled figures: names, amounts, providers, notes and plans can’t be read there, even by whoever runs the Firebase project. Each device asks for the passphrase once.</p>
      <div class="actions"><button class="btn" data-pass="change">Change passphrase…</button><button class="btn" data-pass-off>Turn off encryption</button></div>`
    : `<p class="muted small">Not encrypted: the figures are stored as plain text, which whoever runs the Firebase project can read (Google encrypts its disks and the connection). Add a passphrase to scramble them before they leave this device.</p>
      <div class="actions"><button class="btn primary" data-pass="on">🔒 Encrypt with a passphrase…</button></div>`}
    <p class="muted small">Or keep everything on this device only: nothing in the database, no sharing.</p>
    <div class="actions"><button class="btn" data-to-device>Keep on this device only…</button></div>
  </section>`;
}

function passphraseSheet(mode) {
  openSheet(`<form class="form" id="pass-form"><header class="sheet-head"><h2>${mode === 'change' ? 'Change the passphrase' : 'Encrypt with a passphrase'}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></header>
    <p class="small">Your figures will be scrambled on this device before they’re sent, and unscrambled only on devices that know the passphrase. ${mode === 'change' ? 'Each of your other devices will ask for the new one.' : 'Your partner’s device will ask for it once: tell them it in person, not in the same message as the invite link.'}</p>
    <label class="field"><span>Passphrase</span><input name="pass" type="password" autocomplete="new-password" minlength="8" required><small>At least 8 characters. A few unrelated words is easy to remember and hard to guess.</small></label>
    <label class="field"><span>Type it again</span><input name="pass2" type="password" autocomplete="new-password" required></label>
    <label class="check"><input type="checkbox" name="ok" required> I understand that if we both forget it, the figures can’t be recovered<small>Nobody can reset it, not even us. Keep it somewhere safe, and download a backup now and then.</small></label>
    <p class="warn small" data-pass-msg hidden></p>
    <div class="actions"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${mode === 'change' ? 'Change passphrase' : 'Encrypt'}</button></div></form>`);
  const f = $('#pass-form');
  f.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const msg = f.querySelector('[data-pass-msg]');
    const say = (t) => { msg.textContent = t; msg.hidden = false; };
    const pass = f.pass.value;
    if (pass.length < 8) return say('Use at least 8 characters.');
    if (pass !== f.pass2.value) return say('The two passphrases are different.');
    if (!f.ok.checked) return say('Tick the box to confirm.');
    const btn = e.submitter; if (btn) { btn.disabled = true; btn.textContent = 'Encrypting…'; }
    try {
      await store.setPassphrase(getSettings().household, pass, state.meta, state.records);
      closeSheet();
      toast(mode === 'change' ? 'Passphrase changed' : 'Encrypted');
    } catch (err) { say(`Could not encrypt: ${err.message}`); if (btn) { btn.disabled = false; btn.textContent = 'Encrypt'; } }
  });
}

function toDeviceSheet() {
  const others = people().filter((p) => p.name !== getSettings().name).map((p) => p.name).join(' & ') || 'your partner';
  openSheet(`<form class="form" id="to-device"><header class="sheet-head"><h2>Keep on this device only</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></header>
    <p class="small">Everything is copied into this device’s storage, and this device stops syncing. What should happen to the shared copy in Firebase?</p>
    <label class="check"><input type="radio" name="what" value="wipe" checked> Delete it, for both of us<small>The figures, invite links and joined devices are deleted from Firebase. ${esc(others)}’s device loses access; send them a backup if they want a copy.</small></label>
    <label class="check"><input type="radio" name="what" value="leave"> Leave it shared for ${esc(others)}<small>Only this device leaves. The shared copy stays as it is, and changes made here won’t reach it.</small></label>
    <p class="muted small">You can move back to shared sync at any time from Settings.</p>
    <p class="warn small" data-msg hidden></p>
    <div class="actions"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Move to this device</button></div></form>`);
  const f = $('#to-device');
  f.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const wipe = f.what.value === 'wipe';
    if (wipe && !confirm('Delete the shared copy from Firebase for both of you? This device keeps its copy.')) return;
    const btn = e.submitter; if (btn) btn.disabled = true;
    const id = getSettings().household;
    const nid = newId(24);
    const local = backend('local');
    const { owner: _o, ...meta } = state.meta;
    const records = state.records;
    try {
      await local.create(nid, meta);
      await local.importAll(nid, { meta, records });
      stopListening?.();
      stopListening = null;
      await (wipe ? store.wipe(id) : store.leave(id));
    } catch (err) {
      vremove(`ff:house:${nid}`);
      const m = f.querySelector('[data-msg]'); m.textContent = `Could not move: ${err.message}`; m.hidden = false;
      if (btn) btn.disabled = false;
      if (!stopListening) start();
      return;
    }
    carryOver(id, nid);
    forgetDevice(id);
    setSettings({ household: nid, kind: 'local' });
    closeSheet();
    start();
    toast(wipe ? 'Now on this device only. The shared copy is deleted.' : 'Now on this device only');
  });
}

function exportBackup() {
  const { owner: _o, ...meta } = state.meta;
  const blob = new Blob([JSON.stringify({ app: 'family-finance', version: 1, exported: new Date().toISOString(), meta, records: state.records }, null, 2)], { type: 'application/json' });
  download(blob, `family-finance-${new Date().toISOString().slice(0, 10)}.json`);
  markBackup(getSettings().household);
}

// On this device only and no recent backup: a reminder on the Home page.
// No Face ID lock on a device that has it: recommend it on the Home page.
const LOCK_SNOOZE = 'ff:applock-snooze';
function showLockBanner() {
  const el = $('#lock-banner');
  const show = !!getSettings().household && state.ready && !state.locked && state.member
    && !lockSettings() && !vaultOn() && appLock.canBio && Date.now() >= Number(localStorage.getItem(LOCK_SNOOZE) || 0);
  if (!show) { el.hidden = true; el.innerHTML = ''; return; }
  if (!el.hidden) return;
  const name = biometricName();
  el.innerHTML = `<p><b>🔒 Sensitive figures: turn on ${esc(name)}.</b> <span>Anyone holding your unlocked ${appLock.phone ? 'phone' : 'device'} could open your pensions, savings and salaries.</span></p>
    <button class="btn small primary" data-lock-on>Turn on</button><button class="iconbtn" data-lock-later aria-label="Not now" title="Not now">✕</button>`;
  el.hidden = false;
  $('[data-lock-on]', el).addEventListener('click', turnOnLock);
  $('[data-lock-later]', el).addEventListener('click', () => {
    localStorage.setItem(LOCK_SNOOZE, String(Date.now() + 7 * 864e5));
    showLockBanner();
    toast('We’ll remind you in a week. It’s also in Settings › On this device.');
  });
}

async function turnOnLock() {
  const name = biometricName();
  try {
    saveLockSettings(await createLock(getSettings().name));
    toast(`Locked with ${name} from now on`);
  } catch (err) {
    toast(`Could not turn on ${name}${err?.name === 'NotAllowedError' ? ' (cancelled)' : `: ${err.message}`}`);
  }
  showLockButton();
  showLockBanner();
  if (route.last === 'settings') { route.last = null; route(); }
}

function backupNag() {
  const s = getSettings();
  if (s.kind === 'cloud' || !state.records.length) return '';
  const last = lastBackup(s.household);
  const days = last ? Math.floor((Date.now() - Date.parse(last)) / 864e5) : null;
  if (days !== null && days < 30) return '';
  return `<section class="card nag backup-nag"><p><b>Your figures are only on this device.</b> ${days === null ? 'You haven’t downloaded a backup yet.' : `Your last backup was ${days} days ago.`} If this device is lost or its browser data is cleared, they’re gone.</p>
    <div class="actions"><button class="btn primary" data-backup>⬇ Download backup</button></div></section>`;
}

// The Face ID lock: a setting for this device only.
async function lockSettingHtml() {
  if (vaultOn()) return '';
  const on = lockSettings();
  const name = biometricName();
  if (!on && !(await biometricsAvailable())) return '';
  const opts = [[0, 'straight away'], [1, 'after 1 minute'], [5, 'after 5 minutes'], [15, 'after 15 minutes']];
  return `<label class="check"><input type="checkbox" id="applock-on" ${on ? 'checked' : ''}> Lock the app with ${esc(name)}<small>Asks for ${esc(name)} (or your device passcode) when the app opens and when you come back to it, and hides your figures in the app switcher. This device only; your partner can turn it on for theirs.</small></label>
    ${on ? `<label class="field"><span>Lock again when I leave the app</span><select id="applock-after">${opts.map(([v, t]) => `<option value="${v}" ${Number(on.after ?? 1) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` : ''}`;
}
async function bindLockSetting() {
  const box = $('#applock-setting');
  if (!box) return;
  box.innerHTML = await lockSettingHtml();
  const name = biometricName();
  $('#applock-on')?.addEventListener('change', async (e) => {
    const want = e.target.checked;
    e.target.disabled = true;
    try {
      if (want) {
        saveLockSettings(await createLock(getSettings().name));
        toast(`Locked with ${name} from now on`);
      } else {
        await verifyUser();
        saveLockSettings(null);
        toast(`${name[0].toUpperCase()}${name.slice(1)} lock turned off`);
      }
    } catch (err) {
      toast(want ? `Could not turn on ${name}${err?.name === 'NotAllowedError' ? ' (cancelled)' : `: ${err.message}`}` : `${name[0].toUpperCase()}${name.slice(1)} didn’t confirm it’s you, so the lock stays on`);
    }
    showLockButton();
    showLockBanner();
    bindLockSetting();
  });
  $('#applock-after')?.addEventListener('change', (e) => { saveLockSettings({ ...lockSettings(), after: Number(e.target.value) }); toast('Saved'); });
}

async function bindSettings() {
  const s = getSettings();
  bindLockSetting();
  bindVaultSetting();
  $('#my-name').addEventListener('change', (e) => { setSettings({ name: e.target.value.trim() }); toast('Saved'); });
  main.querySelectorAll('[data-person]').forEach((b) => b.addEventListener('click', () => editPerson(b.dataset.person)));
  $('#assume').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const n = (k) => Number(f[k].value);
    saveMeta({ currency: f.currency.value, assumptions: { ...(state.meta.assumptions || {}), growth: n('growth'), inflation: n('inflation'), salaryGrowth: n('salaryGrowth'), targetIncome: n('targetIncome'), accessAge: n('accessAge'), rentGrowth: n('rentGrowth'), propertyGrowth: n('propertyGrowth') } });
    state.whatIf = null;
    toast('Saved');
  });
  $('[data-export]').addEventListener('click', () => { exportBackup(); route.last = null; route(); toast('Backup downloaded'); });
  $('#ai-on').addEventListener('change', (e) => { saveMeta({ aiOff: !e.target.checked }); toast(e.target.checked ? 'AI adviser on' : 'AI adviser off: nothing is sent'); });
  main.querySelectorAll('[data-pass]').forEach((b) => b.addEventListener('click', () => passphraseSheet(b.dataset.pass)));
  $('[data-pass-off]')?.addEventListener('click', async (e) => {
    if (!confirm('Turn off encryption? Your figures will be stored in Firebase as plain text again.')) return;
    e.target.disabled = true;
    try { await store.setPassphrase(s.household, null, state.meta, state.records); toast('Encryption turned off'); } catch (err) { toast(`Could not turn off: ${err.message}`); e.target.disabled = false; }
  });
  $('[data-to-device]')?.addEventListener('click', toDeviceSheet);
  $('#import').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'family-finance') throw new Error('not a Family Finance backup');
      await store.importAll(s.household, data);
      toast(`Loaded ${data.records?.length || 0} items`);
    } catch (err) { toast(`Could not load: ${err.message}`); }
  });
  $('[data-leave]').addEventListener('click', () => {
    if (!confirm(s.kind === 'cloud' ? 'Remove the household from this device? It stays shared for your partner, and you can rejoin with an invite link.' : 'Remove the household from this device? Everything in it will be deleted unless you downloaded a backup.')) return;
    forgetDevice(s.household);
    setSettings({ household: '', kind: '' });
    location.hash = '#/home';
    start();
  });
  $('[data-move-cloud]')?.addEventListener('click', async () => {
    try {
      const id = newId(24);
      const cloud = backend('cloud');
      const { owner: _o, ...meta } = state.meta;
      await cloud.create(id, meta);
      await cloud.importAll(id, { meta, records: state.records });
      carryOver(s.household, id);
      forgetDevice(s.household);
      setSettings({ household: id, kind: 'cloud' });
      toast('Moved to shared sync. Invite your partner, or encrypt it with a passphrase.');
      start();
    } catch (err) { toast(`Could not move: ${err.message}`); }
  });
  if (s.kind === 'cloud') {
    const inv = $('#invite');
    const show = (code) => { inv.value = `${location.origin}${location.pathname}#/join/${s.household}/${code}`; };
    store.inviteCode(s.household).then(show).catch((err) => { inv.value = `Could not load (${err.message})`; });
    $('[data-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(inv.value); toast('Copied'); } catch { inv.select(); }
    });
    $('[data-new-invite]').addEventListener('click', async () => {
      if (!confirm('Make a new invite link? The old one stops working.')) return;
      try { show(await store.resetInvite(s.household)); toast('New link made'); } catch (err) { toast(err.message); }
    });
    try {
      const [list, me] = await Promise.all([store.members(s.household), store.myUid()]);
      $('#members').innerHTML = `<p><b>Devices in the household (${list.length})</b></p><ul class="list">${list.map((m) => `<li class="row"><div class="rmain"><b>${esc(m.name || 'Unnamed device')}${m.uid === me ? ' (this device)' : ''}</b><span class="muted">joined ${dateFmt(m.at)}</span></div>${m.uid !== me ? `<button class="btn small danger" data-remove="${m.uid}">Remove</button>` : ''}</li>`).join('')}</ul>`;
      $('#members').querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('Remove this device from the household?')) return;
        await store.removeMember(s.household, b.dataset.remove);
        b.closest('li').remove();
      }));
    } catch { /* offline */ }
  }
}

function editPerson(id) {
  const existing = people().find((p) => p.id === id);
  const p = existing || { id: newId(10), retireAge: 67, spa: '', statePension: 12548 };
  const legal0 = statePensionAge(p.dob);
  openSheet(`<form class="form"><header class="sheet-head"><h2>${existing ? 'Edit' : 'Add'} person</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></header>
    <label class="field"><span>Name</span><input name="name" value="${esc(p.name)}" required></label>
    <label class="field"><span>Date of birth</span><input name="dob" type="date" value="${esc(p.dob)}"></label>
    <label class="field"><span>Gross salary (a year)</span><input name="salary" type="number" step="100" value="${esc(p.salary)}"></label>
    <label class="field"><span>Projected annual bonus</span><input name="bonus" type="number" step="100" value="${esc(p.bonus)}"><small>Your best estimate of this year’s bonus before tax. Leave blank if none.</small></label>
    <label class="check"><input type="checkbox" name="bonusPensionable" ${p.bonusPensionable ? 'checked' : ''}> Pension contributions are also paid on the bonus<small>Tick if your workplace pension takes its % from bonuses too (check your payslip or scheme rules).</small></label>
    <label class="field"><span>Planned retirement age</span><input name="retireAge" type="number" value="${esc(p.retireAge)}"></label>
    <label class="field"><span>State pension a year (today’s money)</span><input name="statePension" type="number" step="1" value="${esc(p.statePension)}"><small>Full new state pension is £12,547.60 a year from April 2026. Check yours at gov.uk/check-state-pension. Put 0 if none.</small></label>
    <label class="field"><span>State pension age</span><input name="spa" type="number" step="any" min="55" max="75" value="${esc(p.spa === '' || p.spa === undefined ? legal0?.age ?? '' : p.spa)}" placeholder="from date of birth"><small data-spa-hint></small></label>
    <div class="actions">${existing ? '<button type="button" class="btn danger" data-del>Remove</button>' : ''}<span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
  const form = $('form', sheetBody);
  form.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  // The State Pension age comes from the date of birth (the same for men and women).
  let legal = legal0;
  const spaHint = () => {
    const h = $('[data-spa-hint]', form);
    const v = Number(form.elements.spa.value);
    if (!legal) { h.textContent = 'Add a date of birth to fill this in from the current law.'; return; }
    const same = Math.abs(v - legal.age) < 0.05;
    h.innerHTML = `Current law for this date of birth: <b>${legal.label}</b> (from ${dateFmt(legal.date)}), the same for men and women.${same ? '' : ` <button type="button" class="linkbtn" data-use-spa>Use ${legal.label}</button>`} Check yours at gov.uk/state-pension-age.`;
    $('[data-use-spa]', form)?.addEventListener('click', () => { form.elements.spa.value = legal.age; spaHint(); });
  };
  form.elements.dob.addEventListener('change', () => {
    const before = legal;
    legal = statePensionAge(form.elements.dob.value);
    const cur = Number(form.elements.spa.value);
    // Follow the date of birth unless an age of their own has been typed in.
    if (legal && (!form.elements.spa.value || cur === 67 || (before && Math.abs(cur - before.age) < 0.05))) form.elements.spa.value = legal.age;
    spaHint();
  });
  form.elements.spa.addEventListener('input', spaHint);
  spaHint();
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = form.elements;
    const n = (k) => (f[k].value === '' ? '' : Number(f[k].value));
    const next = { ...p, name: f.name.value.trim(), dob: f.dob.value, salary: n('salary'), bonus: n('bonus'), bonusPensionable: f.bonusPensionable.checked, retireAge: n('retireAge') || 67, statePension: n('statePension'), spa: n('spa') || statePensionAge(f.dob.value)?.age || 67 };
    if (!next.name) return;
    saveMeta({ people: existing ? people().map((x) => (x.id === p.id ? next : x)) : [...people(), next] });
    state.whatIf = null;
    closeSheet();
  });
  $('[data-del]', form)?.addEventListener('click', () => {
    if (!confirm(`Remove ${p.name}?`)) return;
    saveMeta({ people: people().filter((x) => x.id !== p.id) });
    state.whatIf = null;
    closeSheet();
  });
}

// ---------- calendar export ----------

function icsFor(list) {
  const d = (iso) => iso.replace(/-/g, '');
  const escI = (s) => String(s).replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const ev = list.map((r) => {
    const next = new Date(`${r.date}T00:00:00`);
    next.setDate(next.getDate() + 1);
    return ['BEGIN:VEVENT', `UID:${r.id}-${r.date}@family-finance`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d(r.date)}`, `DTEND;VALUE=DATE:${d(next.toISOString().slice(0, 10))}`,
      `SUMMARY:${escI(`Renewal: ${r.what}`)}`, `DESCRIPTION:${escI(`${r.detail} (${r.scope}). Shop around before it renews.`)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P30D', `DESCRIPTION:${escI(r.what)} renews in 30 days`, 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P7D', `DESCRIPTION:${escI(r.what)} renews in 7 days`, 'END:VALARM', 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Finance//EN', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n');
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------- setup (no household on this device yet) ----------

function viewSetup(joinError = '') {
  const s = getSettings();
  return `<div class="setup">
    <h1>Family Finance</h1>
    <p>Your pensions, savings, rental properties, insurance renewals and bucket list in one place, shared between the two of you.</p>
    ${joinError ? `<p class="warn">${esc(joinError)}</p>` : ''}
    <form id="create" class="card form">
      <h2>Start your household</h2>
      <label class="field"><span>Your name</span><input name="me" value="${esc(s.name)}" required></label>
      <label class="field"><span>Your partner’s name</span><input name="partner"></label>
      ${cloudConfigured() ? '<label class="check"><input type="checkbox" name="local"> Just try it on this device (no sharing)</label>' : ''}
      <div class="actions"><span class="grow"></span><button class="btn primary">Create</button></div>
    </form>
    <form id="join" class="card form">
      <h2>Join your partner</h2>
      <p class="muted small">Paste the invite link from Settings on their device.</p>
      <label class="field"><span>Your name</span><input name="me" value="${esc(s.name)}"></label>
      <label class="field"><span>Invite link</span><input name="link" placeholder="https://…#/join/…"></label>
      <div class="actions"><span class="grow"></span><button class="btn">Join</button></div>
    </form>
  </div>`;
}

function bindSetup() {
  $('#create').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const me = f.me.value.trim();
    if (!me) return;
    setSettings({ name: me });
    const kind = cloudConfigured() && !f.local?.checked ? 'cloud' : 'local';
    const id = newId(24);
    const mk = (name) => ({ id: newId(10), name, retireAge: 67, spa: '', statePension: 12548 });
    const meta = { name: 'Our household', currency: 'GBP', people: [mk(me), ...(f.partner.value.trim() ? [mk(f.partner.value.trim())] : [])], assumptions: { ...DEFAULT_ASSUMPTIONS }, created: new Date().toISOString() };
    const btn = e.submitter; if (btn) btn.disabled = true;
    try {
      await backend(kind).create(id, meta);
      setSettings({ household: id, kind });
      location.hash = '#/settings';
      start();
      toast(kind === 'cloud' ? 'Created. Add dates of birth and salaries, then invite your partner.' : 'Created');
    } catch (err) { toast(`Could not create: ${err.message}`); if (btn) btn.disabled = false; }
  });
  $('#join').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    if (f.me.value.trim()) setSettings({ name: f.me.value.trim() });
    const m = f.link.value.match(/#\/join\/([0-9A-Za-z]{20,40})\/([0-9A-Za-z]{20,40})/);
    if (!m) { toast('That doesn’t look like an invite link'); return; }
    joinHousehold(m[1], m[2]);
  });
}

async function joinHousehold(id, code) {
  if (!cloudConfigured()) { toast('Sharing is not set up in this copy of the app'); return; }
  main.innerHTML = '<p class="center muted">Joining…</p>';
  try {
    await backend('cloud').join(id, code);
    setSettings({ household: id, kind: 'cloud' });
    history.replaceState(null, '', '#/home');
    start();
    toast('Joined. You now see the same figures.');
  } catch (err) {
    history.replaceState(null, '', '#/home');
    main.innerHTML = viewSetup(err.code === 'permission-denied' ? 'That invite link has expired. Ask for a new one.' : `Could not join: ${err.message}`);
    bindSetup();
  }
}

// ----- the adviser chat -----

const KEY_STORE = 'ff:anthropicKey';
const chatKey = () => `ff:chat:${getSettings().household}`;
const chat = { log: null, busy: false, controller: null, household: '' };

function chatLog() {
  const hid = getSettings().household;
  if (chat.household !== hid || !chat.log) {
    chat.household = hid;
    try { chat.log = JSON.parse(vget(chatKey()) || '[]'); } catch { chat.log = []; }
  }
  return chat.log;
}
function saveChat() {
  const keep = chat.log.filter((m) => !m.pending && !m.error).slice(-40);
  try { vset(chatKey(), JSON.stringify(keep)); } catch { /* storage full or locked: keep in memory */ }
}
const sharedAdviser = () => !!aiProxyUrl && getSettings().kind === 'cloud';
const ownKey = () => vget(KEY_STORE) || '';

async function adviserAuth() {
  if (sharedAdviser()) return { baseURL: aiProxyUrl, apiKey: await idToken(), headers: { 'x-household-id': getSettings().household } };
  if (ownKey()) return { apiKey: ownKey() };
  return null;
}

/** The plan the adviser talks about: the retirement screen's sliders if set, else the saved plan. */
function currentPlan() {
  if (state.whatIf) return { a: whatIfAssumptions(), whatIf: true };
  if (!people().length) return { a: assumptions(), whatIf: false };
  return { a: whatIfAssumptions(planOf(null)), whatIf: false };
}

function starters() {
  const list = ['Are we on track to retire when we planned?', 'How can we pay less tax this year?', 'How much could we safely spend each year in retirement?', 'Should we overpay the mortgage or put more into pensions?'];
  if (ofKind('property').length) list.push('How should we take money out of the rental business?');
  if (state.records.some((r) => isBusinessAccount(r) && r.type === 'dla')) list.push('What should we do with the director’s loan?');
  list.push('What would you change about our plan?');
  return list;
}

const bubble = (m) => `<li class="msg ${m.role === 'user' ? 'me' : 'bot'}${m.error ? ' error' : ''}"><div class="bubble">${m.role === 'user' ? esc(m.text)
  : m.pending && !m.text ? '<span class="typing">Thinking about your figures…</span>'
    : `${renderMarkdown(m.text)}${m.sources?.length ? `<div class="sources small">Sources: ${m.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a>`).join(' · ')}</div>` : ''}`}</div></li>`;

function viewAsk() {
  if (aiOff()) {
    return `<h1>Ask the adviser</h1><section class="card"><h2>The AI adviser is turned off</h2><p>Nothing about your figures is sent to an AI service. You can turn it back on in <a href="#/settings">Settings</a>. The app’s own suggestions are still under <a href="#/retire/adviser">Retirement › Adviser</a>.</p></section>`;
  }
  const log = chatLog();
  const can = sharedAdviser() || ownKey();
  const setup = can ? '' : `<section class="card">
    <h2>Turn on the adviser</h2>
    <p>${aiProxyUrl ? 'The adviser uses your shared AI server, which works for households shared through sync. This household is kept on this device only, so it needs' : 'The adviser needs'} an Anthropic API key, saved on this device only (never in the household data).</p>
    <form id="key-form" class="invite"><input name="key" type="password" autocomplete="off" placeholder="sk-ant-…" aria-label="Anthropic API key"><button class="btn primary">Save key</button></form>
  </section>`;
  return `<div class="page-head"><h1>Ask the adviser</h1>${log.length ? '<button class="btn small" data-chat-clear title="Clear this conversation and start again">＋ New chat</button>' : ''}</div>
  ${setup}
  <section class="card chat">
    <p class="muted small">Ask anything about your money: pensions, tax, the property business, spending in retirement. Answers use the figures in this app and the UK rules for ${RULES.taxYear}. Your figures are sent to Claude (Anthropic) to answer; the conversation is kept on this device. Guidance, not regulated financial advice.${wideScreen() ? ' On a computer the adviser also sits beside every page, so you can ask while you look at the figures.' : ''}</p>
    ${chatPane(can, starters())}
  </section>`;
}
// The conversation, the starter questions and the question box: on the Adviser page
// and in the panel beside other pages.
function chatPane(can, list, placeholder = 'e.g. Should Sam pay more into the pension this year?') {
  const log = chatLog();
  return `<ul class="chat-log" id="chat-log" aria-live="polite">${log.map(bubble).join('')}</ul>
    ${log.length ? '' : `<div class="chat-starters">${list.map((q) => `<button class="chip" data-ask="${esc(q)}" ${can ? '' : 'disabled'}>${esc(q)}</button>`).join('')}</div>`}
    <form id="chat-form" class="chat-input">
      <textarea name="q" rows="2" placeholder="${esc(placeholder)}" aria-label="Your question" ${can ? '' : 'disabled'}>${esc(chat.draft || '')}</textarea>
      <button class="btn primary" id="chat-send" ${can ? '' : 'disabled'}>${chat.busy ? 'Stop' : 'Ask'}</button>
    </form>`;
}

// ---------- the adviser beside every page (computers) ----------
const DOCK_KEY = 'ff:dock';
const dockEl = () => document.getElementById('dock');
const wideScreen = () => window.matchMedia('(min-width: 1200px)').matches;
const dockWanted = () => localStorage.getItem(DOCK_KEY) !== 'closed';
// What the person is looking at, so the adviser can talk about it.
function viewingText() {
  const v = route.last;
  const tabName = { overview: 'Overview', assets: 'Assets', tax: 'Income & tax', adviser: 'Adviser suggestions', bucket: 'Bucket list' }[state.retireTab || 'overview'];
  return {
    home: 'the Home page (a summary of everything)',
    personal: 'the Personal page (savings, pensions, mortgage and debts, insurance, spending now)',
    retire: `the Retirement planner, ${tabName} tab, with the plan settings as shown on screen`,
    business: 'the Business page (the rental properties and the property company)',
    sims: 'the Simulations page (living abroad, or a UK base with travel)',
  }[v] || '';
}
function dockStarters() {
  const v = route.last;
  const list = {
    retire: ['Explain what I’m looking at', 'Will our money last, and what could go wrong?', 'How could we pay less tax in retirement?'],
    personal: ['Explain what I’m looking at', 'Should we overpay the mortgage or put more into pensions?', 'Is our spending now on track for retirement?'],
    business: ['Explain what I’m looking at', 'How should we take money out of the company?', 'Which property earns the least for its value?'],
    sims: ['Explain what I’m looking at', 'What would moving abroad change for our tax?'],
  }[v];
  return list || ['Explain what I’m looking at', 'Are we on track to retire when we planned?', 'What should we do first this year?'];
}
// Show, hide or redraw the panel after a page change. It is kept as it is while you
// move between pages, so what you're typing and the answer coming in stay put.
function syncDock(view, redraw = false) {
  const dock = dockEl();
  if (!dock) return;
  const usable = state.ready && !state.locked && state.member && !aiOff() && wideScreen() && view && !['settings', 'ask'].includes(view);
  const open = usable && dockWanted();
  document.body.classList.toggle('has-dock', !!open);
  document.body.classList.toggle('dock-closed', !!usable && !open);
  dock.hidden = !usable;
  if (!usable || !open) {
    const q = dock.querySelector('textarea');
    if (q?.value) chat.draft = q.value;
    dock.innerHTML = usable ? '<button class="dock-tab" data-dock-open title="Ask the adviser while you look at the figures">💬 Adviser</button>' : '';
    dock.querySelector('[data-dock-open]')?.addEventListener('click', () => { localStorage.setItem(DOCK_KEY, 'open'); syncDock(route.last, true); });
    return;
  }
  if (!redraw && dock.querySelector('.dock-panel')) {
    // Same conversation: only the starter questions follow the page.
    const st = dock.querySelector('.chat-starters');
    if (st) { st.innerHTML = dockStarters().map((q) => `<button class="chip" data-ask="${esc(q)}">${esc(q)}</button>`).join(''); st.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => sendQuestion(b.dataset.ask))); }
    return;
  }
  const can = sharedAdviser() || ownKey();
  const q = dock.querySelector('textarea');
  if (q?.value) chat.draft = q.value;
  dock.innerHTML = `<section class="dock-panel" aria-label="Adviser">
    <div class="dock-head"><b>Adviser</b>
      ${chatLog().length ? '<button class="btn small" data-chat-clear title="Clear this conversation and start again">＋ New</button>' : ''}
      <a class="btn small" href="#/ask" title="Open the adviser full size">Full page</a>
      <button class="iconbtn" data-dock-close aria-label="Hide the adviser" title="Hide">✕</button></div>
    ${can ? '<p class="muted small dock-note">Ask about what’s on screen: answers use your figures, including plan changes you haven’t saved. Guidance, not regulated advice.</p>'
    : '<p class="small dock-note">To use the adviser, add an API key on the <a href="#/ask">Adviser</a> page.</p>'}
    ${chatPane(can, dockStarters(), 'Ask about what you’re looking at…')}
  </section>`;
  dock.querySelector('[data-dock-close]').addEventListener('click', () => { localStorage.setItem(DOCK_KEY, 'closed'); syncDock(route.last, true); });
  bindChat(dock);
}
// Redraw just the chat, wherever it is.
window.matchMedia('(min-width: 1200px)').addEventListener('change', () => syncDock(route.last, true));
function redrawChat() {
  if (route.last === 'ask') { route.last = null; route(); } else syncDock(route.last, true);
}

function bindAsk() { bindChat(main); }
function bindChat(root) {
  const form = $('#chat-form', root);
  if (!form) return;
  if (chat.draft) { chat.draft = ''; form.q.focus(); const n = form.q.value.length; form.q.setSelectionRange(n, n); }
  const q = form.q;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (chat.busy) { chat.controller?.abort(); return; }
    sendQuestion(q.value);
  });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  root.querySelectorAll('[data-ask]').forEach((b) => b.addEventListener('click', () => sendQuestion(b.dataset.ask)));
  $('[data-chat-clear]', root)?.addEventListener('click', () => {
    if (!confirm('Start a new chat? This conversation will be cleared from this device.')) return;
    if (chat.busy) chat.controller?.abort();
    chat.log = [];
    saveChat();
    redrawChat();
  });
  $('#key-form', root)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const key = e.target.key.value.trim();
    if (!/^sk-ant-/.test(key)) { toast('That doesn’t look like an Anthropic key (sk-ant-…)'); return; }
    vset(KEY_STORE, key);
    route.last = null;
    route();
  });
  scrollChat();
}

function scrollChat() {
  const log = $('#chat-log');
  if (!log) return;
  // In the panel the conversation scrolls on its own; don't move the page.
  if (log.closest('#dock')) log.scrollTop = log.scrollHeight;
  else log.lastElementChild?.scrollIntoView({ block: 'end', behavior: 'instant' });
}

function drawLast() {
  const el = $('#chat-log');
  if (!el) return;
  const m = chat.log[chat.log.length - 1];
  const li = el.lastElementChild;
  if (li && m) li.outerHTML = bubble(m);
  scrollChat();
}

async function sendQuestion(text) {
  if (aiOff()) return;
  const question = String(text || '').trim();
  if (!question || chat.busy) return;
  const auth = await adviserAuth().catch((err) => { toast(err.message); return null; });
  if (!auth) { if (!sharedAdviser() && !ownKey()) toast('Add an API key first'); return; }
  const log = chatLog();
  const history = log.filter((m) => !m.error && !m.pending).map((m) => ({ role: m.role, text: m.text }));
  log.push({ role: 'user', text: question });
  const reply = { role: 'assistant', text: '', pending: true };
  log.push(reply);
  chat.busy = true;
  chat.controller = new AbortController();
  const viewing = route.last === 'ask' ? '' : viewingText();
  // The question is sent: empty the box, so the redraw doesn't keep it as a draft.
  chat.draft = '';
  document.querySelectorAll('#chat-form textarea').forEach((t) => { t.value = ''; });
  redrawChat();
  const plan = currentPlan();
  const context = buildContext({ meta: state.meta, records: state.records, assumptions: plan.a, whatIf: plan.whatIf, viewing });
  let frame = 0;
  try {
    const content = await ask(auth, {
      context, history, question, signal: chat.controller.signal,
      onText: (soFar) => {
        reply.text = soFar;
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; drawLast(); });
      },
    });
    const { text, sources } = answerFrom(content);
    if (!text && !reply.text) reply.error = true;
    reply.text = text || reply.text || emptyAnswerText(content.stopReason);
    reply.sources = sources;
  } catch (err) {
    reply.error = true;
    reply.text = reply.text && err?.name === 'AbortError' ? `${reply.text}\n\n*(stopped)*` : errorText(err);
  } finally {
    cancelAnimationFrame(frame);
    delete reply.pending;
    chat.busy = false;
    chat.controller = null;
    saveChat();
    redrawChat();
  }
}

// ---------- simulations: living abroad, or a UK base and travel ----------

const STYLES = [['modest', 'Modest'], ['comfortable', 'Comfortable'], ['generous', 'Generous']];
const savedSims = () => (Array.isArray(state.meta.sims) ? state.meta.sims : []);
// The household's planned retirement year (both retired), for a sensible move year.
// The saved plan a scenario starts from: one of your named plans, or "our plan" (null).
const simBase = (sim) => (sim?.basePlan && savedPlans().some((p) => p.id === sim.basePlan) ? sim.basePlan : null);
const basePlanName = (id) => (id ? savedPlans().find((p) => p.id === id)?.name || 'Our plan' : 'Our plan');
// The year you've both retired on that plan.
const planRetireYear = (id = null) => {
  const ppl = people();
  if (!ppl.length) return new Date().getFullYear() + 1;
  const w = planOf(id);
  const y0 = new Date().getFullYear();
  return Math.max(...ppl.map((p) => y0 + Math.max(0, Math.ceil((Number(w.retireAges?.[p.id] ?? p.retireAge) || 67) - (ageOn(p.dob) ?? 40)))));
};
function newSim(kind = 'abroad', country = 'pt') {
  return kind === 'travel'
    ? { kind, name: '', style: 'comfortable', trips: [{ country: 'es', months: 2 }, { country: 'th', months: 1 }], savePct: 25, until: 80 }
    : { kind, name: '', country, from: planRetireYear(), style: 'comfortable', monthly: '', home: 'keep', letRent: 1500, fxShift: 0, regime: 'none', status: {}, remit: 100 };
}
const simDraft = () => state.sim || (state.sim = newSim());

/** The saved plan, changed by a simulation. */
function simAssumptions(sim) {
  const a = { ...whatIfAssumptions(planOf(simBase(sim))) };
  if (sim.kind === 'travel') {
    const ukMonthly = num0(a.targetIncome) / 12;
    const oldest = Math.max(...people().map((p) => ageOn(p.dob) ?? 60));
    const c = travelCost({ trips: sim.trips, style: sim.style, ukMonthly, savePct: num0(sim.savePct), age: oldest + Math.max(0, planRetireYear(simBase(sim)) - new Date().getFullYear()) });
    a.travel = { amount: c.total, until: num0(sim.until) || 80 };
    return { a, cost: c };
  }
  const c = countryOf(sim.country);
  const monthly = num0(sim.monthly) || c.cost[sim.style] || c.cost.comfortable;
  a.abroad = {
    country: c, from: num0(sim.from) || planRetireYear(simBase(sim)), spend: monthly * 12, regime: sim.regime || 'none',
    status: sim.status || {}, remit: Math.min(100, Math.max(0, num0(sim.remit ?? 100))) / 100, fxShift: num0(sim.fxShift) / 100,
    letRent: sim.home === 'let' ? num0(sim.letRent) : 0, coWindow: !!sim.coWindow,
  };
  if (sim.home === 'sell') a.homeSale = { mode: 'rent', year: a.abroad.from, rent: 0 };
  else if (a.homeSale && num0(a.homeSale.year) >= a.abroad.from) a.homeSale = null;
  return { a, country: c, monthly };
}
const num0 = (v) => Number(v) || 0;

function simTitle(sim) {
  if (sim.name) return sim.name;
  if (sim.kind === 'travel') return `UK base + ${sim.trips.filter((t) => countryOf(t.country)).map((t) => `${countryOf(t.country).name.split(' ')[0]} ${t.months}m`).join(', ')}`;
  const c = countryOf(sim.country);
  return `Move to ${c ? c.name : '?'} in ${sim.from}`;
}

// The figures the page and the comparison table show for one projection.
function simFigures(proj, from) {
  const s = proj.summary;
  const endY = proj.years[proj.years.length - 1];
  const firstAbroad = proj.years.find((y) => y.year >= (from || s.retireYear) && y.year >= s.retireYear && y.tax !== undefined) || proj.years.find((y) => y.year === s.retireYear);
  const ty = firstAbroad || endY;
  return {
    lasts: !s.ranOut, ranOut: s.ranOut, shortfall: s.shortfall,
    year: ty.year, spendReal: ty.spend / ty.deflate, taxReal: (ty.tax || 0) / ty.deflate,
    ukTaxReal: ty.taxBy ? Object.values(ty.taxBy).reduce((t, r) => t + (r.uk ?? r.tax ?? 0), 0) / ty.deflate : (ty.tax || 0) / ty.deflate,
    localTaxReal: ty.taxBy ? Object.values(ty.taxBy).reduce((t, r) => t + (r.local || 0), 0) / ty.deflate : 0,
    atRetireReal: s.totalAtRetireReal, endReal: endY.total / endY.deflate, endYear: endY.year,
    lifetimeTax: s.lifetimeTax, abroad: s.abroad,
  };
}

function viewSims() {
  const sim = simDraft();
  const list = savedSims();
  return `<div class="page-head"><h1>Simulations</h1></div>
  <p class="muted">Try a different retirement on your real figures: living abroad, or keeping a base in the UK and travelling for part of the year. Each one starts from a saved plan (retirement ages, pensions, the company, spending pattern): our plan, or another you pick under “Based on”. Nothing here changes your plans.</p>
  ${list.length ? `<section class="card"><h2>Saved scenarios</h2><div class="chips">${list.map((x) => `<button class="chip ${state.sim?.id === x.id ? 'on' : ''}" data-sim-open="${esc(x.id)}">${x.kind === 'travel' ? '✈️' : esc(countryOf(x.country)?.flag || '🌍')} ${esc(simTitle(x))}</button>`).join('')}</div>${simCompare()}</section>` : ''}
  <section class="card sim-edit">
    <div class="seg" role="tablist" aria-label="Kind of scenario">
      <button role="tab" data-sim-kind="abroad" aria-selected="${sim.kind === 'abroad'}">🌍 Live abroad</button>
      <button role="tab" data-sim-kind="travel" aria-selected="${sim.kind === 'travel'}">✈️ UK base + travel</button>
    </div>
    <form id="sim-form" class="form">${simBaseField(sim)}${sim.kind === 'travel' ? simTravelFields(sim) : simAbroadFields(sim)}</form>
    <div class="actions">
      <button class="btn primary" data-sim-save>${sim.id ? 'Save changes' : 'Save scenario'}</button>
      ${sim.id ? '<button class="btn" data-sim-copy>Save as new</button><button class="btn danger" data-sim-del>Delete</button>' : ''}
      <span class="grow"></span>
      <button class="btn" data-sim-ask ${aiOff() ? 'hidden' : ''}>💬 Ask the adviser about this</button>
    </div>
  </section>
  <div id="sim-results"></div>`;
}

function simBaseField(sim) {
  const plans = savedPlans();
  if (!plans.length) return '';
  const id = simBase(sim) || '';
  const w = planOf(id || null);
  const ppl = people();
  const lost = sim.basePlan && !id;
  return `<label class="field sim-base"><span>Based on</span><select name="basePlan">
      <option value="" ${id ? '' : 'selected'}>Our plan</option>
      ${plans.map((p) => `<option value="${esc(p.id)}" ${p.id === id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
    </select><small>${lost ? 'The plan this scenario used was deleted: it now uses our plan. ' : ''}Retiring at ${ppl.map((p) => `${esc(p.name)} ${w.retireAges?.[p.id] ?? p.retireAge}`).join(', ')} · ${money(w.targetIncome)} a year in the UK. The scenario changes where you live and spend; everything else comes from this plan.</small></label>`;
}

function simAbroadFields(sim) {
  const c = countryOf(sim.country) || COUNTRIES[0];
  const ppl = people();
  const y0 = new Date().getFullYear();
  return `<div class="grid2">
    <label class="field"><span>Country</span><select name="country">${COUNTRIES.map((x) => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${x.flag} ${esc(x.name)}</option>`).join('')}</select><small>${esc(c.places)}</small></label>
    <label class="field"><span>Move in</span><input name="from" type="number" min="${y0}" max="${y0 + 40}" value="${esc(sim.from)}"><small>${esc(basePlanName(simBase(sim)))} has you both retired in ${planRetireYear(simBase(sim))}.</small></label>
    <label class="field"><span>How you’d live</span><select name="style">${STYLES.map(([v, t]) => `<option value="${v}" ${sim.style === v ? 'selected' : ''}>${t} · ${money(c.cost[v])}/mo</option>`).join('')}</select><small>For the two of you, today’s money: rent, food, transport, going out. Health insurance and flights home are added separately.</small></label>
    <label class="field"><span>Or your own monthly figure (£)</span><input name="monthly" type="number" step="50" min="0" value="${esc(sim.monthly)}" placeholder="${c.cost[sim.style]}"></label>
    <label class="field"><span>Your UK home</span><select name="home">
      <option value="keep" ${sim.home === 'keep' ? 'selected' : ''}>Keep it (empty, for visits)</option>
      <option value="let" ${sim.home === 'let' ? 'selected' : ''}>Let it out</option>
      <option value="sell" ${sim.home === 'sell' ? 'selected' : ''}>Sell it when we move (cash to savings)</option>
    </select></label>
    ${sim.home === 'let' ? `<label class="field"><span>Rent after costs (£ a month, today’s money)</span><input name="letRent" type="number" step="50" min="0" value="${esc(sim.letRent)}"><small>Taxed in the UK (non-resident landlord scheme).</small></label>` : '<span></span>'}
    <label class="field"><span>The pound against the ${esc(c.currency)}:<br><b data-out="fxShift">${num0(sim.fxShift) > 0 ? `${sim.fxShift}% weaker` : num0(sim.fxShift) < 0 ? `${-sim.fxShift}% stronger` : 'as now'}</b></span><input name="fxShift" type="range" min="-20" max="40" step="5" value="${esc(sim.fxShift)}"><small>A weaker pound makes living there dearer. About ${c.fx} ${esc(c.currency)} to £1 now.</small></label>
    ${c.regimes.length > 1 ? `<label class="field"><span>Tax regime</span><select name="regime">${c.regimes.map((r) => `<option value="${r.id}" ${sim.regime === r.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select></label>` : ''}
    ${c.id === 'th' && sim.regime !== 'ltr' ? `<label class="field"><span>Income you bring into Thailand: <b data-out="remit">${num0(sim.remit ?? 100)}%</b></span><input name="remit" type="range" min="0" max="100" step="10" value="${esc(sim.remit ?? 100)}"><small>Thailand taxes only what you bring in. Living on savings made before you moved isn’t taxed.</small></label>` : ''}
  </div>
  ${c.statuses ? `<fieldset class="sim-status"><legend>Your status in Israel</legend>${ppl.map((p) => `<label class="field"><span>${esc(p.name)}</span><select name="status-${esc(p.id)}">${c.statuses.map((st) => `<option value="${st.id}" ${(sim.status?.[p.id] || 'none') === st.id ? 'selected' : ''}>${esc(st.label)}</option>`).join('')}</select></label>`).join('')}
    <small>Returning citizens: count the years you lived outside Israel without being an Israeli tax resident.</small></fieldset>` : ''}
  ${hasCompany() ? `<label class="check sim-co"><input type="checkbox" name="coWindow" ${sim.coWindow ? 'checked' : ''}> Take the company’s cash out during the low-tax years in ${esc(c.name)}<small class="muted">Spread over those years (what you don’t spend goes into savings); after them, back to your plan’s choice. Only where dividends are taxed at 10% or less there.</small></label>` : ''}`;
}
const hasCompany = () => state.records.some((r) => r.kind === 'property' && r.heldBy === 'company');

function simTravelFields(sim) {
  return `<div class="trips">${sim.trips.map((t, i) => `<div class="trip">
      <select name="trip-country-${i}" aria-label="Destination">${COUNTRIES.map((x) => `<option value="${x.id}" ${x.id === t.country ? 'selected' : ''}>${x.flag} ${esc(x.name)}</option>`).join('')}</select>
      <label class="inline"><input name="trip-months-${i}" type="number" min="0" max="12" step="0.5" value="${esc(t.months)}" aria-label="Months"> months</label>
      <button type="button" class="iconbtn" data-trip-del="${i}" aria-label="Remove">✕</button></div>`).join('')}
    <button type="button" class="btn small" data-trip-add>＋ Add a destination</button></div>
  <div class="grid2">
    <label class="field"><span>How you’d travel</span><select name="style">${STYLES.map(([v, t]) => `<option value="${v}" ${sim.style === v ? 'selected' : ''}>${t}</option>`).join('')}</select><small>Short lets cost about 20% more than living there; flights for each trip and travel insurance are added.</small></label>
    <label class="field"><span>Saved on UK costs while away: <b data-out="savePct">${num0(sim.savePct)}%</b></span><input name="savePct" type="range" min="0" max="60" step="5" value="${esc(sim.savePct)}"><small>Food, petrol, heating and going out you don’t spend at home. Bills and the house keep going.</small></label>
    <label class="field"><span>Travel until the older of you is</span><input name="until" type="number" min="60" max="95" value="${esc(sim.until)}"></label>
  </div>`;
}

function simCompare() {
  const list = savedSims();
  if (!list.length) return '';
  // A UK row for each plan the scenarios start from (our plan always).
  const bases = [null, ...new Set(list.map(simBase).filter(Boolean))];
  const rows = bases.map((id) => ({ name: `${basePlanName(id)} (UK)`, f: simFigures(project(people(), state.records, whatIfAssumptions(planOf(id)))) }));
  for (const x of list) {
    const r = simAssumptions(x);
    const on = simBase(x) ? ` · on ${basePlanName(simBase(x))}` : '';
    rows.push({ name: `${x.kind === 'travel' ? '✈️' : countryOf(x.country)?.flag || ''} ${simTitle(x)}${on}`, f: simFigures(project(people(), state.records, r.a), r.a.abroad?.from), id: x.id });
  }
  return `<div class="tscroll"><table class="tbl compare-tbl sim-compare"><thead><tr><th></th><th>Lasts?</th><th>Spending a year</th><th>Tax a year</th><th>At the end</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.f.lasts ? '<span class="good">✓</span>' : `<span class="warn">Short from ${r.f.ranOut}</span>`}</td><td>${money(r.f.spendReal)}</td><td>${money(r.f.taxReal)}</td><td>${money(r.f.endReal)}</td></tr>`).join('')}
  </tbody></table></div><p class="muted small">Today’s money. Spending and tax are for the first year you’ve both retired (and moved). "At the end" is pensions and savings left at the end of the plan.</p>`;
}

function renderSimResults() { holdPlace(drawSimResults); }
function drawSimResults() {
  const host = $('#sim-results');
  if (!host) return;
  const sim = simDraft();
  if (!people().length) { host.innerHTML = `<section class="card">${empty('Add the two of you in Settings first.')}</section>`; return; }
  const r = simAssumptions(sim);
  const proj = project(people(), state.records, r.a);
  const uk = project(people(), state.records, whatIfAssumptions(planOf(simBase(sim))));
  const ukName = `${basePlanName(simBase(sim))} (UK)`;
  const f = simFigures(proj, r.a.abroad?.from);
  const fu = simFigures(uk, r.a.abroad?.from);
  const s = proj.summary;
  const verdict = f.lasts ? `<span class="good">✓ Lasts to age ${r.a.endAge || 95}</span>` : `<span class="warn">⚠ Short from ${f.ranOut}</span>`;
  const diff = (x, y, more = 'more', less = 'less') => (Math.abs(x - y) < 50 ? 'the same as in the UK' : `${money(Math.abs(x - y))} ${x > y ? more : less} than in the UK`);
  let tiles, body;
  if (sim.kind === 'travel') {
    const c = r.cost;
    const chk = travelChecks(sim.trips);
    tiles = `${tile('Will it last?', verdict, f.lasts ? `with ${money(f.endReal)} left at the end` : `covers about ${Math.round((s.shortfall?.cover || 0) * 100)}% from then`)}
      ${tile('Your year', money(c.year.total), `${c.months} months away, ${c.year.homeMonths} at home · ${money(c.total)} more than staying home all year (${money(c.year.ukOnly)})`)}
      ${tile('Days in the UK', `${chk.ukDays}`, chk.ukDays > 90 ? 'you stay UK tax resident' : 'check your tax residence')}
      ${tile('At the end of the plan', money(f.endReal), diff(f.endReal, fu.endReal), f.endReal < fu.endReal ? '' : '')}`;
    const yr = c.year;
    const row = (label, amount, note = '') => `<tr><td>${label}${note ? ` <span class="muted small">${note}</span>` : ''}</td><td>${money(amount)}</td></tr>`;
    body = `<section class="card"><h2>Your year: what it costs</h2>
      <div class="tscroll"><table class="tbl sim-tax sim-year"><tbody>
        ${yr.homeMonths ? row(`At home in the UK: ${yr.homeMonths} month${yr.homeMonths === 1 ? '' : 's'}`, yr.home, `${money(yr.ukOnly / 12)} a month`) : ''}
        ${c.months ? row(`UK bills while you’re away: ${Math.min(c.months, 12)} month${c.months === 1 ? '' : 's'}`, yr.bills, `the house keeps going; ${num0(sim.savePct)}% saved`) : ''}
        ${c.lines.map((l) => row(`${l.country.flag} ${esc(l.country.name)}: ${l.months} month${l.months === 1 ? '' : 's'}`, l.cost, `${money(l.monthly)} a month for two, short lets`)).join('')}
        ${c.months ? row(`Flights (${c.lines.length} trip${c.lines.length === 1 ? '' : 's'})`, c.flights) : ''}
        ${c.months ? row('Travel insurance', c.insurance, 'annual multi-trip for two') : ''}
        <tr class="total"><td><b>The whole year</b> <span class="muted small">about ${money(yr.total / 12)} a month</span></td><td><b>${money(yr.total)}</b></td></tr>
        <tr><td class="muted">Staying in the UK all year</td><td class="muted">${money(yr.ukOnly)}</td></tr>
        <tr><td>Extra for travelling</td><td>${money(c.total)}</td></tr>
      </tbody></table></div>
      ${c.months > 12 ? '<p class="warn small">That’s more than 12 months away: check the months.</p>' : ''}
      <p class="muted small">Today’s money, for the first year you’ve both retired, before tax. UK months use your plan’s spending (${money(yr.ukOnly)} a year); like the plan, spending eases as you get older.</p></section>
      <section class="card"><h2>Checks</h2><ul class="sim-checks">${chk.notes.map((n) => `<li class="${n.ok ? 'ok' : 'bad'}">${n.ok ? '✓' : '⚠'} ${esc(n.text)}</li>`).join('')}</ul>
      <p class="muted small">You keep living in the UK: income tax, the NHS and your State Pension stay as they are. Travel stops when the older of you reaches ${num0(sim.until) || 80}.</p></section>
      <section class="card"><h2>Staying in each place</h2><ul class="sim-visas">${[...new Set(sim.trips.map((t) => t.country))].map((id) => countryOf(id)).filter(Boolean).map((c) => `<li><b>${c.flag} ${esc(c.name)}</b> · ${esc(c.tourist)} <span class="muted">Living there costs about ${money(c.cost[sim.style])} a month for two (${esc(c.places)}).</span></li>`).join('')}</ul></section>`;
  } else {
    const c = r.country;
    const ab = s.abroad || {};
    const lumpLater = taxesLump(c, sim.regime) && people().some((p) => {
      const pct = num0(r.a.lumpPct?.[p.id]);
      const age = num0(r.a.lumpAge?.[p.id]) || Math.max(num0(r.a.retireAges?.[p.id] || p.retireAge), num0(r.a.accessAge));
      const yr = new Date().getFullYear() + Math.ceil(age - (ageOn(p.dob) ?? 60));
      return pct > 0 && yr >= r.a.abroad.from;
    });
    tiles = `${tile('Will it last?', verdict, f.lasts ? `with ${money(f.endReal)} left at the end (UK: ${money(fu.endReal)})` : `covers about ${Math.round((s.shortfall?.cover || 0) * 100)}% from then`)}
      ${tile(`Living in ${esc(c.name)}`, `${money(r.monthly)}<small>/month</small>`, `+ health insurance and flights home: ${money(f.spendReal - r.monthly * 12 * (1 + num0(sim.fxShift) / 100) * (proj.years.find((y) => y.year === f.year)?.phase || 1))} a year in ${f.year} · ${esc(ukName)} ${money(fu.spendReal)} a year`)}
      ${tile(`Income tax (${f.year})`, money(f.taxReal), `UK ${money(f.ukTaxReal)} + ${esc(c.name)} ${money(f.localTaxReal)} · ${esc(ukName)} ${money(fu.taxReal)}`)}
      ${tile('UK State Pension', c.frozen ? '<span class="warn">Frozen</span>' : '<span class="good">Rises each year</span>', c.frozen ? `stays at the amount when you leave: ${money(ab.statePensionLost || 0)} less over the plan` : 'uprated as in the UK')}`;
    const tips = [...c.tips];
    const co = s.company || {};
    if (hasCompany()) {
      if (ab.lowTaxYears > 0) {
        tips.unshift(sim.coWindow
          ? `You’re taking the company’s cash out in ${ab.lowTaxYears} low-tax year${ab.lowTaxYears === 1 ? '' : 's'} (${ab.lowTaxFrom}–${ab.lowTaxFrom + ab.lowTaxYears - 1}). Stay non-UK resident for more than 5 full tax years: if you come back sooner, the UK taxes dividends paid from profits made before you left.`
          : `Dividends from your company are taxed at 10% or less in ${esc(c.name)} for ${ab.lowTaxYears} year${ab.lowTaxYears === 1 ? '' : 's'} (${ab.lowTaxFrom}–${ab.lowTaxFrom + ab.lowTaxYears - 1}). Taking more out then, and keeping what you don’t spend in savings, can avoid tax later: see <b>Money from the company</b> below.`);
      } else if (co.dividendsReal > 0) {
        tips.push(`Dividends from your company are taxed in ${esc(c.name)} (the UK doesn’t tax them once you’re non-resident). Take a large dividend in the tax year before you leave only if it’s cheaper under UK rates.`);
      }
      tips.push('Your company stays a UK company paying UK corporation tax only if it’s run from the UK: if its decisions are made abroad, that country can treat it as resident there. A UK-based director or manager helps.');
    }
    if (lumpLater) tips.unshift(`Your plan takes tax-free cash <b>after</b> you move: ${esc(c.name)} would tax it. Take it before you go (Retirement › plan › Tax-free cash).`);
    if (sim.home === 'keep') tips.push('An empty UK home still costs council tax, insurance and upkeep; letting it out or selling would add to your money.');
    tips.push('Tell HMRC you’re leaving (form P85) and claim treaty relief so UK tax stops on pensions the new country taxes (form DT-Individual, for an NT tax code).');
    tips.push('UK inheritance tax: after 10+ years in the UK you stay liable on worldwide assets for up to 10 more years after leaving (rules from April 2025).');
    body = `<section class="card country-card">
        <h2>${c.flag} ${esc(c.name)}: visas and how long you can stay</h2>
        <p><b>As a visitor:</b> ${esc(c.tourist)}</p>
        <ul class="sim-visas">${c.visas.map((v) => `<li><b>${esc(v.name)}</b> <span class="muted">(${esc(v.who)})</span><br>${esc(v.need)}<br><span class="muted">Stay: ${esc(v.stay)}</span></li>`).join('')}</ul>
      </section>
      <section class="card"><h2>Tax</h2><p>${esc(c.taxNote)}</p>
        <div class="tscroll"><table class="tbl sim-tax"><thead><tr><th></th><th>${esc(ukName)}</th><th>${esc(c.name)}</th></tr></thead><tbody>
          <tr><td>Spending a year (${f.year})</td><td>${money(fu.spendReal)}</td><td>${money(f.spendReal)}</td></tr>
          <tr><td>Income tax a year (${f.year})</td><td>${money(fu.taxReal)}</td><td>${money(f.taxReal)}<br><span class="muted small">(UK ${money(f.ukTaxReal)}, ${esc(c.name)} ${money(f.localTaxReal)})</span></td></tr>
          <tr><td>Income tax over the whole plan</td><td>${money(fu.lifetimeTax)}</td><td>${money(f.lifetimeTax)}</td></tr>
          <tr><td>Pensions & savings at the end (${f.endYear})</td><td>${money(fu.endReal)}</td><td>${money(f.endReal)}</td></tr>
          ${c.frozen ? `<tr><td>State Pension lost to freezing</td><td>—</td><td>${money(ab.statePensionLost || 0)}</td></tr>` : ''}
        </tbody></table></div>
        <p class="muted small">Today’s money. Tax rules from ${esc(CHECKED)}, assumed to rise with inflation; the app applies the general rule of the UK’s tax treaty with ${esc(c.name)}.</p>
      </section>
      ${companyCard(sim, r, proj, uk, c, ukName)}
      <section class="card"><h2>Ways to pay less tax, and things to know</h2><ul class="sim-tips">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>
        ${c.risks?.length ? `<p class="muted small">Also: ${c.risks.map(esc).join(' ')}</p>` : ''}</section>`;
  }
  const ppl = proj.people;
  const pts = proj.years.map((y) => ({ x: y.year, label: `${y.year} · ${ppl.map((p) => `${esc(p.name)} ${Math.floor(y.ages[p.id])}`).join(', ')}` }));
  const series = [
    ...ppl.map((p, i) => ({ key: p.id, label: `${esc(p.name)}’s pensions`, cls: `s${i + 1}`, values: proj.years.map((y) => y.byPerson[p.id] / y.deflate) })),
    { key: 'savings', label: 'Savings', cls: 's3', values: proj.years.map((y) => y.savings / y.deflate) },
  ];
  const coVals = proj.years.map((y) => (y.companyKept || 0) / y.deflate);
  if (coVals.some((v) => v > 1)) series.push({ key: 'company', label: 'Cash kept in the company', cls: 's4', values: coVals });
  const markers = [];
  if (r.a.abroad) markers.push({ x: r.a.abroad.from, label: `Move to ${r.country.name}`, kind: 'retire', row: 0 });
  if (s.ranOut) markers.push({ x: s.ranOut, label: `Short of money from ${s.ranOut}`, kind: 'out', row: 1 });
  host.innerHTML = `<div class="tiles">${tiles}</div>${body}
    <section class="card"><h2>Pots over time (today’s money)</h2>
      <div class="legend">${series.map((x) => `<span><i class="sw ${x.cls}"></i>${x.label}</span>`).join('')}</div>
      <div class="chart-wrap" id="sim-chart"></div></section>
    <p class="muted small">Estimates to compare options (rules checked ${esc(CHECKED)}; several sources disagree), not tax or immigration advice. Before you move, check with the country’s tax office and embassy, and a cross-border financial adviser.${sim.kind !== 'travel' ? ` Sources: ${r.country.sources.map((u, i) => `<a href="${esc(u)}" target="_blank" rel="noopener">${i + 1}</a>`).join(' · ')}` : ''}</p>`;
  stackedArea($('#sim-chart'), { points: pts, series, markers, fmt: (v) => money(v), fmtShort: moneyShort, title: 'Pensions and savings by year, today’s money' });
}

// Money from the company: the UK plan, this scenario and, where dividends are taxed at
// 10% or less for some years, the same scenario taking more out in those years.
function companyCard(sim, r, proj, uk, c, ukName) {
  if (!hasCompany()) return '';
  const ab = proj.summary.abroad || {};
  const other = ab.lowTaxYears > 0 ? project(people(), state.records, { ...r.a, abroad: { ...r.a.abroad, coWindow: !sim.coWindow } }) : null;
  const [plain, win] = sim.coWindow ? [other, proj] : [proj, other];
  const end = (p) => { const y = p.years[p.years.length - 1]; return y.total / y.deflate; };
  const cols = [[ukName, uk], [c.name, plain], ...(win ? [['Taking more in the low-tax years', win]] : [])].filter((x) => x[1]);
  const row = (label, f) => `<tr><td>${label}</td>${cols.map(([, p]) => `<td>${money(f(p))}</td>`).join('')}</tr>`;
  // Cash left in the company is only yours after the tax to take it out: the new
  // country's dividend tax at the end of the plan (a rough rate on £100,000).
  const endYear = proj.years[proj.years.length - 1].year;
  const ppl = people();
  const rate = Math.max(...ppl.map((p) => c.local({ pension: 0, lump: 0, rent: 0, divs: 100000, interest: 0 }, {
    age: (ageOn(p.dob) ?? 60) + endYear - new Date().getFullYear(), years: endYear - r.a.abroad.from, year: endYear,
    regime: r.a.abroad.regime, status: r.a.abroad.status?.[p.id], remit: r.a.abroad.remit, fx: c.fx,
  }) / 100000));
  const worth = (p) => end(p) + p.summary.company.keptAtEndReal * (1 - rate);
  const gain = win ? worth(win) - worth(plain) : 0;
  return `<section class="card"><h2>Money from the company</h2>
    <p>The company stays in the UK and pays UK corporation tax. What you take out first repays your director’s loan (tax-free); the rest is dividends, which the UK doesn’t tax once you’re non-resident: ${esc(c.name)} taxes them instead.</p>
    <div class="tscroll"><table class="tbl sim-tax"><thead><tr><th>Over the whole plan</th>${cols.map(([t]) => `<th>${esc(t)}</th>`).join('')}</tr></thead><tbody>
      ${row('Dividends taken', (p) => p.summary.company.dividendsReal)}
      ${cols.some(([, p]) => p.summary.company.loanReal > 0.5) ? row('Director’s loan repaid (tax-free)', (p) => p.summary.company.loanReal) : ''}
      ${row('Tax on the dividends', (p) => p.summary.company.dividendTaxReal)}
      ${row('Left in the company at the end', (p) => p.summary.company.keptAtEndReal)}
      ${row('Pensions & savings at the end', end)}
      ${row('Income tax over the whole plan', (p) => p.summary.lifetimeTax)}
    </tbody></table></div>
    ${win ? `<p>${gain > 500 ? `Taking the cash out in ${ab.lowTaxFrom}–${ab.lowTaxFrom + ab.lowTaxYears - 1} leaves you about <b>${money(gain)} better off</b> at the end: more in your own savings, less left in the company${rate > 0.005 ? `, which ${esc(c.name)} would tax at about ${Math.round(rate * 100)}% to take out` : ''}.` : gain < -500 ? `Taking more out in the low-tax years leaves you about ${money(-gain)} worse off at the end: it doesn’t pay for you.` : 'Taking more out in the low-tax years makes little difference for you.'} ${sim.coWindow ? 'This scenario does it.' : 'Tick “Take the company’s cash out during the low-tax years” above to use it.'}</p>` : ''}
    <p class="muted small">Today’s money. Tax on the dividends is the extra tax they add each year (UK in ${esc(ukName)}, ${esc(c.name)} once you’ve moved). Money left in the company counts towards your estate.</p>
  </section>`;
}

function bindSims() {
  const form = $('#sim-form');
  const sim = simDraft();
  // Redraw the page for a new choice, keeping your place (opening a saved scenario starts at the top).
  const rebuild = () => { route.last = null; route(); };
  const redraw = () => holdPlace(rebuild);
  let t = null;
  const read = (e) => {
    const el = e.target;
    if (!el.name) return;
    const v = el.value;
    const before = simBase(sim);
    const m = el.name.match(/^trip-(country|months)-(\d+)$/);
    if (m) sim.trips[Number(m[2])][m[1]] = m[1] === 'months' ? Number(v) : v;
    else if (el.name.startsWith('status-')) sim.status = { ...(sim.status || {}), [el.name.slice(7)]: v };
    else if (el.type === 'checkbox') sim[el.name] = el.checked;
    else sim[el.name] = ['from', 'fxShift', 'remit', 'savePct', 'until', 'letRent'].includes(el.name) ? Number(v) : v;
    // A plan with other retirement ages: the move follows it if it was set to retirement.
    if (el.name === 'basePlan' && before !== simBase(sim) && sim.kind === 'abroad' && num0(sim.from) === planRetireYear(before)) sim.from = planRetireYear(simBase(sim));
    const out = form.querySelector(`[data-out="${el.name}"]`);
    if (out) out.textContent = el.name === 'fxShift' ? (sim.fxShift > 0 ? `${sim.fxShift}% weaker` : sim.fxShift < 0 ? `${-sim.fxShift}% stronger` : 'as now') : `${v}%`;
    // A new country or home choice changes the fields shown.
    if (['country', 'home', 'regime', 'style', 'basePlan'].includes(el.name) && e.type === 'change') {
      if (el.name === 'country') { sim.regime = 'none'; sim.monthly = ''; }
      redraw();
      return;
    }
    clearTimeout(t);
    t = setTimeout(renderSimResults, el.type === 'range' ? 60 : 250);
  };
  form.addEventListener('input', read);
  form.addEventListener('change', read);
  form.addEventListener('submit', (e) => e.preventDefault());
  main.querySelectorAll('[data-sim-kind]').forEach((b) => b.addEventListener('click', () => {
    if (sim.kind === b.dataset.simKind) return;
    const basePlan = simBase(sim) || '';
    state.sim = { ...newSim(b.dataset.simKind), basePlan };
    if (state.sim.from) state.sim.from = planRetireYear(basePlan || null);
    redraw();
  }));
  $('[data-trip-add]', main)?.addEventListener('click', () => { sim.trips.push({ country: 'pt', months: 1 }); redraw(); });
  main.querySelectorAll('[data-trip-del]').forEach((b) => b.addEventListener('click', () => { sim.trips.splice(Number(b.dataset.tripDel), 1); redraw(); }));
  main.querySelectorAll('[data-sim-open]').forEach((b) => b.addEventListener('click', () => {
    const x = savedSims().find((y) => y.id === b.dataset.simOpen);
    if (x) { state.sim = JSON.parse(JSON.stringify(x)); rebuild(); }
  }));
  const store = (asNew) => {
    const suggested = simTitle({ ...sim, name: asNew ? '' : sim.name });
    const typed = prompt('Name this scenario', suggested);
    if (typed === null) return; // cancelled
    const name = typed.trim() || suggested;
    const x = { ...JSON.parse(JSON.stringify(sim)), name, id: asNew || !sim.id ? newId(10) : sim.id };
    saveMeta({ sims: [...savedSims().filter((y) => y.id !== x.id), x] });
    state.sim = JSON.parse(JSON.stringify(x));
    toast('Scenario saved');
  };
  $('[data-sim-save]', main).addEventListener('click', () => store(false));
  $('[data-sim-copy]', main)?.addEventListener('click', () => store(true));
  $('[data-sim-del]', main)?.addEventListener('click', () => {
    if (!confirm(`Delete "${simTitle(sim)}"?`)) return;
    saveMeta({ sims: savedSims().filter((y) => y.id !== sim.id) });
    state.sim = newSim(sim.kind);
    toast('Deleted');
  });
  $('[data-sim-ask]', main)?.addEventListener('click', () => {
    const r = simAssumptions(sim);
    const proj = project(people(), state.records, r.a);
    const f = simFigures(proj, r.a.abroad?.from);
    const what = sim.kind === 'travel'
      ? `We're thinking of keeping our UK home and travelling: ${sim.trips.map((x) => `${countryOf(x.country)?.name} for ${x.months} months`).join(', ')} each year (${sim.style}), until the older of us is ${sim.until}. The app estimates this costs ${money(r.cost.total)} a year extra and the money ${f.lasts ? 'lasts' : `runs short from ${f.ranOut}`}.`
      : `We're thinking of moving to ${r.country.name} in ${r.a.abroad.from} (${sim.style}, about ${money(r.monthly)} a month; UK home: ${sim.home}${r.country.statuses ? `; status: ${people().map((p) => `${p.name} ${sim.status?.[p.id] || 'none'}`).join(', ')}` : ''}${sim.regime && sim.regime !== 'none' ? `; regime: ${sim.regime}` : ''}). The app estimates income tax of ${money(f.taxReal)} a year there (UK ${money(f.ukTaxReal)}, ${r.country.name} ${money(f.localTaxReal)}) and the money ${f.lasts ? 'lasts' : `runs short from ${f.ranOut}`}.`;
    const on = simBase(sim) ? ` This starts from our saved plan "${basePlanName(simBase(sim))}".` : '';
    chat.draft = `${what}${on} Is this a good idea for us, how should we arrange our pensions, company and savings to pay the least tax, and what should we check first (visas, healthcare, the latest tax rules)?`;
    location.hash = '#/ask';
  });
  renderSimResults();
}

// ---------- routing ----------

const VIEWS = { home: viewHome, personal: viewPersonal, retire: viewRetire, business: viewBusiness, sims: viewSims, ask: viewAsk, settings: viewSettings };

// The household's average property costs (blank figures on a property use these).
const propCostAvg = () => ({ ...PROPERTY_COST_DEFAULTS, ...(state.meta?.assumptions?.propCosts || {}) });
function route() {
  setPropertyCostDefaults(propCostAvg());
  showLockBanner();
  const hash = location.hash.replace(/^#\/?/, '');
  const join = hash.match(/^join\/([0-9A-Za-z]{20,40})\/([0-9A-Za-z]{20,40})$/);
  if (join) {
    const s = getSettings();
    if (s.household === join[1] && state.member) { history.replaceState(null, '', '#/home'); } else { joinHousehold(join[1], join[2]); return; }
  }
  const s = getSettings();
  const tabbar = $('.tabbar');
  if (!s.household) {
    tabbar.hidden = true;
    syncDock(null);
    main.innerHTML = viewSetup();
    bindSetup();
    showStatus();
    return;
  }
  tabbar.hidden = false;
  if (!state.ready) { main.innerHTML = '<p class="center muted">Loading…</p>'; return; }
  $('[data-tab=ask]').hidden = aiOff();
  if (state.locked) {
    tabbar.hidden = true;
    route.last = null;
    syncDock(null);
    main.innerHTML = viewLocked();
    bindLocked();
    return;
  }
  if (!state.member) {
    syncDock(null);
    main.innerHTML = `<section class="card"><h2>Not in this household</h2><p>This device isn’t (or is no longer) part of the household. Ask your partner for a new invite link and open it here.</p><button class="btn" data-leave-now>Start again</button></section>`;
    $('[data-leave-now]').addEventListener('click', () => { setSettings({ household: '', kind: '' }); start(); });
    return;
  }
  const name = (hash.split('/')[0] || 'home');
  const view = VIEWS[name] ? name : 'home';
  // #/retire/<tab> opens a tab of the retirement page (e.g. the bucket list).
  const sub = hash.split('/')[1];
  if (view === 'retire' && ['overview', 'assets', 'tax', 'adviser', 'bucket'].includes(sub)) { state.retireTab = sub; history.replaceState(null, '', '#/retire'); }
  const y = view === route.last ? window.scrollY : 0;
  // Keep the what-if sliders' focus smooth: don't redraw the retirement screen
  // on remote updates while someone is dragging.
  if (view === 'retire' && route.last === 'retire' && document.activeElement?.type === 'range') { renderRetireResults(); return; }
  // The chat keeps what is being typed and the answer streaming in: synced changes
  // don't redraw it (each question is sent with the latest figures anyway).
  if (view === 'ask' && route.last === 'ask') return;
  main.classList.toggle('wide', view === 'retire' || view === 'sims');
  main.classList.toggle('dash', ['home', 'personal', 'business', 'settings'].includes(view));
  main.innerHTML = VIEWS[view]();
  route.last = view;
  document.querySelectorAll('.tabbar a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.tab === view));
  bindCommon();
  if (view === 'retire') bindRetire();
  if (view === 'settings') bindSettings();
  if (view === 'sims') bindSims();
  if (view === 'ask' && !aiOff()) bindAsk(); else window.scrollTo(0, y);
  syncDock(view);
}

function viewLocked() {
  return `<section class="card locked"><h2>🔒 Enter your household passphrase</h2>
    <p>Your household’s figures are encrypted. Enter the passphrase you chose together (ask your partner if you didn’t set it). This device remembers it.</p>
    <form id="unlock" class="invite"><input name="pass" type="password" autocomplete="current-password" aria-label="Household passphrase" placeholder="Passphrase"><button class="btn primary">Unlock</button></form>
    <p class="warn small" id="unlock-msg" hidden>That passphrase isn’t right.</p>
    <div class="actions"><button class="btn" data-leave-now>Leave this household</button></div>
  </section>`;
}
function bindLocked() {
  $('#unlock').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    const ok = await store.unlock(getSettings().household, e.target.pass.value).catch(() => false);
    if (!ok) { $('#unlock-msg').hidden = false; if (btn) { btn.disabled = false; btn.textContent = 'Unlock'; } }
  });
  $('[data-leave-now]').addEventListener('click', () => {
    if (!confirm('Leave this household on this device?')) return;
    forgetDevice(getSettings().household);
    setSettings({ household: '', kind: '' });
    start();
  });
}

function bindCommon() {
  const spendIn = $('[data-spend-now]', main);
  const savePer = (per) => {
    const cur = state.meta.assumptions || {};
    const v = Math.max(0, Number(spendIn.value) || 0);
    saveMeta({ assumptions: { ...cur, currentSpend: v ? (per === 'month' ? v * 12 : v) : null, currentSpendPer: per } });
  };
  spendIn?.addEventListener('change', () => { savePer(state.meta.assumptions?.currentSpendPer === 'month' ? 'month' : 'year'); toast('Spending now saved'); });
  main.querySelectorAll('input[name=spend-per]').forEach((r) => r.addEventListener('change', () => {
    // Keep the yearly amount; show it per month or per year.
    const cur = state.meta.assumptions || {};
    const y = Number(cur.currentSpend) || 0;
    if (y) spendIn.value = Math.round(r.value === 'month' ? y / 12 : y);
    saveMeta({ assumptions: { ...cur, currentSpendPer: r.value } });
  }));
  main.querySelectorAll('[data-propcost]').forEach((el) => el.addEventListener('change', () => {
    const v = Math.min(50, Math.max(0, Number(el.value) || 0));
    const cur = state.meta.assumptions || {};
    saveMeta({ assumptions: { ...cur, propCosts: { ...propCostAvg(), [el.dataset.propcost]: v } } });
    toast('Average costs saved');
  }));
  $('[data-backup]', main)?.addEventListener('click', () => { exportBackup(); route.last = null; route(); toast('Backup downloaded'); });
  main.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => editRecord(b.dataset.add, null, JSON.parse(b.dataset.preset || '{}'))));
  main.querySelectorAll('[data-edit]').forEach((row) => row.addEventListener('click', (e) => {
    if (e.target.closest('[data-tick]')) return;
    const r = state.records.find((x) => x.id === row.dataset.edit);
    if (r) editRecord(r.kind, r);
  }));
  main.querySelectorAll('[data-tick]').forEach((b) => b.addEventListener('click', () => {
    const r = state.records.find((x) => x.id === b.dataset.tick);
    if (r) saveRecord({ ...r, done: !r.done });
  }));
  $('[data-ics]', main)?.addEventListener('click', () => {
    const list = renewals(state.records).filter((r) => r.days >= 0);
    if (!list.length) { toast('No upcoming renewals to add'); return; }
    download(new Blob([icsFor(list)], { type: 'text/calendar' }), 'renewals.ics');
  });
}

function start() {
  stopListening?.();
  stopListening = null;
  state.ready = false;
  state.member = true;
  state.locked = false;
  state.encrypted = false;
  state.meta = {};
  state.records = [];
  state.whatIf = null;
  const s = getSettings();
  if (!s.household) { route(); return; }
  store = backend(s.kind === 'cloud' ? 'cloud' : 'local');
  stopListening = store.open(s.household, (data) => {
    // Assumptions changed on the other device: start the plan sliders from them again.
    if (state.meta?.assumptions && JSON.stringify(data.meta?.assumptions || {}) !== JSON.stringify(state.meta.assumptions)) state.whatIf = null;
    state.meta = data.meta;
    state.records = data.records;
    state.member = data.member !== false;
    state.locked = !!data.locked;
    state.encrypted = !!data.encrypted;
    state.ready = true;
    if (!sheet.open) route();
  }, (st) => { state.status = st; showStatus(); });
  route();
  showStatus();
}

// ---------- encryption on this device ----------

const AFTER_OPTS = [[0, 'straight away'], [1, 'after 1 minute'], [5, 'after 5 minutes'], [15, 'after 15 minutes'], [60, 'after an hour']];
async function vaultSettingHtml() {
  const v = vaultInfo();
  const name = biometricName();
  const canBio = await biometricsAvailable();
  if (!v) {
    return `<div class="vault-set"><p><b>Encrypt what this device keeps</b><br><span class="small muted">Your figures, the adviser chat and saved keys are sealed (AES-256) on this device, and the app asks for ${canBio ? `${esc(name)} or ` : ''}a device passphrase when it opens. ${state.encrypted ? 'Your shared copy is already encrypted with the household passphrase; this protects this device’s copy too.' : getSettings().kind === 'cloud' ? 'This doesn’t encrypt the shared copy: for that, set a household passphrase below.' : ''} This device only.</span></p>
      <div class="actions"><button class="btn small" id="vault-on">🔐 Encrypt this device…</button></div></div>`;
  }
  return `<div class="vault-set">
    <p><b>🔐 This device is encrypted</b> <span class="muted small">since ${dateFmt(v.since)}</span><br><span class="small">Unlocks with ${v.bio ? `${esc(name)} or ` : ''}your device passphrase.</span></p>
    <label class="field"><span>Lock again when I leave the app</span><select id="vault-after">${AFTER_OPTS.map(([n, t]) => `<option value="${n}" ${Number(v.after ?? 1) === n ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <div class="actions">
      ${v.bio ? `<button class="btn small" data-vault-bio-off>Stop using ${esc(name)}</button>` : canBio ? `<button class="btn small" data-vault-bio>Also unlock with ${esc(name)}</button>` : ''}
      <button class="btn small" data-vault-pass>Change passphrase</button>
      <button class="btn small danger" data-vault-off>Turn off</button>
    </div></div>`;
}
function vaultPassSheet(mode, canBio) {
  const name = biometricName();
  const Name = `${name[0].toUpperCase()}${name.slice(1)}`;
  openSheet(`<form class="form" id="vault-form"><header class="sheet-head"><h2>${mode === 'change' ? 'New device passphrase' : 'Encrypt this device'}</h2><button type="button" class="iconbtn" data-close aria-label="Close">✕</button></header>
    ${mode === 'change' ? '' : `<p class="small">Everything the app keeps on this device about your money is sealed, and it asks for ${canBio ? `${esc(name)} or ` : ''}this passphrase when it opens. It isn’t the household passphrase and never leaves this device.</p>`}
    <label class="field"><span>Device passphrase</span><input name="p1" type="password" autocomplete="new-password" minlength="8" required><small>At least 8 characters.</small></label>
    <label class="field"><span>Type it again</span><input name="p2" type="password" autocomplete="new-password" required></label>
    ${mode !== 'change' && canBio ? `<label class="check"><input type="checkbox" name="bio" checked> Also unlock with ${esc(name)}</label>` : ''}
    ${mode === 'change' ? '' : `<p class="small warn">Write it down. If you forget it${canBio ? ` and ${esc(name)} can’t open it` : ''}, what’s on this device can’t be opened: a shared household comes back from your partner’s invite link, a household kept on this device only needs a backup.</p>`}
    <p class="warn small" data-msg hidden></p>
    <div class="actions"><span class="grow"></span><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${mode === 'change' ? 'Save passphrase' : 'Encrypt this device'}</button></div></form>`);
  const f = $('#vault-form');
  f.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  f.p1.focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const m = f.querySelector('[data-msg]');
    const bad = (t) => { m.textContent = t; m.hidden = false; };
    if (f.p1.value.length < 8) return bad('Use at least 8 characters.');
    if (f.p1.value !== f.p2.value) return bad('The two don’t match.');
    const btn = e.submitter; const label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = mode === 'change' ? 'Saving…' : 'Encrypting…'; }
    try {
      if (mode === 'change') {
        await changePass(f.p1.value);
        closeSheet(); toast('Passphrase changed'); bindVaultSetting();
        return;
      }
      await enableVault(f.p1.value, { after: Number(lockSettings()?.after ?? 1) });
      // The encryption now locks the app, so the separate Face ID screen lock isn't needed.
      saveLockSettings(null);
      if (f.bio?.checked) {
        try { await addBiometric(getSettings().name); } catch (err) { toast(err?.name === 'NotAllowedError' ? `${Name} wasn’t set up (cancelled): use the passphrase` : err.message); }
      }
      closeSheet();
      if (getSettings().kind === 'cloud') { toast('Encrypted. Restarting to clear the old copy…'); setTimeout(() => location.reload(), 900); return; }
      toast('This device is encrypted');
      bindVaultSetting(); bindLockSetting(); showLockButton(); showLockBanner();
    } catch (err) { bad(`Could not ${mode === 'change' ? 'save' : 'encrypt'}: ${err.message}`); if (btn) { btn.disabled = false; btn.textContent = label; } }
  });
}
async function bindVaultSetting() {
  const box = $('#vault-setting');
  if (!box) return;
  box.innerHTML = await vaultSettingHtml();
  const name = biometricName();
  const Name = `${name[0].toUpperCase()}${name.slice(1)}`;
  const again = () => { bindVaultSetting(); bindLockSetting(); showLockButton(); showLockBanner(); };
  $('#vault-on', box)?.addEventListener('click', async () => vaultPassSheet('on', await biometricsAvailable()));
  $('[data-vault-pass]', box)?.addEventListener('click', () => vaultPassSheet('change', false));
  $('#vault-after', box)?.addEventListener('change', (e) => { setAfter(Number(e.target.value)); toast('Saved'); });
  $('[data-vault-bio]', box)?.addEventListener('click', async () => {
    try { await addBiometric(getSettings().name); toast(`${Name} unlocks this device now`); } catch (err) { toast(err?.name === 'NotAllowedError' ? 'Cancelled' : err.message); }
    again();
  });
  $('[data-vault-bio-off]', box)?.addEventListener('click', () => { removeBiometric(); toast('Passphrase only from now on'); again(); });
  $('[data-vault-off]', box)?.addEventListener('click', async () => {
    if (!confirm('Turn off encryption on this device? Your figures will be stored here unencrypted again.')) return;
    await disableVault();
    if (getSettings().kind === 'cloud') { toast('Turned off. Restarting…'); setTimeout(() => location.reload(), 900); return; }
    toast('Encryption on this device turned off');
    again();
  });
}

// Lock: forget the key and every figure in memory, and ask to unlock.
async function lockDevice() {
  if (!vaultOn()) return;
  if (chat.busy) chat.controller?.abort();
  stopListening?.();
  stopListening = null;
  Object.assign(state, { ready: false, meta: {}, records: [], whatIf: null, taxCalc: null });
  chat.log = null;
  chat.household = '';
  await lockVault();
  route.last = null;
  main.innerHTML = '';
  syncDock(null);
  vaultScreen();
}
function vaultScreen() {
  coverApp(false);
  appLock.locked = true;
  if (sheet.open) closeSheet();
  const v = vaultInfo();
  const name = biometricName();
  lockEl.innerHTML = `<div class="applock-box" role="dialog" aria-modal="true" aria-labelledby="applock-h">
    <p class="applock-icon" aria-hidden="true">🔐</p>
    <h2 id="applock-h">Family Finance is locked</h2>
    <p class="small muted">Your figures on this device are encrypted.</p>
    ${v?.bio ? `<button class="btn primary" id="vault-bio">Unlock with ${esc(name)}</button><p class="small muted">or</p>` : ''}
    <form id="vault-unlock" class="invite"><input name="pass" type="password" autocomplete="current-password" aria-label="Device passphrase" placeholder="Device passphrase"><button class="btn ${v?.bio ? '' : 'primary'}">Unlock</button></form>
    <p class="warn small" id="applock-msg" hidden></p>
    <details class="small muted"><summary>Forgot the passphrase?</summary><p>Without it${v?.bio ? ` or ${esc(name)}` : ''}, what’s on this device can’t be opened. You can erase this device’s copy and start again: a shared household comes back (open your partner’s invite link if asked), a household kept on this device only needs a backup to load.</p><button class="btn small danger" id="vault-erase">Erase this device’s copy</button></details>
  </div>`;
  const msg = $('#applock-msg', lockEl);
  const done = () => { appLock.locked = false; uncover(); start(); };
  $('#vault-bio', lockEl)?.addEventListener('click', () => bioUnlock(true, done));
  $('#vault-unlock', lockEl).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter; if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
    const ok = await unlockWithPass(e.target.pass.value);
    if (ok) { done(); return; }
    msg.textContent = 'That passphrase isn’t right.'; msg.hidden = false;
    if (btn) { btn.disabled = false; btn.textContent = 'Unlock'; }
    e.target.pass.select();
  });
  $('#vault-erase', lockEl).addEventListener('click', () => {
    if (!confirm('Erase everything this app keeps on this device? A household kept on this device only is lost unless you have a backup.')) return;
    eraseVault();
    appLock.locked = false;
    uncover();
    start();
  });
  if (v?.bio) bioUnlock(false, done); else $('#vault-unlock input', lockEl).focus();
}
async function bioUnlock(tapped, done) {
  if (appLock.verifying && !tapped) return;
  appLock.verifying = true;
  const msg = $('#applock-msg', lockEl);
  try {
    await unlockWithBiometric();
    done();
  } catch (err) {
    if (tapped && msg && err?.name !== 'AbortError') { const n = biometricName(); msg.textContent = err?.name === 'NotAllowedError' ? `${n[0].toUpperCase()}${n.slice(1)} didn’t confirm it’s you. Try again, or use the passphrase.` : err.message; msg.hidden = false; }
  } finally {
    appLock.verifying = false;
  }
}
window.addEventListener('vault-error', () => toast('Could not save on this device: its storage may be full'));

// ---------- Face ID lock (this device) ----------

const lockEl = document.createElement('div');
lockEl.id = 'applock';
lockEl.hidden = true;
document.body.append(lockEl);
const appLock = { locked: false, hiddenAt: 0, verifying: false, canBio: false, phone: /iPhone|Android.+Mobile/.test(navigator.userAgent) };
biometricsAvailable().then((ok) => {
  appLock.canBio = ok;
  showLockBanner();
});

function showLockButton() { $('#lock-now').hidden = !(lockSettings() || vaultOn()); }

// Cover the screen (in the app switcher too); with ask, also ask to unlock.
function coverApp(ask) {
  lockEl.hidden = false;
  document.body.classList.add('app-covered');
  for (const el of [main, $('.tabbar'), $('.topbar')]) el.inert = true;
  if (!ask) { lockEl.innerHTML = '<div class="applock-box"><p class="brand">Family Finance</p></div>'; return; }
  appLock.locked = true;
  if (sheet.open) closeSheet();
  const name = biometricName();
  lockEl.innerHTML = `<div class="applock-box" role="dialog" aria-modal="true" aria-labelledby="applock-h">
    <p class="applock-icon" aria-hidden="true">🔒</p>
    <h2 id="applock-h">Family Finance is locked</h2>
    <button class="btn primary" id="applock-go">Unlock with ${esc(name)}</button>
    <p class="warn small" id="applock-msg" hidden></p>
    <details class="small muted"><summary>Can’t unlock?</summary><p>If ${esc(name)} fails, your phone offers its passcode. If the app’s passkey was deleted (in Settings › Passwords), clearing this website’s data in your browser’s settings removes the lock. A shared household comes back when you open an invite link from your partner; a household kept on this device only needs a backup to load.</p></details>
  </div>`;
  $('#applock-go', lockEl).addEventListener('click', () => unlockApp(true));
}
function uncover() {
  lockEl.hidden = true;
  lockEl.innerHTML = '';
  document.body.classList.remove('app-covered');
  for (const el of [main, $('.tabbar'), $('.topbar')]) el.inert = false;
}
async function unlockApp(tapped) {
  if (appLock.verifying && !tapped) return;
  appLock.verifying = true;
  const btn = $('#applock-go', lockEl);
  const msg = $('#applock-msg', lockEl);
  if (btn) btn.disabled = true;
  try {
    await verifyUser();
    appLock.locked = false;
    uncover();
  } catch (err) {
    // A try on opening may be refused until you tap: only say so after a tap.
    if (tapped && msg && err?.name !== 'AbortError') { const n = biometricName(); msg.textContent = `${n[0].toUpperCase()}${n.slice(1)} didn’t confirm it’s you. Try again.`; msg.hidden = false; }
  } finally {
    appLock.verifying = false;
    if (btn) btn.disabled = false;
  }
}
function lockApp() {
  if (!lockSettings() || vaultOn()) return;
  coverApp(true);
  unlockApp(false);
}
document.addEventListener('visibilitychange', () => {
  // Encrypted device: hide the figures when you leave; after the time chosen, lock.
  if (vaultOn()) {
    if (appLock.verifying || appLock.locked) return;
    if (document.visibilityState === 'hidden') { appLock.hiddenAt = Date.now(); coverApp(false); vflush(); }
    else if (Date.now() - appLock.hiddenAt >= Number(vaultInfo()?.after ?? 1) * 60000) lockDevice(); else uncover();
    return;
  }
  const s = lockSettings();
  if (!s || appLock.verifying) return;
  if (document.visibilityState === 'hidden') {
    appLock.hiddenAt = Date.now();
    if (!appLock.locked) coverApp(false);
  } else if (!appLock.locked) {
    if (Date.now() - appLock.hiddenAt >= (Number(s.after ?? 1) * 60000)) lockApp(); else uncover();
  }
});
$('#lock-now').addEventListener('click', () => { if (vaultOn()) { cancelBiometric(); lockDevice(); return; } cancelVerify(); coverApp(true); });
showLockButton();
if (lockSettings()) lockApp();

window.addEventListener('hashchange', route);
sheet.addEventListener('close', () => { if (state.ready) route(); });
// Firebase's old readable copy goes first: that needs no key.
purgeSyncCache().then(() => (vaultOn() && !vaultOpen() ? vaultScreen() : start()));

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
