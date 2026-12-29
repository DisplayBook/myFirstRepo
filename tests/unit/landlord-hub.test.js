import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, dueStatus, mortgagePayment, propertyCashflow, parseBackup, defaultData, removeProperty, forecast, diffData, applyDiff, fromShared, toDocs, sharedMeta, isCurrentTenant, tenantsOf, sortTodos, todoLead, projAssumptions, projectPortfolio, waNumber, waCapable, waFor, waLink, dealCost, compareDeals, nextPayment, completeRemortgage, interestOver } from '../../landlord-hub/js/logic.js';
import { hmoStatus, propertyRequirements, landlordRequirements, mtdStatus, insuranceReview, recordExpiry, companyDeadlines } from '../../landlord-hub/js/rules.js';
import { buildEvents, attention, toICS, complianceScore } from '../../landlord-hub/js/agenda.js';
import { exampleData } from '../../landlord-hub/js/example.js';

const T = '2026-12-18';
const base = (extra = {}) => ({ ...defaultData(), ...extra });
const P = (x) => ({ id: 'p1', name: 'P', nation: 'england', occupancy: 'let', letting: 'single', ...x });
const req = (p, d, id) => propertyRequirements(p, d, T).find((r) => r.id === id);

test('dates: month arithmetic and due status', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-12-18', 12), '2027-12-18');
  assert.equal(dueStatus('2026-12-17', T), 'overdue');
  assert.equal(dueStatus('2027-01-20', T, 60), 'due');
  assert.equal(dueStatus('2027-06-01', T, 60), 'ok');
});

test('HMO licensing differs by nation', () => {
  assert.deepEqual([hmoStatus(P({ occupants: 4, households: 4 })).isHMO, hmoStatus(P({ occupants: 4, households: 4 })).mandatory], [true, false]);
  assert.equal(hmoStatus(P({ occupants: 5, households: 2 })).mandatory, true);
  assert.equal(hmoStatus(P({ occupants: 3, households: 1 })).isHMO, false);
  assert.equal(hmoStatus(P({ nation: 'wales', occupants: 5, households: 5, storeys: 2 })).mandatory, false);
  assert.equal(hmoStatus(P({ nation: 'wales', occupants: 5, households: 5, storeys: 3 })).mandatory, true);
  assert.equal(hmoStatus(P({ nation: 'scotland', occupants: 3, households: 3 })).mandatory, true);
  assert.equal(hmoStatus(P({ occupants: 4, households: 4, additionalArea: true })).additional, true);
  assert.equal(hmoStatus(P({ selectiveArea: true })).selective, true);
});

test('certificates: missing, due, overdue; expiry from interval', () => {
  const p = P({ hasGas: true });
  assert.equal(req(p, base(), 'gas').status, 'missing');
  assert.equal(req(p, base({ records: [{ id: 'r', propertyId: 'p1', type: 'gas', issued: '2026-01-10' }] }), 'gas').status, 'due');
  assert.equal(req(p, base({ records: [{ id: 'r', propertyId: 'p1', type: 'gas', issued: '2025-11-01' }] }), 'gas').status, 'overdue');
  assert.equal(recordExpiry({ type: 'eicr', issued: '2024-03-01' }), '2029-03-01');
  assert.equal(recordExpiry({ type: 'eicr', issued: '2024-03-01', expires: '2027-03-01' }), '2027-03-01');
  assert.equal(req(P({}), base(), 'gas'), undefined);
});

test('EPC below E blocks letting in England', () => {
  const r = req(P({}), base({ records: [{ id: 'r', propertyId: 'p1', type: 'epc', issued: '2024-01-01', rating: 'F' }] }), 'epc');
  assert.equal(r.status, 'overdue');
  assert.match(r.note, /below the legal minimum/);
});

test('Right to Rent only in England; deposit late protection flagged', () => {
  assert.ok(req(P({}), base(), 'right-to-rent'));
  assert.equal(req(P({ nation: 'scotland' }), base(), 'right-to-rent'), undefined);
  const late = req(P({ deposit: 1000, tenancyStart: '2026-01-01', depositProtected: '2026-03-01', prescribedInfo: true }), base(), 'deposit');
  assert.equal(late.status, 'overdue');
  const ok = req(P({ deposit: 1000, tenancyStart: '2026-01-01', depositProtected: '2026-01-10', prescribedInfo: true }), base(), 'deposit');
  assert.equal(ok.status, 'ok');
});

test('alarms must be tested since the current tenancy started', () => {
  const d = base({ records: [{ id: 'r', propertyId: 'p1', type: 'alarms', issued: '2025-01-01' }] });
  assert.equal(req(P({ tenancyStart: '2026-06-01' }), d, 'alarms').status, 'missing');
  assert.equal(req(P({ tenancyStart: '2024-06-01' }), d, 'alarms').status, 'ok');
});

test('lease under 80 years is flagged', () => {
  assert.equal(req(P({ tenure: 'leasehold', leaseEnd: '2100-01-01' }), base(), 'lease').status, 'overdue');
  assert.equal(req(P({ tenure: 'leasehold', leaseEnd: '2200-01-01' }), base(), 'lease').status, 'info');
});

test('Making Tax Digital thresholds, joint rent split', () => {
  const d = base({ properties: [P({ ownership: 'joint', rent: 5000 }), P({ id: 'p2', ownership: 'me', rent: 2000 })] });
  const [me, partner] = mtdStatus(d, T);
  assert.equal(me.total, 54000);
  assert.match(me.text, /from 6 April 2026/);
  assert.equal(partner.total, 30000);
  assert.match(partner.text, /from 6 April 2028/); // £30,000 is not over £30,000, but is over £20,000
});

test('Wales needs Rent Smart Wales; company over £500k needs ATED', () => {
  const ll = landlordRequirements(base({ properties: [P({ nation: 'wales' }), P({ id: 'p2', ownership: 'company', value: 600000 })] }), T);
  assert.ok(ll.find((r) => r.id === 'rsw-reg'));
  const ated = ll.find((r) => r.id === 'ated');
  assert.equal(ated.due, '2027-04-30');
});

test('mortgage payments and cash flow', () => {
  assert.equal(Math.round(mortgagePayment({ balance: 120000, rate: 5, type: 'io' }, T)), 500);
  assert.equal(mortgagePayment({ balance: 120000, rate: 5, payment: 640 }, T), 640);
  const rep = mortgagePayment({ balance: 100000, rate: 6, type: 'repayment', termEnd: addMonths(T, 300) }, T);
  assert.ok(Math.abs(rep - 644.3) < 1);
  const d = base({
    properties: [P({ rent: 1000, value: 200000, voidPct: 0, maintPct: 10, agentPct: 10 })],
    mortgages: [{ id: 'm', propertyId: 'p1', balance: 100000, rate: 6, type: 'io' }],
    insurances: [{ id: 'i', propertyIds: ['p1', 'x'], premium: 400 }],
    costs: [{ id: 'c', propertyId: 'p1', amount: 50, freq: 'month' }],
  });
  const cf = propertyCashflow(d.properties[0], d, T);
  assert.equal(cf.gross, 12000);
  assert.equal(cf.net, 12000 - 1200 - 1200 - 6000 - 200 - 600);
  assert.equal(cf.ltv, 0.5);
});

test('forecast puts annual premiums in their renewal month', () => {
  const d = base({ properties: [P({ rent: 1000 })], insurances: [{ id: 'i', propertyIds: ['p1'], premium: 600, renewal: '2027-03-10' }] });
  const f = forecast(d, T, 6);
  assert.equal(f.length, 6);
  const mar = f.find((m) => m.month === '2027-03');
  assert.ok(mar.out >= 600 && mar.events.length === 1);
});

test('insurance review spots missing buildings cover and under-insurance', () => {
  const d = base({ mortgages: [{ id: 'm', propertyId: 'p1', balance: 1 }] });
  assert.match(insuranceReview(P({}), d, T).gaps[0].text, /lender requires/);
  d.insurances = [{ id: 'i', propertyIds: ['p1'], covers: ['buildings', 'liability'], sumInsured: 100000 }];
  assert.ok(insuranceReview(P({ rebuildCost: 150000 }), d, T).gaps.some((g) => /under-insurance/.test(g.text)));
});

test('example portfolio: events, attention list and calendar', () => {
  const d = exampleData(T);
  const ev = buildEvents(d, T);
  assert.ok(ev.some((e) => e.kind === 'mortgage') && ev.some((e) => e.kind === 'insurance') && ev.some((e) => e.kind === 'tax'));
  assert.ok(ev.every((e, i) => i === 0 || ev[i - 1].date <= e.date));
  assert.ok(attention(d, T).some((a) => a.id === 'fire-risk'));
  const ics = toICS(d, ev.filter((e) => e.date >= T));
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  assert.match(ics, /TRIGGER:-P6DT15H/);
});

test('backup round trip and removing a property removes its records', () => {
  const d = exampleData(T);
  const back = parseBackup(JSON.stringify(d));
  assert.equal(back.properties.length, 3);
  assert.throws(() => parseBackup('{"x":1}'));
  removeProperty(back, 'ex-hmo');
  assert.ok(!back.records.some((r) => r.propertyId === 'ex-hmo'));
  assert.ok(!back.insurances.some((i) => (i.propertyIds || []).includes('ex-hmo')));
});

test('sync: diff lists only what changed, and shared data round-trips', () => {
  const a = exampleData(T);
  const b = JSON.parse(JSON.stringify(a));
  assert.deepEqual(diffData(a, b), { sets: [], deletes: [], meta: null });
  b.properties[0].rent = 1200;
  b.records = b.records.filter((r) => r.id !== 'ex-r1');
  b.settings.warnDays = 30;
  b.settings.notify = true; // device-only: never shared
  const d = diffData(a, b);
  assert.deepEqual(d.sets.map((x) => x.id), ['ex-oak']);
  assert.equal(d.sets[0].doc._k, 'property');
  assert.deepEqual(d.deletes, ['ex-r1']);
  assert.equal(d.meta.settings.warnDays, 30);
  assert.ok(!('notify' in d.meta.settings));
  // mortgages and policies have their own `kind` field: it must survive the trip
  const back = fromShared(sharedMeta(a), Object.values(toDocs(a)), { notify: true });
  assert.equal(back.mortgages.find((m) => m.id === 'ex-m3').kind, 'hmo');
  assert.equal(back.insurances.find((i) => i.id === 'ex-i4').kind, 'hmo');
  assert.equal(back.settings.notify, true);
  assert.deepEqual(diffData(a, back), { sets: [], deletes: [], meta: null });
});

test('sync: my edits stay on top of a partner\'s update to something else', () => {
  const base = exampleData(T);
  const mine = JSON.parse(JSON.stringify(base));
  mine.properties.find((p) => p.id === 'ex-flat').tenants = 'New tenant';
  const theirs = JSON.parse(JSON.stringify(base));
  theirs.properties.find((p) => p.id === 'ex-oak').rent = 1300;
  theirs.dates.push({ id: 'new', title: 'Gutters', date: '2027-03-01' });
  const merged = applyDiff(theirs, diffData(base, mine));
  assert.equal(merged.properties.find((p) => p.id === 'ex-flat').tenants, 'New tenant');
  assert.equal(merged.properties.find((p) => p.id === 'ex-oak').rent, 1300);
  assert.ok(merged.dates.some((x) => x.id === 'new'));
  // and deleting on one side removes it
  const del = JSON.parse(JSON.stringify(base));
  del.costs = [];
  assert.equal(applyDiff(theirs, diffData(base, del)).costs.length, 0);
});

test('tenants: current list, per-tenant Right to Rent and move-out events', () => {
  const p = P({ letting: 'hmo', tenancyStart: '2026-01-01' });
  const d = base({ properties: [p], tenants: [
    { id: 't1', propertyId: 'p1', name: 'A', room: 'Room 2', r2rChecked: '2025-12-20' },
    { id: 't2', propertyId: 'p1', name: 'B', room: 'Room 1' },
    { id: 't3', propertyId: 'p1', name: 'Old', moveOut: '2026-06-01' },
    { id: 't4', propertyId: 'p1', name: 'Kid', child: true },
  ] });
  assert.equal(isCurrentTenant(d.tenants[2], T), false);
  assert.deepEqual(tenantsOf(d, 'p1', T).map((x) => x.name), ['B', 'A', 'Kid']);
  let r = req(p, d, 'right-to-rent');
  assert.equal(r.status, 'missing');
  assert.match(r.note, /B/);
  assert.doesNotMatch(r.note, /Kid|Old/);
  d.tenants[1].r2rChecked = '2025-12-21';
  d.tenants[1].r2rFollowUp = '2027-01-10';
  r = req(p, d, 'right-to-rent');
  assert.equal(r.status, 'due');
  assert.equal(r.due, '2027-01-10');
  d.tenants[0].moveOut = '2027-02-01';
  const ev = buildEvents(d, T);
  assert.ok(ev.some((e) => e.uid === 'r2r-t2' && e.date === '2027-01-10'));
  assert.ok(ev.some((e) => e.uid === 'out-t1' && e.tenantId === 't1'));
  assert.ok(!ev.some((e) => /undefined/.test(e.title)));
  // removing the property removes its tenants
  removeProperty(d, 'p1');
  assert.equal(d.tenants.length, 0);
});

test('company: statutory deadlines, ticking them off, and events', () => {
  const c = { id: 'c1', name: 'Co Ltd', yearEnd: '03-31', incorporated: '2021-02-10' };
  const d = base({ companies: [c] });
  const by = (id) => companyDeadlines(c, d, T).find((x) => x.id === id);
  assert.equal(by('accounts').due, '2026-12-31');
  assert.equal(by('accounts').status, 'due');
  assert.equal(by('ct-pay').due, '2027-01-01');
  assert.equal(by('ct600').due, '2027-03-31');
  assert.equal(by('cs').due, '2027-02-24');
  assert.equal(by('idv').status, 'todo');
  d.done[by('accounts').tick] = T;
  assert.equal(by('accounts').due, '2027-12-31');
  const ev = buildEvents(d, T).filter((e) => e.companyId === 'c1');
  assert.ok(ev.some((e) => e.kind === 'company' && e.date === '2027-01-01'));
  // overdue filing shows on the attention list
  const late = base({ companies: [{ ...c, yearEnd: '02-28' }] });
  assert.ok(attention(late, '2026-12-18').some((a) => a.companyId === 'c1'));
});

test('example data has a company and tenants and no Right to Rent gaps', () => {
  const d = exampleData(T);
  assert.equal(d.companies.length, 1);
  assert.equal(d.properties.find((p) => p.id === 'ex-hmo').companyId, 'ex-co');
  assert.equal(tenantsOf(d, 'ex-hmo', T).length, 6);
  for (const p of d.properties) assert.notEqual(req(p, d, 'right-to-rent')?.status, 'missing');
  assert.equal(parseBackup(JSON.stringify(d)).tenants.length, d.tenants.length);
});

test('remortgage: deal costs include fees and rank deals fairly', () => {
  const m = { id: 'm1', propertyId: 'p1', lender: 'Old Bank', type: 'io', balance: 150000, rate: 2.89, dealEnd: '2027-05-18', svr: 7.99 };
  const feeDeal = { id: 'a', lender: 'Old Bank', rate: 4.79, fee: 1999, feeAdded: true, years: '5' };
  const noFee = { id: 'b', lender: 'New Bank', rate: 5.19, other: 500, years: '2' };
  const a = dealCost(m, feeDeal, T);
  assert.equal(a.start, '2027-05-18');
  assert.equal(a.months, 60);
  assert.equal(a.end, '2032-05-18');
  assert.equal(Math.round(a.payment), Math.round(151999 * 0.0479 / 12)); // fee added: interest on it too
  assert.equal(a.upfront, 0);
  assert.equal(Math.round(a.perYear), Math.round(151999 * 0.0479 + 1999 / 5));
  const b = dealCost(m, noFee, T);
  assert.equal(b.upfront, 500);
  m.reOptions = [noFee, feeDeal];
  const cmp = compareDeals(m, T, { refinanceRate: 5.5 });
  assert.equal(cmp.cheapest, 'a');
  assert.equal(Math.round(cmp.revert.payment), Math.round(150000 * 0.0799 / 12));
  // repayment: interest falls as the balance is paid down
  assert.ok(interestOver(100000, 5, 24, 'repayment', 240) < 100000 * 0.05 * 2);
  // nothing chosen: the revert rate; chosen: the new deal
  assert.equal(Math.round(nextPayment(m, T, { refinanceRate: 5.5 })), Math.round(150000 * 0.0799 / 12));
  m.reChosen = 'b';
  assert.equal(Math.round(nextPayment(m, T, { refinanceRate: 5.5 })), Math.round(150000 * 0.0519 / 12));
});

test('remortgage: cash flow, reminders and switching to the new deal', () => {
  const p = P({ rent: 1200, value: 250000 });
  const m = { id: 'm1', propertyId: 'p1', lender: 'Old Bank', type: 'io', balance: 150000, rate: 2.89, dealEnd: '2027-02-18', product: '2-year fixed',
    reOptions: [{ id: 'a', lender: 'New Bank', rate: 4.5, fee: 999, years: '5' }], reChosen: 'a', reStatus: 'offer', reOfferExpires: '2027-03-01', reCompletion: '2027-02-18' };
  const d = base({ properties: [p], mortgages: [m] });
  const fc = forecast(d, T, 6);
  const feb = fc.find((x) => x.month === '2027-02');
  assert.ok(feb.events.some((e) => /remortgage fees/.test(e)));
  const mar = fc.find((x) => x.month === '2027-03');
  const jan = fc.find((x) => x.month === '2027-01');
  assert.ok(mar.out - jan.out > 150000 * (0.045 - 0.0289) / 12 - 1);
  const ev = buildEvents(d, T);
  assert.ok(ev.some((e) => e.uid === 'remo-offer-m1' && e.mortgageId === 'm1'));
  assert.ok(ev.some((e) => e.uid === 'remo-start-m1'));
  assert.ok(!attention(d, T).some((a) => a.mortgageId === 'm1')); // arranged
  // not arranged and ending within 3 months → needs attention
  const d2 = base({ properties: [p], mortgages: [{ ...m, reOptions: [], reChosen: '', reStatus: '' }] });
  assert.ok(attention(d2, T).some((a) => a.mortgageId === 'm1' && a.status === 'missing'));
  // switch over
  assert.equal(completeRemortgage(m, '2027-02-18'), true);
  assert.equal(m.lender, 'New Bank');
  assert.equal(m.rate, 4.5);
  assert.equal(m.dealEnd, '2032-02-18');
  assert.equal(m.balance, 150000);
  assert.equal(m.history.length, 1);
  assert.equal(m.history[0].lender, 'Old Bank');
  assert.equal(m.reOptions, undefined);
  assert.equal(completeRemortgage(m, T), false);
});

test('not required: an item marked for a property drops out of reminders, attention and the score', () => {
  const d = exampleData(T);
  const p = d.properties.find((x) => x.id === 'ex-hmo');
  const before = req(p, d, 'fire-risk');
  assert.equal(before.status, 'overdue');
  assert.ok(attention(d, T).some((a) => a.id === 'fire-risk' && a.propertyId === 'ex-hmo'));
  const score0 = complianceScore(propertyRequirements(p, d, T));
  p.notRequired = { 'fire-risk': { at: T, reason: 'Freeholder does it' } };
  const r = req(p, d, 'fire-risk');
  assert.equal(r.status, 'na');
  assert.equal(r.na.reason, 'Freeholder does it');
  assert.equal(r.due, null);
  assert.ok(!attention(d, T).some((a) => a.id === 'fire-risk' && a.propertyId === 'ex-hmo'));
  assert.ok(!buildEvents(d, T).some((e) => e.uid === 'req-ex-hmo-fire-risk'));
  assert.ok(complianceScore(propertyRequirements(p, d, T)) > score0);
  // other properties are unaffected, and it survives a backup round trip
  assert.equal(parseBackup(JSON.stringify(d)).properties.find((x) => x.id === 'ex-hmo').notRequired['fire-risk'].reason, 'Freeholder does it');
});

test('WhatsApp: UK numbers become international, landlines are skipped, overrides win', () => {
  assert.equal(waNumber('07700 900123'), '447700900123');
  assert.equal(waNumber('+44 (0)7700 900123'), '447700900123');
  assert.equal(waNumber('0044 7700 900123'), '447700900123');
  assert.equal(waNumber('+33 6 12 34 56 78'), '33612345678');
  assert.equal(waNumber('123'), '');
  assert.equal(waCapable('07700 900123'), true);
  assert.equal(waCapable('0113 000 0001'), false);
  assert.equal(waFor({ phone: '0113 000 0001' }), '');
  assert.equal(waFor({ phone: '0113 000 0001', whatsapp: '07700 900555' }), '447700900555');
  assert.equal(waFor({ phone: '07700 900123', noWa: true }), '');
  assert.equal(waLink('447700900123', 'Hi Dave, gate & lock'), 'https://wa.me/447700900123?text=Hi%20Dave%2C%20gate%20%26%20lock');
  assert.equal(waLink('', 'x'), '');
});

test('dates: long-range dates (EICR, EPC, deal and term ends, lease at 80 years) are included', () => {
  const d = exampleData(T);
  const ev = buildEvents(d, T);
  const far = (years) => ev.filter((e) => e.date > addMonths(T, years * 12));
  assert.ok(far(3).some((e) => /Electrical|EICR/i.test(e.title)), 'EICR more than 3 years out');
  assert.ok(far(5).some((e) => /Energy Performance|EPC/i.test(e.title)), 'EPC more than 5 years out');
  assert.ok(far(10).some((e) => /mortgage term ends/.test(e.title)), 'mortgage term end');
  const lease = buildEvents(base({ properties: [P({ tenure: 'leasehold', leaseEnd: '2121-06-01' })] }), T).find((e) => e.kind === 'lease');
  assert.equal(lease?.date, '2041-06-01', 'lease drops to 80 years, 15 years away');
  // and the calendar export carries them
  const epc = far(5).find((e) => /Energy Performance|EPC/i.test(e.title));
  assert.ok(toICS(d, ev.filter((e) => e.date >= T)).includes(`DTSTART;VALUE=DATE:${epc.date.replace(/-/g, '')}`));
});

test('projection: growth rates, mortgages paying down or not, and deal ends', () => {
  const p = P({ rent: 1000, value: 200000 });
  const io = { id: 'm1', propertyId: 'p1', type: 'io', balance: 100000, rate: 3, dealEnd: '2027-12-18' };
  const d = base({ properties: [p], mortgages: [io] });
  d.settings.voidPct = 0; d.settings.maintPct = 0;
  const a = { capital: 5, rent: 2, costs: 3, rate: 6, years: 3 };
  const { rows } = projectPortfolio(d, T, a);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].value, 200000);
  assert.equal(Math.round(rows[3].value), Math.round(200000 * 1.05 ** 3));
  assert.equal(Math.round(rows[2].rent), Math.round(12000 * 1.02));
  assert.equal(rows[3].debt, 100000); // interest-only: the balance stays
  assert.equal(Math.round(rows[1].payments), 3000); // 3% until the deal ends…
  assert.equal(Math.round(rows[2].payments), 6000); // …then the assumed rate
  assert.equal(Math.round(rows[1].cash), 12000 - 3000);
  assert.equal(Math.round(rows[3].equity), Math.round(rows[3].value - 100000));
  // repayment mortgages pay down
  const rep = base({ properties: [p], mortgages: [{ ...io, type: 'repayment', termEnd: '2046-12-18' }] });
  const r2 = projectPortfolio(rep, T, a).rows;
  assert.ok(r2[1].debt < 100000 && r2[3].debt < r2[1].debt);
  // assumptions: defaults, clamping, and the rate from Settings
  const def = projAssumptions({ refinanceRate: 5.5 });
  assert.equal(def.rate, 5.5);
  assert.equal(def.years, 10);
  assert.equal(projAssumptions({ proj: { years: 99 } }).years, 30);
});

test('to-do: order, dates in the agenda, sharing, and removing a property', async () => {
  const { buildEvents } = await import('../../landlord-hub/js/agenda.js');
  const d = base({ properties: [P({ id: 'p1' })] });
  d.todos = [
    { id: 'a', title: 'No date', added: '2026-01-01' },
    { id: 'b', title: 'Later', due: '2027-02-01', remind: '7' },
    { id: 'c', title: 'Soon', due: '2026-07-01', propertyId: 'p1', remind: 'day' },
    { id: 'd', title: 'Soon, urgent', due: '2026-07-01', priority: 'high' },
    { id: 'e', title: 'Done', due: '2026-06-20', done: '2026-06-19' },
  ];
  assert.deepEqual(sortTodos(d.todos).map((x) => x.id), ['d', 'c', 'b', 'a', 'e']);
  assert.deepEqual(todoLead(d.todos[1]), [7]);
  assert.deepEqual(todoLead(d.todos[2]), []);
  const ev = buildEvents(d, T).filter((e) => e.kind === 'todo');
  assert.deepEqual(ev.map((e) => e.todoId).sort(), ['b', 'c', 'd']); // open and dated only
  assert.deepEqual(ev.find((e) => e.todoId === 'b').lead, [7]);
  // Shared as 'date' documents (which the database rules accept) and read back as to-dos.
  const docs = toDocs(d);
  assert.equal(docs.a._k, 'date');
  assert.equal(docs.a.todo, true);
  const back = fromShared(sharedMeta(d), Object.values(docs));
  assert.equal(back.todos.length, 5);
  assert.equal(back.dates.length, 0);
  assert.equal(back.todos.find((x) => x.id === 'c').todo, undefined);
  // Backups keep them; removing a property keeps its to-dos, unlinked.
  assert.equal(parseBackup(JSON.stringify(d)).todos.length, 5);
  removeProperty(d, 'p1');
  assert.equal(d.todos.find((x) => x.id === 'c').propertyId, '');
});
