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
    { id: 'ex-d1', title: 'Company accounts due (Companies House)', date: next('09-30'), repeat: 'yearly', propertyId: '' },
    { id: 'ex-d2', title: 'Confirmation statement due', date: next('03-14'), repeat: 'yearly', propertyId: '' },
    { id: 'ex-d3', title: 'Mid-tenancy inspection', date: m(1, 10), repeat: 'none', propertyId: 'ex-oak' },
  ];
  return d;
}
