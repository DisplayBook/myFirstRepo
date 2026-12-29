// Landlord Hub: every date that matters, from certificates, licences, mortgages, insurance, tenancies,
// leases, tax and your own reminders, plus the calendar (.ics) export.
import { isDateKey, addMonths, addDays, daysBetween, dueStatus, nextYearly, num, chosenDeal, todoLead } from './logic.js';
import { propertyRequirements, landlordRequirements, recordLabel, mtdStatus, companyDeadlines } from './rules.js';

const pname = (data, id) => data.properties.find((p) => p.id === id)?.name || '';

/** All dated events from (today − 1 year) onwards, sorted by date. No end by default, so a 10-year EPC,
 *  a 5-year EICR, a mortgage term end or a lease dropping to 80 years decades away are all included. */
export function buildEvents(data, today, horizonMonths = 1200) {
  const warn = num(data.settings.warnDays) || 60;
  const end = addMonths(today, horizonMonths);
  const ev = [];
  const push = (e) => { if (isDateKey(e.date) && e.date <= end) ev.push({ status: dueStatus(e.date, today, warn), lead: data.settings.leadDays, ...e }); };

  for (const p of data.properties) {
    for (const r of propertyRequirements(p, data, today)) {
      if (!r.due || r.status === 'info' || r.status === 'na' || r.edit === 'tenants') continue; // per-tenant follow-ups are listed below
      push({
        uid: `req-${p.id}-${r.id}`, date: r.due, propertyId: p.id, kind: 'compliance', reqId: r.id,
        title: r.recordType === 'right-to-rent' ? 'Right to Rent follow-up check' : `${recordLabel(r.recordType)} expires`,
        detail: r.summary,
        ...(/licence/.test(r.recordType) ? { lead: [180, 90, 30] } : {}),
      });
    }
    if (isDateKey(p.tenancyEnd)) push({ uid: `ten-${p.id}`, date: p.tenancyEnd, propertyId: p.id, kind: 'tenancy', title: 'Fixed term / tenancy ends', detail: 'Decide whether to renew, agree new terms or give notice (on a valid ground). In England tenancies are periodic since 1 May 2026.' });
    if (isDateKey(p.rentReview)) push({ uid: `rent-${p.id}`, date: p.rentReview, propertyId: p.id, kind: 'tenancy', title: 'Rent review', detail: 'Rent can usually go up once a year with the right notice (section 13 in England, at least 2 months\' notice).' });
    if (p.tenure === 'leasehold' && isDateKey(p.leaseEnd)) {
      const at80 = addMonths(p.leaseEnd, -80 * 12);
      if (at80 >= addMonths(today, -12)) push({ uid: `lease80-${p.id}`, date: at80, propertyId: p.id, kind: 'lease', title: 'Lease drops to 80 years', detail: 'Extend the lease before this date: below 80 years the cost goes up sharply (marriage value).', lead: [365, 180, 90] });
    }
  }

  for (const m of data.mortgages) {
    const name = `${m.lender || 'Mortgage'}`;
    const chosen = chosenDeal(m);
    if (isDateKey(m.dealEnd)) push({ uid: `deal-${m.id}`, date: m.dealEnd, propertyId: m.propertyId, kind: 'mortgage', mortgageId: m.id, title: `${name}: fixed/deal rate ends`, detail: chosen ? `New deal arranged: ${chosen.lender || name} at ${num(chosen.rate)}%.` : 'Start comparing a product transfer or remortgage about 6 months before, so you don\'t roll onto the lender\'s standard variable rate.', lead: [180, 90, 30] });
    if (isDateKey(m.reOfferExpires)) push({ uid: `remo-offer-${m.id}`, date: m.reOfferExpires, propertyId: m.propertyId, kind: 'mortgage', mortgageId: m.id, title: `${name}: mortgage offer expires`, detail: 'Complete before the offer runs out, or ask the lender to extend it.', lead: [30, 7] });
    if (isDateKey(m.reCompletion)) push({ uid: `remo-start-${m.id}`, date: m.reCompletion, propertyId: m.propertyId, kind: 'mortgage', mortgageId: m.id, title: `${chosen?.lender || name}: new mortgage deal starts`, detail: 'Once it has gone through, mark the new deal as started so the rate, payment and deal end update.', lead: [7] });
    if (isDateKey(m.ercEnd) && m.ercEnd !== m.dealEnd) push({ uid: `erc-${m.id}`, date: m.ercEnd, propertyId: m.propertyId, kind: 'mortgage', title: `${name}: early repayment charges end` });
    if (isDateKey(m.termEnd)) push({ uid: `term-${m.id}`, date: m.termEnd, propertyId: m.propertyId, kind: 'mortgage', title: `${name}: mortgage term ends`, detail: m.type === 'repayment' ? 'The mortgage should be paid off by now.' : 'Interest-only: the full balance is due. Plan how you\'ll repay (sale, refinance or savings).', lead: [730, 365, 90] });
  }

  for (const i of data.insurances) {
    if (!isDateKey(i.renewal)) continue;
    const date = i.autoRenew ? nextYearly(i.renewal, today) : i.renewal;
    const ids = i.scope === 'portfolio' ? [] : (i.propertyIds || []);
    push({
      uid: `ins-${i.id}`, date, propertyId: ids.length === 1 ? ids[0] : null, kind: 'insurance',
      title: `${i.provider || 'Insurance'} renewal${ids.length > 1 ? ` (${ids.length} properties)` : ''}`,
      detail: 'Compare quotes, check the sum insured and that the policy still matches how the property is let.', lead: [45, 21, 7],
    });
  }

  for (const d of data.dates) {
    if (!isDateKey(d.date)) continue;
    if (d.repeat === 'yearly' || d.repeat === 'monthly') {
      let k = d.date, g = 0;
      const step = d.repeat === 'yearly' ? 12 : 1;
      const lastDone = d.doneUntil || '';
      while ((k < today || k <= lastDone) && g++ < 1000) k = addMonths(d.date, step * g);
      push({ uid: `date-${d.id}`, date: k, propertyId: d.propertyId || null, companyId: d.companyId || null, kind: d.companyId ? 'company' : 'custom', title: d.title, detail: d.notes, repeat: d.repeat, dateId: d.id, lead: d.lead || data.settings.leadDays });
    } else if (!d.done) {
      push({ uid: `date-${d.id}`, date: d.date, propertyId: d.propertyId || null, companyId: d.companyId || null, kind: d.companyId ? 'company' : 'custom', title: d.title, detail: d.notes, dateId: d.id, lead: d.lead || data.settings.leadDays });
    }
  }

  // Your to-do list: open items with a date.
  for (const x of data.todos || []) {
    if (!x.done && isDateKey(x.due)) push({ uid: `todo-${x.id}`, date: x.due, propertyId: x.propertyId || null, kind: 'todo', title: x.title, detail: x.notes, todoId: x.id, lead: todoLead(x) });
  }

  // Tenants moving out, and Right to Rent follow-up checks.
  for (const t of data.tenants || []) {
    const where = t.room ? `${t.name} (${t.room})` : t.name;
    if (isDateKey(t.moveOut) && t.moveOut >= addMonths(today, -1)) push({ uid: `out-${t.id}`, date: t.moveOut, propertyId: t.propertyId, kind: 'tenancy', tenantId: t.id, title: `${where} moves out`, detail: 'Check-out inspection, meter readings, return the deposit within 10 days of agreeing deductions, and re-let.' });
    if (isDateKey(t.r2rFollowUp)) push({ uid: `r2r-${t.id}`, date: t.r2rFollowUp, propertyId: t.propertyId, kind: 'compliance', tenantId: t.id, title: `Right to Rent follow-up: ${where}`, lead: [60, 28, 7] });
  }

  // Company filings and payments, and the company's own activities (dates with a companyId).
  for (const c of data.companies || []) {
    for (const d of companyDeadlines(c, data, today)) {
      if (d.due) push({ uid: `co-${c.id}-${d.id}`, date: d.due, kind: 'company', companyId: c.id, title: `${c.name}: ${d.title}`, detail: `${d.summary} ${d.detail || ''}`.trim(), lead: [60, 30, 7] });
    }
  }

  // Maintenance visits that are booked.
  for (const j of data.jobs || []) {
    if (j.status === 'done' || !isDateKey(j.booked)) continue;
    const who = (data.contacts || []).find((c) => c.id === j.contactId)?.name || j.by || '';
    push({ uid: `job-${j.id}`, date: j.booked, propertyId: j.propertyId, kind: 'job', jobId: j.id, title: `${j.title || 'Maintenance'}${who ? ` (${who})` : ''}`, detail: j.details, lead: [1] });
  }

  // Landlord-level: registrations, ATED…
  for (const r of landlordRequirements(data, today)) {
    if (r.due) push({ uid: `ll-${r.id}`, date: r.due, kind: r.id === 'ated' ? 'tax' : 'compliance', title: r.id === 'ated' ? 'ATED return due' : `${r.title} expires`, detail: r.summary });
  }

  // Tax calendar for properties in your own names.
  if (data.properties.some((p) => p.ownership && p.ownership !== 'company')) {
    const y = +today.slice(0, 4);
    for (const yr of [y, y + 1, y + 2]) {
      push({ uid: `sa-jan-${yr}`, date: `${yr}-01-31`, kind: 'tax', title: 'Self Assessment: return, balancing payment and 1st payment on account', lead: [60, 14, 3] });
      push({ uid: `sa-jul-${yr}`, date: `${yr}-07-31`, kind: 'tax', title: 'Self Assessment: 2nd payment on account', lead: [30, 7] });
    }
    if (mtdStatus(data, today).some((m) => m.total > 50000)) {
      for (const yr of [y, y + 1, y + 2]) {
        for (const md of ['02-07', '05-07', '08-07', '11-07']) {
          const k = `${yr}-${md}`;
          if (k >= '2026-08-07') push({ uid: `mtd-${k}`, date: k, kind: 'tax', title: 'Making Tax Digital: quarterly update due', lead: [14, 3] });
        }
      }
    }
  }

  // Keep the past year only (older is noise), then sort.
  return ev.filter((e) => e.date >= addMonths(today, -12) && !(e.kind === 'tax' && e.date < today))
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/** What needs doing now: overdue or missing legal items, overdue dates and expired policies. */
export function attention(data, today) {
  const out = [];
  for (const p of data.properties) {
    for (const r of propertyRequirements(p, data, today)) {
      if (r.status === 'overdue' || r.status === 'missing') out.push({ ...r, propertyId: p.id, where: p.name });
    }
  }
  for (const r of landlordRequirements(data, today)) if (r.status === 'overdue' || r.status === 'missing') out.push({ ...r, where: 'You as landlord' });
  for (const c of data.companies || []) {
    for (const d of companyDeadlines(c, data, today)) if (d.status === 'overdue') out.push({ ...d, id: `co-${c.id}-${d.id}`, where: c.name, companyId: c.id });
  }
  // Urgent jobs not yet booked, and booked visits whose date has passed without the job being done.
  for (const j of data.jobs || []) {
    if (j.status === 'done') continue;
    const where = data.properties.find((p) => p.id === j.propertyId)?.name || '';
    if (j.priority === 'urgent' && j.status === 'reported') out.push({ id: `job-${j.id}`, jobId: j.id, propertyId: j.propertyId, where, status: 'overdue', level: 'law', title: `Urgent repair not booked: ${j.title}`, summary: 'Urgent repairs (no heating or hot water, leaks, electrical danger, security) should be fixed quickly: landlords must keep the structure, heating, water, gas and electrics in repair.' });
    else if (isDateKey(j.booked) && j.booked < today) out.push({ id: `job-${j.id}`, jobId: j.id, propertyId: j.propertyId, where, status: 'missing', level: 'advised', title: `Was this done? ${j.title}`, summary: `Booked for ${j.booked}. Update the job when it's finished.` });
  }
  // Mortgage deals ending soon with nothing arranged.
  for (const m of data.mortgages || []) {
    if (!isDateKey(m.dealEnd)) continue;
    const days = daysBetween(today, m.dealEnd);
    const where = data.properties.find((p) => p.id === m.propertyId)?.name || '';
    const arranged = chosenDeal(m) && (m.reStatus === 'applied' || m.reStatus === 'offer');
    if (days < 0 && days >= -365 && chosenDeal(m)) out.push({ id: `remo-${m.id}`, mortgageId: m.id, propertyId: m.propertyId, where, status: 'missing', level: 'advised', title: `Has the new mortgage deal started? ${m.lender || ''}`.trim(), summary: `The deal ended ${m.dealEnd}. Mark the new deal as started so the rate and payments update.` });
    else if (days < 0 && days >= -365) out.push({ id: `remo-${m.id}`, mortgageId: m.id, propertyId: m.propertyId, where, status: 'overdue', level: 'advised', title: `Mortgage deal has ended: ${m.lender || 'mortgage'}`, summary: 'You may be paying the lender\'s revert rate. Arrange a new deal, or update the mortgage if you already have.' });
    else if (days >= 0 && days <= 90 && !arranged) out.push({ id: `remo-${m.id}`, mortgageId: m.id, propertyId: m.propertyId, where, status: 'missing', level: 'advised', title: `Remortgage not arranged: ${m.lender || 'mortgage'}`, due: m.dealEnd, summary: 'The deal ends within 3 months. A product transfer can usually be booked 3 to 6 months ahead; a remortgage takes 4 to 8 weeks.' });
  }
  const rank = { overdue: 0, missing: 1 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || (a.level === 'law' ? -1 : 1));
}

/** Score 0–100 for how complete a property's paperwork is (legal and licence items only). */
export function complianceScore(reqs) {
  const counted = reqs.filter((r) => (r.level === 'law' || r.level === 'licence') && r.status !== 'info' && r.status !== 'na');
  if (!counted.length) return 100;
  const pts = { ok: 1, due: 0.8, todo: 0.5, missing: 0, overdue: 0 };
  return Math.round(100 * counted.reduce((a, r) => a + (pts[r.status] ?? 0), 0) / counted.length);
}

// ---------- calendar export ----------
const icsEsc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  // RFC 5545: lines of at most 75 octets; continuation lines start with a space.
  const out = [];
  let cur = '';
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > 74) { out.push(cur); cur = ` ${ch}`; } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n');
}
/** An .ics calendar of upcoming events, each with alarms `lead` days before (9am-ish on all-day events). */
export function toICS(data, events, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Landlord Hub//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Landlord Hub'];
  for (const e of events) {
    const where = e.propertyId ? pname(data, e.propertyId) : '';
    const d = e.date.replace(/-/g, '');
    lines.push('BEGIN:VEVENT', `UID:${e.uid}-${d}@landlord-hub`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(e.date, 1).replace(/-/g, '')}`,
      `SUMMARY:${icsEsc(where ? `${where}: ${e.title}` : e.title)}`);
    if (e.detail) lines.push(`DESCRIPTION:${icsEsc(e.detail)}`);
    if (where) lines.push(`LOCATION:${icsEsc(data.properties.find((p) => p.id === e.propertyId)?.address || where)}`);
    if (e.repeat === 'yearly') lines.push('RRULE:FREQ=YEARLY');
    if (e.repeat === 'monthly') lines.push('RRULE:FREQ=MONTHLY');
    for (const n of [...new Set([...(e.lead || []), 0])].sort((a, b) => b - a)) {
      // All-day events start at midnight, so 9am n days before is −(n−1) days and 15 hours; on the day it's +9 hours.
      const trigger = n === 0 ? 'PT9H' : n === 1 ? '-PT15H' : `-P${n - 1}DT15H`;
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(n ? `${e.title} in ${n} days` : `${e.title} today`)}`, `TRIGGER:${trigger}`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
