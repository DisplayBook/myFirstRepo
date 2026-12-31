// The apps on the dashboard, in the order they appear. To add one, add an entry here
// (a unit test fails if an app folder in this repo is missing from the list).
//   id:   its name in the dashboard's address (#/finance)
//   path: its folder, relative to launcher/
//   bg:   the tile's colour, matching the left edge of the app's icon; ink: text on it
export const APPS = [
  { id: 'trips', name: 'Trip Planner', short: 'Trips', about: 'Flights, hotels, drives and what’s on today', path: '../travel-planner/', bg: 'linear-gradient(#2c74e6, #2262cc)', ink: '#fff' },
  { id: 'finance', name: 'Family Finance', short: 'Finance', about: 'Pensions, savings, property and retirement', path: '../family-finance/', bg: '#1f6f5c', ink: '#fff' },
  { id: 'lease', name: 'Lease Compare', short: 'Lease', about: 'Lease a new car, or buy a used one', path: '../lease-compare/', bg: '#4fb3e8', ink: '#10223a' },
  { id: 'landlord', name: 'Landlord Hub', short: 'Landlord', about: 'Certificates, tenants, repairs and key dates', path: '../landlord-hub/', bg: '#1f6f50', ink: '#fff' },
  { id: 'fluid', name: 'Fluid Log', short: 'Fluids', about: 'Drinks and output against your daily target', path: '../fluid-log/', bg: '#1769c7', ink: '#fff' },
  { id: 'calf', name: 'Calf Care', short: 'Calf Care', about: 'Gentle exercises with timers and reminders', path: '../', bg: '#0b6560', ink: '#fff' },
];

/** The app a dashboard address points at, or null for the home screen. */
export const appFor = (hash) => APPS.find((a) => hash === `#/${a.id}`) || null;

/** A typed web address made whole ("example.com" gets https://), or null if it isn't one. */
export function cleanUrl(text) {
  const t = String(text ?? '').trim();
  if (!t || /\s/.test(t)) return null;
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(t) && !/^[^/]+:\d+(\/|$)/.test(t) ? t : `https://${t}`);
    return /^https?:$/.test(u.protocol) && u.hostname ? u.href : null;
  } catch { return null; }
}

/** Saved links, ignoring anything damaged. */
export function readLinks(json) {
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.filter((l) => l && typeof l.name === 'string' && l.name && cleanUrl(l.url) === l.url) : [];
  } catch { return []; }
}
