// Planning: what's booked, what's missing, and links to booking sites,
// pre-filled with the trip's destination, dates and travellers.
// Pure functions (no DOM), unit-tested.

import { shapeOf, dateRange, addDays, datePart, daysBetween, hotelForNight, tripSpan } from './logic.js';

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** A town-ish name from a place name: "Hotel X, 12 Rue Y, 73700 Bourg-Saint-Maurice, France" → "Bourg-Saint-Maurice, France". */
export function townOf(name) {
  const parts = String(name || '').split(',').map((p) => clean(p)).filter(Boolean);
  if (!parts.length) return '';
  const tidy = (p) => clean(p.replace(/\b[A-Z]{0,2}\d{4,6}\b/g, '').replace(/\(([A-Z]{3})\)/g, '').replace(/\b(international )?airport\b/ig, ''));
  const generic = /\b(location|vacances|holidays?|rentals?|apartments?|appartements?|hotel|premium|residence|résidence|chalet|lodge|suites?)\b/i;
  const rest = parts.slice(1).map(tidy)
    .filter((p) => p && !/^\d/.test(p) && !/^[A-Z]{2,3}$/.test(p) && !/^(rue|via|avenue|street|road|chemin)\b/i.test(p));
  if (rest.length >= 2) return rest.slice(-2).join(', ');
  if (rest.length === 1) return rest[0];
  // "Résidence Le Ridge - Les Arcs - Location Vacances": the part that isn't the property or a generic word.
  const dashes = parts[0].split(/\s+-\s+/).map(tidy).filter(Boolean);
  if (dashes.length > 1) return dashes.slice(1).find((p) => !generic.test(p)) || dashes[1];
  return tidy(parts[0]);
}

const nightsOf = (h) => (h.start && h.end ? Math.max(0, daysBetween(datePart(h.start), datePart(h.end))) : 0);

/** Where the trip is: the one set on the trip, else the town of the longest stay, else the first arrival. */
export function tripDestination(meta = {}, items = []) {
  if (clean(meta.destination)) return clean(meta.destination);
  const stay = items.filter((i) => i.type === 'hotel' && i.place?.name).sort((a, b) => nightsOf(b) - nightsOf(a))[0];
  if (stay) return townOf(stay.place.name);
  const arrival = items.filter((i) => shapeOf(i.type) === 'journey' && i.to?.name && i.start).sort((a, b) => a.start.localeCompare(b.start))[0];
  return arrival ? townOf(arrival.to.name) : '';
}

/** Travellers for search links: set on the trip, else the people on the packing list, else 2. */
export function travellers(meta = {}, packing = []) {
  const n = Number(meta.travellers);
  if (n >= 1 && n <= 20) return Math.round(n);
  const people = packing.filter((p) => p.kind === 'person').length;
  return people || 2;
}

/** Nights with and without somewhere to stay: { nights, covered, gaps: [{ from, to, nights }] } (to = check-out day). */
export function stayCoverage(meta = {}, items = []) {
  const span = tripSpan(meta, items);
  if (!span.start || !span.end || span.end <= span.start) return { nights: 0, covered: 0, gaps: [] };
  const nights = dateRange(span.start, addDays(span.end, -1));
  const gaps = [];
  let covered = 0;
  for (const d of nights) {
    if (hotelForNight(items, d)) { covered++; continue; }
    const last = gaps[gaps.length - 1];
    if (last && last.to === d) { last.to = addDays(d, 1); last.nights++; } else gaps.push({ from: d, to: addDays(d, 1), nights: 1 });
  }
  return { nights: nights.length, covered, gaps };
}

const code = (p) => (String(p?.name || '').match(/\(([A-Z]{3})\)/) || [])[1] || '';
const same = (a, b) => !!a?.name && !!b?.name && (code(a) && code(a) === code(b) || clean(a.name).toLowerCase() === clean(b.name).toLowerCase());

/**
 * Getting there and back: the journeys (flights, trains, ferries…), the way
 * out (first one, early in the trip) and the way back (one at the end, back
 * towards where the trip started). `needBack`: an outbound with no return yet.
 */
export function travelCoverage(meta = {}, items = []) {
  const span = tripSpan(meta, items);
  const journeys = items.filter((i) => shapeOf(i.type) === 'journey' && i.start).sort((a, b) => a.start.localeCompare(b.start));
  const out = journeys.find((j) => span.start && datePart(j.start) <= addDays(span.start, 1)) || null;
  const back = [...journeys].reverse().find((j) => j !== out && (same(j.to, out?.from) || (span.end && datePart(j.start) >= addDays(span.end, -1)))) || null;
  return { journeys, out, back, needBack: !!out && !back, needOut: !journeys.length };
}

/** Does it look like a ski trip? (bookings, ideas, packing or the destination mention skiing) */
export function isSkiTrip(meta = {}, items = [], packing = []) {
  const text = [meta.name, meta.destination, ...items.map((i) => `${i.title || ''} ${i.place?.name || ''} ${i.notes || ''}`), ...packing.map((p) => p.name)].join(' ');
  return /\b(ski|skiing|snowboard|piste|lift ?pass|apr[eè]s)\b/i.test(text) || /\bski\b/i.test(text);
}

const q = encodeURIComponent;
const yymmdd = (d) => d.slice(2).replace(/-/g, '');

/**
 * Links to booking sites for a kind of booking, pre-filled where the site
 * allows it. ctx: { dest, start, end, people, from, to } (dates YYYY-MM-DD;
 * from/to are places with names, used for flights).
 */
export function bookingLinks(kind, { dest = '', start = '', end = '', people = 2, from = null, to = null } = {}) {
  const links = [];
  const add = (label, url) => links.push({ label, url });
  switch (kind) {
    case 'stay':
      if (!dest) break;
      add('Booking.com', `https://www.booking.com/searchresults.html?ss=${q(dest)}${start ? `&checkin=${start}` : ''}${end ? `&checkout=${end}` : ''}&group_adults=${people}&no_rooms=1`);
      add('Airbnb', `https://www.airbnb.com/s/${q(dest)}/homes?${start ? `checkin=${start}&` : ''}${end ? `checkout=${end}&` : ''}adults=${people}`);
      break;
    case 'flight': {
      const f = code(from) || clean(String(from?.name || '').split(',')[0]);
      const t = code(to) || clean(String(to?.name || '').split(',')[0]) || dest;
      if (!t) break;
      add('Google Flights', `https://www.google.com/travel/flights?q=${q(`Flights ${f ? `from ${f} ` : ''}to ${t}${start ? ` on ${start}` : ''}${end ? ` through ${end}` : ''}`)}`);
      if (code(from) && code(to) && start) {
        add('Skyscanner', `https://www.skyscanner.net/transport/flights/${code(from).toLowerCase()}/${code(to).toLowerCase()}/${yymmdd(start)}/${end ? `${yymmdd(end)}/` : ''}?adultsv2=${people}`);
      }
      break;
    }
    case 'car':
      if (!dest) break;
      add('Kayak', `https://www.kayak.co.uk/cars/${q(dest)}/${start}/${end}`);
      add('DiscoverCars', 'https://www.discovercars.com/');
      break;
    case 'activity':
      if (!dest) break;
      add('GetYourGuide', `https://www.getyourguide.com/s/?q=${q(dest)}${start ? `&date_from=${start}` : ''}${end ? `&date_to=${end}` : ''}`);
      add('Viator', `https://www.viator.com/searchResults/all?text=${q(dest)}`);
      break;
    case 'restaurant':
      if (!dest) break;
      add('Google Maps', `https://www.google.com/maps/search/${q(`restaurants in ${dest}`)}`);
      add('Tripadvisor', `https://www.tripadvisor.co.uk/Search?q=${q(`restaurants ${dest}`)}`);
      break;
    case 'ski':
      if (!dest) break;
      add('Ski hire', `https://www.google.com/search?q=${q(`ski hire ${dest}`)}`);
      add('Lift passes', `https://www.google.com/search?q=${q(`${dest} lift pass prices`)}`);
      add('Ski school', `https://www.google.com/search?q=${q(`ski school ${dest}`)}`);
      break;
    case 'insurance':
      add('Compare travel insurance', 'https://www.moneysupermarket.com/travel-insurance/');
      break;
    case 'parking':
      add('Holiday Extras', 'https://www.holidayextras.com/airport-parking.html');
      break;
    default:
  }
  return links;
}
