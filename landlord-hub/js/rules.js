// Landlord Hub: what the law (and good practice) asks of a UK landlord, worked out for each property.
// Rules checked December 2026. Plain-English summaries to keep you on track, not legal advice:
// councils add their own licensing schemes and conditions, and rules change. Each item links to the official guidance.
import { isDateKey, addMonths, addDays, daysBetween, dueStatus, num } from './logic.js';

export const RULES_CHECKED = 'December 2026';

/** Certificates, licences and checks you can record against a property (or the whole portfolio). */
export const RECORD_TYPES = {
  gas: { label: 'Gas safety certificate (CP12)', months: 12 },
  eicr: { label: 'Electrical safety report (EICR)', months: 60 },
  epc: { label: 'Energy Performance Certificate (EPC)', months: 120, rating: true },
  alarms: { label: 'Smoke & CO alarms tested', months: null },
  'right-to-rent': { label: 'Right to Rent check', months: null, expiresLabel: 'Follow-up check due (time-limited right)' },
  'hmo-licence': { label: 'HMO licence', months: 60 },
  'additional-licence': { label: 'Additional HMO licence (council scheme)', months: 60 },
  'selective-licence': { label: 'Selective licence (council scheme)', months: 60 },
  'fire-risk': { label: 'Fire risk assessment', months: 12 },
  'fire-alarm': { label: 'Fire alarm system service', months: 6 },
  'emergency-lighting': { label: 'Emergency lighting test', months: 12 },
  legionella: { label: 'Legionella risk assessment', months: 24 },
  pat: { label: 'Portable appliance test (PAT)', months: 12 },
  boiler: { label: 'Boiler service', months: 12 },
  chimney: { label: 'Chimney sweep / solid fuel check', months: 12 },
  'prs-database': { label: 'PRS Database registration (England)', months: 12, portfolioOk: false },
  'landlord-reg': { label: 'Landlord registration', months: 36, portfolio: true },
  'rsw-licence': { label: 'Rent Smart Wales licence', months: 60, portfolio: true },
  ico: { label: 'ICO data protection fee', months: 12, portfolio: true },
  ated: { label: 'ATED return / relief declaration', months: 12, portfolio: true },
  other: { label: 'Other certificate or check', months: null },
};
export const recordLabel = (t) => RECORD_TYPES[t]?.label || t;

const L = {
  gas: 'https://www.hse.gov.uk/gas/landlords/',
  eicrEng: 'https://www.gov.uk/government/publications/electrical-safety-standards-in-the-private-rented-sector-guidance-for-landlords-tenants-and-local-authorities',
  epc: 'https://www.gov.uk/guidance/domestic-private-rented-property-minimum-energy-efficiency-standard-landlord-guidance',
  epcFind: 'https://www.gov.uk/find-energy-certificate',
  alarmsEng: 'https://www.gov.uk/government/publications/smoke-and-carbon-monoxide-alarms-explanatory-booklet-for-landlords',
  deposit: 'https://www.gov.uk/tenancy-deposit-protection',
  r2r: 'https://www.gov.uk/check-tenant-right-to-rent-documents',
  hmo: 'https://www.gov.uk/house-in-multiple-occupation-licence',
  legionella: 'https://www.hse.gov.uk/legionnaires/',
  renting: 'https://www.gov.uk/renting-out-a-property',
  rra: 'https://www.gov.uk/government/collections/renters-rights-act-2025',
  mtd: 'https://www.gov.uk/guidance/check-if-youre-eligible-for-making-tax-digital-for-income-tax',
  ated: 'https://www.gov.uk/guidance/annual-tax-on-enveloped-dwellings-the-basics',
  ico: 'https://ico.org.uk/for-organisations/data-protection-fee/',
  rsw: 'https://rentsmart.gov.wales/',
  wales: 'https://www.gov.wales/renting-homes',
  scot: 'https://www.mygov.scot/landlord-registration',
  scotRepair: 'https://www.mygov.scot/renting-out-your-property',
  ni: 'https://www.nidirect.gov.uk/information-and-services/private-renting/landlords',
  fire: 'https://www.gov.uk/workplace-fire-safety-your-responsibilities',
  s24: 'https://www.gov.uk/guidance/changes-to-tax-relief-for-residential-landlords-how-its-worked-out-including-case-studies',
};

// ---------- HMO ----------
/**
 * Is it an HMO, and does it need a licence? England: 3+ people from 2+ households is an HMO; 5+ needs a
 * mandatory licence. Wales: mandatory licence for 3+ storeys and 5+ people. Scotland and Northern Ireland:
 * any HMO (3+ people from 2+ households) needs a licence. Councils can add additional/selective schemes.
 */
export function hmoStatus(p) {
  const people = num(p.occupants), households = num(p.households);
  const isHMO = p.letting === 'hmo' || (people >= 3 && households >= 2);
  const big = people >= 5 && (households >= 2 || p.letting === 'hmo');
  let mandatory = false;
  if (isHMO) {
    if (p.nation === 'scotland' || p.nation === 'ni') mandatory = true;
    else if (p.nation === 'wales') mandatory = big && num(p.storeys) >= 3;
    else mandatory = big;
  }
  const additional = isHMO && !mandatory && !!p.additionalArea;
  const selective = !isHMO && !!p.selectiveArea;
  return { isHMO, mandatory, additional, selective, licensable: mandatory || additional || selective };
}

// ---------- helpers ----------
const latestRecord = (data, pid, type) => data.records
  .filter((r) => r.type === type && (pid == null ? !r.propertyId : r.propertyId === pid))
  .sort((a, b) => (b.issued || '').localeCompare(a.issued || '') || (b.expires || '').localeCompare(a.expires || ''))[0];

/** When a record runs out: its own expiry date, else issued + the usual interval. */
export function recordExpiry(r) {
  if (!r) return null;
  if (isDateKey(r.expires)) return r.expires;
  const m = RECORD_TYPES[r.type]?.months;
  return m && isDateKey(r.issued) ? addMonths(r.issued, m) : null;
}

function certItem(base, data, pid, type, today, warnDays) {
  const record = latestRecord(data, pid, type);
  const due = recordExpiry(record);
  let status = record ? (due ? dueStatus(due, today, warnDays) : 'ok') : 'missing';
  if (status === 'missing' && base.level === 'advised') status = 'todo';
  return { ...base, recordType: type, record, due, status };
}

const isLet = (p) => p.occupancy !== 'vacant';

// ---------- per property ----------
/**
 * Everything that applies to one property, with its status:
 * overdue | missing | due (within warnDays) | ok | todo (advised, not recorded) | info.
 */
export function propertyRequirements(p, data, today) {
  const warn = num(data.settings?.warnDays) || 60;
  const n = p.nation || 'england';
  const hmo = hmoStatus(p);
  const items = [];
  const add = (x) => items.push({ propertyId: p.id, ...x });

  // Gas
  if (p.hasGas) {
    add(certItem({
      id: 'gas', level: 'law', title: 'Gas safety check every 12 months',
      summary: 'A Gas Safe registered engineer checks every gas appliance, fitting and flue each year. Give the tenant a copy within 28 days of the check, and new tenants before they move in. Keep records for at least 2 years.',
      detail: n === 'ni' ? 'Gas Safety (Installation and Use) Regulations (Northern Ireland) 2004.' : 'Gas Safety (Installation and Use) Regulations 1998. You can have the check done up to 2 months early and keep the same anniversary date.',
      link: L.gas,
    }, data, p.id, 'gas', today, warn));
  }

  // Electrics
  const eicrText = {
    england: ['Electrical Safety Standards in the Private Rented Sector (England) Regulations 2020. Give tenants a copy within 28 days, new tenants before they move in, and the council within 7 days if it asks. Any remedial work must be done within 28 days (or sooner if the report says so).', L.eicrEng],
    wales: ['Renting Homes (Fitness for Human Habitation) (Wales) Regulations 2022: an electrical condition report at least every 5 years, given to the contract-holder within 14 days.', L.wales],
    scotland: ['Repairing Standard (Housing (Scotland) Act 2006): an EICR at least every 5 years, plus a PAT test of appliances you supply.', L.scotRepair],
    ni: ['Private Tenancies Act (Northern Ireland) 2022 brings in electrical safety checks at least every 5 years. Check nidirect for the date that applies to your tenancy.', L.ni],
  }[n];
  add(certItem({
    id: 'eicr', level: 'law', title: 'Electrical safety report (EICR) every 5 years',
    summary: 'A qualified electrician inspects and tests the fixed wiring at least every 5 years, or sooner if the report says so.',
    detail: eicrText[0], link: eicrText[1],
  }, data, p.id, 'eicr', today, warn));

  // EPC
  const epc = certItem({
    id: 'epc', level: 'law', title: 'Energy Performance Certificate (valid 10 years)',
    summary: 'You need a valid EPC before you market the property, and must give it to the tenant.',
    detail: n === 'scotland'
      ? 'In Scotland the EPC must also be displayed in the property (e.g. in the boiler cupboard). The Scottish Government has proposed minimum energy standards for private rentals: check mygov.scot for the latest.'
      : n === 'ni' ? 'Northern Ireland has no minimum EPC rating for lettings yet, but you still need a valid EPC.'
        : 'Minimum Energy Efficiency Standards: you can\'t let (or keep letting) a property rated F or G unless you have registered a valid exemption. The government plans to raise the minimum to C for all private rentals by 2030 (with a cost cap per property): see the guidance for the confirmed dates.',
    link: n === 'england' || n === 'wales' ? L.epc : L.epcFind,
  }, data, p.id, 'epc', today, warn);
  const rating = String(epc.record?.rating || '').trim().toUpperCase();
  if (rating) {
    epc.title += ` · rated ${rating}`;
    if ((n === 'england' || n === 'wales') && ['F', 'G'].includes(rating)) {
      epc.status = 'overdue';
      epc.note = `Rated ${rating}: below the legal minimum of E. Improve it or register an exemption before letting.`;
    } else if ((n === 'england' || n === 'wales') && ['D', 'E'].includes(rating)) {
      epc.note = `Rated ${rating}: plan improvements now. The minimum is due to rise to C by 2030.`;
    }
  }
  add(epc);

  // Alarms
  const alarmText = {
    england: 'Smoke and Carbon Monoxide Alarm (Amendment) Regulations 2022: a smoke alarm on every storey with living accommodation, and a CO alarm in any room with a fixed combustion appliance (not gas cookers). Check they work on the first day of each tenancy, and repair or replace them once told they are faulty.',
    wales: 'Fitness for Human Habitation (Wales): a mains-wired, interlinked smoke alarm on every storey, and a CO alarm in any room with a gas, oil or solid-fuel appliance.',
    scotland: 'Tolerable standard: interlinked smoke alarms in the living room and every hall or landing, a heat alarm in the kitchen, and a CO alarm wherever there is a fuel-burning appliance or flue.',
    ni: 'Private Tenancies Act (Northern Ireland) 2022: smoke, heat and CO alarm requirements are being brought in. Check nidirect for what applies and from when.',
  }[n];
  const alarms = latestRecord(data, p.id, 'alarms');
  const needCheck = isLet(p) && isDateKey(p.tenancyStart);
  const alarmsOk = alarms && (!needCheck || (isDateKey(alarms.issued) && alarms.issued >= addDays(p.tenancyStart, -14)));
  add({
    id: 'alarms', level: 'law', title: 'Smoke and CO alarms: test on day one of each tenancy',
    summary: 'Fit the alarms the law asks for, test them at the start of every tenancy, and fix any reported fault quickly.',
    detail: alarmText, link: n === 'england' ? L.alarmsEng : n === 'wales' ? L.wales : n === 'scotland' ? L.scotRepair : L.ni,
    recordType: 'alarms', record: alarms, due: null,
    status: !isLet(p) ? 'info' : alarmsOk ? 'ok' : 'missing',
    note: needCheck && alarms && !alarmsOk ? 'The last test was before this tenancy started.' : undefined,
  });

  // Deposit
  if (isLet(p) && num(p.deposit) > 0) {
    const limit = n === 'scotland' ? 'within 30 working days' : n === 'ni' ? 'within 28 days' : 'within 30 days';
    let status = isDateKey(p.depositProtected) ? 'ok' : 'missing';
    let note;
    if (status === 'ok' && isDateKey(p.tenancyStart)) {
      const days = daysBetween(p.tenancyStart, p.depositProtected);
      const max = n === 'scotland' ? 42 : n === 'ni' ? 28 : 30;
      if (days > max) { status = 'overdue'; note = `Protected ${days} days after the tenancy started: that's late. Take advice: late protection can lead to a penalty.`; }
    }
    if (status === 'ok' && !p.prescribedInfo && n !== 'scotland') { status = 'missing'; note = 'Deposit protected, but the prescribed information hasn\'t been marked as given to the tenant.'; }
    add({
      id: 'deposit', level: 'law', title: `Deposit protected ${limit}`,
      summary: `Protect the deposit in a government-backed scheme ${limit} of receiving it, and give the tenant the scheme's prescribed information.${n === 'england' ? ' In England the deposit is capped at 5 weeks\' rent (6 weeks if the yearly rent is £50,000 or more).' : ''}`,
      detail: p.depositScheme ? `Scheme: ${p.depositScheme}${p.depositRef ? `, reference ${p.depositRef}` : ''}.` : 'Record the scheme and reference in the property\'s tenancy details.',
      link: n === 'england' || n === 'wales' ? L.deposit : n === 'scotland' ? L.scotRepair : L.ni,
      status, note, edit: 'tenancy',
    });
  }

  // Right to Rent (England only). With tenants recorded, each adult is checked individually.
  const people = (data.tenants || []).filter((t) => t.propertyId === p.id && (!isDateKey(t.moveOut) || t.moveOut >= today) && !t.child);
  if (n === 'england' && isLet(p) && people.length) {
    const unchecked = people.filter((t) => !isDateKey(t.r2rChecked));
    const follow = people.filter((t) => isDateKey(t.r2rFollowUp)).sort((a, b) => a.r2rFollowUp.localeCompare(b.r2rFollowUp))[0];
    add({
      id: 'right-to-rent', level: 'law', title: 'Right to Rent checks for every adult',
      summary: 'Before the tenancy starts, check every adult who will live there has the right to rent in the UK, and keep copies. If someone\'s right is time-limited, do a follow-up check before it runs out.',
      detail: 'Immigration Act 2014. England only. Record each check on the tenant\'s details.',
      link: L.r2r, due: follow?.r2rFollowUp || null, edit: 'tenants',
      status: unchecked.length ? 'missing' : follow ? dueStatus(follow.r2rFollowUp, today, warn) : 'ok',
      note: unchecked.length ? `Not recorded for ${unchecked.map((t) => t.name).join(', ')}.` : follow ? `Follow-up check for ${follow.name}.` : undefined,
    });
  } else if (n === 'england' && isLet(p)) {
    const r = latestRecord(data, p.id, 'right-to-rent');
    add({
      id: 'right-to-rent', level: 'law', title: 'Right to Rent checks for every adult',
      summary: 'Before the tenancy starts, check every adult who will live there has the right to rent in the UK, and keep copies. If someone\'s right is time-limited, do a follow-up check before it runs out.',
      detail: 'Immigration Act 2014. England only: there are no Right to Rent checks in Wales, Scotland or Northern Ireland.',
      link: L.r2r, recordType: 'right-to-rent', record: r, due: r?.expires || null,
      status: !r ? 'missing' : isDateKey(r.expires) ? dueStatus(r.expires, today, warn) : 'ok',
    });
  }

  // Tenancy paperwork
  const paper = {
    england: ['Written terms for the tenancy', 'From 1 May 2026 (Renters\' Rights Act 2025) tenancies in England are periodic, section 21 has gone, rent can only go up once a year with a section 13 notice, and you can ask for at most one month\'s rent in advance. Give new tenants a written statement of the terms before the tenancy starts.', L.rra],
    wales: ['Written statement of the occupation contract', 'Renting Homes (Wales) Act 2016: give the contract-holder a written statement within 14 days of the occupation date.', L.wales],
    scotland: ['Private residential tenancy terms', 'Give tenants the written terms of their private residential tenancy (and the Easy Read or Supporting Notes) by the day the tenancy starts.', L.scotRepair],
    ni: ['Notice of tenancy terms', 'Private Tenancies Order: give the tenant a notice of the key terms within 28 days of the tenancy starting. Rent can only rise once in 12 months.', L.ni],
  }[n];
  if (isLet(p)) {
    add({ id: 'paperwork', level: 'law', title: paper[0], summary: paper[1], link: paper[2], status: p.termsGiven ? 'ok' : 'todo', edit: 'tenancy', tick: 'termsGiven' });
  }

  // Legionella
  add(certItem({
    id: 'legionella', level: n === 'scotland' ? 'law' : 'advised', title: 'Legionella risk assessment',
    summary: 'Assess the risk from the water system (stored water, little-used outlets, temperatures) and keep a record. Review it when something changes, such as a new tenant or new boiler; every 2 years is a sensible default.',
    detail: n === 'scotland' ? 'Part of the Repairing Standard in Scotland.' : 'Health and Safety at Work Act and HSE Approved Code of Practice L8: you must assess the risk, but no fixed interval is set and you can do it yourself.',
    link: L.legionella,
  }, data, p.id, 'legionella', today, warn));

  // Licensing
  if (hmo.mandatory) {
    add(certItem({
      id: 'hmo-licence', level: 'licence', title: 'HMO licence',
      summary: n === 'scotland'
        ? 'In Scotland every HMO (3 or more unrelated people sharing) needs a licence from the council, usually for up to 3 years.'
        : n === 'ni' ? 'In Northern Ireland every HMO (3 or more people from 2 or more households) needs a licence, usually for 5 years.'
          : n === 'wales' ? 'In Wales an HMO of 3 or more storeys with 5 or more people needs a mandatory licence (usually 5 years). Many councils also license smaller HMOs.'
            : 'In England an HMO with 5 or more people from 2 or more households needs a mandatory licence (up to 5 years). Letting a licensable HMO without one is a criminal offence, and the council can make you repay rent.',
      detail: 'Keep to every licence condition: maximum occupants, room sizes, fire safety, and giving the council certificates when asked.',
      link: L.hmo,
    }, data, p.id, 'hmo-licence', today, warn));
  }
  if (hmo.additional) {
    add(certItem({ id: 'additional-licence', level: 'licence', title: 'Additional HMO licence (council scheme)', summary: 'Your council runs an additional licensing scheme that covers smaller HMOs like this one.', detail: 'Scheme rules and fees vary by council. Check the boundary and the end date of the scheme too.', link: L.hmo }, data, p.id, 'additional-licence', today, warn));
  }
  if (hmo.selective) {
    add(certItem({ id: 'selective-licence', level: 'licence', title: 'Selective licence (council scheme)', summary: 'The property is in a selective licensing area, so even a single let needs a licence from the council.', detail: 'Schemes last up to 5 years and can be renewed or extended to new areas: check the council website.', link: L.renting }, data, p.id, 'selective-licence', today, warn));
  }

  // HMO safety and management
  if (hmo.isHMO) {
    add(certItem({
      id: 'fire-risk', level: 'law', title: 'Fire risk assessment (HMO)',
      summary: 'The common parts of an HMO need a written fire risk assessment by a competent person, reviewed regularly (yearly is common) and whenever the layout or occupancy changes.',
      detail: n === 'scotland' ? 'Fire (Scotland) Act 2005.' : n === 'ni' ? 'Fire and Rescue Services (Northern Ireland) Order 2006.' : 'Regulatory Reform (Fire Safety) Order 2005, and the Fire Safety Act 2021.',
      link: L.fire,
    }, data, p.id, 'fire-risk', today, warn));
    add(certItem({
      id: 'fire-alarm', level: 'advised', title: 'Fire alarm system serviced',
      summary: 'A fire alarm system with a control panel (BS 5839-6 Grade A) should be serviced every 6 months by a competent engineer; interlinked mains alarms should be tested regularly. Your licence may set the interval.',
      link: L.hmo,
    }, data, p.id, 'fire-alarm', today, warn));
    add(certItem({ id: 'emergency-lighting', level: 'advised', title: 'Emergency lighting tested (if fitted)', summary: 'Where the escape route has emergency lighting, test it monthly and have a full-duration test every year (BS 5266).', link: L.hmo }, data, p.id, 'emergency-lighting', today, warn));
    const mgmt = {
      england: 'Management of HMOs (England) Regulations 2006: display your name, address and phone number; keep escape routes clear and fire doors, alarms and extinguishers working; keep common parts, water supply and drainage in repair; give the council the gas certificate within 7 days of asking; have the electrics tested at least every 5 years; and provide enough bins. Licensed HMOs have minimum bedroom sizes: 6.51 m² for one adult, 10.22 m² for two, 4.64 m² for a child under 10.',
      wales: 'Management of HMOs (Wales) Regulations 2006: display your contact details, keep escape routes and fire precautions working, and keep common parts, water supply and drainage in repair. Check your council\'s room-size and amenity standards.',
      scotland: 'HMO licence conditions in Scotland cover fire safety, room sizes, amenities and management. The council can inspect before granting the licence.',
      ni: 'Houses in Multiple Occupation Act (Northern Ireland) 2016: licence conditions cover fire safety, amenities, room sizes and management.',
    }[n];
    add({ id: 'hmo-management', level: 'law', title: 'HMO management duties', summary: mgmt, link: L.hmo, status: 'info' });
    add({
      id: 'hmo-other', level: 'advised', title: 'HMO: planning, council tax and bills',
      summary: 'Planning: a small HMO (3 to 6 people) is use class C4, but many areas have an Article 4 direction that needs planning permission; 7 or more people is "sui generis" and always needs it. Council tax: the landlord usually pays for an HMO let by the room. If bills are included, budget for energy, water, broadband and a TV licence (one per tenancy agreement). Check your mortgage lender and insurer accept HMO use.',
      link: L.hmo, status: 'info',
    });
  }

  // Appliances and heating
  if (p.nation === 'scotland' || p.furnished || hmo.isHMO) {
    add(certItem({ id: 'pat', level: p.nation === 'scotland' ? 'law' : 'advised', title: 'PAT test of appliances you supply', summary: 'Have electrical appliances you provide (kettle, microwave, washing machine…) tested by a competent person. Required in Scotland; good practice elsewhere, especially for HMOs and furnished lets.', link: p.nation === 'scotland' ? L.scotRepair : L.eicrEng }, data, p.id, 'pat', today, warn));
  }
  if (p.furnished) {
    add({ id: 'furniture', level: 'law', title: 'Furniture fire safety labels', summary: 'Upholstered furniture you supply (sofas, mattresses, cushions) must meet the Furniture and Furnishings (Fire) (Safety) Regulations 1988 and carry the permanent label.', link: L.renting, status: 'info' });
  }
  if (p.hasGas) {
    add(certItem({ id: 'boiler', level: 'advised', title: 'Boiler service', summary: 'Not the same as the gas safety check. A yearly service keeps the boiler warranty valid and is often required by landlord insurance and boiler cover. Many engineers do both in one visit.', link: L.gas }, data, p.id, 'boiler', today, warn));
  }
  if (p.solidFuel) {
    add(certItem({ id: 'chimney', level: 'advised', title: 'Chimney sweep / solid-fuel appliance check', summary: 'Have chimneys and flues swept at least yearly; insurers often require it. A CO alarm is required in the room.', link: L.alarmsEng }, data, p.id, 'chimney', today, warn));
  }

  // England: PRS Database
  if (n === 'england') {
    const r = latestRecord(data, p.id, 'prs-database');
    add({
      id: 'prs-database', level: 'law', title: 'Register on the PRS Database',
      summary: 'The Renters\' Rights Act 2025 sets up a Private Rented Sector Database. Once it opens for your area, landlords must register themselves and each property, keep the entry up to date, and show the registration in adverts. A Landlord Ombudsman is also coming that you\'ll have to join.',
      detail: 'The database is being introduced in stages. Check gov.uk for when it opens to you, then record the registration here.',
      link: L.rra, recordType: 'prs-database', record: r, due: r ? recordExpiry(r) : null,
      status: r ? (recordExpiry(r) ? dueStatus(recordExpiry(r), today, warn) : 'ok') : 'todo',
    });
  }

  // Leasehold
  if (p.tenure === 'leasehold') {
    let status = 'info', note;
    if (isDateKey(p.leaseEnd)) {
      const yearsLeft = daysBetween(today, p.leaseEnd) / 365.25;
      if (yearsLeft < 80) { status = 'overdue'; note = `About ${Math.floor(yearsLeft)} years left on the lease. Below 80 years, extending costs much more (marriage value) and lenders may refuse.`; }
      else if (yearsLeft < 90) { status = 'due'; note = `About ${Math.floor(yearsLeft)} years left. Consider extending before it drops below 80.`; }
      else note = `About ${Math.floor(yearsLeft)} years left on the lease.`;
    }
    add({
      id: 'lease', level: 'advised', title: 'Lease: consent, length and building insurance',
      summary: 'Check the lease allows letting (some need the freeholder\'s consent) and keep the service charge and ground rent paid. The building is usually insured by the freeholder: ask the managing agent for the policy each year.',
      link: L.renting, status, note, edit: 'property',
    });
  }

  // Mortgage consent
  const morts = data.mortgages.filter((m) => m.propertyId === p.id);
  if (morts.length && (hmo.isHMO || morts.some((m) => m.kind === 'residential'))) {
    add({
      id: 'lender', level: 'advised', title: 'Lender permission',
      summary: morts.some((m) => m.kind === 'residential') ? 'A residential mortgage needs the lender\'s "consent to let" before letting. Letting without it can breach the mortgage terms.' : 'Check your buy-to-let mortgage allows HMO use. Many standard buy-to-let products don\'t.',
      link: L.renting, status: 'info',
    });
  }

  // Items the landlord has marked as not required for this property (say, a fire risk assessment the freeholder
  // already covers). They drop out of reminders, the attention list and the score, but stay visible.
  const na = p.notRequired || {};
  for (const it of items) {
    if (!na[it.id] || it.status === 'info') continue;
    Object.assign(it, { status: 'na', na: { reason: na[it.id].reason || '', at: na[it.id].at || '' }, due: null, note: undefined });
  }
  return items;
}

// ---------- the landlord (whole portfolio) ----------
/** Things that apply to you as a landlord rather than to one property. */
export function landlordRequirements(data, today) {
  const warn = num(data.settings?.warnDays) || 60;
  const props = data.properties;
  const nations = new Set(props.map((p) => p.nation || 'england'));
  const items = [];
  const ticked = (id) => data.done?.[id];

  if (nations.has('england')) {
    items.push({
      id: 'rra-info-sheet', level: 'law', title: 'Renters\' Rights Act information sheet',
      summary: 'Tenants whose tenancy began before 1 May 2026 had to be given the government\'s Renters\' Rights Act information sheet by 31 May 2026. Tick this once done (or if it didn\'t apply to you).',
      link: L.rra, status: ticked('rra-info-sheet') ? 'ok' : 'todo', tick: true,
    });
    items.push({
      id: 'rra-changes', level: 'law', title: 'Renting in England since 1 May 2026',
      summary: 'All assured shorthold tenancies became periodic assured tenancies; section 21 "no-fault" evictions ended (possession only on the grounds in Schedule 2); rent goes up at most once a year with a section 13 notice, and the tenant can challenge it at a tribunal; no rental bidding; at most one month\'s rent in advance; no blanket bans on tenants with children or on benefits; tenants can ask to keep a pet and you can\'t refuse unreasonably. Decent Homes Standard and Awaab\'s Law (fixing damp and mould and other hazards within set times) are planned for private rentals.',
      link: L.rra, status: 'info',
    });
  }
  if (nations.has('wales')) {
    items.push(certItem({ id: 'rsw-reg', level: 'law', title: 'Rent Smart Wales registration', summary: 'Every landlord with a property in Wales must register with Rent Smart Wales (renew every 5 years) and list each property.', link: L.rsw }, { records: data.records.filter((r) => r.type === 'landlord-reg' && r.nation === 'wales') }, null, 'landlord-reg', today, warn));
    items.push(certItem({ id: 'rsw-licence', level: 'licence', title: 'Rent Smart Wales licence (if you self-manage)', summary: 'If you find tenants or manage the property yourself you need a licence (training required, renew every 5 years). If a licensed agent does all of it, you don\'t.', link: L.rsw }, data, null, 'rsw-licence', today, warn));
  }
  if (nations.has('scotland')) {
    items.push(certItem({ id: 'scot-reg', level: 'law', title: 'Landlord registration (Scotland)', summary: 'Register with the council for each area you let in. Registration lasts 3 years; your registration number must be in adverts.', link: L.scot }, { records: data.records.filter((r) => r.type === 'landlord-reg' && r.nation === 'scotland') }, null, 'landlord-reg', today, warn));
  }
  if (nations.has('ni')) {
    items.push(certItem({ id: 'ni-reg', level: 'law', title: 'Landlord registration (Northern Ireland)', summary: 'Register on the NI Landlord Registration Scheme and renew every 3 years.', link: L.ni }, { records: data.records.filter((r) => r.type === 'landlord-reg' && r.nation === 'ni') }, null, 'landlord-reg', today, warn));
  }

  // Tax: Making Tax Digital for personal (and joint) owners
  const mtd = mtdStatus(data, today);
  for (const m of mtd) {
    items.push({
      id: `mtd-${m.who}`, level: 'law', title: `Making Tax Digital for Income Tax: ${m.name}`,
      summary: m.text, link: L.mtd, status: m.status,
    });
  }
  if (props.some((p) => p.ownership !== 'company')) {
    items.push({
      id: 's24', level: 'advised', title: 'Tax on rent in your own names',
      summary: 'Mortgage interest isn\'t deducted from rent for properties in your own names; you get a 20% tax credit instead (Section 24). Self Assessment returns are due by 31 January, with payments on account on 31 January and 31 July. Keep receipts for allowable costs.',
      link: L.s24, status: 'info',
    });
  }

  // Companies
  const companyProps = props.filter((p) => p.ownership === 'company');
  if (companyProps.length) {
    items.push({
      id: 'company', level: 'law', title: 'Company filings',
      summary: 'A property company files a confirmation statement every year, annual accounts with Companies House (9 months after its year end), a Corporation Tax return (12 months after) and pays the tax (9 months and 1 day after). Add your company\'s dates under Dates so they\'re reminded.',
      link: 'https://www.gov.uk/running-a-limited-company', status: 'info',
    });
    const high = companyProps.filter((p) => num(p.value) > 500000);
    if (high.length) {
      const r = latestRecord(data, null, 'ated');
      const nextApril = `${today.slice(5) > '04-30' ? +today.slice(0, 4) + 1 : today.slice(0, 4)}-04-30`;
      const due = r && isDateKey(r.issued) && r.issued > addMonths(nextApril, -12) ? nextApril.replace(/^\d{4}/, (y) => String(+y + 1)) : nextApril;
      items.push({
        id: 'ated', level: 'law', title: 'ATED return (company homes over £500,000)',
        summary: `${high.map((p) => p.name).join(', ')} ${high.length === 1 ? 'is' : 'are'} worth over £500,000 and owned by a company. You must file an ATED return (usually a relief declaration for letting businesses, so no tax) by 30 April each year, or face penalties.`,
        link: L.ated, recordType: 'ated', record: r, due, status: dueStatus(due, today, warn),
      });
    }
  }

  if (props.length) {
    items.push(certItem({ id: 'ico', level: 'advised', title: 'ICO data protection fee', summary: 'If you keep tenants\' details electronically (email, spreadsheets, phone), you may need to pay the yearly data protection fee to the ICO. Take its short self-assessment to check.', link: L.ico }, data, null, 'ico', today, warn));
  }
  return items;
}

/**
 * Making Tax Digital for Income Tax: from 6 April 2026 if qualifying income (gross rent plus self-employment
 * turnover) was over £50,000, from April 2027 over £30,000, from April 2028 over £20,000.
 * Estimated from today's rent; joint properties are split equally.
 */
export function mtdStatus(data, today) {
  const people = data.settings.people || [];
  const res = [];
  ['me', 'partner'].forEach((who, i) => {
    const person = people[i] || { name: i ? 'Partner' : 'You' };
    const rent = data.properties.reduce((a, p) => {
      if (p.ownership === who) return a + num(p.rent) * 12;
      if (p.ownership === 'joint') return a + num(p.rent) * 6;
      return a;
    }, 0);
    if (!rent) return;
    const total = rent + num(person.otherIncome);
    let status, text;
    const fmt = (v) => `£${Math.round(v).toLocaleString('en-GB')}`;
    const base = `Qualifying income about ${fmt(total)} a year (gross rent${num(person.otherIncome) ? ' plus self-employment' : ''}, before costs).`;
    if (total > 50000) { status = today >= '2026-04-06' ? 'due' : 'todo'; text = `${base} Over £50,000, so MTD applies from 6 April 2026: keep digital records and send quarterly updates through compatible software (by 7 August, 7 November, 7 February and 7 May), then a final declaration by 31 January.`; }
    else if (total > 30000) { status = 'todo'; text = `${base} Over £30,000, so MTD will apply from 6 April 2027. Choose compatible software before then.`; }
    else if (total > 20000) { status = 'todo'; text = `${base} Over £20,000, so MTD is due to apply from 6 April 2028.`; }
    else { status = 'ok'; text = `${base} Under £20,000, so MTD doesn't apply on these figures.`; }
    res.push({ who, name: person.name || (i ? 'Partner' : 'You'), total, status, text });
  });
  return res;
}

// ---------- insurance ----------
export const COVERS = {
  buildings: 'Buildings',
  contents: 'Landlord contents',
  liability: 'Property owner\'s liability',
  lossOfRent: 'Loss of rent (after insured damage)',
  rentGuarantee: 'Rent guarantee',
  legal: 'Legal expenses',
  maliciousDamage: 'Malicious damage by tenants',
  accidentalDamage: 'Accidental damage',
  emergency: 'Home emergency / boiler cover',
  unoccupied: 'Unoccupied property cover',
  employers: 'Employers\' liability',
};
export const POLICY_KINDS = {
  landlord: { label: 'Landlord insurance', covers: ['buildings', 'contents', 'liability', 'lossOfRent'] },
  hmo: { label: 'HMO landlord insurance', covers: ['buildings', 'liability', 'lossOfRent'] },
  block: { label: 'Block / freeholder buildings policy', covers: ['buildings'] },
  rent: { label: 'Rent guarantee & legal expenses', covers: ['rentGuarantee', 'legal'] },
  emergency: { label: 'Home emergency / boiler cover', covers: ['emergency'] },
  unoccupied: { label: 'Unoccupied property insurance', covers: ['buildings', 'liability', 'unoccupied'] },
  employers: { label: 'Employers\' liability', covers: ['employers'] },
  other: { label: 'Other', covers: [] },
};

/** What each property is covered for, and what might be missing. */
export function insuranceReview(p, data, today) {
  const warn = num(data.settings?.warnDays) || 60;
  const policies = data.insurances.filter((i) => i.scope === 'portfolio' || (i.propertyIds || []).includes(p.id));
  const has = {};
  for (const i of policies) {
    const ok = !isDateKey(i.renewal) || i.renewal >= today || i.autoRenew;
    for (const c of i.covers || []) if (ok) has[c] = (has[c] || 0) + 1;
  }
  const gaps = [];
  const g = (level, text) => gaps.push({ level, text });
  const hmo = hmoStatus(p);
  const mortgaged = data.mortgages.some((m) => m.propertyId === p.id && num(m.balance) > 0);
  if (!has.buildings) {
    if (p.tenure === 'leasehold') g('warn', 'No buildings cover recorded. For a leasehold flat the freeholder usually insures the block: ask the managing agent for a copy and add it as a "Block / freeholder buildings policy".');
    else g('bad', `No buildings cover recorded.${mortgaged ? ' Your mortgage lender requires it.' : ''}`);
  }
  if (!has.liability && isLet(p)) g(hmo.isHMO ? 'bad' : 'warn', hmo.isHMO ? 'No property owner\'s liability. In an HMO with shared areas this is essential.' : 'No property owner\'s liability recorded. Most landlord policies include it: check yours does.');
  if (p.furnished && !has.contents) g('warn', 'Furnished, but no landlord contents cover recorded.');
  if (hmo.isHMO && policies.some((i) => i.kind === 'landlord') && !policies.some((i) => i.kind === 'hmo')) g('warn', 'Check your policy accepts HMO use and the number of tenants: standard landlord policies often don\'t.');
  if (p.occupancy === 'vacant' && !has.unoccupied) g('bad', 'The property is empty. Most policies cut cover after 30–60 days unoccupied: tell your insurer or arrange unoccupied cover.');
  if (isLet(p) && !has.rentGuarantee) g('info', 'No rent guarantee. Optional, but useful now possession cases go through the courts.');
  if (isLet(p) && !has.legal) g('info', 'No legal expenses cover. Optional; it pays for possession and rent-arrears claims.');
  if (hmo.isHMO && !has.employers && p.billsIncluded) g('info', 'If you employ a cleaner or handyman directly, you need employers\' liability insurance.');
  const sum = policies.filter((i) => (i.covers || []).includes('buildings')).reduce((a, i) => Math.max(a, num(i.sumInsured)), 0);
  if (num(p.rebuildCost) > 0 && sum > 0 && sum < num(p.rebuildCost)) g('bad', `Buildings sum insured (£${Math.round(sum).toLocaleString('en-GB')}) is below the rebuild cost (£${Math.round(num(p.rebuildCost)).toLocaleString('en-GB')}): a claim could be cut for under-insurance.`);
  for (const i of policies) {
    if (!isDateKey(i.renewal)) continue;
    const st = dueStatus(i.renewal, today, warn);
    if (st === 'overdue' && !i.autoRenew) g('bad', `${i.provider || 'A policy'} passed its renewal date (${i.renewal}). Check it renewed, then update the date.`);
  }
  return { policies, has, gaps };
}

// ---------- limited companies ----------
const LC = {
  accounts: 'https://www.gov.uk/annual-accounts',
  cs: 'https://www.gov.uk/file-your-confirmation-statement-with-companies-house',
  ct: 'https://www.gov.uk/corporation-tax',
  idv: 'https://www.gov.uk/guidance/verifying-your-identity-for-companies-house',
  psc: 'https://www.gov.uk/guidance/people-with-significant-control-pscs',
};

/** The latest year end on or before `today`, from a 'MM-DD' year end. */
function lastYearEnd(md, today) {
  const y = +today.slice(0, 4);
  const k = `${y}-${md}`;
  return k <= today ? k : `${y - 1}-${md}`;
}

/**
 * Filing and payment deadlines for a company, each for the oldest period not yet ticked off
 * (looking back far enough to catch anything recently missed): accounts (9 months after the year end),
 * Corporation Tax payment (9 months and 1 day), CT600 return (12 months), confirmation statement
 * (within 14 days of each review date). Ticks live in data.done under each item's key.
 */
export function companyDeadlines(c, data, today) {
  const warn = num(data.settings?.warnDays) || 60;
  const done = data.done || {};
  const out = [];
  const pick = (anchors, makeDue, kind) => {
    for (const a of anchors) {
      if (isDateKey(c.incorporated) && a < c.incorporated) continue;
      const due = makeDue(a);
      if (due < addMonths(today, -6)) continue; // older than that: assume it was dealt with
      const key = `co-${c.id}-${kind}-${a}`;
      if (done[key]) continue;
      return { key, period: a, due };
    }
    return null;
  };
  if (/^\d{2}-\d{2}$/.test(c.yearEnd || '')) {
    const ye = lastYearEnd(c.yearEnd, today);
    const yes = [addMonths(ye, -24), addMonths(ye, -12), ye, addMonths(ye, 12)];
    const items = [
      ['accounts', (a) => addMonths(a, 9), 'Annual accounts to Companies House', 'Private companies file accounts 9 months after the year end (a company\'s first accounts are due 21 months after it was formed). Late filing penalties start at £150.', LC.accounts],
      ['ct-pay', (a) => addDays(addMonths(a, 9), 1), 'Corporation Tax payment', 'Pay Corporation Tax 9 months and 1 day after the year end (larger companies pay in instalments). Interest runs on late payments.', LC.ct],
      ['ct600', (a) => addMonths(a, 12), 'Company Tax Return (CT600)', 'File the CT600 with HMRC within 12 months of the year end, even if no tax is due.', LC.ct],
    ];
    for (const [kind, f, title, summary, link] of items) {
      const d = pick(yes, f, kind);
      if (d) out.push({ id: kind, title, summary, link, ...d, detail: `For the year ending ${d.period}.`, status: dueStatus(d.due, today, warn), level: 'law', tick: d.key });
    }
  }
  const review = isDateKey(c.reviewDate) ? c.reviewDate : c.incorporated;
  if (isDateKey(review)) {
    const y = +today.slice(0, 4);
    const anniv = (yr) => `${yr}-${review.slice(5)}`;
    const ann = [anniv(y - 2), anniv(y - 1), anniv(y), anniv(y + 1)].filter((a) => a > review);
    const d = pick(ann, (a) => addDays(a, 14), 'cs');
    if (d) out.push({ id: 'cs', title: 'Confirmation statement', summary: 'Confirm the company\'s details (officers, shareholders, PSCs, registered office, SIC code) at least once a year, within 14 days of the review date. Costs £50 online.', link: LC.cs, ...d, detail: `Review date ${d.period}.`, status: dueStatus(d.due, today, warn), level: 'law', tick: d.key });
  }
  const idv = `co-${c.id}-idv`;
  out.push({
    id: 'idv', key: idv, tick: idv, level: 'law', title: 'Directors and PSCs: identity verified',
    summary: 'Under the Economic Crime and Corporate Transparency Act, every director and person with significant control must verify their identity with Companies House (GOV.UK One Login or an authorised agent). Existing directors had to do it by their company\'s first confirmation statement after 18 November 2025. Tick once everyone has a personal code.',
    link: LC.idv, status: done[idv] ? 'ok' : 'todo',
  });
  out.push({
    id: 'company-info', level: 'advised', status: 'info', title: 'Keeping the company in order',
    summary: 'Keep the registers (directors, members, PSCs) up to date and tell Companies House about changes within 14 days. Record board decisions such as dividends with minutes and vouchers; dividends can only be paid from profits. Money you lend the company or take out of it goes through the director\'s loan account: if you owe the company at the year end and don\'t repay within 9 months, it pays extra tax (s455). Companies House plans to require software filing for accounts: check the latest before your next filing.',
    link: LC.psc,
  });
  const order = { overdue: 0, missing: 1, due: 2, todo: 3, ok: 4, info: 5 };
  return out.sort((a, b) => order[a.status] - order[b.status] || String(a.due || '9').localeCompare(String(b.due || '9')));
}
