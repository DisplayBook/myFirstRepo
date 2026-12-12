// Safety & documents: emergency numbers by country, working out the trip's
// country, links to official travel advice, and the kinds of documents and
// contacts people keep. Pure functions only (unit-tested).

/**
 * Emergency numbers for common destinations. `main` is the number to try
 * first; `more` are the separate services where a country has them.
 * Across the EU, 112 works from any phone, even without a SIM.
 */
export const EMERGENCY = {
  GB: { name: 'United Kingdom', aliases: ['UK', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'Great Britain'], main: '999', more: [['Also works', '112'], ['NHS advice (not urgent)', '111'], ['Police (not urgent)', '101']], fcdo: '' },
  IE: { name: 'Ireland', main: '112', more: [['Also works', '999']], fcdo: 'ireland' },
  FR: { name: 'France', main: '112', more: [['Ambulance (SAMU)', '15'], ['Police', '17'], ['Fire & mountain rescue', '18']], fcdo: 'france' },
  ES: { name: 'Spain', aliases: ['España'], main: '112', more: [['National police', '091']], fcdo: 'spain' },
  PT: { name: 'Portugal', main: '112', fcdo: 'portugal' },
  IT: { name: 'Italy', aliases: ['Italia'], main: '112', more: [['Ambulance', '118'], ['Police', '113'], ['Fire', '115']], fcdo: 'italy' },
  DE: { name: 'Germany', aliases: ['Deutschland'], main: '112', more: [['Police', '110']], fcdo: 'germany' },
  AT: { name: 'Austria', aliases: ['Österreich'], main: '112', more: [['Ambulance', '144'], ['Police', '133'], ['Fire', '122'], ['Mountain rescue', '140']], fcdo: 'austria' },
  CH: { name: 'Switzerland', aliases: ['Schweiz', 'Suisse', 'Svizzera'], main: '112', more: [['Ambulance', '144'], ['Police', '117'], ['Fire', '118'], ['Air rescue (Rega)', '1414']], fcdo: 'switzerland' },
  AD: { name: 'Andorra', main: '112', more: [['Police', '110'], ['Ambulance', '116'], ['Fire', '118']], fcdo: 'andorra' },
  NL: { name: 'Netherlands', aliases: ['Holland', 'Nederland', 'The Netherlands'], main: '112', fcdo: 'netherlands' },
  BE: { name: 'Belgium', aliases: ['België', 'Belgique'], main: '112', more: [['Police', '101']], fcdo: 'belgium' },
  LU: { name: 'Luxembourg', main: '112', more: [['Police', '113']], fcdo: 'luxembourg' },
  DK: { name: 'Denmark', aliases: ['Danmark'], main: '112', fcdo: 'denmark' },
  SE: { name: 'Sweden', aliases: ['Sverige'], main: '112', fcdo: 'sweden' },
  NO: { name: 'Norway', aliases: ['Norge'], main: '112', more: [['Police', '112'], ['Ambulance', '113'], ['Fire', '110']], fcdo: 'norway' },
  FI: { name: 'Finland', aliases: ['Suomi'], main: '112', fcdo: 'finland' },
  IS: { name: 'Iceland', aliases: ['Ísland'], main: '112', fcdo: 'iceland' },
  PL: { name: 'Poland', aliases: ['Polska'], main: '112', more: [['Ambulance', '999'], ['Police', '997'], ['Fire', '998']], fcdo: 'poland' },
  CZ: { name: 'Czechia', aliases: ['Czech Republic', 'Česko'], main: '112', more: [['Ambulance', '155'], ['Police', '158'], ['Fire', '150']], fcdo: 'czech-republic' },
  SK: { name: 'Slovakia', main: '112', fcdo: 'slovakia' },
  HU: { name: 'Hungary', aliases: ['Magyarország'], main: '112', fcdo: 'hungary' },
  SI: { name: 'Slovenia', main: '112', more: [['Police', '113']], fcdo: 'slovenia' },
  HR: { name: 'Croatia', aliases: ['Hrvatska'], main: '112', more: [['Police', '192'], ['Ambulance', '194'], ['Fire', '193']], fcdo: 'croatia' },
  GR: { name: 'Greece', aliases: ['Ελλάδα', 'Hellas'], main: '112', more: [['Police', '100'], ['Ambulance', '166'], ['Fire', '199']], fcdo: 'greece' },
  CY: { name: 'Cyprus', main: '112', more: [['Also works', '199']], fcdo: 'cyprus' },
  MT: { name: 'Malta', main: '112', fcdo: 'malta' },
  BG: { name: 'Bulgaria', main: '112', fcdo: 'bulgaria' },
  RO: { name: 'Romania', main: '112', fcdo: 'romania' },
  TR: { name: 'Türkiye', aliases: ['Turkey', 'Turkiye'], main: '112', more: [['Police', '155']], fcdo: 'turkey' },
  US: { name: 'United States', aliases: ['USA', 'United States of America', 'US'], main: '911', fcdo: 'usa' },
  CA: { name: 'Canada', main: '911', fcdo: 'canada' },
  MX: { name: 'Mexico', aliases: ['México'], main: '911', fcdo: 'mexico' },
  AU: { name: 'Australia', main: '000', more: [['From a mobile, also', '112']], fcdo: 'australia' },
  NZ: { name: 'New Zealand', main: '111', fcdo: 'new-zealand' },
  JP: { name: 'Japan', main: '119', more: [['Ambulance & fire', '119'], ['Police', '110']], fcdo: 'japan' },
  CN: { name: 'China', main: '120', more: [['Ambulance', '120'], ['Police', '110'], ['Fire', '119']], fcdo: 'china' },
  KR: { name: 'South Korea', aliases: ['Korea', 'Republic of Korea'], main: '119', more: [['Ambulance & fire', '119'], ['Police', '112']], fcdo: 'south-korea' },
  SG: { name: 'Singapore', main: '995', more: [['Ambulance & fire', '995'], ['Police', '999']], fcdo: 'singapore' },
  TH: { name: 'Thailand', main: '1669', more: [['Ambulance', '1669'], ['Police', '191'], ['Tourist police', '1155'], ['Fire', '199']], fcdo: 'thailand' },
  VN: { name: 'Vietnam', aliases: ['Viet Nam'], main: '115', more: [['Ambulance', '115'], ['Police', '113'], ['Fire', '114']], fcdo: 'vietnam' },
  ID: { name: 'Indonesia', main: '112', more: [['Police', '110']], fcdo: 'indonesia' },
  IN: { name: 'India', main: '112', fcdo: 'india' },
  LK: { name: 'Sri Lanka', main: '1990', more: [['Ambulance', '1990'], ['Police', '119']], fcdo: 'sri-lanka' },
  AE: { name: 'United Arab Emirates', aliases: ['UAE', 'Dubai', 'Abu Dhabi'], main: '999', more: [['Police', '999'], ['Ambulance', '998'], ['Fire', '997']], fcdo: 'united-arab-emirates' },
  IL: { name: 'Israel', main: '101', more: [['Ambulance', '101'], ['Police', '100'], ['Fire', '102']], fcdo: 'israel' },
  EG: { name: 'Egypt', main: '123', more: [['Ambulance', '123'], ['Police', '122'], ['Tourist police', '126'], ['Fire', '180']], fcdo: 'egypt' },
  MA: { name: 'Morocco', aliases: ['Maroc'], main: '15', more: [['Ambulance & fire', '15'], ['Police', '19'], ['Gendarmerie', '177']], fcdo: 'morocco' },
  ZA: { name: 'South Africa', main: '10177', more: [['Ambulance', '10177'], ['Police', '10111'], ['From a mobile', '112']], fcdo: 'south-africa' },
  BR: { name: 'Brazil', aliases: ['Brasil'], main: '192', more: [['Ambulance', '192'], ['Police', '190'], ['Fire', '193']], fcdo: 'brazil' },
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const LOOKUP = new Map();
for (const [code, c] of Object.entries(EMERGENCY)) {
  for (const n of [c.name, code, ...(c.aliases || [])]) LOOKUP.set(norm(n), code);
}

/** Country code from a country name or code ("France", "USA", "fr"), or ''. */
export function countryCode(name) {
  const k = norm(name);
  if (!k) return '';
  return LOOKUP.get(k) || '';
}

/** The country at the end of an address ("…, 73700 Bourg-Saint-Maurice, France" → "FR"), or ''. */
export function countryOfAddress(address) {
  const parts = String(address || '').split(',').map((p) => p.trim()).filter(Boolean);
  for (let i = parts.length - 1; i >= Math.max(0, parts.length - 2); i--) {
    // "NY 10001, USA" / "Paris 75001, France": try the part, then the part without postcodes.
    const code = countryCode(parts[i]) || countryCode(parts[i].replace(/\b[A-Z]{0,3}[-\s]?\d[\d\s-]*\b/g, ''));
    if (code && !(code === 'US' && i < parts.length - 1)) return code;
  }
  return '';
}

/**
 * The trip's country: set by hand (`meta.country`), else the most common
 * country in the trip's destination, stays and other bookings (not parking,
 * which is usually at home), else the one the travel-advice check found.
 */
export function tripCountry(meta = {}, items = []) {
  if (meta.country && EMERGENCY[meta.country]) return meta.country;
  const votes = new Map();
  const vote = (place, w) => {
    const code = countryOfAddress(place?.name);
    if (code) votes.set(code, (votes.get(code) || 0) + w);
  };
  vote({ name: meta.destination }, 5);
  for (const it of items) {
    if (it.type === 'parking') continue; // usually at the airport you leave from
    if (it.type === 'hotel') vote(it.place, 3);
    else if (it.place) vote(it.place, 1);
    else if (it.to && it.type !== 'flight') vote(it.to, 1);
  }
  const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : countryCode(meta.safety?.data?.country);
}

/** UK Foreign Office travel advice page for a country (gov.uk). */
export function fcdoUrl(code) {
  const c = EMERGENCY[code];
  return c?.fcdo ? `https://www.gov.uk/foreign-travel-advice/${c.fcdo}` : 'https://www.gov.uk/foreign-travel-advice';
}

/** US State Department travel advisories. */
export const STATE_DEPT_URL = 'https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories.html';

/** Kinds of things kept on the Safety & documents screen. */
export const DOC_KINDS = {
  insurance: { icon: '🛡️', label: 'Travel insurance', ref: 'Policy number', phone: '24-hour emergency line' },
  passport: { icon: '🛂', label: 'Passport / ID', ref: 'Passport number', phone: '' },
  health: { icon: '💳', label: 'Health card (GHIC / EHIC)', ref: 'Card number', phone: '' },
  visa: { icon: '📑', label: 'Visa / travel authorisation', ref: 'Reference', phone: '' },
  licence: { icon: '🚗', label: 'Driving licence', ref: 'Licence number', phone: '' },
  medical: { icon: '💊', label: 'Medical info', ref: 'Details', phone: 'Doctor / GP' },
  contact: { icon: '☎️', label: 'Contact', ref: 'Who they are', phone: 'Phone' },
  other: { icon: '📄', label: 'Other document', ref: 'Reference', phone: 'Phone' },
};

/** Phone number for a tel: link ("+44 (0)20 7946 0000" → "+442079460000"). */
export function telHref(phone) {
  let n = String(phone || '').replace(/\(0\)/g, '').replace(/[^\d+*#]/g, '');
  if (n.indexOf('+') > 0) n = n.replace(/\+/g, '');
  return n.length >= 2 ? `tel:${n}` : '';
}

/** Phone numbers on bookings (hotel, car hire, restaurants…), for the contacts list. */
export function bookingPhones(items = []) {
  return items.filter((it) => telHref(it.phone))
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''))
    .map((it) => ({ id: it.id, type: it.type, title: it.title || it.provider || it.place?.name || '', phone: it.phone }));
}

/** Safety level shown for the AI advice check. */
export const SAFETY_LEVELS = {
  normal: { icon: '✅', label: 'No special warnings', cls: 'ok' },
  caution: { icon: '🟡', label: 'Take extra care', cls: 'warn' },
  some_areas: { icon: '🟠', label: 'Warnings for some areas', cls: 'warn' },
  essential_only: { icon: '🟠', label: 'Essential travel only', cls: 'bad' },
  avoid: { icon: '🔴', label: 'Advised not to travel', cls: 'bad' },
  unknown: { icon: '❔', label: 'Couldn\'t confirm', cls: '' },
};
