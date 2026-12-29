// Landlord Hub: a made-up portfolio to try the app with. Dates are relative to today so something is always due.
import { addMonths, addDays, defaultData } from './logic.js';

export function exampleData(t) {
  const d = defaultData();
  const m = (n, extra = 0) => addDays(addMonths(t, n), extra);
  const next = (md) => { const k = `${t.slice(0, 4)}-${md}`; return k >= t ? k : `${+t.slice(0, 4) + 1}-${md}`; };
  d.settings.onboarded = true;

  const oak = {
    id: 'ex-oak', name: '12 Oak Street', address: '12 Oak Street, Leeds', postcode: 'LS6 0XX', nation: 'england', ownership: 'joint',
    propertyType: 'house', tenure: 'freehold', occupancy: 'let', letting: 'single', occupants: 3, households: 1, bedrooms: 3,
    hasGas: true, value: 245000, rent: 1150, purchasePrice: 165000, purchaseDate: '2016-05-20', rebuildCost: 180000,
    agentName: 'Northside Lettings', agentPct: 10, tenants: 'J. and R. Example', tenancyStart: m(-20), rentReview: m(2),
    deposit: 1300, depositScheme: 'DPS', depositRef: 'DPS-000000', depositProtected: m(-20, 9), prescribedInfo: true, termsGiven: true,
  };
  const flat = {
    id: 'ex-flat', name: 'Flat 4, Riverside Court', address: 'Flat 4, Riverside Court, Manchester', postcode: 'M3 0XX', nation: 'england', ownership: 'me',
    propertyType: 'flat', tenure: 'leasehold', leaseEnd: m(78 * 12 + 4), occupancy: 'let', letting: 'single', occupants: 1, households: 1, bedrooms: 1,
    hasGas: false, furnished: true, value: 185000, rent: 950, purchasePrice: 150000, purchaseDate: '2019-09-02',
    tenants: 'A. Sample', tenancyStart: m(-6), deposit: 1050, depositScheme: 'mydeposits', depositProtected: m(-6, 5), prescribedInfo: true, termsGiven: false,
  };
  const hmo = {
    id: 'ex-hmo', name: '27 Victoria Road (HMO)', address: '27 Victoria Road, Nottingham', postcode: 'NG7 0XX', nation: 'england', ownership: 'company',
    propertyType: 'house', tenure: 'freehold', occupancy: 'let', letting: 'hmo', occupants: 6, households: 6, storeys: 3, bedrooms: 6,
    billsIncluded: true, furnished: true, hasGas: true, value: 520000, rent: 3300, purchasePrice: 395000, purchaseDate: '2021-03-15', rebuildCost: 320000,
    tenants: '6 room lets', tenancyStart: m(-9), deposit: 3300, depositScheme: 'TDS', depositProtected: m(-9, 12), prescribedInfo: true, termsGiven: true,
  };
  d.properties = [oak, flat, hmo];

  let n = 0;
  const rec = (propertyId, type, issued, extra = {}) => d.records.push({ id: `ex-r${++n}`, propertyId, type, issued, ...extra });
  rec('ex-oak', 'gas', m(-12, 25), { by: 'A1 Gas Services', cost: 75 });
  rec('ex-oak', 'eicr', m(-30), { by: 'Bright Sparks Electrical', cost: 180 });
  rec('ex-oak', 'epc', m(-80), { rating: 'D', cost: 80 });
  rec('ex-oak', 'alarms', oak.tenancyStart);
  rec('ex-oak', 'right-to-rent', addDays(oak.tenancyStart, -7));
  rec('ex-oak', 'legionella', m(-14));
  rec('ex-oak', 'boiler', m(-12, 25), { cost: 70 });

  rec('ex-flat', 'eicr', m(-59), { cost: 150 });
  rec('ex-flat', 'epc', m(-30), { rating: 'C', cost: 75 });
  rec('ex-flat', 'alarms', flat.tenancyStart);
  rec('ex-flat', 'pat', m(-7), { cost: 50 });

  rec('ex-hmo', 'hmo-licence', m(-58), { expires: m(1, 20), ref: 'HMO/2021/0000', by: 'City Council', cost: 1100 });
  rec('ex-hmo', 'gas', m(-5), { cost: 95 });
  rec('ex-hmo', 'eicr', m(-20), { cost: 280 });
  rec('ex-hmo', 'epc', m(-40), { rating: 'C', cost: 90 });
  rec('ex-hmo', 'fire-risk', m(-14), { by: 'SafeFire Assessments', cost: 300 });
  rec('ex-hmo', 'fire-alarm', m(-5), { cost: 120 });
  rec('ex-hmo', 'alarms', hmo.tenancyStart);
  rec('ex-hmo', 'right-to-rent', addDays(hmo.tenancyStart, -3), { expires: m(4), notes: 'Room 5: time-limited visa' });
  rec('ex-hmo', 'pat', m(-10), { cost: 60 });
  rec('ex-hmo', 'legionella', m(-8));
  rec('ex-hmo', 'boiler', m(-3), { cost: 85 });
  rec(null, 'ico', m(-13), { cost: 52 });

  d.mortgages = [
    { id: 'ex-m1', propertyId: 'ex-oak', lender: 'Example Building Society', kind: 'btl', type: 'io', balance: 150000, rate: 2.89, dealEnd: m(5), termEnd: '2041-06-01' },
    { id: 'ex-m2', propertyId: 'ex-flat', lender: 'Sample Bank', kind: 'btl', type: 'repayment', balance: 98000, rate: 4.29, payment: 560, dealEnd: m(26), termEnd: '2048-09-01' },
    { id: 'ex-m3', propertyId: 'ex-hmo', lender: 'Example Commercial Lending', kind: 'hmo', type: 'io', balance: 330000, rate: 5.49, dealEnd: m(11), termEnd: '2049-03-01' },
  ];

  d.insurances = [
    { id: 'ex-i1', kind: 'landlord', provider: 'Example Landlord Insurance', scope: 'properties', propertyIds: ['ex-oak'], covers: ['buildings', 'contents', 'liability', 'lossOfRent', 'legal'], premium: 340, paid: 'annual', renewal: m(1, 5), sumInsured: 190000, excess: 250 },
    { id: 'ex-i2', kind: 'block', provider: 'Riverside Court block policy', scope: 'properties', propertyIds: ['ex-flat'], covers: ['buildings'], premium: 0, paid: 'annual', renewal: m(7), autoRenew: true, notes: 'Paid through the service charge. Ask the managing agent for the schedule each year.' },
    { id: 'ex-i3', kind: 'landlord', provider: 'Sample Insurer', scope: 'properties', propertyIds: ['ex-flat'], covers: ['contents', 'liability'], premium: 180, paid: 'annual', renewal: m(4) },
    { id: 'ex-i4', kind: 'hmo', provider: 'Example HMO Insurance', scope: 'properties', propertyIds: ['ex-hmo'], covers: ['buildings', 'contents', 'liability', 'lossOfRent'], premium: 1450, paid: 'monthly', renewal: m(8), sumInsured: 300000, excess: 500 },
    { id: 'ex-i5', kind: 'rent', provider: 'Example Rent Protect', scope: 'properties', propertyIds: ['ex-hmo'], covers: ['rentGuarantee', 'legal'], premium: 420, paid: 'annual', renewal: m(3) },
  ];

  let c = 0;
  const cost = (propertyId, label, amount, freq, due) => d.costs.push({ id: `ex-c${++c}`, propertyId, label, amount, freq, ...(due ? { due } : {}) });
  cost('ex-flat', 'Service charge', 1800, 'year', m(3));
  cost('ex-flat', 'Ground rent', 250, 'year', m(3));
  cost('ex-hmo', 'Gas & electricity', 450, 'month');
  cost('ex-hmo', 'Water', 70, 'month');
  cost('ex-hmo', 'Broadband', 45, 'month');
  cost('ex-hmo', 'Cleaning', 160, 'month');
  cost('ex-hmo', 'Council tax', 2300, 'year', next('04-01'));
  cost('ex-hmo', 'TV licence', 174.5, 'year', m(6));

  d.dates = [
    { id: 'ex-d3', title: 'Mid-tenancy inspection', date: m(1, 10), repeat: 'none', propertyId: 'ex-oak' },
  ];
  d.contacts = [
    { id: 'ex-k1', name: 'A1 Gas Services', company: 'A1 Gas Services Ltd', trades: ['gas', 'plumber'], phone: '0113 000 0001', email: 'bookings@example.com', accreditation: 'Gas Safe 000001', propertyIds: ['ex-oak', 'ex-hmo'], notes: 'Does the gas check and boiler service in one visit.' },
    { id: 'ex-k2', name: 'Bright Sparks Electrical', trades: ['electrician'], phone: '0161 000 0002', accreditation: 'NICEIC', propertyIds: [], notes: 'EICRs and PAT testing.' },
    { id: 'ex-k3', name: 'SafeFire Assessments', trades: ['fire'], phone: '0115 000 0003', email: 'office@example.com', propertyIds: ['ex-hmo'] },
    { id: 'ex-k4', name: 'Green Energy Surveys', trades: ['epc'], phone: '0800 000 0004', propertyIds: [] },
    { id: 'ex-k5', name: 'Northside Lettings', trades: ['agent', 'inventory'], phone: '0113 000 0005', email: 'lettings@example.com', propertyIds: ['ex-oak'] },
    { id: 'ex-k6', name: 'Riverside Court Management', trades: ['managing'], phone: '0161 000 0006', propertyIds: ['ex-flat'], notes: 'Ask for the block insurance schedule each July.' },
    { id: 'ex-k7', name: 'Dave the handyman', trades: ['builder', 'gardener'], phone: '07700 900007', propertyIds: ['ex-hmo', 'ex-oak'], notes: '£25 an hour. Has keys to Victoria Road.' },
    { id: 'ex-k9', name: 'Example & Co Accountants', trades: ['accountant'], phone: '0115 000 0009', email: 'tax@example.com', propertyIds: [], notes: 'Company accounts, CT600 and our Self Assessment.' },
    { id: 'ex-k8', name: 'City Council HMO team', trades: ['council'], phone: '0115 000 0008', propertyIds: ['ex-hmo'] },
  ];
  const by = { 'A1 Gas Services': 'ex-k1', 'Bright Sparks Electrical': 'ex-k2', 'SafeFire Assessments': 'ex-k3' };
  for (const r of d.records) if (by[r.by]) { r.contactId = by[r.by]; delete r.by; }
  for (const r of d.records) if (r.propertyId === 'ex-hmo' && ['gas', 'boiler'].includes(r.type)) r.contactId = 'ex-k1';

  d.jobs = [
    { id: 'ex-j1', propertyId: 'ex-hmo', title: 'Shower leaking into kitchen ceiling', details: 'Room 3 en-suite. Tenant reported a stain on the kitchen ceiling.', priority: 'urgent', status: 'booked', contactId: 'ex-k1', reported: addDays(t, -2), booked: addDays(t, 1), quote: 180 },
    { id: 'ex-j2', propertyId: 'ex-oak', title: 'Back gate won\'t latch', priority: 'low', status: 'reported', reported: addDays(t, -9) },
    { id: 'ex-j3', propertyId: 'ex-flat', title: 'Damp patch in bedroom', details: 'Check the extractor fan and the window seals.', priority: 'normal', status: 'progress', contactId: 'ex-k7', reported: addDays(t, -12), booked: addDays(t, -5), quote: 240 },
    { id: 'ex-j4', propertyId: 'ex-hmo', title: 'Replace fire door closer', priority: 'normal', status: 'done', contactId: 'ex-k7', reported: m(-2), booked: m(-2, 4), doneDate: m(-2, 4), cost: 95 },
    { id: 'ex-j5', propertyId: 'ex-oak', title: 'Boiler pressure dropping', priority: 'normal', status: 'done', contactId: 'ex-k1', reported: m(-4), doneDate: m(-4, 3), cost: 140 },
  ];

  // Oak Street's fixed rate ends in 5 months: two deals being compared.
  Object.assign(d.mortgages.find((x) => x.id === 'ex-m1'), {
    svr: 7.99, reStatus: 'looking', reRoute: 'pt', reNotes: 'Lender\'s product transfer offers arrive 4 months before the end.',
    reOptions: [
      { id: 'ex-o1', lender: 'Example Building Society', product: '5-year fixed (product transfer)', rate: 4.79, fee: 1999, feeAdded: true, years: '5' },
      { id: 'ex-o2', lender: 'Another Bank', product: '2-year fixed, no fee', rate: 5.19, other: 500, years: '2' },
    ],
  });

  // Tenants: the HMO is let room by room; Oak Street to a couple.
  const T = (propertyId, name, extra) => ({ id: `ex-t${d.tenants.length + 1}`, propertyId, name, ...extra });
  d.tenants = [];
  d.tenants.push(T('ex-oak', 'Jo Example', { phone: '07700 900101', email: 'jo@example.com', moveIn: oak.tenancyStart, r2rChecked: addDays(oak.tenancyStart, -7), emergencyName: 'Pat Example', emergencyPhone: '07700 900102' }));
  d.tenants.push(T('ex-oak', 'Rob Example', { phone: '07700 900103', moveIn: oak.tenancyStart, r2rChecked: addDays(oak.tenancyStart, -7) }));
  d.tenants.push(T('ex-flat', 'Alex Sample', { phone: '07700 900104', email: 'alex@example.com', moveIn: flat.tenancyStart, r2rChecked: addDays(flat.tenancyStart, -5) }));
  const rooms = ['Sam Room-One', 'Chris Room-Two', 'Lee Room-Three', 'Kim Room-Four', 'Max Room-Five', 'Ash Room-Six'];
  rooms.forEach((name, i) => d.tenants.push(T('ex-hmo', name, {
    room: `Room ${i + 1}`, rent: 550, moveIn: i === 5 ? m(-2) : hmo.tenancyStart, phone: `07700 9002${String(i).padStart(2, '0')}`,
    r2rChecked: addDays(i === 5 ? m(-2) : hmo.tenancyStart, -3), ...(i === 4 ? { r2rFollowUp: m(4), notes: 'Time-limited visa: check again before it ends.' } : {}),
  })));
  d.tenants.push(T('ex-hmo', 'Former Room-Six', { room: 'Room 6', moveIn: m(-14), moveOut: m(-2, -3), r2rChecked: m(-14) }));

  // The limited company that owns the HMO.
  d.companies = [{ id: 'ex-co', name: 'Example Lettings Ltd', number: '00000000', incorporated: '2021-02-10', yearEnd: '03-31', directors: 'You and your partner', accountantId: d.contacts.find((k) => (k.trades || []).includes('accountant'))?.id || '' }];
  hmo.companyId = 'ex-co';
  d.dates.push({ id: 'ex-d-div', propertyId: '', companyId: 'ex-co', title: 'Interim dividend', date: m(1, 5), repeat: 'none', amount: 4000, notes: 'Board minute and dividend vouchers.' });
  d.dates.push({ id: 'ex-d-dla', propertyId: '', companyId: 'ex-co', title: 'Clear director\'s loan account', date: m(5), repeat: 'yearly', notes: 'Within 9 months of the year end to avoid the s455 charge.' });
  d.todos = [
    { id: 'ex-td1', title: 'Get quotes to repaint the HMO hallway', propertyId: 'ex-hmo', due: addDays(t, 10), remind: '1', added: addDays(t, -3) },
    { id: 'ex-td2', title: 'Ask the agent about the rent review', propertyId: 'ex-oak', due: addDays(t, 2), priority: 'high', remind: 'day', added: addDays(t, -6) },
    { id: 'ex-td3', title: 'Compare landlord insurance quotes before renewal', propertyId: '', due: m(2), remind: '7', added: addDays(t, -1) },
    { id: 'ex-td4', title: 'Look into solar panels for Oak Street', propertyId: 'ex-oak', notes: 'Would it help the EPC?', added: addDays(t, -20) },
    { id: 'ex-td5', title: 'Send the inventory to the new Room 6 tenant', propertyId: 'ex-hmo', done: addDays(t, -4), added: m(-2) },
  ];
  return d;
}
