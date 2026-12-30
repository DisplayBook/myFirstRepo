// Landlord Hub: UI. Views: #/home, #/properties, #/p/<id>[/<section>], #/jobs, #/todo, #/dates, #/tenants, #/contacts, #/company, #/insurance, #/money, #/rules, #/settings, #/more.
import {
  uid, dateKey, addMonths, addDays, daysBetween, isDateKey, fmtDate, relDays, fmtMoney, fmtPct, num,
  defaultData, parseBackup, removeProperty, propertyCashflow, portfolioCashflow, forecast, mortgagePayment,
  toCSV, NATIONS, annualise, diffData, applyDiff, fromShared, sharedMeta,
  isCurrentTenant, tenantsOf, byRoom, waFor, waLink, projAssumptions, projectPortfolio, PROJ_DEFAULTS,
  REMO_STATUS, REMO_ROUTE, dealCost, compareDeals, chosenDeal, nextPayment, revertRate, completeRemortgage,
  TRADES, RECORD_TRADES, contactsFor, removeContact, JOB_STATUS, JOB_PRIORITY, isOpenJob, sortJobs, jobSpend,
  TODO_REMIND, sortTodos, DEVICE_SETTINGS,
} from './logic.js';
import { reminderServer } from './config.js';
import * as cloud from './sync.js';
import {
  propertyRequirements, landlordRequirements, hmoStatus, insuranceReview, recordExpiry, RECORD_TYPES, recordLabel,
  COVERS, POLICY_KINDS, RULES_CHECKED, companyDeadlines,
} from './rules.js';
import { buildEvents, attention, complianceScore, toICS } from './agenda.js';
import { exampleData } from './example.js';

const KEY = 'landlordhub.v1';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => dateKey(new Date());

// ---------- storage ----------
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return parseBackup(raw);
  } catch (e) { console.warn('Could not read saved data', e); }
  return defaultData();
}
let data = load();
function saveLocal() {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { toast('Could not save. Storage may be full or blocked.'); }
}
function save() {
  saveLocal();
  if (share.pid) pushChanges();
  queueMail();
}
navigator.storage?.persist?.().catch(() => {});

// ---------- shared portfolio ----------
// `base` is the shared copy that `data` was last built from, so diffData(base, data) is exactly what this
// device changed. Re-sending a change is harmless, so every save sends everything changed since `base`.
const BASE_KEY = 'landlordhub.base';
const DIRTY_KEY = 'landlordhub.dirty';
let share = cloud.getSync();
let base = (() => { try { return share.pid ? JSON.parse(localStorage.getItem(BASE_KEY)) : null; } catch { return null; } })();
let syncStatus = { state: share.pid ? 'connecting' : 'local' };
let stopListen = null;
let stash = null; // a shared update that arrived while a form was open
let shareBusy = false;

function setBase(b) { base = b; try { localStorage.setItem(BASE_KEY, JSON.stringify(b)); } catch { /* full: rebuilt on next update */ } }
function pushChanges() {
  if (!base) return;
  const d = diffData(base, data);
  if (!d.sets.length && !d.deletes.length && !d.meta) return;
  cloud.push(share.pid, d, share.key).catch(() => {
    // Couldn't reach Firebase (e.g. opened offline): send it all when the connection comes back.
    localStorage.setItem(DIRTY_KEY, '1');
    setStatus({ state: 'offline', message: 'Saved on this device. It will sync when you\'re back online.' });
  });
}
let sharedSeq = 0;
async function onShared(raw) {
  // Unlock the shared copy (it's encrypted on the server). Only the latest snapshot is applied.
  const seq = ++sharedSeq;
  let plain;
  try { plain = await cloud.openShared(share.pid, raw, share.key); } catch (err) {
    if (seq === sharedSeq) setStatus({ state: 'error', message: err.message });
    return;
  }
  if (seq !== sharedSeq) return;
  const remote = fromShared(plain.meta, plain.docs, data.settings);
  if (localStorage.getItem(DIRTY_KEY)) {
    // Changes made while offline: send them now, then show the result on the next update.
    localStorage.removeItem(DIRTY_KEY);
    cloud.push(share.pid, diffData(base, data), share.key).catch(() => localStorage.setItem(DIRTY_KEY, '1'));
    return;
  }
  if (dlg.open) { stash = remote; return; } // forms edit the objects in `data`, so wait until it closes
  applyRemote(remote);
}
function applyRemote(remote) {
  const mine = base ? diffData(base, data) : { sets: [], deletes: [], meta: null };
  const next = applyDiff(remote, mine);
  setBase(remote);
  const changed = JSON.stringify(diffData(data, next)) !== JSON.stringify({ sets: [], deletes: [], meta: null });
  data = next;
  saveLocal();
  if (changed) { rerender(); queueMail(); }
}
function setStatus(s) {
  syncStatus = s;
  $$('[data-sync-status]').forEach((el) => { el.outerHTML = syncPill(); });
  if (s.state === 'removed' && location.hash.startsWith('#/settings')) rerender();
}
function startSync() {
  stopListen?.();
  stopListen = share.pid ? cloud.listen(share.pid, onShared, setStatus) : null;
}
const SYNC_LABEL = { local: 'This device only', connecting: 'Connecting…', synced: 'Shared · up to date', pending: 'Shared · sending changes…', offline: 'Shared · offline', removed: 'Not shared any more', error: 'Sync problem' };
function syncPill() {
  if (!share.pid) return '<span data-sync-status hidden></span>';
  const s = syncStatus.state;
  return `<a href="#/settings" class="sync sync-${s}" data-sync-status title="${esc(syncStatus.message || '')}"><i></i>${esc(SYNC_LABEL[s] || s)}</a>`;
}

const prop = (id) => data.properties.find((p) => p.id === id);
const ownerLabel = (o) => ({ me: data.settings.people[0]?.name || 'You', partner: data.settings.people[1]?.name || 'Partner', joint: 'Joint', company: 'Company' }[o] || '');

// ---------- small UI pieces ----------
let toastTimer;
function toast(msg, action) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button" class="link-btn">${esc(action.label)}</button>` : ''}`;
  el.hidden = false;
  if (action) el.querySelector('button').onclick = () => { action.run(); el.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), action ? 6000 : 2600);
}
const STATUS = { overdue: 'Overdue', missing: 'Missing', due: 'Due soon', ok: 'OK', todo: 'To check', info: 'Info', na: 'Not required' };
const chip = (s, label) => `<span class="st st-${s}">${esc(label || STATUS[s] || s)}</span>`;
const LEVEL = { law: 'Legal requirement', licence: 'Licence', advised: 'Good practice' };
const tag = (t, cls = '') => `<span class="tag ${cls}">${esc(t)}</span>`;
function stat(label, value, sub = '', cls = '') {
  return `<div class="stat ${cls}"><span>${esc(label)}</span><strong>${value}</strong>${sub ? `<small>${sub}</small>` : ''}</div>`;
}
const pTags = (p) => {
  const h = hmoStatus(p);
  return [tag(NATIONS[p.nation] || 'England'), h.isHMO ? tag(h.mandatory ? 'Licensable HMO' : 'HMO', 'hmo') : '', p.ownership ? tag(ownerLabel(p.ownership)) : '', p.occupancy === 'vacant' ? tag('Empty', 'warn') : ''].join('');
};

// ---------- router ----------
function route() {
  const parts = (location.hash || '#/home').slice(2).split('/');
  const view = parts[0] || 'home';
  const tab = { p: 'properties', remo: 'properties' }[view] || view;
  // On phones the less-used sections sit under More; on a computer each has its own sidebar link.
  const wide = matchMedia('(min-width: 900px)').matches;
  const current = !wide && ['todo', 'insurance', 'money', 'projection', 'contacts', 'tenants', 'company', 'rules', 'settings'].includes(tab) ? 'more' : tab;
  $$('.tabbar a').forEach((a) => a.setAttribute('aria-current', a.dataset.tab === current ? 'page' : 'false'));
  const main = $('#main');
  const t = today();
  if (view === 'properties') main.innerHTML = propertiesView(t);
  else if (view === 'p' && prop(parts[1])) main.innerHTML = propertyView(prop(parts[1]), t);
  else if (view === 'dates') main.innerHTML = datesView(t);
  else if (view === 'insurance') main.innerHTML = insuranceView(t);
  else if (view === 'money') main.innerHTML = moneyView(t);
  else if (view === 'rules') main.innerHTML = rulesView(t);
  else if (view === 'settings') { main.innerHTML = settingsView(); fillShare(); }
  else if (view === 'join') main.innerHTML = joinView(parts[1], parts[2], parts[3]);
  else if (view === 'jobs') main.innerHTML = jobsView(t);
  else if (view === 'todo') main.innerHTML = todoView(t);
  else if (view === 'contacts') main.innerHTML = contactsView();
  else if (view === 'more') main.innerHTML = moreView();
  else if (view === 'tenants') main.innerHTML = tenantsView(t);
  else if (view === 'company') main.innerHTML = companyView(t);
  else if (view === 'projection') { main.innerHTML = projectionView(t); drawProjection(); }
  else if (view === 'remo' && data.mortgages.some((m) => m.id === parts[1])) main.innerHTML = remoView(data.mortgages.find((m) => m.id === parts[1]), t);
  else main.innerHTML = homeView(t);
  const target = parts[2] && document.getElementById(`sec-${parts[2]}`);
  if (target) target.scrollIntoView(); else if (!keepScroll) window.scrollTo(0, 0);
  keepScroll = false;
}
let keepScroll = false;
const rerender = () => { keepScroll = true; const y = window.scrollY; route(); window.scrollTo(0, y); };
window.addEventListener('hashchange', route);
matchMedia('(min-width: 900px)').addEventListener?.('change', () => rerender());
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if ($('#proj-out')) drawProjection(); }, 150); });

// ---------- home ----------
function homeView(t) {
  const head = `<header class="page-head"><h1>Landlord Hub</h1>${syncPill()}<a class="icon-btn" href="#/settings" aria-label="Settings">⚙︎</a></header>`;
  if (!data.properties.length) {
    return `${head}
    <section class="card hero">
      <h2>Keep every property on track</h2>
      <p>Record your properties, mortgages, insurance, certificates and licences. Landlord Hub works out what the law asks of each one (including HMOs), reminds you before anything runs out, and shows your cash flow at a glance.</p>
      <ul class="ticks">
        <li>Gas, EICR, EPC, alarms, deposits, Right to Rent, licences</li>
        <li>HMO rules for England, Wales, Scotland and Northern Ireland</li>
        <li>Mortgage deal ends, insurance renewals, lease length</li>
        <li>Reminders in the app and in your phone's calendar</li>
      </ul>
      <div class="btn-col">
        <button type="button" class="btn btn-primary" data-act="add-property">＋ Add your first property</button>
        <button type="button" class="btn" data-act="example">Try it with example properties</button>
      </div>
      <p class="muted small">Everything stays on this device. Nothing is sent anywhere.</p>
    </section>`;
  }
  const { total } = portfolioCashflow(data, t);
  const att = attention(data, t);
  const events = buildEvents(data, t).filter((e) => e.date >= t && daysBetween(t, e.date) <= 90);
  const scores = data.properties.map((p) => complianceScore(propertyRequirements(p, data, t)));
  const score = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
  const ll = landlordRequirements(data, t).filter((r) => r.status !== 'info' && r.status !== 'ok');
  const backupDays = data.settings.lastBackup ? daysBetween(data.settings.lastBackup, t) : null;

  return `${head}
  <section class="stats4">
    ${stat('Properties', data.properties.length, `${data.properties.filter((p) => p.occupancy !== 'vacant').length} let`)}
    ${stat('Equity', fmtMoney(total.equity), `LTV ${fmtPct(total.ltv, 0)}`)}
    ${stat('Cash flow', `${fmtMoney(total.monthlyNet)}`, 'a month, before tax', total.net < 0 ? 'neg' : '')}
    ${stat('Paperwork', `${score}%`, att.length ? `${att.length} to fix` : 'all in order', score < 80 ? 'neg' : '')}
  </section>

  ${backupDays == null || backupDays > 30 ? `<div class="banner">
    <span>${backupDays == null ? 'You haven\'t made a backup yet.' : `Last backup ${backupDays} days ago.`} Your records live only on this device.</span>
    <button type="button" class="link-btn" data-act="backup">Back up</button></div>` : ''}

  <div class="cols">
  <div class="col">
  <section>
    <h2>Needs attention ${att.length ? `<small>${att.length}</small>` : ''}</h2>
    ${att.length ? `<ul class="list">${att.slice(0, 10).map((r) => reqRow(r, { where: r.where })).join('')}</ul>
      ${att.length > 10 ? `<p class="muted small">…and ${att.length - 10} more on each property's page.</p>` : ''}`
    : `<p class="empty">Nothing overdue or missing. 👍</p>`}
  </section>
  <section>
    <h2>You as a landlord</h2>
    ${ll.length ? `<ul class="list">${ll.map((r) => reqRow(r, {})).join('')}</ul>` : ''}
    <a class="btn btn-block" href="#/rules">Regulations & checks for your portfolio</a>
  </section>
  </div>

  <div class="col">
  ${homeTodos(t)}
  ${homeJobs()}
  <section>
    <h2>Coming up <small>next 90 days</small></h2>
    ${events.length ? `<ul class="list">${events.map((e) => eventRow(e, t)).join('')}</ul>` : '<p class="empty">Nothing due in the next 90 days.</p>'}
    <a class="btn btn-block" href="#/dates">All dates & calendar export</a>
  </section>
  </div>
  </div>`;
}

// ---------- rows ----------
function reqRow(r, { where }) {
  const due = r.due ? `${r.companyId || r.edit === 'tenants' ? (r.status === 'overdue' ? 'Was due' : 'Due') : r.status === 'overdue' ? 'Expired' : 'Expires'} ${fmtDate(r.due)} (${relDays(r.due, today())})` : '';
  const actions = [];
  if (r.recordType) actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="record" data-pid="${esc(r.propertyId || '')}" data-type="${esc(r.recordType)}">${r.record ? 'Record renewal' : 'Add record'}</button>`);
  if (r.tick && r.propertyId) actions.push(`<button type="button" class="btn btn-sm" data-act="tick-prop" data-pid="${esc(r.propertyId)}" data-field="${esc(r.tick)}">${prop(r.propertyId)?.[r.tick] ? 'Mark not done' : 'Mark as done'}</button>`);
  if (typeof r.tick === 'string' && r.companyId) actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="tick-ll" data-id="${esc(r.tick)}">${data.done[r.tick] ? 'Undo' : r.id === 'idv' ? 'Mark as done' : 'Mark as filed / paid'}</button>`);
  if (r.edit === 'tenants') actions.push(`<a class="btn btn-sm" href="#/p/${esc(r.propertyId)}/tenancy">Tenant details</a>`);
  if (r.tick === true) actions.push(`<button type="button" class="btn btn-sm" data-act="tick-ll" data-id="${esc(r.id)}">${data.done[r.id] ? 'Untick' : 'Mark as done'}</button>`);
  if (r.edit === 'tenancy') actions.push(`<button type="button" class="btn btn-sm" data-act="edit-tenancy" data-pid="${esc(r.propertyId)}">Tenancy details</button>`);
  if (r.mortgageId) actions.push(`<a class="btn btn-sm btn-primary" href="#/remo/${esc(r.mortgageId)}">Remortgage plan</a>`);
  if (r.jobId) actions.push(`<button type="button" class="btn btn-sm btn-primary" data-act="edit-job" data-id="${esc(r.jobId)}">Update job</button>`);
  if (r.edit === 'property') actions.push(`<button type="button" class="btn btn-sm" data-act="edit-property" data-pid="${esc(r.propertyId)}">Edit property</button>`);
  return `<li><details class="req st-b-${r.status}">
    <summary>
      ${chip(r.status)}
      <span class="req-main"><b>${esc(r.title)}</b>
        <small>${[where, due, r.record && !r.due && r.record.issued ? `Recorded ${fmtDate(r.record.issued)}` : ''].filter(Boolean).map(esc).join(' · ')}</small>
        ${r.note ? `<small class="note">${esc(r.note)}</small>` : ''}${r.status === 'na' ? `<small class="na-reason">${esc(r.na?.reason || '')}</small>` : ''}</span>
    </summary>
    <div class="req-body">
      <p>${esc(r.summary)}</p>
      ${r.detail ? `<p class="muted">${esc(r.detail)}</p>` : ''}
      ${r.recordType && RECORD_TRADES[r.recordType] ? whoCanDo(r) : ''}
      <p class="muted small">${esc(LEVEL[r.level] || '')}${r.link ? ` · <a href="${esc(r.link)}" target="_blank" rel="noopener">Official guidance ↗</a>` : ''}</p>
      ${r.status === 'na' || !actions.length ? '' : `<div class="row-btns">${actions.join('')}</div>`}
      ${naBox(r)}
    </div>
  </details></li>`;
}
/** "Not required" tick box for a property's compliance item, with a note of why. */
function naBox(r) {
  if (!r.propertyId || r.status === 'info' || r.jobId || r.mortgageId || r.companyId || !prop(r.propertyId)) return '';
  const on = r.status === 'na';
  const k = `data-pid="${esc(r.propertyId)}" data-req="${esc(r.id)}"`;
  return `<div class="na-box${on ? ' on' : ''}">
    <label class="check"><input type="checkbox" data-na ${k} ${on ? 'checked' : ''}><span>Not required for this property</span></label>
    ${on ? `<input type="text" data-na-reason ${k} value="${esc(r.na?.reason || '')}" placeholder="Why? e.g. the freeholder covers it" aria-label="Why it isn't required" maxlength="200">
      ${r.level === 'law' || r.level === 'licence' ? '<small class="warn">This is normally a legal requirement for a property like this. Only mark it if it really doesn\'t apply, and note why.</small>' : ''}
      <small class="muted">Marked ${esc(fmtDate(r.na?.at))}. No reminders, and it doesn't count towards the paperwork score.</small>` : ''}
  </div>`;
}

function whoCanDo(r) {
  const last = r.record?.contactId && data.contacts.find((c) => c.id === r.record.contactId);
  const list = contactsFor(data, RECORD_TRADES[r.recordType], r.propertyId).filter((c) => c !== last).slice(0, last ? 2 : 3);
  if (!last && !list.length) return '';
  return `<p class="small who">${last ? `Last done by ${contactLink(last)}. ` : ''}${list.length ? `${last ? 'Others' : 'Who can do it'}: ${list.map(contactLink).join(', ')}` : ''}</p>`;
}
const contactLink = (c) => `<b>${esc(c.name)}</b>${c.phone ? ` <a href="tel:${esc(String(c.phone).replace(/[^+\d]/g, ''))}">${esc(c.phone)}</a>` : ''}${waFor(c) ? ` · <a href="${esc(waLink(waFor(c), greet(c)))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}`;
const firstName = (c) => String(c?.name || '').trim().split(/\s+/)[0] || '';
const greet = (c) => (firstName(c) ? `Hi ${firstName(c)}, ` : '');
/** A WhatsApp button: opens a chat in the app on a phone, or WhatsApp Desktop / Web on a computer. */
const waBtn = (c, label = 'WhatsApp', text = greet(c)) => (waFor(c) ? `<a class="btn btn-sm btn-wa" href="${esc(waLink(waFor(c), text))}" target="_blank" rel="noopener" title="Message on WhatsApp">💬${label ? ` ${esc(label)}` : ''}</a>` : '');
/** What to send a contractor about a job: a request, or a check-in once it's booked. */
function jobMessage(j, c) {
  const p = prop(j.propertyId);
  const where = p ? [p.address || p.name, p.address && p.postcode && !String(p.address).includes(p.postcode) ? p.postcode : ''].filter(Boolean).join(', ') : '';
  const booked = (j.status === 'booked' || j.status === 'progress') && isDateKey(j.booked);
  const lines = booked
    ? [`${greet(c).trim()}`, '', `Just checking in about the job${where ? ` at ${where}` : ''}: ${j.title}${j.status === 'booked' ? ` (booked for ${fmtDate(j.booked)})` : ''}.`]
    : [`${greet(c).trim()}`, '', `Could you take a look at a job for us${where ? ` at ${where}` : ''}?`, '', `${j.title}${j.priority === 'urgent' ? ' (urgent)' : ''}`, j.details || ''];
  return [...lines, '', 'Thanks'].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
const contactName = (id, fallback = '') => data.contacts.find((c) => c.id === id)?.name || fallback;

const KIND_ICON = { todo: '✅', company: '🏢', job: '🛠️', compliance: '📋', mortgage: '🏦', insurance: '🛡️', tenancy: '🔑', lease: '📜', tax: '🧾', custom: '📌' };
function eventRow(e, t, { showProp = true } = {}) {
  const p = e.propertyId ? prop(e.propertyId) : null;
  const d = new Date(`${e.date}T12:00`);
  const coName = e.companyId ? data.companies.find((c) => c.id === e.companyId)?.name || '' : '';
  const co = coName && !e.title.startsWith(coName) ? coName : '';
  const sub = [showProp && p ? p.name : co || '', relDays(e.date, t), e.repeat ? `every ${e.repeat === 'yearly' ? 'year' : 'month'}` : ''].filter(Boolean).join(' · ');
  const attrs = e.todoId ? `data-act="edit-todo" data-id="${esc(e.todoId)}"` : e.tenantId ? `data-act="edit-tenant" data-id="${esc(e.tenantId)}"` : e.jobId ? `data-act="edit-job" data-id="${esc(e.jobId)}"` : e.mortgageId ? `data-href="#/remo/${esc(e.mortgageId)}"` : e.companyId && !e.dateId ? 'data-href="#/company"' : e.dateId ? `data-act="edit-date" data-id="${esc(e.dateId)}"` : p ? `data-href="#/p/${p.id}"` : e.kind === 'insurance' ? 'data-href="#/insurance"' : '';
  return `<li><button type="button" class="ev st-b-${e.status}" ${attrs}>
    <span class="ev-date"><b>${d.getDate()}</b><small>${d.toLocaleDateString('en-GB', { month: 'short' })}${e.date.slice(0, 4) !== t.slice(0, 4) ? ` ${e.date.slice(2, 4)}` : ''}</small></span>
    <span class="ev-icon" aria-hidden="true">${KIND_ICON[e.kind] || '📌'}</span>
    <span class="ev-main">${esc(e.title)}<small>${esc(sub)}</small></span>
    ${e.status === 'overdue' || e.status === 'due' ? chip(e.status, e.status === 'overdue' ? 'Overdue' : 'Soon') : ''}
  </button></li>`;
}

// ---------- properties ----------
function mortSummary(p, t) {
  const morts = data.mortgages.filter((m) => m.propertyId === p.id);
  if (!morts.length) return '<span class="muted">🏦 No mortgage</span>';
  const bal = morts.reduce((a, m) => a + num(m.balance), 0);
  const next = morts.filter((m) => isDateKey(m.dealEnd)).sort((a, b) => a.dealEnd.localeCompare(b.dealEnd))[0];
  const soon = next && daysBetween(t, next.dealEnd) <= 180 && !chosenDeal(next);
  return `🏦 ${esc(morts.length === 1 ? morts[0].lender || 'Mortgage' : `${morts.length} mortgages`)} · ${fmtMoney(bal)}${morts.length === 1 ? ` at ${num(morts[0].rate)}%` : ''}${next ? ` · <span class="${soon ? 'warn' : ''}">deal ends ${esc(fmtDate(next.dealEnd, 'month'))}</span>` : ''}`;
}
function propertiesView(t) {
  const cards = data.properties.map((p) => {
    const reqs = propertyRequirements(p, data, t);
    const count = (s) => reqs.filter((r) => r.status === s).length;
    const cf = propertyCashflow(p, data, t);
    const bad = count('overdue') + count('missing');
    return `<li><a class="pcard" href="#/p/${p.id}">
      <span class="p-top"><b>${esc(p.name)}</b>${bad ? chip('overdue', `${bad} to fix`) : count('due') ? chip('due', `${count('due')} due soon`) : chip('ok', 'In order')}</span>
      <span class="muted small">${esc([p.address, p.postcode].filter(Boolean).join(', '))}</span>
      <span class="tags">${pTags(p)}</span>
      <span class="p-mort small">${mortSummary(p, t)}</span>
      <span class="p-nums"><span>Rent <b>${fmtMoney(p.rent)}</b>/m</span><span>Net <b class="${cf.net < 0 ? 'neg' : ''}">${fmtMoney(cf.monthlyNet)}</b>/m</span><span>Paperwork <b>${complianceScore(reqs)}%</b></span></span>
    </a></li>`;
  }).join('');
  return `<header class="page-head"><h1>Properties</h1><button type="button" class="icon-btn" data-act="add-property" aria-label="Add property">＋</button></header>
    ${data.properties.length ? `<ul class="list grid-cards">${cards}</ul>` : '<p class="empty">No properties yet.</p>'}
    <button type="button" class="btn btn-primary btn-block" data-act="add-property">＋ Add a property</button>`;
}

function propertyView(p, t) {
  const reqs = propertyRequirements(p, data, t);
  const order = { overdue: 0, missing: 1, due: 2, todo: 3, ok: 4, info: 5, na: 6 };
  reqs.sort((a, b) => order[a.status] - order[b.status]);
  const cf = propertyCashflow(p, data, t);
  const h = hmoStatus(p);
  const morts = data.mortgages.filter((m) => m.propertyId === p.id);
  const ins = insuranceReview(p, data, t);
  const costs = data.costs.filter((c) => c.propertyId === p.id);
  const records = data.records.filter((r) => r.propertyId === p.id).sort((a, b) => (b.issued || '').localeCompare(a.issued || ''));
  const events = buildEvents(data, t).filter((e) => e.propertyId === p.id && e.date >= addDays(t, -60));
  const pJobs = data.jobs.filter((j) => j.propertyId === p.id);
  const pContacts = data.contacts.filter((c) => (c.propertyIds || []).includes(p.id))
    .concat(data.contacts.filter((c) => !(c.propertyIds || []).length && (c.trades || []).some((x) => ['agent', 'managing'].includes(x))));
  const spent = jobSpend(pJobs, t);
  const nav = [['compliance', 'Compliance'], ['jobs', 'Maintenance'], ['todo', 'To do'], ['tenancy', 'Tenancy'], ['mortgage', 'Mortgage'], ['contacts', 'Contacts'], ['insurance', 'Insurance'], ['money', 'Cash flow'], ['dates', 'Dates']];
  const hmoLine = h.isHMO ? `${h.mandatory ? 'Needs a mandatory HMO licence' : h.additional ? 'HMO in an additional-licensing area' : 'HMO (no mandatory licence on these numbers; check for a council scheme)'} · ${num(p.occupants)} people, ${num(p.households)} households` : h.selective ? 'Single let in a selective-licensing area' : 'Single let';

  return `<header class="page-head"><a class="icon-btn" href="#/properties" aria-label="Back">‹</a><h1 class="grow">${esc(p.name)}</h1>
    <button type="button" class="icon-btn" data-act="edit-property" data-pid="${p.id}" aria-label="Edit property">✎</button></header>
  <p class="muted addr">${esc([p.address, p.postcode].filter(Boolean).join(', '))}</p>
  <div class="tags">${pTags(p)}</div>
  <nav class="subnav">${nav.map(([k, l]) => `<a href="#/p/${p.id}/${k}">${l}</a>`).join('')}</nav>

  <section class="stats4">
    ${stat('Value', fmtMoney(p.value), p.purchasePrice ? `paid ${fmtMoney(p.purchasePrice)}` : '')}
    ${stat('Equity', fmtMoney(cf.equity), `LTV ${fmtPct(cf.ltv, 0)}`)}
    ${stat('Rent', fmtMoney(p.rent), 'a month')}
    ${stat('Net', fmtMoney(cf.monthlyNet), 'a month, before tax', cf.net < 0 ? 'neg' : '')}
  </section>
  ${mortgageStrip(p, morts, t)}

  <div class="cols wide-left">
  <div class="col">
  <section id="sec-compliance">
    <h2>Compliance <small>${complianceScore(reqs)}% · ${esc(NATIONS[p.nation] || 'England')} rules · ${esc(hmoLine)}</small></h2>
    <ul class="list">${reqs.map((r) => reqRow(r, {})).join('')}</ul>
    <div class="row-btns"><button type="button" class="btn" data-act="record" data-pid="${p.id}">＋ Add certificate or check</button></div>
    ${records.length ? `<details class="card fold"><summary>Certificates & records <small>${records.length}</small></summary>
      <ul class="plain">${records.map((r) => `<li><button type="button" class="rowbtn" data-act="edit-record" data-id="${r.id}">
        <span><b>${esc(recordLabel(r.type))}${r.rating ? ` · ${esc(r.rating)}` : ''}</b><small>${[r.issued ? `Done ${fmtDate(r.issued)}` : '', recordExpiry(r) ? `expires ${fmtDate(recordExpiry(r))}` : '', contactName(r.contactId, r.by), r.cost ? fmtMoney(r.cost) : ''].filter(Boolean).map(esc).join(' · ')}</small></span><span aria-hidden="true">›</span></button></li>`).join('')}</ul>
    </details>` : ''}
  </section>
  </div>
  <div class="col">
  <section id="sec-jobs" class="card">
    <div class="card-head"><h2>Maintenance ${pJobs.filter(isOpenJob).length ? `<small>${pJobs.filter(isOpenJob).length} open</small>` : ''}</h2><button type="button" class="link-btn" data-act="add-job" data-pid="${p.id}">＋ Report a job</button></div>
    ${pJobs.length ? `<ul class="plain">${sortJobs(pJobs).slice(0, 6).map((j) => jobRow(j, t, { showProp: false })).join('')}</ul>${pJobs.length > 6 ? `<a class="link-btn" href="#/jobs">All ${pJobs.length} jobs</a>` : ''}` : '<p class="muted">No jobs yet.</p>'}
  </section>

  ${propTodos(p, t)}

  <section id="sec-tenancy" class="card">
    <div class="card-head"><h2>Tenancy</h2><span><button type="button" class="link-btn" data-act="add-tenant" data-pid="${p.id}">＋ Tenant</button><button type="button" class="link-btn" data-act="edit-tenancy" data-pid="${p.id}">Edit</button></span></div>
    ${tenantList(p, t)}
    ${p.occupancy === 'vacant' ? '<p class="muted">Empty at the moment.</p>' : `<dl class="kv">
      ${tenantsOf(data, p.id, t).length ? '' : kv('Tenants', p.tenants)}${kv('Started', fmtDate(p.tenancyStart))}${kv('Fixed term ends', fmtDate(p.tenancyEnd))}${kv('Next rent review', fmtDate(p.rentReview))}
      ${kv('Rent', p.rent ? `${fmtMoney(p.rent)} a month` : '')}${kv('Deposit', p.deposit ? `${fmtMoney(p.deposit)}${p.depositScheme ? ` · ${p.depositScheme}` : ''}${p.depositProtected ? ` · protected ${fmtDate(p.depositProtected)}` : ' · not protected yet'}` : '')}
      ${kv('Letting agent', [p.agentName, num(p.agentPct) ? `${num(p.agentPct)}%` : ''].filter(Boolean).join(' · '))}
    </dl>`}
  </section>

  <section id="sec-mortgage" class="card">
    <div class="card-head"><h2>Mortgage</h2><button type="button" class="link-btn" data-act="add-mortgage" data-pid="${p.id}">＋ Add</button></div>
    ${morts.length ? morts.map((m) => mortgageRow(m, t)).join('') : '<p class="muted">No mortgage recorded.</p>'}
  </section>

  <section id="sec-contacts" class="card">
    <div class="card-head"><h2>Contacts</h2><button type="button" class="link-btn" data-act="add-contact" data-pid="${p.id}">＋ Add</button></div>
    ${pContacts.length ? `<ul class="plain">${pContacts.map((c) => `<li class="member"><span><b>${esc(c.name)}</b><small>${esc((c.trades || []).map((x) => TRADES[x]).join(', '))}${(c.propertyIds || []).length ? '' : ' · all properties'}</small></span><span class="row-btns tight-btns">${c.phone ? `<a class="btn btn-sm" href="tel:${esc(String(c.phone).replace(/[^+\d]/g, ''))}">📞 Call</a>` : ''}${waBtn(c, '')}</span></li>`).join('')}</ul>` : '<p class="muted">No contacts linked to this property.</p>'}
  </section>

  <section id="sec-insurance" class="card">
    <div class="card-head"><h2>Insurance</h2><button type="button" class="link-btn" data-act="add-insurance" data-pid="${p.id}">＋ Add</button></div>
    ${ins.policies.length ? `<ul class="plain">${ins.policies.map((i) => policyRow(i, t)).join('')}</ul>` : '<p class="muted">No policies recorded.</p>'}
    ${coverPills(ins.has)}
    ${ins.gaps.length ? `<ul class="gaps">${ins.gaps.map((g) => `<li class="gap-${g.level}">${esc(g.text)}</li>`).join('')}</ul>` : ''}
  </section>

  <section id="sec-money" class="card">
    <div class="card-head"><h2>Cash flow <small>a year, before tax</small></h2><button type="button" class="link-btn" data-act="add-cost" data-pid="${p.id}">＋ Cost</button></div>
    ${cashTable(cf)}
    ${costs.length ? `<h3>Running costs</h3><ul class="plain">${costs.map((c) => `<li><button type="button" class="rowbtn" data-act="edit-cost" data-id="${c.id}"><span><b>${esc(c.label)}</b><small>${fmtMoney(c.amount)} a ${esc(c.freq)}${c.due ? ` · next ${fmtDate(c.due)}` : ''}</small></span><span>${fmtMoney(annualise(c.amount, c.freq))}/yr ›</span></button></li>`).join('')}</ul>` : ''}
    <p class="muted small">Gross yield ${fmtPct(cf.grossYield)} · empty periods ${p.voidPct === '' || p.voidPct == null ? `${data.settings.voidPct}% (default)` : `${p.voidPct}%`} · repairs ${p.maintPct === '' || p.maintPct == null ? `${data.settings.maintPct}% (default)` : `${p.maintPct}%`} of rent${spent ? ` · spent on repairs in the last 12 months ${fmtMoney(spent)} (allowance ${fmtMoney(cf.maintenance)})` : ''}${cf.icr ? ` · rent covers interest ${Math.round(cf.icr * 100)}% at ${data.settings.stressRate}%` : ''}</p>
  </section>

  <section id="sec-dates">
    <div class="card-head"><h2>Dates</h2><button type="button" class="link-btn" data-act="add-date" data-pid="${p.id}">＋ Add reminder</button></div>
    ${events.length ? `<ul class="list">${events.map((e) => eventRow(e, t, { showProp: false })).join('')}</ul>` : '<p class="empty">No dates yet.</p>'}
  </section>

  ${p.notes ? `<section class="card"><h2>Notes</h2><p class="pre">${esc(p.notes)}</p></section>` : ''}
  </div>
  </div>
  <button type="button" class="btn btn-danger btn-block" data-act="delete-property" data-pid="${p.id}">Delete this property</button>`;
}
const kv = (k, v) => (v ? `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>` : '');

/** One line per mortgage near the top of a property page, so the finance is visible without scrolling. */
function mortgageStrip(p, morts, t) {
  if (!morts.length) {
    return `<section class="mstrip"><span class="mline"><span aria-hidden="true">🏦</span><span><b>No mortgage recorded</b><small>Add it to track the deal end, equity and cash flow</small></span></span>
      <button type="button" class="btn btn-sm" data-act="add-mortgage" data-pid="${p.id}">＋ Add mortgage</button></section>`;
  }
  return `<section class="mstrip">${morts.map((m) => {
    const soon = isDateKey(m.dealEnd) && daysBetween(t, m.dealEnd) <= 180;
    const o = chosenDeal(m);
    return `<a class="mline" href="#/p/${p.id}/mortgage"><span aria-hidden="true">🏦</span><span><b>${esc(m.lender || 'Mortgage')}${m.product ? ` <small>${esc(m.product)}</small>` : ''}</b>
      <small>${fmtMoney(m.balance)} at ${num(m.rate)}% · ${fmtMoney(mortgagePayment(m, t))} a month${m.dealEnd ? ` · <span class="${soon && !o ? 'warn' : ''}">deal ends ${esc(fmtDate(m.dealEnd))} (${esc(relDays(m.dealEnd, t))})</span>` : ''}${o ? ` · next: ${num(o.rate)}%` : ''}</small></span><span aria-hidden="true">›</span></a>`;
  }).join('')}</section>`;
}

function mortgageRow(m, t) {
  const pay = mortgagePayment(m, t);
  const after = nextPayment(m, t, data.settings);
  const o = chosenDeal(m);
  const dealSoon = isDateKey(m.dealEnd) && daysBetween(t, m.dealEnd) <= 365;
  const plan = o ? `New deal: ${o.lender || m.lender || ''} ${num(o.rate)}%${num(o.fee) ? ` · fee ${fmtMoney(o.fee)}` : ''} · ${REMO_STATUS[m.reStatus || ''] || ''}`
    : m.reStatus || (m.reOptions || []).length ? `Remortgage: ${REMO_STATUS[m.reStatus || ''] || 'Comparing deals'} · ${(m.reOptions || []).length} deal${(m.reOptions || []).length === 1 ? '' : 's'}` : '';
  return `<div class="mort"><button type="button" class="rowbtn block" data-act="edit-mortgage" data-id="${m.id}">
    <span><b>${esc(m.lender || 'Mortgage')}</b> <small>${m.type === 'repayment' ? 'Repayment' : 'Interest only'}${m.kind && m.kind !== 'btl' ? ` · ${esc({ residential: 'Residential (consent to let)', hmo: 'HMO / commercial', bridging: 'Bridging' }[m.kind] || '')}` : ''}${m.product ? ` · ${esc(m.product)}` : ''}</small>
      <small>${fmtMoney(m.balance)} at ${num(m.rate)}% · ${fmtMoney(pay)} a month${num(m.payment) ? '' : ' (estimated)'}</small>
      ${m.dealEnd ? `<small class="${dealSoon && !o ? 'warn' : ''}">Deal ends ${fmtDate(m.dealEnd)} (${relDays(m.dealEnd, t)})${dealSoon ? ` · then ${o ? `${num(o.rate)}%` : `${revertRate(m, data.settings)}%`} about ${fmtMoney(after)} a month (${after >= pay ? '+' : '−'}${fmtMoney(Math.abs(after - pay))})` : ''}</small>` : ''}
      ${m.termEnd ? `<small>Term ends ${fmtDate(m.termEnd)}</small>` : ''}
    </span><span aria-hidden="true">›</span></button>
    <div class="row-btns">${plan ? `<a class="btn btn-sm${o ? '' : ' btn-primary'}" href="#/remo/${m.id}">🔁 ${esc(plan)}</a>` : `<a class="btn btn-sm${dealSoon ? ' btn-primary' : ''}" href="#/remo/${m.id}">🔁 Plan remortgage</a>`}</div></div>`;
}

// ---------- remortgage ----------
function remoView(m, t) {
  const p = prop(m.propertyId);
  const cmp = compareDeals(m, t, data.settings);
  const o = chosenDeal(m);
  const broker = data.contacts.find((k) => k.id === m.reBrokerId);
  const dealCard = (x, isRevert) => {
    const d = x.o;
    const chosen = d.id === m.reChosen;
    const best = !isRevert && d.id === cmp.cheapest && cmp.list.length > 1;
    return `<li class="deal${chosen ? ' chosen' : ''}${isRevert ? ' revert' : ''}">
      <div class="deal-head"><span><b>${esc(d.lender || m.lender || '')}</b> <small>${esc(d.product || '')}</small></span>
        <span>${chosen ? chip('ok', 'Chosen') : ''}${best ? chip('info', 'Cheapest') : ''}</span></div>
      <div class="deal-figs">
        <span><small>Rate</small><b>${num(d.rate)}%</b></span>
        <span><small>Fees</small><b>${x.fees ? fmtMoney(x.fees) : 'None'}</b>${d.feeAdded && num(d.fee) ? '<small>fee added to loan</small>' : ''}</span>
        <span><small>Monthly</small><b>${fmtMoney(x.payment)}</b><small class="${x.change > 0 ? 'neg' : 'pos'}">${x.change >= 0 ? '+' : '−'}${fmtMoney(Math.abs(x.change))}</small></span>
        <span><small>Cost a year</small><b>${fmtMoney(x.perYear)}</b><small>interest + fees</small></span>
      </div>
      <small class="muted">${isRevert ? 'If nothing is arranged when the deal ends.' : `${Math.round(x.months / 12 * 10) / 10} years to ${fmtDate(x.end)} · ${fmtMoney(x.total)} over the deal${x.upfront ? ` · ${fmtMoney(x.upfront)} to pay up front` : ''}`}</small>
      ${isRevert ? '' : `<div class="row-btns">${chosen ? '' : `<button type="button" class="btn btn-sm btn-primary" data-act="remo-choose" data-id="${m.id}" data-opt="${esc(d.id)}">Choose this deal</button>`}
        <button type="button" class="btn btn-sm" data-act="remo-edit-deal" data-id="${m.id}" data-opt="${esc(d.id)}">Edit</button></div>`}
    </li>`;
  };
  // Is a fee worth it? Compare the cheapest fee deal with the cheapest no-fee deal.
  const withFee = cmp.list.find((x) => num(x.o.fee) > 0), noFee = cmp.list.find((x) => !num(x.o.fee));
  const feeNote = withFee && noFee ? (withFee.perYear < noFee.perYear
    ? `The ${fmtMoney(withFee.o.fee)} fee pays for itself: ${esc(withFee.o.lender || '')} at ${num(withFee.o.rate)}% costs ${fmtMoney(noFee.perYear - withFee.perYear)} a year less than the no-fee deal, fee included.`
    : `The fee isn't worth it at this balance: the no-fee deal is ${fmtMoney(withFee.perYear - noFee.perYear)} a year cheaper, fee included.`) : '';
  return `<header class="page-head"><a class="icon-btn" href="#/p/${p?.id || ''}/mortgage" aria-label="Back">‹</a><h1 class="grow">Remortgage</h1></header>
  <p class="muted">${esc(p?.name || '')} · ${esc(m.lender || 'Mortgage')}</p>
  <div class="cols">
  <div class="col">
    <section class="card">
      <div class="card-head"><h2>Current deal</h2><button type="button" class="link-btn" data-act="edit-mortgage" data-id="${m.id}">Edit</button></div>
      <dl class="kv">${kv('Lender', m.lender)}${kv('Product', m.product)}${kv('Balance', fmtMoney(m.balance))}${kv('Rate', `${num(m.rate)}%`)}${kv('Monthly', `${fmtMoney(cmp.now)}${num(m.payment) ? '' : ' (estimated)'}`)}
      ${kv('Deal ends', m.dealEnd ? `${fmtDate(m.dealEnd)} (${relDays(m.dealEnd, t)})` : 'Not recorded')}${kv('Early repayment charges end', m.ercEnd && m.ercEnd !== m.dealEnd ? fmtDate(m.ercEnd) : '')}
      ${kv('Revert rate', `${revertRate(m, data.settings)}%${num(m.svr) ? '' : ' (assumed: add the lender\'s rate)'}`)}${kv('Loan to value', prop(m.propertyId)?.value ? fmtPct(num(m.balance) / num(prop(m.propertyId).value), 0) : '')}</dl>
    </section>
    <section class="card">
      <div class="card-head"><h2>Progress</h2><button type="button" class="link-btn" data-act="remo-progress" data-id="${m.id}">Update</button></div>
      <ol class="steps">${['', 'looking', 'applied', 'offer'].map((k, i, a) => `<li class="${a.indexOf(m.reStatus || '') >= i ? 'on' : ''}">${esc(REMO_STATUS[k])}</li>`).join('')}<li>New deal started</li></ol>
      <dl class="kv">${kv('Route', REMO_ROUTE[m.reRoute])}${kv('Offer expires', fmtDate(m.reOfferExpires))}${kv('New deal starts', fmtDate(m.reCompletion))}</dl>
      ${broker ? `<p class="small">Broker: ${contactLink(broker)}</p>` : ''}
      ${m.reNotes ? `<p class="pre small">${esc(m.reNotes)}</p>` : ''}
      ${o ? `<button type="button" class="btn btn-primary btn-block" data-act="remo-complete" data-id="${m.id}">✓ New deal has started</button>
        <p class="muted small">Moves ${esc(m.lender || 'the current deal')} to past deals and makes ${esc(o.lender || '')} at ${num(o.rate)}% the current deal${o.feeAdded && num(o.fee) ? `, adding the ${fmtMoney(o.fee)} fee to the balance` : ''}.</p>` : '<p class="muted small">Choose a deal below once you\'ve decided.</p>'}
    </section>
    ${(m.history || []).length ? `<section class="card"><h2>Past deals</h2><ul class="plain">${[...m.history].reverse().map((h) => `<li><span><b>${esc(h.lender)}</b> ${num(h.rate)}%${h.product ? ` · ${esc(h.product)}` : ''}<br><small class="muted">${h.from ? `${fmtDate(h.from)} – ` : 'until '}${fmtDate(h.to)}</small></span></li>`).join('')}</ul></section>` : ''}
  </div>
  <section class="card deals-card">
    <div class="card-head"><h2>Deals <small>${cmp.list.length}</small></h2><button type="button" class="link-btn" data-act="remo-add-deal" data-id="${m.id}">＋ Add a deal</button></div>
    ${cmp.list.length ? '' : '<p class="muted">Add the deals you\'re offered: a product transfer from your lender, and remortgage quotes from a broker. Enter the rate and the product fee, and the app works out the monthly payment and the true cost a year, fees included.</p>'}
    <ul class="deals">${cmp.list.map((x) => dealCard(x)).join('')}${dealCard(cmp.revert, true)}</ul>
    ${feeNote ? `<p class="tip">${feeNote}</p>` : ''}
    <p class="muted small">Cost a year is the interest plus all fees, spread over the deal, so deals of different lengths compare fairly. A fee added to the loan still counts, and you pay interest on it. Product transfers can usually be booked 3 to 6 months before your deal ends; a remortgage to a new lender takes 4 to 8 weeks and may need a valuation and a solicitor.</p>
  </section>
  </div>`;
}
function editRemoDeal(m, o) {
  const isNew = !o;
  openForm({
    title: isNew ? 'Add a deal' : 'Deal',
    fields: [
      { name: 'lender', label: 'Lender', required: true, placeholder: m.lender || '' },
      { name: 'product', label: 'Product', placeholder: 'e.g. 5-year fixed, 75% LTV' },
      { name: 'rate', label: 'Interest rate', type: 'number', suffix: '%', required: true },
      { name: 'fee', label: 'Product fee', type: 'number', prefix: '£', help: 'Arrangement or booking fee' },
      { name: 'feeAdded', label: 'Add the fee to the loan', type: 'check', show: (v) => num(v.fee) > 0 },
      { name: 'other', label: 'Other costs', type: 'number', prefix: '£', help: 'Broker, valuation and legal fees, less any cashback' },
      { name: 'years', label: 'Deal length', type: 'select', options: { 2: '2 years', 3: '3 years', 5: '5 years', 10: '10 years', 1: 'Tracker / 1 year' }, show: (v) => !v.dealEnd },
      { name: 'dealEnd', label: 'Or: deal ends on', type: 'date' },
      { name: 'ercEnd', label: 'Early repayment charges end', type: 'date', help: 'If different from the deal end' },
      { name: 'payment', label: 'Monthly payment quoted', type: 'number', prefix: '£', help: 'Blank: worked out' },
    ],
    values: o || { lender: m.lender || '', years: '5' },
    onSave: (v) => {
      m.reOptions = m.reOptions || [];
      if (isNew) { const id = uid(); m.reOptions.push({ id, ...v }); if (!m.reStatus) m.reStatus = 'looking'; }
      else Object.assign(o, v);
    },
    onDelete: o ? () => { m.reOptions = m.reOptions.filter((x) => x.id !== o.id); if (m.reChosen === o.id) m.reChosen = ''; } : null,
    deleteLabel: 'Delete this deal',
  });
}
function editRemoProgress(m) {
  openForm({
    title: 'Remortgage progress',
    fields: [
      { name: 'reStatus', label: 'Stage', type: 'select', options: REMO_STATUS },
      { name: 'reRoute', label: 'Route', type: 'select', options: { '': '–', ...REMO_ROUTE } },
      { name: 'reBrokerId', label: 'Broker', type: 'select', options: () => ({ '': '–', ...Object.fromEntries(contactsFor(data, ['broker'], m.propertyId).map((k) => [k.id, k.name])) }) },
      { name: 'reOfferExpires', label: 'Mortgage offer expires', type: 'date', show: (v) => v.reStatus === 'offer' || v.reStatus === 'applied' },
      { name: 'reCompletion', label: 'New deal starts', type: 'date', help: 'Completion date, or when the product transfer switches over' },
      { name: 'reNotes', label: 'Notes', type: 'textarea', placeholder: 'Application reference, documents sent, valuation date…' },
    ],
    values: m,
    onSave: (v) => Object.assign(m, v),
  });
}

function policyRow(i, t) {
  const props = i.scope === 'portfolio' ? 'All properties' : (i.propertyIds || []).map((id) => prop(id)?.name).filter(Boolean).join(', ');
  const st = isDateKey(i.renewal) ? (i.autoRenew && i.renewal < t ? 'ok' : (daysBetween(t, i.renewal) < 0 ? 'overdue' : daysBetween(t, i.renewal) <= 45 ? 'due' : 'ok')) : 'ok';
  return `<li><button type="button" class="rowbtn" data-act="edit-insurance" data-id="${i.id}">
    <span><b>${esc(i.provider || POLICY_KINDS[i.kind]?.label || 'Policy')}</b><small>${esc(POLICY_KINDS[i.kind]?.label || '')}${props ? ` · ${esc(props)}` : ''}</small>
    <small>${fmtMoney(i.premium)} a year${i.renewal ? ` · renews ${fmtDate(i.renewal)}` : ''}${i.autoRenew ? ' (auto)' : ''}</small></span>
    ${st !== 'ok' ? chip(st, st === 'overdue' ? 'Renewal passed' : 'Renews soon') : '<span aria-hidden="true">›</span>'}</button></li>`;
}
function coverPills(has) {
  const main = ['buildings', 'contents', 'liability', 'lossOfRent', 'rentGuarantee', 'legal'];
  return `<div class="pills">${main.map((c) => `<span class="pill ${has[c] ? 'yes' : 'no'}">${has[c] ? '✓' : '–'} ${esc(COVERS[c])}</span>`).join('')}</div>`;
}

function cashTable(cf) {
  const row = (l, v, cls = '') => (v ? `<tr class="${cls}"><th>${esc(l)}</th><td>${fmtMoney(v)}</td><td>${fmtMoney(v / 12)}</td></tr>` : '');
  return `<table class="cash"><thead><tr><th></th><th>Year</th><th>Month</th></tr></thead><tbody>
    ${row('Rent', cf.gross)}${row('Empty periods', -cf.voids, 'out')}${row('Letting agent', -cf.agent, 'out')}${row('Repairs allowance', -cf.maintenance, 'out')}
    ${row('Mortgage payments', -cf.mortgage, 'out')}${row('Insurance', -cf.insurance, 'out')}${row('Certificates & licences', -cf.compliance, 'out')}${row('Running costs', -cf.other, 'out')}
    <tr class="total"><th>Cash flow</th><td>${fmtMoney(cf.net)}</td><td>${fmtMoney(cf.net / 12)}</td></tr></tbody></table>`;
}

// ---------- dates ----------
let dateFilter = 'upcoming';
let dateProp = '';
function datesView(t) {
  let ev = buildEvents(data, t);
  if (dateProp) ev = ev.filter((e) => (dateProp === '-' ? !e.propertyId : e.propertyId === dateProp));
  if (dateFilter === 'upcoming') ev = ev.filter((e) => e.date >= t && e.date <= addMonths(t, 12));
  else if (dateFilter === 'later') ev = ev.filter((e) => e.date > addMonths(t, 12));
  else if (dateFilter === 'overdue') ev = ev.filter((e) => e.status === 'overdue');
  const groups = {};
  for (const e of ev) (groups[e.date.slice(0, 7)] ||= []).push(e);
  const body = Object.entries(groups).map(([m, list]) => `<div class="month-block"><h3 class="month">${esc(fmtDate(`${m}-01`, 'month'))}</h3><ul class="list">${list.map((e) => eventRow(e, t)).join('')}</ul></div>`).join('');
  return `<header class="page-head"><h1>Dates & reminders</h1><button type="button" class="icon-btn" data-act="add-date" aria-label="Add reminder">＋</button></header>
  <div class="segmented" role="group" aria-label="Show">
    ${[['upcoming', 'Next 12 months'], ['later', 'Later'], ['overdue', 'Overdue'], ['all', 'Everything']].map(([k, l]) => `<button type="button" data-datefilter="${k}" aria-pressed="${dateFilter === k}">${l}</button>`).join('')}
  </div>
  <label class="field inline"><span>Property</span><select data-dateprop>
    <option value="">All</option><option value="-" ${dateProp === '-' ? 'selected' : ''}>Portfolio & tax</option>
    ${data.properties.map((p) => `<option value="${p.id}" ${dateProp === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select></label>
  <div class="months">${body || '<p class="empty">Nothing here.</p>'}</div>
  <section class="card">
    <h2>Reminders on your phone</h2>
    <p>Add every date to your calendar app, with alerts before each one (${esc(data.settings.leadDays.join(', '))} days before, at 9am; mortgage deals 6 months ahead, insurance 45 days). Download again after you add or change things: your calendar updates the same events.</p>
    <div class="btn-col">
      <button type="button" class="btn btn-primary" data-act="ics">📅 Add to calendar (.ics)</button>
      <button type="button" class="btn" data-act="add-date">＋ Add your own reminder</button>
    </div>
  </section>`;
}

// ---------- insurance ----------
function insuranceView(t) {
  const policies = [...data.insurances].sort((a, b) => (a.renewal || '9').localeCompare(b.renewal || '9'));
  const total = policies.reduce((a, i) => a + num(i.premium), 0);
  const next = policies.find((i) => isDateKey(i.renewal) && i.renewal >= t);
  const cols = ['buildings', 'contents', 'liability', 'lossOfRent', 'rentGuarantee', 'legal'];
  const short = { buildings: 'Build.', contents: 'Cont.', liability: 'Liab.', lossOfRent: 'Loss of rent', rentGuarantee: 'Rent guar.', legal: 'Legal' };
  const reviews = data.properties.map((p) => ({ p, r: insuranceReview(p, data, t) }));
  const gapCount = reviews.reduce((a, x) => a + x.r.gaps.filter((g) => g.level !== 'info').length, 0);
  return `<header class="page-head"><h1>Insurance</h1><button type="button" class="icon-btn" data-act="add-insurance" aria-label="Add policy">＋</button></header>
  <section class="stats4 three">
    ${stat('Policies', policies.length)}
    ${stat('Premiums', fmtMoney(total), 'a year')}
    ${stat('Next renewal', next ? fmtDate(next.renewal, 'short') : '–', next ? esc(next.provider || '') : '')}
  </section>
  <div class="cols">
  ${data.properties.length ? `<section class="card">
    <h2>Who's covered for what</h2>
    <div class="scroll-x"><table class="matrix"><thead><tr><th></th>${cols.map((c) => `<th title="${esc(COVERS[c])}">${esc(short[c])}</th>`).join('')}</tr></thead>
    <tbody>${reviews.map(({ p, r }) => `<tr><th><a href="#/p/${p.id}/insurance">${esc(p.name)}</a></th>${cols.map((c) => `<td class="${r.has[c] ? 'yes' : 'no'}">${r.has[c] ? '✓' : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="muted small">Buildings, landlord contents, property owner's liability, loss of rent after damage, rent guarantee, legal expenses. Expired policies (not set to auto-renew) don't count.</p>
  </section>
  <section>
    <h2>Things to check ${gapCount ? `<small>${gapCount}</small>` : ''}</h2>
    ${reviews.filter((x) => x.r.gaps.length).map(({ p, r }) => `<div class="card tight"><h3><a href="#/p/${p.id}/insurance">${esc(p.name)}</a></h3><ul class="gaps">${r.gaps.map((g) => `<li class="gap-${g.level}">${esc(g.text)}</li>`).join('')}</ul></div>`).join('') || '<p class="empty">No gaps found.</p>'}
  </section>` : ''}
  <section>
    <h2>Policies <small>by renewal date</small></h2>
    ${policies.length ? `<ul class="list cards grid-cards">${policies.map((i) => policyRow(i, t)).join('')}</ul>` : '<p class="empty">No policies yet.</p>'}
    <button type="button" class="btn btn-primary btn-block" data-act="add-insurance">＋ Add a policy</button>
  </section>
  </div>
  <section class="card">
    <h2>Landlord insurance in brief</h2>
    <ul class="ticks small">
      <li><b>Buildings</b>: needed if you own the freehold, and required by mortgage lenders. Insure the <i>rebuild</i> cost, not the market value. Flats are usually covered by the freeholder's block policy.</li>
      <li><b>Property owner's liability</b>: if a tenant or visitor is hurt because of the property. Essential for HMOs with shared areas.</li>
      <li><b>Landlord contents</b>: carpets, curtains, white goods and furniture you supply.</li>
      <li><b>Loss of rent</b>: rent while the property can't be lived in after insured damage (fire, flood).</li>
      <li><b>Rent guarantee & legal expenses</b>: unpaid rent and the cost of possession claims. Usually needs referenced tenants.</li>
      <li><b>Unoccupied</b>: most policies limit cover after 30–60 days empty. Tell your insurer.</li>
      <li><b>HMO</b>: tell the insurer it's an HMO and how many people live there. Standard landlord policies often exclude it.</li>
    </ul>
  </section>`;
}

// ---------- money ----------
function moneyView(t) {
  if (!data.properties.length) return `<header class="page-head"><h1>Cash flow</h1></header><p class="empty">Add a property to see its cash flow.</p>`;
  const { rows, total } = portfolioCashflow(data, t);
  const fc = forecast(data, t, 12);
  const refi = data.mortgages.filter((m) => isDateKey(m.dealEnd) && daysBetween(t, m.dealEnd) <= 365);
  return `<header class="page-head"><h1 class="grow">Cash flow</h1><a class="btn btn-sm" href="#/projection">📈 Projection</a></header>
  <section class="stats4">
    ${stat('Rent', fmtMoney(total.gross), 'a year')}
    ${stat('Cash flow', fmtMoney(total.net), `${fmtMoney(total.monthlyNet)} a month`, total.net < 0 ? 'neg' : '')}
    ${stat('Value', fmtMoney(total.value), `mortgages ${fmtMoney(total.balance)}`)}
    ${stat('Gross yield', fmtPct(total.grossYield), `LTV ${fmtPct(total.ltv, 0)}`)}
  </section>
  <div class="cols">
  <section class="card">
    <h2>Next 12 months <small>money in and out, before tax</small></h2>
    ${fcChart(fc)}
    <details class="fold"><summary>Month by month</summary>
      <table class="cash"><thead><tr><th>Month</th><th>In</th><th>Out</th><th>Net</th></tr></thead><tbody>
      ${fc.map((m) => `<tr><th>${esc(fmtDate(`${m.month}-01`, 'month'))}${m.events.length ? `<small>${m.events.map(esc).join('<br>')}</small>` : ''}</th><td>${fmtMoney(m.income)}</td><td>${fmtMoney(m.out)}</td><td class="${m.net < 0 ? 'neg' : ''}">${fmtMoney(m.net)}</td></tr>`).join('')}
      </tbody></table></details>
    <p class="muted small">Annual premiums, certificate renewals and yearly costs show in the month they fall due; after a deal ends, mortgage payments move to the new deal you've chosen, or else to the lender's revert rate (${data.settings.refinanceRate}% if not recorded; change it in Settings).</p>
  </section>
  <section class="card">
    <h2>By property <small>a month</small></h2>
    <div class="scroll-x"><table class="cash wide"><thead><tr><th></th><th>Rent</th><th>Costs</th><th>Mortgage</th><th>Net</th><th>Yield</th><th>LTV</th></tr></thead><tbody>
    ${rows.map(({ p, cf }) => `<tr><th><a href="#/p/${p.id}/money">${esc(p.name)}</a></th><td>${fmtMoney(cf.gross / 12)}</td><td>${fmtMoney((cf.costs - cf.mortgage + cf.voids) / 12)}</td><td>${fmtMoney(cf.mortgage / 12)}</td><td class="${cf.net < 0 ? 'neg' : ''}">${fmtMoney(cf.monthlyNet)}</td><td>${fmtPct(cf.grossYield)}</td><td>${fmtPct(cf.ltv, 0)}</td></tr>`).join('')}
    ${total.portfolioInsurance ? `<tr><th>Portfolio insurance</th><td></td><td>${fmtMoney(total.portfolioInsurance / 12)}</td><td></td><td class="neg">${fmtMoney(-total.portfolioInsurance / 12)}</td><td></td><td></td></tr>` : ''}
    <tr class="total"><th>Total</th><td>${fmtMoney(total.gross / 12)}</td><td>${fmtMoney((total.costs - total.mortgage + total.voids) / 12)}</td><td>${fmtMoney(total.mortgage / 12)}</td><td>${fmtMoney(total.monthlyNet)}</td><td>${fmtPct(total.grossYield)}</td><td>${fmtPct(total.ltv, 0)}</td></tr>
    </tbody></table></div>
  </section>
  </div>
  <div class="cols">
  <section class="card">
    <h2>Where the rent goes <small>a year</small></h2>
    ${splitBars(total)}
  </section>
  <section class="card">
    <h2>Mortgage deals ending <small>next 12 months</small></h2>
    ${refi.length ? `<ul class="plain">${refi.map((m) => {
      const now = mortgagePayment(m, t), after = nextPayment(m, t, data.settings), o = chosenDeal(m);
      return `<li class="refi"><a class="rowbtn" href="#/remo/${m.id}"><span><b>${esc(prop(m.propertyId)?.name || '')}: ${esc(m.lender || '')}</b><small>Ends ${fmtDate(m.dealEnd)} (${relDays(m.dealEnd, t)}) · now ${fmtMoney(now)}/m at ${num(m.rate)}% → ${fmtMoney(after)}/m at ${o ? `${num(o.rate)}% (${esc(o.lender || '')}, chosen)` : `${revertRate(m, data.settings)}% if nothing is arranged`} (<span class="${after > now ? 'neg' : 'pos'}">${after >= now ? '+' : '−'}${fmtMoney(Math.abs(after - now))}/m</span>)</small><small>${esc(REMO_STATUS[m.reStatus || ''])}${(m.reOptions || []).length ? ` · ${m.reOptions.length} deal${m.reOptions.length === 1 ? '' : 's'} compared` : ''}</small></span><span aria-hidden="true">›</span></a></li>`;
    }).join('')}</ul>
      <p class="muted small">Cash flow once these deals end (chosen new deals, otherwise the revert rate): ${fmtMoney(total.refiNet)} a year (${fmtMoney(total.refiNet / 12)} a month).</p>`
    : '<p class="muted">None in the next year.</p>'}
    <p class="muted small">Buy-to-let lenders usually want the rent to cover the interest 125% (limited company or basic-rate taxpayer) to 145% (higher-rate) at a stressed rate. Each property's cover at ${data.settings.stressRate}% is on its page.</p>
  </section>
  </div>`;
}

function fcChart(fc) {
  const W = 340, H = 170, padL = 40, padB = 20, padT = 8;
  const vals = fc.map((m) => m.net);
  const max = Math.max(1, ...vals.map(Math.abs)) * 1.15;
  const hasNeg = vals.some((v) => v < 0);
  const lo = hasNeg ? -max : 0;
  const y = (v) => padT + (H - padT - padB) * (1 - (v - lo) / (max - lo));
  const bw = (W - padL) / fc.length;
  const ticks = [lo, hasNeg ? 0 : max / 2, max / 1.15].map((v) => `<line class="grid" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 4}" y="${y(v) + 3}" text-anchor="end">${fmtMoney(Math.round(v / 100) * 100)}</text>`).join('');
  const bars = fc.map((m, i) => {
    const x = padL + i * bw + bw * 0.15, w = bw * 0.7;
    const top = Math.min(y(m.net), y(0)), h = Math.max(1, Math.abs(y(m.net) - y(0)));
    return `<g><title>${fmtDate(`${m.month}-01`, 'month')}: in ${fmtMoney(m.income)}, out ${fmtMoney(m.out)}, net ${fmtMoney(m.net)}${m.events.length ? ` (${m.events.join('; ')})` : ''}</title>
      <rect class="${m.net < 0 ? 'bar-neg' : 'bar-pos'}" x="${x}" y="${top}" width="${w}" height="${h}" rx="2"/>
      ${m.events.length ? `<circle class="dot" cx="${x + w / 2}" cy="${padT + 2}" r="2.5"/>` : ''}
      <text class="axis" x="${x + w / 2}" y="${H - 5}" text-anchor="middle">${new Date(`${m.month}-01T12:00`).toLocaleDateString('en-GB', { month: 'narrow' })}</text></g>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Net cash flow for each of the next 12 months">${ticks}${bars}</svg>
  <div class="legend"><span><i class="sw sw-pos"></i>Net in</span><span><i class="sw sw-neg"></i>Net out</span><span><i class="sw sw-dot"></i>Big payment due</span></div>`;
}

function splitBars(t) {
  const parts = [['Mortgage payments', t.mortgage], ['Empty periods', t.voids], ['Letting agent', t.agent], ['Repairs allowance', t.maintenance], ['Insurance', t.insurance], ['Certificates & licences', t.compliance], ['Running costs', t.other], ['Left over', Math.max(0, t.net)]];
  const gross = Math.max(1, t.gross);
  return `<ul class="bars">${parts.filter(([, v]) => v > 0).map(([l, v], i, a) => `<li><span>${esc(l)}</span><span class="bar"><i class="${i === a.length - 1 && l === 'Left over' ? 'left' : ''}" style="width:${Math.min(100, (v / gross) * 100).toFixed(1)}%"></i></span><b>${fmtMoney(v)}</b></li>`).join('')}</ul>
  ${t.net < 0 ? `<p class="neg">Costs are ${fmtMoney(-t.net)} more than the rent each year.</p>` : ''}`;
}

// ---------- projection ----------
let projProp = '';
const PROJ_SLIDERS = [
  ['capital', 'Capital growth', -5, 10, 0.5, '% a year', 'How fast property values change'],
  ['rent', 'Rental growth', -5, 10, 0.5, '% a year', 'Rent, and the costs that follow it (agent, repairs, empty periods)'],
  ['costs', 'Cost inflation', 0, 10, 0.5, '% a year', 'Insurance, certificates and running costs'],
  ['rate', 'Mortgage rate after deals end', 1, 10, 0.25, '%', 'Used once each fixed or chosen deal runs out'],
  ['years', 'Years ahead', 1, 30, 1, ' years', ''],
];
const fmtShort = (v) => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return a >= 1e6 ? `${s}£${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, '')}m` : a >= 1e4 ? `${s}£${Math.round(a / 1e3)}k` : `${s}${fmtMoney(a)}`; };
const sliderVal = (k, v) => (k === 'years' ? `${v} years` : `${v > 0 && k !== 'rate' ? '+' : ''}${v}%`);
function projectionView(t) {
  const head = `<header class="page-head"><h1 class="grow">Projection</h1></header>`;
  if (!data.properties.length) return `${head}<p class="empty">Add a property to see how your portfolio might grow.</p>`;
  const a = projAssumptions(data.settings);
  return `${head}
  <p class="muted">How your ${projProp ? 'property' : 'portfolio'} might develop if values, rents and costs change at the rates you choose. Figures are before tax and not adjusted for inflation. It's a what-if to explore, not a forecast.</p>
  <div class="proj-cols">
    <section class="card proj-controls">
      <div class="card-head"><h2>Assumptions</h2><button type="button" class="link-btn" data-act="proj-reset">Reset</button></div>
      ${data.properties.length > 1 ? `<label class="field"><span>Show</span><select data-projprop><option value="">Whole portfolio</option>${data.properties.map((p) => `<option value="${p.id}" ${projProp === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>` : ''}
      ${PROJ_SLIDERS.map(([k, label, min, max, step, , help]) => `<label class="slider">
        <span class="slider-head"><span>${esc(label)}</span><output id="proj-v-${k}">${esc(sliderVal(k, a[k]))}</output></span>
        <input type="range" data-proj="${k}" min="${min}" max="${max}" step="${step}" value="${a[k]}" aria-label="${esc(label)}">
        ${help ? `<small>${esc(help)}</small>` : ''}</label>`).join('')}
      <p class="muted small">Mortgages keep today's rate until their deal ends. Repayment mortgages pay down; interest-only balances stay the same.</p>
    </section>
    <div id="proj-out" class="proj-top"></div>
    <div id="proj-more" class="proj-bottom"></div>
  </div>`;
}
let projLast = null;
function drawProjection() {
  const out = $('#proj-out');
  if (!out) return;
  const a = projAssumptions(data.settings);
  const t = today();
  const res = projectPortfolio(data, t, a, projProp);
  projLast = res;
  const rows = res.rows, end = rows[rows.length - 1], now = rows[0];
  const yr = (r) => new Date(`${r.date}T12:00`).getFullYear();
  const growth = (x, y) => (y ? `${x >= y ? '+' : '−'}${fmtShort(Math.abs(x - y))}` : '');
  out.innerHTML = `
    <section class="stats4 proj-stats">
      ${stat(`Value in ${yr(end)}`, fmtShort(end.value), `now ${fmtShort(now.value)}`)}
      ${stat('Equity', fmtShort(end.equity), `${growth(end.equity, now.equity)} from now`)}
      ${stat('Mortgages', fmtShort(end.debt), `LTV ${fmtPct(end.ltv, 0)} (now ${fmtPct(now.ltv, 0)})`)}
      ${stat(`Cash flow ${yr(end)}`, fmtShort(end.cash), `${fmtShort(end.cumulative)} over ${a.years} year${a.years === 1 ? '' : 's'}`, end.cash < 0 ? 'neg' : '')}
    </section>
    <section class="card">
      <h2>Value, mortgages and equity</h2>
      <div class="viz" id="proj-lines"></div>
      <div class="legend"><span><i class="sw sw-s1"></i>Value</span><span><i class="sw sw-s2"></i>Mortgages</span><span><i class="sw sw-s3"></i>Equity</span></div>
    </section>`;
  $('#proj-more').innerHTML = `
    <section class="card">
      <h2>Cash flow each year <small>rent less costs and mortgage payments, before tax</small></h2>
      <div class="viz" id="proj-bars"></div>
    </section>
    ${res.notes.length ? `<ul class="gaps">${res.notes.map((n) => `<li class="gap-warn">${esc(n.text)}</li>`).join('')}</ul>` : ''}
    <details class="card fold"><summary>Year by year</summary>
      <div class="scroll-x"><table class="cash wide"><thead><tr><th>Year</th><th>Value</th><th>Mortgages</th><th>Equity</th><th>LTV</th><th>Rent</th><th>Costs</th><th>Mortgage payments</th><th>Cash flow</th><th>Total</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><th>${r.year ? yr(r) : 'Now'}</th><td>${fmtMoney(r.value)}</td><td>${fmtMoney(r.debt)}</td><td>${fmtMoney(r.equity)}</td><td>${fmtPct(r.ltv, 0)}</td><td>${r.year ? fmtMoney(r.rent) : ''}</td><td>${r.year ? fmtMoney(r.costs) : ''}</td><td>${r.year ? fmtMoney(r.payments) : ''}</td><td class="${r.cash < 0 ? 'neg' : ''}">${r.year ? fmtMoney(r.cash) : ''}</td><td>${r.year ? fmtMoney(r.cumulative) : ''}</td></tr>`).join('')}
      </tbody></table></div>
    </details>`;
  drawLines($('#proj-lines'), rows, yr);
  drawBars($('#proj-bars'), rows.slice(1), yr);
}
/** Label every `every`th tick and the last one, skipping a regular label that would crowd the last. */
const showTick = (i, n, every) => i === n - 1 || (i % every === 0 && n - 1 - i >= Math.ceil(every * 0.6));
/** Nice round axis steps for 0..max. */
function niceTicks(lo, hi, n = 4) {
  const span = Math.max(1, hi - lo), raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * mag).find((x) => x >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}
function drawLines(el, rows, yr) {
  if (!el) return;
  const W = Math.max(280, el.clientWidth), H = W < 500 ? 220 : 280;
  const padL = 52, padR = W < 500 ? 70 : 92, padT = 12, padB = 26;
  const series = [['value', 'Value', 's1'], ['debt', 'Mortgages', 's2'], ['equity', 'Equity', 's3']];
  const lo = Math.min(0, ...rows.map((r) => Math.min(r.equity, r.debt)));
  const ticks = niceTicks(lo, Math.max(...rows.map((r) => r.value)));
  const yMin = ticks[0], yMax = ticks[ticks.length - 1];
  const x = (i) => padL + ((W - padL - padR) * i) / Math.max(1, rows.length - 1);
  const y = (v) => padT + (H - padT - padB) * (1 - (v - yMin) / (yMax - yMin || 1));
  const every = Math.ceil(rows.length / (W < 500 ? 5 : 9));
  const grid = ticks.map((v) => `<line class="grid${v === 0 ? ' zero' : ''}" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmtShort(v)}</text>`).join('');
  const xl = rows.map((r, i) => (showTick(i, rows.length, every) ? `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${r.year ? yr(r) : 'Now'}</text>` : '')).join('');
  const lines = series.map(([k, , cls]) => `<path class="ln ln-${cls}" d="${rows.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(r[k]).toFixed(1)}`).join('')}"/>`).join('');
  // Direct labels at the line ends, nudged apart so they never overlap.
  const last = rows[rows.length - 1];
  const labs = series.map(([k, name, cls]) => ({ name, cls, v: last[k], y: y(last[k]) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 26) labs[i].y = labs[i - 1].y + 26;
  const over = labs[labs.length - 1].y - (H - padB);
  if (over > 0) labs.forEach((l) => { l.y -= over; });
  const ends = labs.map((l) => `<g class="endlab"><line class="ln-${l.cls} key" x1="${W - padR + 6}" x2="${W - padR + 14}" y1="${l.y - 4}" y2="${l.y - 4}"/><text x="${W - padR + 18}" y="${l.y}">${esc(l.name)}</text><text class="val" x="${W - padR + 18}" y="${l.y + 12}">${fmtShort(l.v)}</text></g>`).join('');
  el.innerHTML = `<svg class="chart proj" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Projected value, mortgages and equity by year">
    ${grid}${xl}${lines}${ends}
    <line class="cross" y1="${padT}" y2="${H - padB}" x1="-10" x2="-10"/>
    ${series.map(([, , cls]) => `<circle class="hov hov-${cls}" r="5" cx="-10" cy="-10"/>`).join('')}
    <rect class="hit" x="${padL}" y="${padT}" width="${W - padL - padR}" height="${H - padT - padB}"/></svg>
    <div class="viz-tip" hidden></div>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.viz-tip');
  const show = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(rows.length - 1, Math.round(((px - padL) / (W - padL - padR)) * (rows.length - 1))));
    const r = rows[i];
    svg.querySelector('.cross').setAttribute('x1', x(i)); svg.querySelector('.cross').setAttribute('x2', x(i));
    series.forEach(([k, , cls]) => { const c = svg.querySelector(`.hov-${cls}`); c.setAttribute('cx', x(i)); c.setAttribute('cy', y(r[k])); });
    tip.innerHTML = `<b>${r.year ? yr(r) : 'Now'}</b>${series.map(([k, name, cls]) => `<span><i class="sw sw-${cls}"></i>${esc(name)} <b>${fmtMoney(r[k])}</b></span>`).join('')}<span class="muted">LTV ${fmtPct(r.ltv, 0)}</span>`;
    svg.classList.add('hovering');
    tip.hidden = false;
    const left = (x(i) / W) * box.width;
    tip.style.left = `${Math.min(Math.max(0, left - tip.offsetWidth / 2), box.width - tip.offsetWidth)}px`;
  };
  const hide = () => { tip.hidden = true; svg.classList.remove('hovering'); };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', hide);
}
function drawBars(el, rows, yr) {
  if (!el) return;
  const W = Math.max(280, el.clientWidth), H = W < 500 ? 170 : 200;
  const padL = 52, padR = 8, padT = 10, padB = 24;
  const vals = rows.map((r) => r.cash);
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), 3);
  const yMin = ticks[0], yMax = ticks[ticks.length - 1];
  const y = (v) => padT + (H - padT - padB) * (1 - (v - yMin) / (yMax - yMin || 1));
  const slot = (W - padL - padR) / rows.length, gap = 2, bw = Math.max(2, Math.min(36, slot - gap));
  const every = Math.ceil(rows.length / (W < 500 ? 5 : 10));
  const grid = ticks.map((v) => `<line class="grid${v === 0 ? ' zero' : ''}" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmtShort(v)}</text>`).join('');
  // Bars rounded (4px) at the data end and square on the baseline.
  const bar = (x0, v) => {
    const y0 = y(0), y1 = y(v), h = Math.abs(y1 - y0), rr = Math.min(4, h, bw / 2);
    if (h < 0.5) return '';
    return v >= 0
      ? `M${x0},${y0}V${y1 + rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + bw - rr}Q${x0 + bw},${y1} ${x0 + bw},${y1 + rr}V${y0}Z`
      : `M${x0},${y0}V${y1 - rr}Q${x0},${y1} ${x0 + rr},${y1}H${x0 + bw - rr}Q${x0 + bw},${y1} ${x0 + bw},${y1 - rr}V${y0}Z`;
  };
  const marks = rows.map((r, i) => {
    const cx = padL + slot * i + slot / 2, x0 = cx - bw / 2;
    return `<g class="bar-g" data-i="${i}"><rect class="hit" x="${padL + slot * i}" y="${padT}" width="${slot}" height="${H - padT - padB}"/>
      <path class="${r.cash < 0 ? 'bar-neg' : 'bar-pos'}" d="${bar(x0, r.cash)}"/>
      ${showTick(i, rows.length, every) ? `<text class="axis" x="${cx}" y="${H - 6}" text-anchor="middle">${yr(r)}</text>` : ''}</g>`;
  }).join('');
  el.innerHTML = `<svg class="chart proj" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Projected cash flow each year">${grid}${marks}</svg><div class="viz-tip" hidden></div>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.viz-tip');
  const show = (ev) => {
    const g = ev.target.closest('.bar-g');
    if (!g) return;
    const i = +g.dataset.i, r = rows[i];
    svg.querySelectorAll('.bar-g').forEach((b) => b.classList.toggle('dim', b !== g));
    tip.innerHTML = `<b>${yr(r)}</b><span>Rent <b>${fmtMoney(r.rent)}</b></span><span>Costs <b>${fmtMoney(r.costs)}</b></span><span>Mortgage <b>${fmtMoney(r.payments)}</b></span><span>Cash flow <b>${fmtMoney(r.cash)}</b></span>`;
    tip.hidden = false;
    const box = svg.getBoundingClientRect(), left = ((padL + slot * i + slot / 2) / W) * box.width;
    tip.style.left = `${Math.min(Math.max(0, left - tip.offsetWidth / 2), box.width - tip.offsetWidth)}px`;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; svg.querySelectorAll('.bar-g').forEach((b) => b.classList.remove('dim')); });
}

// ---------- regulations ----------
function rulesView(t) {
  const ll = landlordRequirements(data, t);
  const per = data.properties.map((p) => {
    const reqs = propertyRequirements(p, data, t);
    return `<details class="card fold"><summary><b>${esc(p.name)}</b> <small>${complianceScore(reqs)}% · ${esc(NATIONS[p.nation] || '')}${hmoStatus(p).isHMO ? ' · HMO' : ''}</small></summary>
      <ul class="list">${reqs.map((r) => reqRow(r, {})).join('')}</ul></details>`;
  }).join('');
  return `<header class="page-head"><a class="icon-btn" href="#/home" aria-label="Back">‹</a><h1 class="grow">Regulations & checks</h1></header>
  <p class="muted">What the law asks of you, worked out from each property's nation, how it's let, who lives there and what you've recorded. Rules checked ${RULES_CHECKED}. This is a checklist to keep you on track, not legal advice: councils add their own licensing schemes and conditions, so check with yours.</p>
  <div class="cols">
  <section><h2>You as a landlord</h2>${ll.length ? `<ul class="list">${ll.map((r) => reqRow(r, {})).join('')}</ul>` : '<p class="empty">Add a property first.</p>'}</section>
  <section class="card hmo-card">
    <h2>Is it an HMO?</h2>
    <ul class="ticks small">
      <li><b>England</b>: 3 or more people from 2 or more households sharing a kitchen or bathroom. <b>5 or more</b> people needs a mandatory HMO licence. Councils can also license smaller HMOs (additional licensing) or all lets in an area (selective licensing).</li>
      <li><b>Wales</b>: same HMO definition. Mandatory licence for 3+ storeys and 5+ people; many councils license all HMOs. Plus Rent Smart Wales for every landlord.</li>
      <li><b>Scotland</b>: any property with 3 or more unrelated adults sharing needs an HMO licence (usually 3 years).</li>
      <li><b>Northern Ireland</b>: 3 or more people from 2 or more households needs an HMO licence (usually 5 years).</li>
      <li>A household is a family: a couple, parents and children, or relatives living together. Students in their main term-time home count.</li>
    </ul>
  </section>
  </div>
  <section><h2>Each property</h2><div class="grid-folds">${per}</div></section>`;
}

// ---------- settings ----------
function settingsView() {
  const s = data.settings;
  const notifState = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  return `<header class="page-head"><a class="icon-btn" href="#/home" aria-label="Back">‹</a><h1 class="grow">Settings</h1></header>
  <div class="cols">
  <form class="card" id="settings-form">
    <h2>You</h2>
    <div class="two">
      <label class="field"><span>Your name</span><input name="p0" value="${esc(s.people[0]?.name)}"></label>
      <label class="field"><span>Partner <small>(optional)</small></span><input name="p1" value="${esc(s.people[1]?.name)}"></label>
      <label class="field"><span>Your self-employed income <small>£ a year, for MTD</small></span><input name="i0" type="number" inputmode="decimal" value="${esc(s.people[0]?.otherIncome || '')}"></label>
      <label class="field"><span>Partner's <small>£ a year</small></span><input name="i1" type="number" inputmode="decimal" value="${esc(s.people[1]?.otherIncome || '')}"></label>
    </div>
    <label class="field"><span>Usual nation for new properties</span><select name="defaultNation">${Object.entries(NATIONS).map(([k, l]) => `<option value="${k}" ${s.defaultNation === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <h2>Reminders</h2>
    <label class="field"><span>Show as "due soon" this many days before</span><input name="warnDays" type="number" inputmode="numeric" value="${esc(s.warnDays)}"></label>
    <label class="field"><span>Calendar alerts, days before <small>e.g. 90, 30, 7</small></span><input name="leadDays" value="${esc(s.leadDays.join(', '))}"></label>
    <h2>Cash flow assumptions</h2>
    <div class="two">
      <label class="field"><span>Empty periods <small>% of rent</small></span><input name="voidPct" type="number" step="any" value="${esc(s.voidPct)}"></label>
      <label class="field"><span>Repairs <small>% of rent</small></span><input name="maintPct" type="number" step="any" value="${esc(s.maintPct)}"></label>
      <label class="field"><span>Rate after a deal ends <small>%</small></span><input name="refinanceRate" type="number" step="any" value="${esc(s.refinanceRate)}"></label>
      <label class="field"><span>Lender stress rate <small>%</small></span><input name="stressRate" type="number" step="any" value="${esc(s.stressRate)}"></label>
    </div>
    <button type="submit" class="btn btn-primary btn-block">Save settings</button>
  </form>
  <div class="col">

  <section class="card">
    <h2>Notifications</h2>
    <p class="muted">When the app opens, it can show a notification for anything overdue or reaching an alert date. Phones only allow this while the app is open, so for reliable reminders also use the calendar export.</p>
    ${notifState === 'unsupported' ? '<p class="muted">This browser doesn\'t support notifications.</p>'
    : `<label class="check"><input type="checkbox" data-act="notify" ${s.notify && notifState === 'granted' ? 'checked' : ''}><span>Notify me when I open the app${notifState === 'denied' ? ' <small>(blocked in browser settings)</small>' : ''}</span></label>`}
    <button type="button" class="btn btn-block" data-act="ics">📅 Add all dates to my calendar (.ics)</button>
  </section>

  ${mailCard()}

  ${shareCard()}

  <section class="card">
    <h2>Your data</h2>
    <p class="muted">${share.pid ? 'Shared with your partner\'s devices, with a copy on this device.' : 'Everything is stored on this device only.'}${s.lastBackup ? ` Last backup ${fmtDate(s.lastBackup)}.` : ''} Back up now and then, and to move to another device, restore the file there.</p>
    <div class="btn-col">
      <button type="button" class="btn btn-primary" data-act="backup">Download backup (JSON)</button>
      <label class="btn">Restore from a backup<input type="file" accept="application/json,.json" data-act="restore" hidden></label>
      <button type="button" class="btn" data-act="csv">Export everything as a spreadsheet (CSV)</button>
      ${data.properties.length ? '' : '<button type="button" class="btn" data-act="example">Load example properties</button>'}
      <button type="button" class="btn btn-danger" data-act="erase">Erase everything</button>
    </div>
  </section>
  </div>
  </div>
  <p class="muted small center">Landlord Hub · rules checked ${RULES_CHECKED} · not legal, tax or financial advice.</p>`;
}

// ---------- maintenance ----------
const NEXT_STATUS = { reported: ['booked', '📅 Book a visit'], booked: ['progress', '▶ Work started'], progress: ['done', '✓ Job done'] };
const telHref = (ph) => `tel:${esc(String(ph).replace(/[^+\d]/g, ''))}`;
function jobRow(j, t, { showProp = true } = {}) {
  const c = data.contacts.find((x) => x.id === j.contactId);
  const p = prop(j.propertyId);
  const when = j.status === 'done' ? (j.doneDate ? `done ${fmtDate(j.doneDate)}` : 'done')
    : j.booked ? `booked ${fmtDate(j.booked)} (${relDays(j.booked, t)})` : j.reported ? `reported ${relDays(j.reported, t)}` : '';
  const next = NEXT_STATUS[j.status || 'reported'];
  return `<li class="job job-${esc(j.status || 'reported')}">
    <button type="button" class="rowbtn" data-act="edit-job" data-id="${esc(j.id)}">
      <span><b>${j.priority === 'urgent' && isOpenJob(j) ? '<span class="st st-overdue">Urgent</span> ' : ''}${esc(j.title || 'Job')}</b>
      <small>${[showProp && p ? p.name : '', c ? c.name : j.by, when, num(j.cost) ? fmtMoney(j.cost) : num(j.quote) ? `quote ${fmtMoney(j.quote)}` : ''].filter(Boolean).map(esc).join(' · ')}</small></span>
      <span class="st st-job-${esc(j.status || 'reported')}">${esc(JOB_STATUS[j.status || 'reported'])}</span>
    </button>
    ${isOpenJob(j) ? `<div class="row-btns job-btns">${c?.phone ? `<a class="btn btn-sm" href="${telHref(c.phone)}">📞 ${esc(c.name.split(' ')[0])}</a>` : ''}${c ? waBtn(c, 'Message', jobMessage(j, c)) : ''}${next ? `<button type="button" class="btn btn-sm" data-act="job-next" data-id="${esc(j.id)}">${next[1]}</button>` : ''}</div>` : ''}
  </li>`;
}
// ---------- to do ----------
let todoProp = '';
function todoRow(x, t, { showProp = true } = {}) {
  const p = x.propertyId ? prop(x.propertyId) : null;
  const overdue = !x.done && isDateKey(x.due) && x.due < t;
  const soon = !x.done && isDateKey(x.due) && !overdue && daysBetween(t, x.due) <= 2;
  const sub = [showProp && p ? p.name : '', x.done ? `Done ${fmtDate(x.done)}` : isDateKey(x.due) ? `${fmtDate(x.due)} (${relDays(x.due, t)})` : '', x.notes || ''].filter(Boolean);
  return `<li class="todo${x.done ? ' is-done' : ''}">
    <label class="todo-tick"><input type="checkbox" data-todo="${esc(x.id)}" ${x.done ? 'checked' : ''} aria-label="${x.done ? 'Not done' : 'Done'}: ${esc(x.title)}"></label>
    <button type="button" class="rowbtn" data-act="edit-todo" data-id="${esc(x.id)}">
      <span><b>${x.priority === 'high' && !x.done ? '<span class="st st-overdue">Urgent</span> ' : ''}${esc(x.title)}</b>${sub.length ? `<small>${sub.map(esc).join(' · ')}</small>` : ''}</span>
      <span>${overdue ? chip('overdue', 'Overdue') : soon ? chip('due', relDays(x.due, t)) : ''}</span>
    </button>
  </li>`;
}
const quickAdd = (pid = '') => `<form class="todo-quick" data-todoquick data-pid="${esc(pid)}" autocomplete="off">
    <input name="title" placeholder="Add something to do…" aria-label="Something to do" maxlength="200">
    <button type="submit" class="btn btn-primary">Add</button>
  </form>`;
function todoView(t) {
  let list = data.todos;
  if (todoProp) list = list.filter((x) => (todoProp === '-' ? !x.propertyId : x.propertyId === todoProp));
  const sorted = sortTodos(list);
  const open = sorted.filter((x) => !x.done), done = sorted.filter((x) => x.done);
  const week = addDays(t, 7);
  const groups = [
    ['Overdue', open.filter((x) => isDateKey(x.due) && x.due < t)],
    ['This week', open.filter((x) => isDateKey(x.due) && x.due >= t && x.due <= week)],
    ['Later', open.filter((x) => isDateKey(x.due) && x.due > week)],
    ['No date', open.filter((x) => !isDateKey(x.due))],
  ].filter(([, l]) => l.length);
  return `<header class="page-head"><h1 class="grow">To do</h1><button type="button" class="icon-btn" data-act="add-todo" aria-label="Add a to-do">＋</button></header>
  <p class="muted">Anything else you need to do. Give it a date to see it in Dates, your calendar and your reminders.</p>
  <section class="card">${quickAdd(todoProp && todoProp !== '-' ? todoProp : '')}</section>
  ${data.properties.length ? `<label class="field inline"><span>Property</span><select data-todoprop>
    <option value="">All</option><option value="-" ${todoProp === '-' ? 'selected' : ''}>Not linked to a property</option>${data.properties.map((p) => `<option value="${p.id}" ${todoProp === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select></label>` : ''}
  <div class="cols">
  <div class="col">
  ${groups.length ? groups.map(([h, l]) => `<section class="card"><h2>${h} <small>${l.length}</small></h2><ul class="plain todos">${l.map((x) => todoRow(x, t)).join('')}</ul></section>`).join('')
    : '<p class="empty">Nothing to do. 🎉</p>'}
  </div>
  <div class="col">
  <section class="card">
    <div class="card-head"><h2>Done <small>${done.length}</small></h2>${done.length ? '<button type="button" class="link-btn" data-act="todo-clear">Clear done</button>' : ''}</div>
    ${done.length ? `<ul class="plain todos">${done.slice(0, 30).map((x) => todoRow(x, t)).join('')}</ul>${done.length > 30 ? `<p class="muted small">…and ${done.length - 30} older.</p>` : ''}` : '<p class="muted small">Ticked-off items appear here.</p>'}
  </section>
  </div>
  </div>`;
}
function homeTodos(t) {
  const open = sortTodos(data.todos.filter((x) => !x.done));
  return `<section>
    <h2>To do ${open.length ? `<small>${open.length} open</small>` : ''}</h2>
    <div class="card tight">${open.length ? `<ul class="plain todos">${open.slice(0, 5).map((x) => todoRow(x, t)).join('')}</ul>` : ''}${quickAdd()}</div>
    ${open.length > 5 || data.todos.length ? `<a class="btn btn-block" href="#/todo">${open.length > 5 ? `All ${open.length} to-dos` : 'All to-dos'}</a>` : ''}
  </section>`;
}
function propTodos(p, t) {
  const list = sortTodos(data.todos.filter((x) => x.propertyId === p.id && !x.done));
  return `<section id="sec-todo" class="card">
    <div class="card-head"><h2>To do ${list.length ? `<small>${list.length}</small>` : ''}</h2><button type="button" class="link-btn" data-act="add-todo" data-pid="${p.id}">＋ Add</button></div>
    ${list.length ? `<ul class="plain todos">${list.map((x) => todoRow(x, t, { showProp: false })).join('')}</ul>` : '<p class="muted small">Nothing to do for this property.</p>'}
  </section>`;
}
function editTodo(x, pid) {
  const isNew = !x;
  openForm({
    title: isNew ? 'Add a to-do' : 'To-do',
    fields: [
      { name: 'title', label: 'What needs doing', required: true },
      { name: 'due', label: 'By when', type: 'date', help: 'Optional' },
      { name: 'remind', label: 'Remind me', type: 'select', options: TODO_REMIND, show: (v) => !!v.due, help: 'In the app, in emails (if you have them on) and in the calendar export.' },
      { name: 'propertyId', label: 'Property', type: 'select', options: () => ({ '': 'Not one property', ...Object.fromEntries(data.properties.map((p) => [p.id, p.name])) }) },
      { name: 'priority', label: 'Priority', type: 'select', options: { '': 'Normal', high: 'Urgent' } },
      { name: 'isDone', label: 'Done', type: 'check', show: () => !isNew },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: x ? { ...x, isDone: !!x.done } : { propertyId: pid || '', remind: '1' },
    onSave: (v) => {
      const { isDone, ...rest } = v;
      const done = isDone ? (x?.done || today()) : '';
      if (isNew) data.todos.push({ id: uid(), added: today(), ...rest }); else Object.assign(x, rest, { done });
    },
    onDelete: x ? () => { data.todos = data.todos.filter((y) => y.id !== x.id); } : null,
    deleteLabel: 'Delete to-do',
  });
}

function homeJobs() {
  const open = sortJobs(data.jobs.filter(isOpenJob));
  if (!open.length && !data.jobs.length) return '';
  return `<section>
    <h2>Maintenance <small>${open.length} open</small></h2>
    ${open.length ? `<ul class="plain card tight">${open.slice(0, 5).map((j) => jobRow(j, today())).join('')}</ul>` : '<p class="empty">No open jobs.</p>'}
    <a class="btn btn-block" href="#/jobs">All maintenance</a>
  </section>`;
}
let jobFilter = 'open';
let jobProp = '';
function jobsView(t) {
  let jobs = data.jobs;
  if (jobProp) jobs = jobs.filter((j) => j.propertyId === jobProp);
  const open = jobs.filter(isOpenJob);
  const done = sortJobs(jobs.filter((j) => !isOpenJob(j)));
  const spent = jobSpend(jobs, t);
  const col = (st) => {
    const list = sortJobs(open.filter((j) => (j.status || 'reported') === st));
    return `<section class="card jobcol"><h2>${esc(JOB_STATUS[st])} <small>${list.length}</small></h2>${list.length ? `<ul class="plain">${list.map((j) => jobRow(j, t)).join('')}</ul>` : '<p class="muted small">Nothing here.</p>'}</section>`;
  };
  return `<header class="page-head"><h1>Maintenance</h1><button type="button" class="icon-btn" data-act="add-job" aria-label="Report a job">＋</button></header>
  <section class="stats4 three">
    ${stat('Open', open.length, `${open.filter((j) => j.priority === 'urgent').length} urgent`, open.some((j) => j.priority === 'urgent') ? 'neg' : '')}
    ${stat('Booked', open.filter((j) => j.status === 'booked').length, 'visits arranged')}
    ${stat('Spent', fmtMoney(spent), 'last 12 months')}
  </section>
  <div class="segmented" role="group" aria-label="Show">
    ${[['open', 'Open'], ['done', 'Done'], ['all', 'All']].map(([k, l]) => `<button type="button" data-jobfilter="${k}" aria-pressed="${jobFilter === k}">${l}</button>`).join('')}
  </div>
  <label class="field inline"><span>Property</span><select data-jobprop>
    <option value="">All</option>${data.properties.map((p) => `<option value="${p.id}" ${jobProp === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
  </select></label>
  ${jobFilter !== 'done' ? `<div class="jobcols">${['reported', 'booked', 'progress'].map(col).join('')}</div>` : ''}
  ${jobFilter !== 'open' ? `<section class="card"><h2>Done <small>${done.length}</small></h2>${done.length ? `<ul class="plain">${done.map((j) => jobRow(j, t)).join('')}</ul>` : '<p class="muted small">No finished jobs yet.</p>'}</section>` : ''}
  <button type="button" class="btn btn-primary btn-block" data-act="add-job">＋ Report a job</button>`;
}

function editJob(j, pid, preset = null) {
  const isNew = !j;
  if (!data.properties.length) { toast('Add a property first.'); return; }
  const contactOpts = () => ({ '': '— Not chosen yet / not in contacts —', ...Object.fromEntries([...data.contacts].sort((a, b) => String(a.name).localeCompare(String(b.name))).map((c) => [c.id, `${c.name}${(c.trades || []).length ? ` (${(c.trades || []).map((x) => TRADES[x]?.split(' (')[0]).join(', ')})` : ''}`])) });
  openForm({
    title: isNew ? 'Report a maintenance job' : 'Maintenance job',
    fields: [
      { name: 'propertyId', label: 'Property', type: 'select', options: () => Object.fromEntries(data.properties.map((x) => [x.id, x.name])) },
      { name: 'title', label: 'What needs doing', required: true, list: ['Boiler not working', 'Leak', 'Damp / mould', 'Blocked drain', 'Broken window', 'Lock change', 'Roof repair', 'Pest problem', 'Appliance repair', 'Decorating', 'Garden tidy'] },
      { name: 'details', label: 'Details', type: 'textarea', help: 'Where, what the tenant said, access arrangements' },
      { name: 'priority', label: 'Priority', type: 'select', options: JOB_PRIORITY },
      { name: 'status', label: 'Status', type: 'select', options: JOB_STATUS },
      { name: 'contactId', label: 'Who\'s doing it', type: 'select', options: contactOpts, help: 'From your contacts' },
      { name: 'by', label: 'Or name', placeholder: 'If they\'re not in your contacts', show: (v) => !v.contactId },
      { name: 'reported', label: 'Reported', type: 'date' },
      { name: 'booked', label: 'Visit booked for', type: 'date', show: (v) => v.status !== 'reported' },
      { name: 'doneDate', label: 'Finished', type: 'date', show: (v) => v.status === 'done' },
      { name: 'quote', label: 'Quote', type: 'number', prefix: '£' },
      { name: 'cost', label: 'Final cost', type: 'number', prefix: '£', show: (v) => v.status === 'done' || v.status === 'progress' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: { ...(j || { propertyId: pid || jobProp || data.properties[0].id, priority: 'normal', status: 'reported', reported: today() }), ...(preset || {}) },
    onChange: (name, form) => {
      if (name === 'status' && form.elements.status.value === 'done' && form.elements.doneDate && !form.elements.doneDate.value) form.elements.doneDate.value = today();
    },
    onSave: (v) => {
      if (v.status === 'done' && !v.doneDate) v.doneDate = today();
      if (isNew) data.jobs.push({ id: uid(), ...v }); else Object.assign(j, v);
    },
    onDelete: j ? () => { data.jobs = data.jobs.filter((x) => x.id !== j.id); } : null,
    deleteLabel: 'Delete job',
  });
}

// ---------- contacts ----------
let contactQuery = '';
let contactTrade = '';
function contactsView() {
  const q = contactQuery.trim().toLowerCase();
  const list = [...data.contacts]
    .filter((c) => !contactTrade || (c.trades || []).includes(contactTrade))
    .filter((c) => !q || [c.name, c.company, c.phone, c.email, c.notes, c.accreditation, ...(c.trades || []).map((x) => TRADES[x])].join(' ').toLowerCase().includes(q))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const used = Object.keys(TRADES).filter((k) => data.contacts.some((c) => (c.trades || []).includes(k)));
  const card = (c) => {
    const props = (c.propertyIds || []).map((id) => prop(id)?.name).filter(Boolean);
    const jobs = data.jobs.filter((j) => j.contactId === c.id);
    const open = jobs.filter(isOpenJob).length;
    return `<li><div class="ccard">
      <button type="button" class="rowbtn" data-act="edit-contact" data-id="${esc(c.id)}"><span><b>${esc(c.name)}</b>${c.company ? `<small>${esc(c.company)}</small>` : ''}</span><span aria-hidden="true">✎</span></button>
      <div class="tags">${(c.trades || []).map((x) => tag(TRADES[x] || x, 'hmo')).join('')}</div>
      ${c.accreditation ? `<small class="muted">${esc(c.accreditation)}</small>` : ''}
      <small class="muted">${props.length ? esc(props.join(', ')) : 'All properties'}${jobs.length ? ` · ${jobs.length} job${jobs.length === 1 ? '' : 's'}${open ? ` (${open} open)` : ''}` : ''}</small>
      <div class="row-btns">${c.phone ? `<a class="btn btn-sm" href="${telHref(c.phone)}">📞 ${esc(c.phone)}</a>` : ''}${waBtn(c)}${c.email ? `<a class="btn btn-sm" href="mailto:${esc(c.email)}">✉️ Email</a>` : ''}${c.website ? `<a class="btn btn-sm" href="${esc(/^https?:/.test(c.website) ? c.website : `https://${c.website}`)}" target="_blank" rel="noopener">Website ↗</a>` : ''}</div>
    </div></li>`;
  };
  return `<header class="page-head"><h1>Contacts</h1><button type="button" class="icon-btn" data-act="add-contact" aria-label="Add contact">＋</button></header>
  <div class="filters">
    <input type="search" data-contactq placeholder="Search name, trade, phone…" value="${esc(contactQuery)}" aria-label="Search contacts">
    <select data-contacttrade aria-label="Trade"><option value="">All trades</option>${used.map((k) => `<option value="${k}" ${contactTrade === k ? 'selected' : ''}>${esc(TRADES[k])}</option>`).join('')}</select>
  </div>
  ${list.length ? `<ul class="list grid-cards">${list.map(card).join('')}</ul>` : `<p class="empty">${data.contacts.length ? 'No contacts match.' : 'No contacts yet. Add your gas engineer, electrician, letting agent and anyone else you use.'}</p>`}
  <button type="button" class="btn btn-primary btn-block" data-act="add-contact">＋ Add a contact</button>`;
}
function editContact(c, pid) {
  const isNew = !c;
  openForm({
    title: isNew ? 'Add a contact' : 'Contact',
    fields: [
      { name: 'name', label: 'Name', required: true },
      { name: 'company', label: 'Company' },
      { name: 'trades', label: 'What they do', type: 'checks', options: TRADES },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'whatsapp', label: 'WhatsApp number', type: 'tel', help: 'Only if different: a mobile number is used automatically', show: (v) => !v.noWa },
      { name: 'noWa', label: 'Not on WhatsApp', type: 'check' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'website', label: 'Website' },
      { name: 'accreditation', label: 'Registration / accreditation', placeholder: 'e.g. Gas Safe 123456, NICEIC' },
      { name: 'propertyIds', label: 'Works on', type: 'checks', options: () => Object.fromEntries(data.properties.map((x) => [x.id, x.name])), help: 'Leave all unticked for every property' },
      { name: 'notes', label: 'Notes', type: 'textarea', help: 'Rates, availability, how good they are' },
    ],
    values: c || { trades: [], propertyIds: pid ? [pid] : [] },
    onSave: (v) => { if (isNew) data.contacts.push({ id: uid(), ...v }); else Object.assign(c, v); },
    onDelete: c ? () => removeContact(data, c.id) : null,
    deleteLabel: 'Delete contact',
    deleteConfirm: 'Delete this contact? Certificates and jobs they did keep their name.',
  });
}

// ---------- tenants ----------
function tenantList(p, t) {
  const now = tenantsOf(data, p.id, t);
  const past = data.tenants.filter((x) => x.propertyId === p.id && !isCurrentTenant(x, t));
  if (!now.length && !past.length) return '';
  const row = (x) => `<li class="member"><button type="button" class="rowbtn" data-act="edit-tenant" data-id="${esc(x.id)}"><span><b>${x.room ? `${esc(x.room)} · ` : ''}${esc(x.name)}</b>
    <small>${[x.moveIn ? `in ${fmtDate(x.moveIn)}` : '', x.moveOut ? `out ${fmtDate(x.moveOut)}` : '', num(x.rent) ? `${fmtMoney(x.rent)}/m` : ''].filter(Boolean).map(esc).join(' · ')}</small></span></button>
    <span class="row-btns tight-btns">${x.phone ? `<a class="btn btn-sm" href="${telHref(x.phone)}" aria-label="Call ${esc(x.name)}">📞</a>` : ''}${waBtn(x, '')}</span></li>`;
  return `<ul class="plain">${now.map(row).join('')}</ul>
    ${past.length ? `<details class="fold"><summary>Past tenants <small>${past.length}</small></summary><ul class="plain">${past.map(row).join('')}</ul></details>` : ''}`;
}
let tenantQuery = '';
let showPastTenants = false;
function tenantsView(t) {
  const q = tenantQuery.trim().toLowerCase();
  const match = (x) => !q || [x.name, x.room, x.phone, x.email, x.notes, prop(x.propertyId)?.name].join(' ').toLowerCase().includes(q);
  const groups = data.properties.map((p) => {
    const list = data.tenants.filter((x) => x.propertyId === p.id && (showPastTenants || isCurrentTenant(x, t)) && match(x))
      .sort(byRoom);
    if (!list.length) return '';
    return `<section class="card tight"><h3><a href="#/p/${p.id}/tenancy">${esc(p.name)}</a> <small>${list.length}</small></h3><ul class="plain">${list.map((x) => {
      const cur = isCurrentTenant(x, t);
      return `<li class="tenant"><button type="button" class="rowbtn" data-act="edit-tenant" data-id="${esc(x.id)}"><span><b>${x.room ? `${esc(x.room)} · ` : ''}${esc(x.name)}${cur ? '' : ' <small>(past)</small>'}</b>
        <small>${[x.moveIn ? `moved in ${fmtDate(x.moveIn)}` : '', x.moveOut ? `${x.moveOut < t ? 'moved out' : 'moving out'} ${fmtDate(x.moveOut)}` : '', x.emergencyName ? `emergency: ${x.emergencyName}` : ''].filter(Boolean).map(esc).join(' · ')}</small></span><span aria-hidden="true">✎</span></button>
        <div class="row-btns">${x.phone ? `<a class="btn btn-sm" href="${telHref(x.phone)}">📞 ${esc(x.phone)}</a>` : ''}${waBtn(x)}${x.email ? `<a class="btn btn-sm" href="mailto:${esc(x.email)}">✉️ Email</a>` : ''}${x.emergencyPhone ? `<a class="btn btn-sm" href="${telHref(x.emergencyPhone)}">🆘 Emergency contact</a>` : ''}</div></li>`;
    }).join('')}</ul></section>`;
  }).join('');
  return `<header class="page-head"><h1>Tenants</h1><button type="button" class="icon-btn" data-act="add-tenant" aria-label="Add tenant">＋</button></header>
  <div class="filters"><input type="search" data-tenantq placeholder="Search name, room, phone…" value="${esc(tenantQuery)}" aria-label="Search tenants">
  <label class="check"><input type="checkbox" data-pasttenants ${showPastTenants ? 'checked' : ''}><span>Include past tenants</span></label></div>
  ${groups ? `<div class="grid-folds">${groups}</div>` : `<p class="empty">${data.tenants.length ? 'No tenants match.' : 'No tenants recorded yet.'}</p>`}
  <button type="button" class="btn btn-primary btn-block" data-act="add-tenant">＋ Add a tenant</button>
  <p class="muted small">Tenants' details are personal data: keep only what you need, and delete them when you no longer need them (for example a while after the deposit is returned). ${share.pid ? 'They are shared with your partner\'s devices.' : ''}</p>`;
}
function editTenant(x, pid) {
  const isNew = !x;
  if (!data.properties.length) { toast('Add a property first.'); return; }
  const p0 = prop(pid || x?.propertyId) || data.properties[0];
  openForm({
    title: isNew ? 'Add a tenant' : 'Tenant',
    intro: 'Only what you need to manage the tenancy. Their details stay in this app.',
    fields: [
      { name: 'propertyId', label: 'Property', type: 'select', options: () => Object.fromEntries(data.properties.map((q) => [q.id, q.name])) },
      { name: 'name', label: 'Name', required: true },
      { name: 'room', label: 'Room', placeholder: 'e.g. Room 3', show: (v) => hmoStatus(prop(v.propertyId) || {}).isHMO },
      { name: 'phone', label: 'Phone', type: 'tel' },
      { name: 'email', label: 'Email', type: 'email' },
      { name: 'moveIn', label: 'Moved in', type: 'date' },
      { name: 'moveOut', label: 'Moving / moved out', type: 'date', help: 'Leave blank while they live there' },
      { name: 'rent', label: 'Their rent a month', type: 'number', prefix: '£', show: (v) => hmoStatus(prop(v.propertyId) || {}).isHMO, help: 'For a room let' },
      { name: 'emergencyName', label: 'Emergency contact' },
      { name: 'emergencyPhone', label: 'Emergency contact phone', type: 'tel' },
      { type: 'heading', label: 'Right to Rent', name: 'r2rh', show: (v) => (prop(v.propertyId)?.nation || 'england') === 'england' },
      { name: 'child', label: 'Under 18 (no check needed)', type: 'check', show: (v) => (prop(v.propertyId)?.nation || 'england') === 'england' },
      { name: 'r2rChecked', label: 'Checked on', type: 'date', show: (v) => !v.child && (prop(v.propertyId)?.nation || 'england') === 'england' },
      { name: 'r2rFollowUp', label: 'Follow-up check due', type: 'date', help: 'Only if their right to rent is time-limited', show: (v) => !v.child && (prop(v.propertyId)?.nation || 'england') === 'england' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: x || { propertyId: p0.id, moveIn: p0.tenancyStart || '' },
    onSave: (v) => { if (isNew) data.tenants.push({ id: uid(), ...v }); else Object.assign(x, v); },
    onDelete: x ? () => { data.tenants = data.tenants.filter((q) => q.id !== x.id); } : null,
    deleteLabel: 'Delete tenant',
    deleteConfirm: 'Delete this tenant\'s details?',
  });
}

// ---------- company ----------
const companyProps = (c) => data.properties.filter((p) => p.ownership === 'company' && (p.companyId === c.id || (!p.companyId && data.companies.length === 1)));
function companyView(t) {
  const head = `<header class="page-head"><h1>Company</h1><button type="button" class="icon-btn" data-act="add-company" aria-label="Add company">＋</button></header>`;
  if (!data.companies.length) {
    return `${head}<section class="card hero">
      <h2>Your property company</h2>
      <p>Add the limited company that owns your properties. Landlord Hub works out its Companies House and HMRC deadlines (accounts, confirmation statement, Corporation Tax payment and return), reminds you before each one, and keeps your own company activities such as dividends and board meetings on the same timeline.</p>
      <button type="button" class="btn btn-primary btn-block" data-act="add-company">＋ Add a company</button></section>`;
  }
  return head + data.companies.map((c) => {
    const items = companyDeadlines(c, data, t).map((x) => ({ ...x, companyId: c.id }));
    const props = companyProps(c);
    const cfs = props.map((p) => propertyCashflow(p, data, t));
    const sum = (k) => cfs.reduce((a, x) => a + x[k], 0);
    const acts = data.dates.filter((d) => d.companyId === c.id);
    const actEvents = buildEvents(data, t).filter((e) => e.companyId === c.id && e.dateId);
    const pastActs = acts.filter((d) => d.repeat === 'none' && (d.done || d.date < t)).sort((a, b) => b.date.localeCompare(a.date));
    const accountant = data.contacts.find((k) => k.id === c.accountantId);
    return `<section class="company">
      <div class="card">
        <div class="card-head"><h2>${esc(c.name)}</h2><button type="button" class="link-btn" data-act="edit-company" data-id="${esc(c.id)}">Edit</button></div>
        <dl class="kv">${kv('Company number', c.number)}${kv('Incorporated', fmtDate(c.incorporated))}${kv('Year end', c.yearEnd ? fmtDate(`2000-${c.yearEnd}`, 'short') : '')}${kv('Directors', c.directors)}${kv('UTR', c.utr)}${kv('VAT', c.vat)}</dl>
        ${accountant ? `<p class="small">Accountant: ${contactLink(accountant)}</p>` : ''}
        ${c.number ? `<p class="small"><a href="https://find-and-update.company-information.service.gov.uk/company/${esc(String(c.number).replace(/\s/g, ''))}" target="_blank" rel="noopener">Companies House record ↗</a></p>` : ''}
      </div>
      <div class="cols">
        <section class="card"><h2>Deadlines</h2>${c.yearEnd || c.incorporated ? '' : '<p class="muted">Add the year end and incorporation date to work out the deadlines.</p>'}<ul class="list">${items.map((r) => reqRow(r, {})).join('')}</ul></section>
        <div class="col">
          <section class="card">
            <div class="card-head"><h2>Activities</h2><button type="button" class="link-btn" data-act="add-date" data-company="${esc(c.id)}">＋ Add</button></div>
            ${actEvents.length ? `<ul class="list">${actEvents.map((e) => eventRow(e, t, { showProp: true })).join('')}</ul>` : '<p class="muted">Dividends, board meetings, director\'s loan repayments… add them here to be reminded.</p>'}
            ${pastActs.length ? `<details class="fold"><summary>Done <small>${pastActs.length}</small></summary><ul class="plain">${pastActs.map((d) => `<li><button type="button" class="rowbtn" data-act="edit-date" data-id="${esc(d.id)}"><span><b>${esc(d.title)}</b><small>${esc(fmtDate(d.date))}${d.amount ? ` · ${fmtMoney(d.amount)}` : ''}</small></span></button></li>`).join('')}</ul></details>` : ''}
          </section>
          <section class="card">
            <h2>Properties <small>${props.length}</small></h2>
            ${props.length ? `<ul class="plain">${props.map((p, i) => `<li><a class="rowbtn" href="#/p/${p.id}"><span><b>${esc(p.name)}</b><small>${fmtMoney(p.value)} · net ${fmtMoney(cfs[i].monthlyNet)}/m</small></span><span aria-hidden="true">›</span></a></li>`).join('')}</ul>
              <p class="small">Value ${fmtMoney(sum('value'))} · mortgages ${fmtMoney(sum('balance'))} · rent ${fmtMoney(sum('gross'))} a year · cash flow ${fmtMoney(sum('net'))} a year before Corporation Tax.</p>`
    : '<p class="muted">No properties yet. Set a property\'s owner to this company.</p>'}
          </section>
        </div>
      </div>
    </section>`;
  }).join('');
}
function editCompany(c) {
  const isNew = !c;
  openForm({
    title: isNew ? 'Add a company' : 'Company',
    fields: [
      { name: 'name', label: 'Company name', required: true, placeholder: 'e.g. Example Property Ltd' },
      { name: 'number', label: 'Company number', placeholder: '8 characters' },
      { name: 'incorporated', label: 'Incorporated', type: 'date' },
      { name: 'yearEnd', label: 'Year end (accounting reference date)', type: 'select', options: Object.fromEntries([['', '–'], ...Array.from({ length: 12 }, (_, i) => { const m = String(i + 1).padStart(2, '0'); const last = new Date(Date.UTC(2001, i + 1, 0)).getUTCDate(); return [`${m}-${last}`, new Date(Date.UTC(2001, i, last)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })]; })]), help: 'Usually the last day of the month the company was formed' },
      { name: 'reviewDate', label: 'Confirmation statement review date', type: 'date', help: 'Blank: the anniversary of incorporation' },
      { name: 'directors', label: 'Directors' },
      { name: 'utr', label: 'Corporation Tax UTR' },
      { name: 'vat', label: 'VAT number' },
      { name: 'accountantId', label: 'Accountant', type: 'select', options: () => ({ '': '–', ...Object.fromEntries(contactsFor(data, ['accountant']).map((k) => [k.id, k.name])) }) },
      { name: 'notes', label: 'Notes', type: 'textarea', help: 'Don\'t store passwords or authentication codes here' },
    ],
    values: c || { yearEnd: '' },
    onSave: (v) => {
      if (isNew) {
        const nc = { id: uid(), ...v };
        data.companies.push(nc);
        // Properties already marked as company-owned belong to the first company.
        if (data.companies.length === 1) for (const p of data.properties) if (p.ownership === 'company' && !p.companyId) p.companyId = nc.id;
      } else Object.assign(c, v);
    },
    onDelete: c ? () => {
      data.companies = data.companies.filter((x) => x.id !== c.id);
      for (const p of data.properties) if (p.companyId === c.id) delete p.companyId;
      for (const d of data.dates) if (d.companyId === c.id) delete d.companyId;
    } : null,
    deleteLabel: 'Delete company',
    deleteConfirm: 'Delete this company? Its properties and activities stay.',
  });
}

// ---------- more (phones) ----------
function moreView() {
  const link = (href, icon, label, sub) => `<li><a class="rowbtn more-link" href="${href}"><span><b>${icon} ${esc(label)}</b><small>${esc(sub)}</small></span><span aria-hidden="true">›</span></a></li>`;
  return `<header class="page-head"><h1>More</h1>${syncPill()}</header>
  <ul class="plain card">
    ${link('#/todo', '✅', 'To do', `${data.todos.filter((x) => !x.done).length} open`)}
    ${link('#/insurance', '🛡️', 'Insurance', 'Policies, cover and gaps')}
    ${link('#/money', '📊', 'Cash flow', 'Income, costs and the next 12 months')}
    ${link('#/projection', '📈', 'Projection', 'How the portfolio might grow: try different growth rates')}
    ${link('#/tenants', '👥', 'Tenants', `${data.tenants.filter((x) => isCurrentTenant(x, today())).length} living in your properties`)}
    ${link('#/contacts', '📇', 'Contacts', `${data.contacts.length} contractors, agents and advisers`)}
    ${link('#/company', '🏢', 'Company', data.companies.length ? data.companies.map((c) => c.name).join(', ') : 'Deadlines and activities for your limited company')}
    ${link('#/rules', '⚖️', 'Regulations', 'What the law asks of each property')}
    ${link('#/settings', '⚙️', 'Settings', 'Sharing, reminders, backup')}
  </ul>`;
}

// ---------- email reminders ----------
// Each device that has email on sends its upcoming dates to the reminder server (only dates, titles and
// property names). Once a day, after the hour you choose (UK time), the server emails whatever reaches a
// reminder point that day. It only accepts devices in a shared portfolio, and only emails the addresses
// set on the server.
const mailAvailable = () => !!(reminderServer && cloud.cloudConfigured());
const validEmail = (x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(x || ''));
function mailCard() {
  if (!mailAvailable()) return '';
  const s = data.settings;
  const st = s.mailState || {};
  const leads = `${data.settings.leadDays.join(', ')} days before`;
  let status = '';
  if (s.mailOn && share.pid) {
    status = st.error ? `<p class="mail-status bad">⚠️ ${esc(st.error)}</p>`
      : st.ready === false ? '<p class="mail-status bad">⚠️ The reminder server hasn\'t been given an email service key yet, so nothing can be sent. See “Email reminders” in the README.</p>'
      : st.at ? `<p class="mail-status ok">✓ On. ${st.count} upcoming date${st.count === 1 ? '' : 's'} sent to the reminder server, ${relDays(st.at.slice(0, 10), today())}.</p>` : '<p class="mail-status">Sending your dates…</p>';
  }
  return `<section class="card" id="mail-card">
    <h2>Email reminders</h2>
    <p class="muted">One email on days when something needs your attention: on the day it's due, and ${esc(leads)} (to-dos: as set on each one; insurance, licences and mortgage deals earlier). Nothing is sent on other days. Each of you can turn this on with your own address.</p>
    ${!share.pid ? '<p class="muted"><b>Turn on sharing first</b> (below). The reminder server only works with shared portfolios, so it knows the request comes from one of your devices. You can share with just your own devices.</p>' : `
    <label class="field"><span>Your email</span><input type="email" data-mailto value="${esc(s.mailTo || '')}" placeholder="you@example.com" autocomplete="email"></label>
    <label class="field"><span>Send at about <small>UK time</small></span><select data-mailhour>${[6, 7, 8, 9, 10, 12, 18].map((h) => `<option value="${h}" ${(s.mailHour ?? 8) === h ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select></label>
    <label class="check"><input type="checkbox" data-act="mail-on" ${s.mailOn ? 'checked' : ''}><span>Email me reminders</span></label>
    <label class="check"><input type="checkbox" data-maildetail ${s.mailDetail ? 'checked' : ''}><span>Show what's due in the email <small>${s.mailDetail ? 'Titles (e.g. “EPC expires”) and property names go to the reminder server and the email service.' : 'Off: emails only say what kind of thing is due (e.g. “A certificate, licence or check”, in 30 days). Only dates and these labels leave your devices.'}</small></span></label>
    ${status}
    ${s.mailOn ? '<button type="button" class="btn btn-block" data-act="mail-test">Send me a test email</button>' : ''}
    <p class="muted small">The list on the server updates whenever you change something here, and every day you open the app. If no device opens the app for 60 days, the emails stop.</p>`}
  </section>`;
}
async function mailCall(path, body) {
  const token = await cloud.idToken();
  const res = await fetch(`${reminderServer}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-portfolio-id': share.pid },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(j.error?.message || `The reminder server said ${res.status}.`).replace(/^Trip AI: /, '');
    throw new Error(res.status === 404 ? 'The reminder server doesn\'t have the email part yet: paste the latest worker code into Cloudflare (see the README).' : msg.charAt(0).toUpperCase() + msg.slice(1));
  }
  return j;
}
// Unless you choose to show details, emails say only what kind of thing is due: no titles or property names
// leave your devices.
const MAIL_KIND = { compliance: 'A certificate, licence or check', mortgage: 'A mortgage date', insurance: 'An insurance renewal', tenancy: 'A tenancy date', lease: 'A lease date', tax: 'A tax deadline', company: 'A company deadline', job: 'A maintenance visit', todo: 'A to-do', custom: 'One of your reminders' };
/** Upcoming dates for the next 2 years, with the days before each that should trigger an email. */
function mailItems(t) {
  const detail = !!data.settings.mailDetail;
  return buildEvents(data, t, 25).filter((e) => e.date >= t).slice(0, 400).map((e) => ({
    id: e.uid, date: e.date, lead: e.lead || data.settings.leadDays,
    title: detail ? e.title : MAIL_KIND[e.kind] || 'Something',
    where: !detail ? '' : e.propertyId ? prop(e.propertyId)?.name || '' : e.companyId ? data.companies.find((c) => c.id === e.companyId)?.name || '' : '',
  }));
}
const mailBody = (t = today()) => ({ email: data.settings.mailTo, hour: data.settings.mailHour ?? 8, items: mailItems(t), appUrl: location.href.split('#')[0] });
const hashText = (x) => { let h = 5381; for (let i = 0; i < x.length; i++) h = ((h * 33) ^ x.charCodeAt(i)) >>> 0; return h.toString(36); };
let mailTimer = null, mailBusy = false;
function queueMail(delay = 3000) {
  const s = data.settings;
  if (!mailAvailable() || !share.pid || !s.mailOn || !validEmail(s.mailTo)) return;
  clearTimeout(mailTimer);
  mailTimer = setTimeout(() => syncMail(), delay);
}
/** Send the list if it changed, or once a day. */
async function syncMail(force = false) {
  const s = data.settings;
  if (!mailAvailable() || !share.pid || !s.mailOn || !validEmail(s.mailTo)) return;
  if (mailBusy) { queueMail(); return; }
  const t = today();
  const body = mailBody(t);
  const sig = `${t}|${hashText(JSON.stringify(body))}`;
  if (!force && sig === s.mailSent && !s.mailState?.error) return;
  mailBusy = true;
  try {
    const r = await mailCall('/mail/schedule', body);
    s.mailSent = sig;
    s.mailState = { at: new Date().toISOString(), count: r.stored, ready: r.ready !== false };
  } catch (err) {
    s.mailState = { ...(s.mailState || {}), error: err.message || 'Couldn\'t reach the reminder server.' };
  } finally { mailBusy = false; }
  saveLocal();
  if ($('#mail-card')) rerender();
}
async function mailSettingChanged(el) {
  const s = data.settings;
  if (el.matches('[data-mailto]')) {
    const next = el.value.trim();
    if (next && !validEmail(next)) { toast('That doesn\'t look like an email address.'); return; }
    if (s.mailOn && s.mailTo && s.mailTo !== next) mailCall('/mail/stop', { email: s.mailTo }).catch(() => {});
    s.mailTo = next;
    if (!next) s.mailOn = false;
  } else if (el.matches('[data-mailhour]')) {
    s.mailHour = Number(el.value);
  } else if (el.matches('[data-maildetail]')) {
    s.mailDetail = el.checked;
  } else {
    if (el.checked && !validEmail(s.mailTo)) { el.checked = false; toast('Add your email address first.'); $('[data-mailto]')?.focus(); return; }
    if (!el.checked && s.mailTo) mailCall('/mail/stop', { email: s.mailTo }).catch(() => {});
    s.mailOn = el.checked;
    s.mailState = null;
    if (!el.checked) toast('Email reminders off.');
  }
  s.mailSent = '';
  saveLocal();
  rerender();
  await syncMail(true);
  const st = data.settings.mailState;
  if (s.mailOn && st && !st.error && st.ready !== false && el.matches('[data-act="mail-on"]')) toast('Email reminders on. Send yourself a test to check it arrives.');
}
async function mailTest() {
  try {
    await mailCall('/mail/test', mailBody());
    toast(`Test email sent to ${data.settings.mailTo}. If it isn't there in a few minutes, check your spam folder.`);
  } catch (err) { toast(err.message || 'Couldn\'t send a test email.'); }
}

// ---------- sharing ----------
function shareCard() {
  if (!cloud.cloudConfigured()) return '';
  if (!share.pid) {
    return `<section class="card" id="share-card">
      <h2>Share with your partner</h2>
      <p class="muted">Keep one portfolio in sync between your phones and computers. Either of you can add and update things, and you both get the same reminders. Only devices that join with your invite link can see it.</p>
      <p class="e2e">🔒 <span><b>Encrypted end to end.</b> Everything is encrypted on this device before it's uploaded, with a key that only your devices and the invite link hold. The cloud copy (Google Firebase) is unreadable without it, including in the Firebase console.</span></p>
      <label class="field"><span>Name for this device</span><input name="devname" value="${esc(share.name)}" placeholder="e.g. Alex's iPhone"></label>
      <button type="button" class="btn btn-primary btn-block" data-act="share-create" ${shareBusy ? 'disabled' : ''}>${shareBusy ? 'Sharing…' : 'Share this portfolio'}</button>
      <details class="fold"><summary>Join your partner's portfolio</summary>
        <p class="muted small">Paste the invite link they sent you. ${data.properties.length ? '<b>What\'s on this device will be replaced</b> by the shared portfolio (download a backup first if you need it).' : ''}</p>
        <label class="field"><span>Invite link</span><input name="invite" placeholder="https://…#/join/…"></label>
        <button type="button" class="btn btn-block" data-act="share-join-paste">Join</button>
      </details>
    </section>`;
  }
  const removed = syncStatus.state === 'removed';
  return `<section class="card" id="share-card">
    <h2>Shared with your partner</h2>
    <p>${syncPill()}</p>
    ${share.key ? '<p class="e2e">🔒 <span><b>Encrypted end to end.</b> The cloud copy can only be read with the key in the invite link.</span></p>'
    : '<p class="e2e warn">⚠️ <span><b>Not encrypted.</b> This portfolio was shared before encryption was added, so the cloud copy is readable in the Firebase console. To encrypt it: download a backup, choose “Stop sharing on this device” on every device, then share again from one device and send the new link.</span></p>'}
    ${syncStatus.message ? `<p class="muted small">${esc(syncStatus.message)}</p>` : ''}
    ${removed ? '' : `<label class="field"><span>Invite link <small>send it privately (it holds the key); opening it adds their device. Keep a copy somewhere safe, such as a password manager: it's also how a new device gets the key.</small></span>
      <span class="affix"><input id="invite-link" readonly value="Loading…"><button type="button" class="btn btn-sm" data-act="share-copy">Copy</button></span></label>
    <button type="button" class="link-btn" data-act="share-newcode">Make a new link (the old one stops working)</button>
    <h3>Devices</h3><ul class="plain" id="share-members"><li class="muted small">Loading…</li></ul>`}
    <button type="button" class="btn btn-block" data-act="share-leave">Stop sharing on this device</button>
    ${removed ? '' : `<details class="fold"><summary>Delete the shared copy</summary>
      <p class="muted small">Deletes everything stored in the cloud for this portfolio, for both of you, and stops sharing on every device. Each device keeps its own copy as it is now. Email reminder lists on the reminder server are deleted too. This can't be undone.</p>
      <button type="button" class="btn btn-danger btn-block" data-act="share-delete" ${shareBusy ? 'disabled' : ''}>${shareBusy ? 'Deleting…' : 'Delete the shared copy'}</button>
    </details>`}
    <p class="muted small">On iPhone, add the app to your Home Screen first, then open the invite link and paste it under Settings → Join in the Home Screen app: Safari and the Home Screen app count as different devices.</p>
  </section>`;
}
async function fillShare() {
  if (!share.pid || syncStatus.state === 'removed' || !$('#invite-link')) return;
  try {
    const code = await cloud.inviteCode(share.pid);
    const el = $('#invite-link');
    if (el) el.value = cloud.inviteLink(share.pid, code, share.key);
    const list = await cloud.members(share.pid, share.key);
    const ul = $('#share-members');
    if (ul) ul.innerHTML = list.map((m) => `<li class="member"><span><b>${esc(m.name || 'Unnamed device')}</b>${m.me ? ' <small>(this device)</small>' : ''}<small>joined ${esc(fmtDate(String(m.at).slice(0, 10)))}</small></span>
      ${m.me ? '' : `<button type="button" class="btn btn-sm" data-act="share-remove" data-id="${esc(m.uid)}">Remove</button>`}</li>`).join('');
  } catch (e) {
    const el = $('#invite-link');
    if (el) el.value = 'Go online to see the invite link';
    const ul = $('#share-members');
    if (ul) ul.innerHTML = `<li class="muted small">${esc(e.message)}</li>`;
  }
}
function joinView(pid, code, key = '') {
  const ok = pid && code && /^[0-9A-Za-z]{20,40}$/.test(pid) && /^[0-9A-Za-z]{20,40}$/.test(code) && (!key || cloud.isKey(key));
  return `<header class="page-head"><h1>Join a shared portfolio</h1></header>
  <section class="card">
    ${!ok ? '<p>This invite link isn\'t complete. Ask for it to be sent again.</p>'
    : share.pid === pid ? '<p>This device is already in this portfolio.</p><a class="btn btn-primary btn-block" href="#/home">Open it</a>'
      : `<p>You've been invited to share a rental portfolio. Once you join, you'll both see and edit the same properties, certificates, insurance and dates.</p>
      ${data.properties.length ? '<p class="banner">What\'s on this device now will be replaced by the shared portfolio. Download a backup first if you want to keep it.</p>' : ''}
      ${share.pid ? '<p class="muted">This device will leave the portfolio it shares now.</p>' : ''}
      <label class="field"><span>Name for this device</span><input name="devname" value="${esc(share.name)}" placeholder="e.g. Sam's phone"></label>
      ${key ? '<p class="e2e">🔒 <span>Encrypted end to end: this link holds the key that unlocks the shared copy. Keep it private and do not forward it.</span></p>' : ''}
      <button type="button" class="btn btn-primary btn-block" data-act="share-join" data-pid="${esc(pid)}" data-code="${esc(code)}" data-key="${esc(key)}" ${shareBusy ? 'disabled' : ''}>${shareBusy ? 'Joining…' : 'Join'}</button>`}
  </section>`;
}
async function doJoin(pid, code, key = '') {
  const name = $('input[name="devname"]')?.value.trim() || '';
  shareBusy = true; rerender();
  try {
    await cloud.join(pid, code, name, key);
    stopListen?.();
    share = cloud.setSync({ pid, name, key });
    const keep = data.settings;
    data = defaultData();
    for (const k of DEVICE_SETTINGS) if (keep[k] !== undefined) data.settings[k] = keep[k];
    setBase(JSON.parse(JSON.stringify(data)));
    localStorage.removeItem(DIRTY_KEY);
    saveLocal();
    startSync();
    location.hash = '#/home';
    toast('Joined. Your partner\'s portfolio is loading.');
  } catch (e) { toast(e.message); }
  shareBusy = false; rerender();
}

// ---------- forms ----------
const dlg = $('#form-dialog');
let formSpec = null;
dlg.addEventListener('close', () => {
  if (!stash) return;
  const remote = stash;
  stash = null;
  applyRemote(remote);
});

function fieldHTML(f, v) {
  const val = v[f.name];
  const help = f.help ? ` <small>${esc(f.help)}</small>` : '';
  const wrap = `data-wrap="${esc(f.name || '')}"`;
  switch (f.type) {
    case 'heading': return `<h3 class="form-h" ${wrap}>${esc(f.label)}</h3>`;
    case 'note': return `<p class="muted small" ${wrap}>${esc(f.label)}</p>`;
    case 'select': return `<label class="field" ${wrap}><span>${esc(f.label)}${help}</span><select name="${f.name}">${Object.entries(typeof f.options === 'function' ? f.options() : f.options).map(([k, l]) => `<option value="${esc(k)}" ${String(val ?? '') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
    case 'check': return `<label class="check" ${wrap}><input type="checkbox" name="${f.name}" ${val ? 'checked' : ''}><span>${esc(f.label)}${help}</span></label>`;
    case 'checks': return `<fieldset ${wrap}><legend>${esc(f.label)}${help}</legend><div class="checks">${Object.entries(typeof f.options === 'function' ? f.options() : f.options).map(([k, l]) => `<label class="check"><input type="checkbox" name="${f.name}" value="${esc(k)}" ${(val || []).includes(k) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div></fieldset>`;
    case 'textarea': return `<label class="field" ${wrap}><span>${esc(f.label)}${help}</span><textarea name="${f.name}" rows="3">${esc(val)}</textarea></label>`;
    default: {
      const type = f.type || 'text';
      const extra = type === 'number' ? ' inputmode="decimal" step="any"' : '';
      return `<label class="field" ${wrap}><span>${esc(f.label)}${help}</span>
        <span class="affix">${f.prefix ? `<i>${esc(f.prefix)}</i>` : ''}<input name="${f.name}" type="${type}"${extra} value="${esc(val ?? '')}" ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.list ? `list="dl-${f.name}"` : ''} autocomplete="off">${f.suffix ? `<i>${esc(f.suffix)}</i>` : ''}</span>
        ${f.list ? `<datalist id="dl-${f.name}">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}</label>`;
    }
  }
}
function readForm(form, fields) {
  const v = {};
  for (const f of fields) {
    if (!f.name || f.type === 'heading' || f.type === 'note') continue;
    if (f.type === 'check') v[f.name] = !!form.elements[f.name]?.checked;
    else if (f.type === 'checks') v[f.name] = $$(`input[name="${f.name}"]:checked`, form).map((i) => i.value);
    else {
      const raw = form.elements[f.name]?.value ?? '';
      v[f.name] = f.type === 'number' ? (raw === '' ? '' : Number(raw)) : raw.trim();
    }
  }
  return v;
}
function applyShow(form) {
  const v = readForm(form, formSpec.fields);
  for (const f of formSpec.fields) {
    if (!f.show || !f.name) continue;
    const el = form.querySelector(`[data-wrap="${f.name}"]`);
    if (el) el.hidden = !f.show(v);
  }
}
function openForm(spec) {
  formSpec = spec;
  const v = spec.values || {};
  dlg.innerHTML = `<form method="dialog" novalidate>
    <header class="sheet-head"><h2>${esc(spec.title)}</h2><button type="button" class="link-btn" data-close>Cancel</button></header>
    ${spec.intro ? `<p class="muted">${esc(spec.intro)}</p>` : ''}
    ${spec.fields.map((f) => fieldHTML(f, v)).join('')}
    <div class="sheet-actions">
      <button type="submit" class="btn btn-primary btn-block">Save</button>
      ${spec.onDelete ? `<button type="button" class="btn btn-danger btn-block" data-delete>${esc(spec.deleteLabel || 'Delete')}</button>` : ''}
    </div></form>`;
  const form = dlg.querySelector('form');
  applyShow(form);
  form.addEventListener('change', (e) => { spec.onChange?.(e.target.name, form); applyShow(form); });
  form.addEventListener('input', () => applyShow(form));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    for (const f of spec.fields) if (f.required && f.name) {
      const el = form.elements[f.name];
      if (el && !String(el.value).trim()) { el.focus(); toast(`Please fill in “${f.label}”.`); return; }
    }
    const vals = readForm(form, spec.fields);
    spec.onSave(vals);
    save();
    dlg.close();
    rerender();
  });
  dlg.querySelector('[data-close]').onclick = () => dlg.close();
  const del = dlg.querySelector('[data-delete]');
  if (del) del.onclick = () => { if (confirm(spec.deleteConfirm || 'Delete this?')) { spec.onDelete(); save(); dlg.close(); rerender(); } };
  dlg.showModal();
  dlg.scrollTop = 0;
}

// Property
const propertyFields = () => [
  { name: 'name', label: 'Name', required: true, placeholder: 'e.g. 12 Oak Street' },
  { name: 'address', label: 'Address' },
  { name: 'postcode', label: 'Postcode' },
  { name: 'nation', label: 'Where is it?', type: 'select', options: NATIONS, help: 'The rules differ' },
  { name: 'ownership', label: 'Owned by', type: 'select', options: () => ({ me: data.settings.people[0]?.name || 'You', partner: data.settings.people[1]?.name || 'Partner', joint: 'Jointly', company: 'A limited company' }) },
  { name: 'companyId', label: 'Which company', type: 'select', options: () => Object.fromEntries(data.companies.map((c) => [c.id, c.name])), show: (v) => v.ownership === 'company' && data.companies.length > 0, help: 'Add companies under Company' },
  { name: 'propertyType', label: 'Type', type: 'select', options: { house: 'House', flat: 'Flat / maisonette', bungalow: 'Bungalow', other: 'Other' } },
  { name: 'tenure', label: 'Tenure', type: 'select', options: { freehold: 'Freehold', leasehold: 'Leasehold', share: 'Share of freehold' } },
  { name: 'leaseEnd', label: 'Lease ends', type: 'date', help: 'Reminds you before it drops to 80 years', show: (v) => v.tenure === 'leasehold' },
  { type: 'heading', label: 'How it\'s let' },
  { name: 'occupancy', label: 'Right now', type: 'select', options: { let: 'Let', vacant: 'Empty' } },
  { name: 'letting', label: 'Let as', type: 'select', options: { single: 'Whole property to one household', hmo: 'Rooms to sharers (HMO)' } },
  { name: 'occupants', label: 'Number of people living there', type: 'number' },
  { name: 'households', label: 'Number of separate households', type: 'number', help: '3+ people from 2+ households makes it an HMO' },
  { name: 'storeys', label: 'Storeys', type: 'number', show: (v) => v.nation === 'wales' && (v.letting === 'hmo' || num(v.occupants) >= 3) },
  { name: 'bedrooms', label: 'Bedrooms', type: 'number' },
  { name: 'additionalArea', label: 'In a council additional HMO licensing area', type: 'check', show: (v) => (v.letting === 'hmo' || num(v.occupants) >= 3) && v.nation !== 'scotland' && v.nation !== 'ni' },
  { name: 'selectiveArea', label: 'In a council selective licensing area', type: 'check', show: (v) => v.letting !== 'hmo' && (v.nation === 'england' || v.nation === 'wales') },
  { name: 'billsIncluded', label: 'Bills included in the rent', type: 'check' },
  { name: 'furnished', label: 'Furnished', type: 'check' },
  { name: 'hasGas', label: 'Has gas (boiler, fire or hob)', type: 'check' },
  { name: 'solidFuel', label: 'Has a wood burner, open fire or oil boiler', type: 'check' },
  { type: 'heading', label: 'Money' },
  { name: 'value', label: 'Value now', type: 'number', prefix: '£' },
  { name: 'rent', label: 'Rent a month (all rooms)', type: 'number', prefix: '£' },
  { name: 'purchasePrice', label: 'Purchase price', type: 'number', prefix: '£' },
  { name: 'purchaseDate', label: 'Bought', type: 'date' },
  { name: 'rebuildCost', label: 'Rebuild cost (for buildings insurance)', type: 'number', prefix: '£' },
  { name: 'agentName', label: 'Letting agent' },
  { name: 'agentPct', label: 'Agent fee', type: 'number', suffix: '% of rent' },
  { name: 'voidPct', label: 'Empty periods', type: 'number', suffix: '%', help: `Blank uses ${data.settings.voidPct}%` },
  { name: 'maintPct', label: 'Repairs allowance', type: 'number', suffix: '%', help: `Blank uses ${data.settings.maintPct}%` },
  { name: 'notes', label: 'Notes', type: 'textarea' },
];
function editProperty(p) {
  const isNew = !p;
  openForm({
    title: isNew ? 'Add a property' : 'Edit property',
    fields: propertyFields(),
    values: p || { nation: data.settings.defaultNation, ownership: 'joint', propertyType: 'house', tenure: 'freehold', occupancy: 'let', letting: 'single', hasGas: true },
    onSave: (v) => {
      if (isNew) {
        const np = { id: uid(), ...v };
        data.properties.push(np);
        setTimeout(() => { location.hash = `#/p/${np.id}`; toast('Added. Now record its certificates, mortgage and insurance.'); }, 0);
      } else Object.assign(p, v);
    },
  });
}

function editTenancy(p) {
  const scheme = { england: ['DPS', 'mydeposits', 'TDS'], wales: ['DPS', 'mydeposits', 'TDS'], scotland: ['SafeDeposits Scotland', 'Letting Protection Service Scotland', 'mydeposits Scotland'], ni: ['TDS Northern Ireland', 'Letting Protection Service NI', 'mydeposits NI'] }[p.nation || 'england'];
  openForm({
    title: 'Tenancy',
    fields: [
      { name: 'occupancy', label: 'Right now', type: 'select', options: { let: 'Let', vacant: 'Empty' } },
      { name: 'tenants', label: 'Tenants (short summary)', placeholder: 'e.g. 6 room lets', help: 'Add each person with ＋ Tenant for contacts and Right to Rent', show: (v) => v.occupancy !== 'vacant' },
      { name: 'tenancyStart', label: 'Tenancy started', type: 'date', show: (v) => v.occupancy !== 'vacant' },
      { name: 'tenancyEnd', label: 'Fixed term ends', type: 'date', help: p.nation === 'england' ? 'England: tenancies are periodic since May 2026' : 'Optional', show: (v) => v.occupancy !== 'vacant' },
      { name: 'rentReview', label: 'Next rent review', type: 'date', show: (v) => v.occupancy !== 'vacant' },
      { name: 'rent', label: 'Rent a month', type: 'number', prefix: '£' },
      { name: 'deposit', label: 'Deposit', type: 'number', prefix: '£', show: (v) => v.occupancy !== 'vacant' },
      { name: 'depositScheme', label: 'Deposit scheme', list: scheme, show: (v) => v.occupancy !== 'vacant' && num(v.deposit) > 0 },
      { name: 'depositRef', label: 'Scheme reference', show: (v) => v.occupancy !== 'vacant' && num(v.deposit) > 0 },
      { name: 'depositProtected', label: 'Date protected', type: 'date', show: (v) => v.occupancy !== 'vacant' && num(v.deposit) > 0 },
      { name: 'prescribedInfo', label: 'Prescribed information given to the tenant', type: 'check', show: (v) => v.occupancy !== 'vacant' && num(v.deposit) > 0 && p.nation !== 'scotland' },
      { name: 'termsGiven', label: p.nation === 'wales' ? 'Written statement of the occupation contract given' : 'Written tenancy terms given', type: 'check', show: (v) => v.occupancy !== 'vacant' },
    ],
    values: p,
    onSave: (v) => Object.assign(p, v),
  });
}

// Records (certificates, licences, checks)
function recordTypesFor(pid) {
  const p = prop(pid);
  const all = Object.entries(RECORD_TYPES).filter(([, t]) => (pid ? !t.portfolio : t.portfolio || t.portfolioOk !== false));
  if (!pid) return Object.fromEntries(all.filter(([, t]) => t.portfolio).map(([k, t]) => [k, t.label]));
  return Object.fromEntries(all.filter(([k]) => k !== 'right-to-rent' || p?.nation === 'england').map(([k, t]) => [k, t.label]));
}
function editRecord(r, { pid, type } = {}) {
  const isNew = !r;
  const propertyId = r ? r.propertyId : pid || '';
  const months = (t) => RECORD_TYPES[t]?.months;
  openForm({
    title: isNew ? 'Add certificate or check' : recordLabel(r.type),
    intro: isNew && type && RECORD_TYPES[type]?.months ? `Usually lasts ${RECORD_TYPES[type].months >= 12 ? `${RECORD_TYPES[type].months / 12} year${RECORD_TYPES[type].months > 12 ? 's' : ''}` : `${RECORD_TYPES[type].months} months`}. Leave the expiry blank to use that.` : '',
    fields: [
      { name: 'type', label: 'What', type: 'select', options: recordTypesFor(propertyId) },
      { name: 'label', label: 'Name', show: (v) => v.type === 'other' },
      { name: 'nation', label: 'Nation', type: 'select', options: { wales: 'Wales (Rent Smart Wales)', scotland: 'Scotland', ni: 'Northern Ireland' }, show: (v) => v.type === 'landlord-reg' },
      { name: 'issued', label: 'Date done / issued', type: 'date' },
      { name: 'expires', label: 'Expires', type: 'date', help: 'Blank: worked out from the usual interval', show: (v) => v.type !== 'right-to-rent' && v.type !== 'alarms' },
      { name: 'expiresR2R', label: 'Follow-up check due', type: 'date', help: 'Only if someone\'s right to rent is time-limited', show: (v) => v.type === 'right-to-rent' },
      { name: 'rating', label: 'EPC rating', type: 'select', options: { '': '–', A: 'A', B: 'B', C: 'C', D: 'D', E: 'E', F: 'F', G: 'G' }, show: (v) => v.type === 'epc' },
      { name: 'ref', label: 'Certificate / licence number' },
      { name: 'contactId', label: 'Done by', type: 'select', options: () => {
        const t = type || r?.type; // contractors who do this kind of check come first
        const suggested = contactsFor(data, RECORD_TRADES[t], propertyId);
        const others = data.contacts.filter((c) => !suggested.includes(c)).sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return { '': '— Not in contacts —', ...Object.fromEntries([...suggested, ...others].map((c) => [c.id, `${c.name}${c.company ? ` (${c.company})` : ''}`])) };
      } },
      { name: 'by', label: 'Or name', placeholder: 'Engineer, company or council', show: (v) => !v.contactId },
      { name: 'cost', label: 'Cost', type: 'number', prefix: '£' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: r ? { ...r, expiresR2R: r.type === 'right-to-rent' ? r.expires : '' } : { type: type || Object.keys(recordTypesFor(propertyId))[0], issued: today() },
    onChange: (name, form) => {
      if (name === 'type' || name === 'issued') {
        const t = form.elements.type.value, iss = form.elements.issued.value;
        const exp = form.elements.expires;
        if (exp && !exp.dataset.touched && months(t) && isDateKey(iss)) exp.placeholder = addMonths(iss, months(t));
      }
      if (name === 'expires') form.elements.expires.dataset.touched = '1';
    },
    onSave: (v) => {
      const out = { ...v };
      if (out.type === 'right-to-rent') out.expires = v.expiresR2R;
      delete out.expiresR2R;
      if (out.type === 'alarms') out.expires = '';
      if (isNew) data.records.push({ id: uid(), propertyId, ...out });
      else Object.assign(r, out);
      toast(isNew ? 'Recorded.' : 'Saved.');
    },
    onDelete: r ? () => { data.records = data.records.filter((x) => x.id !== r.id); } : null,
  });
}

function editMortgage(m, pid) {
  const isNew = !m;
  openForm({
    title: isNew ? 'Add mortgage' : 'Mortgage',
    fields: [
      { name: 'lender', label: 'Lender', required: true },
      { name: 'product', label: 'Product', placeholder: 'e.g. 2-year fixed' },
      { name: 'kind', label: 'Mortgage', type: 'select', options: { btl: 'Buy-to-let', hmo: 'HMO / commercial', residential: 'Residential (consent to let)', bridging: 'Bridging' } },
      { name: 'type', label: 'Type', type: 'select', options: { io: 'Interest only', repayment: 'Repayment' } },
      { name: 'balance', label: 'Balance now', type: 'number', prefix: '£' },
      { name: 'rate', label: 'Interest rate', type: 'number', suffix: '%' },
      { name: 'payment', label: 'Monthly payment', type: 'number', prefix: '£', help: 'Blank: worked out from the balance and rate' },
      { name: 'dealEnd', label: 'Fixed / deal rate ends', type: 'date' },
      { name: 'ercEnd', label: 'Early repayment charges end', type: 'date', help: 'If different' },
      { name: 'svr', label: 'Rate after the deal (revert rate)', type: 'number', suffix: '%', help: `The lender's standard variable rate. Blank: ${data.settings.refinanceRate}% from Settings` },
      { name: 'termEnd', label: 'Mortgage term ends', type: 'date' },
      { name: 'ref', label: 'Account number' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: m || { kind: 'btl', type: 'io' },
    onSave: (v) => { if (isNew) data.mortgages.push({ id: uid(), propertyId: pid, ...v }); else Object.assign(m, v); },
    onDelete: m ? () => { data.mortgages = data.mortgages.filter((x) => x.id !== m.id); } : null,
  });
}

function editInsurance(i, pid) {
  const isNew = !i;
  const p = pid ? prop(pid) : null;
  const defKind = p && hmoStatus(p).isHMO ? 'hmo' : p?.tenure === 'leasehold' ? 'block' : 'landlord';
  openForm({
    title: isNew ? 'Add insurance policy' : 'Insurance policy',
    fields: [
      { name: 'kind', label: 'Policy', type: 'select', options: Object.fromEntries(Object.entries(POLICY_KINDS).map(([k, x]) => [k, x.label])) },
      { name: 'provider', label: 'Insurer', required: true },
      { name: 'policyNo', label: 'Policy number' },
      { name: 'scope', label: 'Covers', type: 'select', options: { properties: 'Particular properties', portfolio: 'The whole portfolio' } },
      { name: 'propertyIds', label: 'Properties', type: 'checks', options: () => Object.fromEntries(data.properties.map((x) => [x.id, x.name])), show: (v) => v.scope !== 'portfolio' },
      { name: 'covers', label: 'What it includes', type: 'checks', options: COVERS },
      { name: 'premium', label: 'Premium a year', type: 'number', prefix: '£' },
      { name: 'paid', label: 'Paid', type: 'select', options: { annual: 'Yearly', monthly: 'Monthly' } },
      { name: 'renewal', label: 'Renewal date', type: 'date' },
      { name: 'autoRenew', label: 'Renews automatically', type: 'check' },
      { name: 'sumInsured', label: 'Buildings sum insured', type: 'number', prefix: '£' },
      { name: 'excess', label: 'Excess', type: 'number', prefix: '£' },
      { name: 'contact', label: 'Broker / claims phone' },
      { name: 'notes', label: 'Notes', type: 'textarea', help: 'Exclusions, unoccupancy limit, conditions' },
    ],
    values: i || { kind: defKind, scope: 'properties', propertyIds: pid ? [pid] : [], covers: POLICY_KINDS[defKind].covers, paid: 'annual' },
    onChange: (name, form) => {
      if (name !== 'kind') return;
      const covers = POLICY_KINDS[form.elements.kind.value]?.covers || [];
      $$('input[name="covers"]', form).forEach((c) => { c.checked = covers.includes(c.value); });
    },
    onSave: (v) => { if (isNew) data.insurances.push({ id: uid(), ...v }); else Object.assign(i, v); },
    onDelete: i ? () => { data.insurances = data.insurances.filter((x) => x.id !== i.id); } : null,
  });
}

function editCost(c, pid) {
  const isNew = !c;
  const p = prop(pid || c.propertyId);
  openForm({
    title: isNew ? 'Add running cost' : 'Running cost',
    intro: 'Regular costs that aren\'t a mortgage, insurance or certificate. No need to log each payment.',
    fields: [
      { name: 'label', label: 'What', required: true, list: ['Service charge', 'Ground rent', 'Council tax', 'Gas & electricity', 'Water', 'Broadband', 'TV licence', 'Cleaning', 'Gardening', 'Letting agent fixed fees', 'Accountant', 'Licence fee', 'Software'] },
      { name: 'amount', label: 'Amount', type: 'number', prefix: '£', required: true },
      { name: 'freq', label: 'Every', type: 'select', options: { month: 'Month', quarter: 'Quarter', year: 'Year', week: 'Week' } },
      { name: 'due', label: 'Next due', type: 'date', show: (v) => v.freq === 'quarter' || v.freq === 'year' },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: c || { freq: 'month' },
    onSave: (v) => { if (isNew) data.costs.push({ id: uid(), propertyId: p.id, ...v }); else Object.assign(c, v); },
    onDelete: c ? () => { data.costs = data.costs.filter((x) => x.id !== c.id); } : null,
  });
}

function editDate(d, pid, companyId) {
  const isNew = !d;
  openForm({
    title: isNew ? 'Add a reminder' : 'Reminder',
    fields: [
      { name: 'title', label: 'What', required: true, list: ['Dividend', 'Board meeting', 'Director\'s loan repayment', 'Pay accountant', 'VAT return', 'Payroll (RTI)', 'Annual general meeting', 'Company accounts due', 'Confirmation statement due', 'Corporation Tax due', 'Inventory check', 'Property inspection', 'Rent review', 'Gutters cleared', 'Licence condition works', 'Council tax review'] },
      { name: 'date', label: 'Date', type: 'date', required: true },
      { name: 'repeat', label: 'Repeat', type: 'select', options: { none: 'Once', monthly: 'Every month', yearly: 'Every year' } },
      { name: 'propertyId', label: 'Property', type: 'select', options: () => ({ '': 'Portfolio / not one property', ...Object.fromEntries(data.properties.map((x) => [x.id, x.name])) }) },
      { name: 'companyId', label: 'Company', type: 'select', options: () => ({ '': 'Not a company activity', ...Object.fromEntries(data.companies.map((c) => [c.id, c.name])) }), show: () => data.companies.length > 0 },
      { name: 'amount', label: 'Amount', type: 'number', prefix: '£', help: 'Optional, e.g. a dividend', show: (v) => !!v.companyId },
      { name: 'done', label: 'Done', type: 'check', show: (v) => v.repeat === 'none' && !isNew },
      { name: 'notes', label: 'Notes', type: 'textarea' },
    ],
    values: d || { repeat: 'none', propertyId: pid || '', companyId: companyId || '', date: addDays(today(), 30) },
    onSave: (v) => { if (isNew) data.dates.push({ id: uid(), ...v }); else Object.assign(d, v); },
    onDelete: d ? () => { data.dates = data.dates.filter((x) => x.id !== d.id); } : null,
    deleteLabel: 'Delete reminder',
  });
}

// ---------- export ----------
async function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const file = new File([blob], filename, { type: mime });
  if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function exportCSV() {
  const t = today();
  const rows = [['property', 'address', 'nation', 'ownership', 'let_as', 'value', 'rent_month', 'mortgage_balance', 'net_cashflow_year', 'paperwork_score', 'overdue_or_missing']];
  for (const p of data.properties) {
    const cf = propertyCashflow(p, data, t);
    const reqs = propertyRequirements(p, data, t);
    rows.push([p.name, p.address, NATIONS[p.nation], ownerLabel(p.ownership), hmoStatus(p).isHMO ? 'HMO' : 'Single let', num(p.value), num(p.rent), cf.balance, Math.round(cf.net), complianceScore(reqs), reqs.filter((r) => r.status === 'overdue' || r.status === 'missing').map((r) => r.title).join('; ')]);
  }
  rows.push([]);
  rows.push(['date', 'property', 'what', 'type', 'status']);
  for (const e of buildEvents(data, t)) rows.push([e.date, prop(e.propertyId)?.name || '', e.title, e.kind, e.status]);
  rows.push([]);
  rows.push(['contact', 'company', 'trades', 'phone', 'email', 'accreditation', 'properties', 'notes']);
  for (const c of data.contacts) rows.push([c.name, c.company, (c.trades || []).map((x) => TRADES[x]).join('; '), c.phone, c.email, c.accreditation, (c.propertyIds || []).map((id) => prop(id)?.name).join('; ') || 'All', c.notes]);
  rows.push([]);
  rows.push(['tenant', 'property', 'room', 'phone', 'email', 'moved_in', 'moved_out', 'emergency_contact', 'emergency_phone', 'right_to_rent_checked', 'right_to_rent_follow_up']);
  for (const x of data.tenants) rows.push([x.name, prop(x.propertyId)?.name || '', x.room, x.phone, x.email, x.moveIn, x.moveOut, x.emergencyName, x.emergencyPhone, x.r2rChecked, x.r2rFollowUp]);
  rows.push([]);
  rows.push(['job', 'property', 'status', 'priority', 'who', 'reported', 'booked', 'done', 'quote', 'cost']);
  for (const j of sortJobs(data.jobs)) rows.push([j.title, prop(j.propertyId)?.name || '', JOB_STATUS[j.status] || '', JOB_PRIORITY[j.priority] || '', contactName(j.contactId, j.by), j.reported, j.booked, j.doneDate, j.quote, j.cost]);
  download(`landlord-hub-${t}.csv`, toCSV(rows), 'text/csv');
}

// ---------- notifications (while the app is open) ----------
async function notifyDue() {
  if (!data.settings.notify || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const t = today();
  const leads = data.settings.leadDays;
  const msgs = [];
  for (const e of buildEvents(data, t)) {
    const d = daysBetween(t, e.date);
    if (d < -30) continue;
    const hit = d < 0 ? 'overdue' : [...(e.lead || leads), 0].filter((n) => d <= n).sort((a, b) => a - b)[0];
    if (hit === undefined) continue;
    const key = `${e.uid}|${e.date}`;
    if (data.settings.notified[key] === String(hit)) continue;
    data.settings.notified[key] = String(hit);
    msgs.push(`${e.propertyId ? `${prop(e.propertyId)?.name}: ` : ''}${e.title} ${d < 0 ? '(overdue)' : relDays(e.date, t)}`);
  }
  if (!msgs.length) return;
  save();
  const reg = await navigator.serviceWorker?.getRegistration?.();
  const title = msgs.length === 1 ? 'Landlord Hub' : `Landlord Hub: ${msgs.length} reminders`;
  const opts = { body: msgs.slice(0, 4).join('\n') + (msgs.length > 4 ? `\n…and ${msgs.length - 4} more` : ''), icon: 'icons/icon-192.png', tag: 'landlord-hub' };
  if (reg?.showNotification) reg.showNotification(title, opts); else new Notification(title, opts);
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const href = e.target.closest('[data-href]');
  if (href) { location.hash = href.dataset.href; return; }
  const df = e.target.closest('[data-datefilter]');
  if (df) { dateFilter = df.dataset.datefilter; rerender(); return; }
  const jf = e.target.closest('[data-jobfilter]');
  if (jf) { jobFilter = jf.dataset.jobfilter; rerender(); return; }
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT') return;
  const { act, pid, id, type, field } = el.dataset;
  const t = today();
  switch (act) {
    case 'add-property': editProperty(); break;
    case 'edit-property': editProperty(prop(pid)); break;
    case 'delete-property': {
      const p = prop(pid);
      if (p && confirm(`Delete ${p.name} and everything recorded for it?`)) { removeProperty(data, pid); save(); location.hash = '#/properties'; toast('Deleted.'); }
      break;
    }
    case 'edit-tenancy': editTenancy(prop(pid)); break;
    case 'record': editRecord(null, { pid, type }); break;
    case 'edit-record': editRecord(data.records.find((r) => r.id === id)); break;
    case 'tick-prop': { const p = prop(pid); p[field] = !p[field]; save(); rerender(); break; }
    case 'tick-ll': { if (data.done[id]) delete data.done[id]; else data.done[id] = t; save(); rerender(); break; }
    case 'add-mortgage': editMortgage(null, pid); break;
    case 'edit-mortgage': editMortgage(data.mortgages.find((m) => m.id === id)); break;
    case 'remo-add-deal': editRemoDeal(data.mortgages.find((m) => m.id === id)); break;
    case 'remo-edit-deal': { const m = data.mortgages.find((x) => x.id === id); editRemoDeal(m, (m?.reOptions || []).find((o) => o.id === el.dataset.opt)); break; }
    case 'remo-progress': editRemoProgress(data.mortgages.find((m) => m.id === id)); break;
    case 'remo-choose': { const m = data.mortgages.find((x) => x.id === id); m.reChosen = el.dataset.opt; save(); rerender(); toast('Deal chosen: cash flow now uses its rate.'); break; }
    case 'remo-complete': {
      const m = data.mortgages.find((x) => x.id === id);
      if (!confirm('Has the new deal started? The current deal moves to past deals.')) break;
      if (completeRemortgage(m, today())) { save(); rerender(); toast('Mortgage updated to the new deal.'); }
      break;
    }
    case 'add-insurance': editInsurance(null, pid); break;
    case 'edit-insurance': editInsurance(data.insurances.find((i) => i.id === id)); break;
    case 'add-cost': editCost(null, pid); break;
    case 'edit-cost': editCost(data.costs.find((c) => c.id === id)); break;
    case 'add-date': editDate(null, pid, el.dataset.company); break;
    case 'add-tenant': editTenant(null, pid); break;
    case 'proj-reset': delete data.settings.proj; save(); rerender(); break;
    case 'edit-tenant': editTenant(data.tenants.find((x) => x.id === id)); break;
    case 'add-company': editCompany(); break;
    case 'edit-company': editCompany(data.companies.find((c) => c.id === id)); break;
    case 'add-todo': editTodo(null, pid); break;
    case 'edit-todo': editTodo(data.todos.find((x) => x.id === id)); break;
    case 'todo-clear': {
      const done = data.todos.filter((x) => x.done);
      if (!done.length || !confirm(`Remove ${done.length} done item${done.length === 1 ? '' : 's'}?`)) break;
      data.todos = data.todos.filter((x) => !x.done); save(); rerender();
      toast('Cleared.', { label: 'Undo', run: () => { data.todos.push(...done); save(); rerender(); } });
      break;
    }
    case 'mail-test': mailTest(); break;
    case 'add-job': editJob(null, pid); break;
    case 'edit-job': editJob(data.jobs.find((j) => j.id === id)); break;
    case 'job-next': {
      const j = data.jobs.find((x) => x.id === id);
      const next = j && NEXT_STATUS[j.status || 'reported'];
      if (!next) break;
      // Booking needs a date and finishing needs a cost, so open the form at the next step.
      if (next[0] === 'booked' || next[0] === 'done') { editJob(j, null, { status: next[0], ...(next[0] === 'done' ? { doneDate: j.doneDate || today() } : {}) }); break; }
      j.status = next[0]; save(); rerender(); toast(`${j.title}: ${JOB_STATUS[next[0]]}.`);
      break;
    }
    case 'add-contact': editContact(null, pid); break;
    case 'edit-contact': editContact(data.contacts.find((c) => c.id === id)); break;
    case 'edit-date': editDate(data.dates.find((d) => d.id === id)); break;
    case 'ics': {
      const ev = buildEvents(data, t).filter((x) => x.date >= addDays(t, -1));
      if (!ev.length) { toast('No dates to add yet.'); break; }
      await download('landlord-hub.ics', toICS(data, ev), 'text/calendar');
      break;
    }
    case 'backup':
      await download(`landlord-hub-backup-${t}.json`, JSON.stringify(data, null, 1), 'application/json');
      data.settings.lastBackup = t; save(); rerender();
      break;
    case 'csv': exportCSV(); break;
    case 'example':
      data = exampleData(t);
      data.settings.lastBackup = t;
      save(); location.hash = '#/home'; route();
      toast('Example properties loaded. Erase them in Settings when you\'re ready.');
      break;
    case 'erase':
      if (confirm(share.pid
        ? 'Erase every property, record and setting for BOTH of you? It\'s shared, so this deletes the shared copy too. Make a backup first if you might need them.'
        : 'Erase every property, record and setting on this device? Make a backup first if you might need them.')) { data = defaultData(); save(); location.hash = '#/home'; route(); }
      break;
    case 'share-create': {
      shareBusy = true;
      const name = $('input[name="devname"]')?.value.trim() || '';
      rerender();
      try {
        const key = cloud.newKey();
        const { pid: p } = await cloud.create(sharedMeta(data), name, key);
        share = cloud.setSync({ pid: p, name, key });
        setBase(fromShared(sharedMeta(data), [], data.settings));
        localStorage.removeItem(DIRTY_KEY);
        save(); // uploads every property, policy, certificate…
        setBase(JSON.parse(JSON.stringify(data)));
        startSync();
        toast('Shared. Copy the invite link and send it to your partner.');
      } catch (err) { toast(err.message || 'Could not share. Are you online?'); }
      shareBusy = false; rerender();
      break;
    }
    case 'share-join': doJoin(el.dataset.pid, el.dataset.code, el.dataset.key || ''); break;
    case 'share-join-paste': {
      const inv = cloud.parseInvite($('input[name="invite"]')?.value);
      if (!inv) { toast('That doesn\'t look like an invite link.'); break; }
      if (!data.properties.length || confirm('Replace what\'s on this device with the shared portfolio?')) doJoin(inv.pid, inv.code, inv.key);
      break;
    }
    case 'share-copy': {
      const v = $('#invite-link')?.value || '';
      if (!/^https?:/.test(v)) break;
      try { await navigator.clipboard.writeText(v); toast('Invite link copied.'); } catch { $('#invite-link').select(); toast('Select the link and copy it.'); }
      break;
    }
    case 'share-newcode':
      if (!confirm('Make a new invite link? The old link stops working (devices already in stay in).')) break;
      try { await cloud.newInvite(share.pid); fillShare(); toast('New invite link made.'); } catch (err) { toast(err.message); }
      break;
    case 'share-remove':
      if (!confirm('Remove this device? It keeps its own copy but stops seeing changes.')) break;
      try { await cloud.removeMember(share.pid, id); fillShare(); } catch (err) { toast(err.message); }
      break;
    case 'share-delete': {
      if (!confirm('Delete the shared copy for both of you?\n\nEverything stored in the cloud is deleted and every device stops sharing. Each device keeps its own copy as it is now. This can\'t be undone.')) break;
      const pid = share.pid;
      shareBusy = true; rerender();
      try {
        if (mailAvailable()) await mailCall('/mail/forget', {}).catch(() => {}); // while still a member
        stopListen?.(); stopListen = null;
        const { gone } = await cloud.deleteShared(pid);
        share = cloud.setSync({ pid: '', key: '' });
        base = null; localStorage.removeItem(BASE_KEY); localStorage.removeItem(DIRTY_KEY);
        syncStatus = { state: 'local' };
        Object.assign(data.settings, { mailOn: false, mailSent: '', mailState: null });
        saveLocal();
        toast(gone ? 'Shared copy deleted. This device keeps its own copy.' : 'Shared copy deleted (publish the latest database rules to remove its last empty entry too). This device keeps its own copy.');
      } catch (err) {
        toast(err.message || 'Couldn\'t delete the shared copy. Try again when you\'re online.');
        if (share.pid) startSync();
      }
      shareBusy = false; rerender();
      break;
    }
    case 'share-leave':
      if (!confirm('Stop sharing on this device? It keeps a copy of everything as it is now; your partner keeps the shared portfolio.')) break;
      stopListen?.(); stopListen = null;
      share = cloud.setSync({ pid: '', key: '' });
      base = null; localStorage.removeItem(BASE_KEY); localStorage.removeItem(DIRTY_KEY);
      syncStatus = { state: 'local' };
      saveLocal(); rerender(); toast('This device is on its own now.');
      break;
    default: break;
  }
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.matches('[data-dateprop]')) { dateProp = el.value; rerender(); return; }
  if (el.matches('[data-jobprop]')) { jobProp = el.value; rerender(); return; }
  if (el.matches('[data-todoprop]')) { todoProp = el.value; rerender(); return; }
  if (el.matches('[data-todo]')) {
    const x = data.todos.find((y) => y.id === el.dataset.todo);
    if (!x) return;
    x.done = el.checked ? today() : '';
    save();
    el.closest('.todo')?.classList.toggle('is-done', el.checked);
    setTimeout(rerender, 350); // a moment to see the tick before it moves to Done
    if (el.checked) toast('Done ✓', { label: 'Undo', run: () => { x.done = ''; save(); rerender(); } });
    return;
  }
  if (el.matches('[data-act="mail-on"], [data-mailto], [data-mailhour], [data-maildetail]')) { mailSettingChanged(el); return; }
  if (el.matches('[data-contacttrade]')) { contactTrade = el.value; rerender(); return; }
  if (el.matches('[data-pasttenants]')) { showPastTenants = el.checked; rerender(); return; }
  if (el.matches('[data-proj]')) { save(); return; } // saved (and shared) when the slider is let go
  if (el.matches('[data-projprop]')) { projProp = el.value; rerender(); return; }
  if (el.matches('[data-na], [data-na-reason]')) {
    const p = prop(el.dataset.pid);
    if (!p) return;
    const id = el.dataset.req;
    const na = { ...(p.notRequired || {}) };
    if (el.matches('[data-na]')) { if (el.checked) na[id] = { at: today(), reason: '' }; else delete na[id]; }
    else if (na[id]) na[id] = { ...na[id], reason: el.value.trim() };
    if (Object.keys(na).length) p.notRequired = na; else delete p.notRequired;
    save();
    if (el.matches('[data-na-reason]')) { const sm = el.closest('details')?.querySelector('.na-reason'); if (sm) sm.textContent = el.value.trim(); return; }
    rerender();
    // Keep the item open so the reason can be typed straight away.
    const box = document.querySelector(`[data-na][data-pid="${CSS.escape(p.id)}"][data-req="${CSS.escape(id)}"]`)?.closest('details');
    if (box) { box.open = true; box.scrollIntoView({ block: 'nearest' }); box.querySelector('[data-na-reason]')?.focus(); }
    toast(el.checked ? 'Marked as not required.' : 'Back on the checklist.');
    return;
  }
  if (el.matches('[data-act="restore"]')) {
    const f = el.files?.[0];
    if (!f) return;
    try {
      const next = parseBackup(await f.text());
      if (!confirm(`Replace everything on this device with the backup (${next.properties.length} properties)?`)) return;
      data = next; save(); toast('Backup restored.'); location.hash = '#/home'; route();
    } catch (err) { toast(err.message || 'Could not read that file.'); }
    return;
  }
  if (el.matches('[data-act="notify"]')) {
    if (el.checked) {
      const perm = await Notification.requestPermission();
      data.settings.notify = perm === 'granted';
      if (perm !== 'granted') toast('Notifications are blocked for this site.');
    } else data.settings.notify = false;
    save(); rerender(); notifyDue();
  }
});
document.addEventListener('input', (e) => {
  if (e.target.matches('[data-proj]')) {
    const k = e.target.dataset.proj, v = Number(e.target.value);
    data.settings.proj = { ...projAssumptions(data.settings), [k]: v };
    const o = document.getElementById(`proj-v-${k}`);
    if (o) o.textContent = sliderVal(k, v);
    drawProjection();
    return;
  }
  const sel = e.target.matches('[data-contactq]') ? '[data-contactq]' : e.target.matches('[data-tenantq]') ? '[data-tenantq]' : null;
  if (!sel) return;
  if (sel === '[data-contactq]') contactQuery = e.target.value; else tenantQuery = e.target.value;
  const pos = e.target.selectionStart;
  rerender();
  const box = $(sel);
  box.focus(); box.setSelectionRange(pos, pos);
});
document.addEventListener('submit', (e) => {
  if (e.target.matches('[data-todoquick]')) {
    e.preventDefault();
    const title = e.target.elements.title.value.trim();
    if (!title) { e.target.elements.title.focus(); return; }
    data.todos.push({ id: uid(), title, propertyId: e.target.dataset.pid || '', added: today() });
    save(); rerender();
    $('[data-todoquick] input')?.focus();
    toast('Added. Tap it to add a date or details.');
    return;
  }
  if (e.target.id !== 'settings-form') return;
  e.preventDefault();
  const f = e.target.elements;
  const s = data.settings;
  s.people = [{ name: f.p0.value.trim() || 'You', otherIncome: num(f.i0.value) }, { name: f.p1.value.trim() || 'Partner', otherIncome: num(f.i1.value) }];
  s.defaultNation = f.defaultNation.value;
  s.warnDays = Math.max(1, Math.round(num(f.warnDays.value)) || 60);
  const leads = f.leadDays.value.split(/[,\s]+/).map((x) => Math.round(num(x))).filter((x) => x > 0 && x <= 730);
  s.leadDays = leads.length ? [...new Set(leads)].sort((a, b) => b - a) : [90, 30, 7];
  for (const k of ['voidPct', 'maintPct', 'refinanceRate', 'stressRate']) s[k] = num(f[k].value);
  save(); toast('Settings saved.'); rerender();
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { rerender(); notifyDue(); queueMail(); } });

startSync();
route();
notifyDue();
queueMail();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
