// Landlord Hub: end-to-end encryption for the shared portfolio.
//
// Every record, the shared settings and each device's name are encrypted on the device before they are
// uploaded, with AES-256-GCM and a key made when you first share. The key is only ever:
//   - kept on each device that has joined (in this browser's storage), and
//   - put in the invite link after the "#", which browsers never send to a server.
// Firebase (and anyone who can see the Firebase console) only sees scrambled text, record ids and dates
// of change. Each record's id is bound to its ciphertext, so records can't be swapped around unnoticed.

const te = new TextEncoder(), td = new TextDecoder();
const PREFIX = 'e1.';

export const b64url = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const unb64url = (s) => {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t + '='.repeat((4 - (t.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

/** A new random 256-bit key, as 43 URL-safe characters. */
export const newKey = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const isKey = (k) => /^[A-Za-z0-9_-]{43}$/.test(String(k || ''));
export const isEncrypted = (s) => typeof s === 'string' && s.startsWith(PREFIX);

const keys = new Map();
function cryptoKey(k) {
  if (!isKey(k)) return Promise.reject(new Error('missing or damaged encryption key'));
  if (!keys.has(k)) keys.set(k, crypto.subtle.importKey('raw', unb64url(k), 'AES-GCM', false, ['encrypt', 'decrypt']));
  return keys.get(k);
}

/** Encrypts any JSON value. `bind` (e.g. the record id) must be given again to decrypt. */
export async function seal(k, value, bind = '') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(bind) }, await cryptoKey(k), te.encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return PREFIX + b64url(out);
}

/** The value `seal` encrypted. Throws if the key is wrong, the text was changed, or `bind` differs. */
export async function open(k, text, bind = '') {
  if (!isEncrypted(text)) throw new Error('not encrypted');
  const raw = unb64url(text.slice(PREFIX.length));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: te.encode(bind) }, await cryptoKey(k), raw.subarray(12));
  return JSON.parse(td.decode(pt));
}
