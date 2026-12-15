// Encryption with a household passphrase (optional, for shared households).
//
// The passphrase never leaves the device. It is stretched into an AES-256 key
// (PBKDF2-SHA256), and every value is sealed with AES-GCM before it is sent to
// Firebase. What stays readable there:
//   - the household's owner id and the "lock" (salt + a sealed check value),
//   - the names of the household's top-level fields (people, assumptions, ...),
//   - each record's kind (account, pension, ...), which the database rules check.
// Everything else (names, amounts, providers, notes, plans) is sealed.

const ITERATIONS = 600000;
const CHECK = 'family-finance';
const PREFIX = 'e1:';
const enc = new TextEncoder();
const dec = new TextDecoder();

const toB64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/** The key for a passphrase and salt. */
export async function deriveKey(pass, salt, iter = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: fromB64(salt), iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
export async function exportKey(key) { return toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key))); }
export function importKey(b64) { return crypto.subtle.importKey('raw', fromB64(b64), 'AES-GCM', true, ['encrypt', 'decrypt']); }

export const isSealed = (v) => typeof v === 'string' && v.startsWith(PREFIX);

/** Any JSON value, sealed into a string. */
export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value ?? null))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv); out.set(ct, 12);
  return PREFIX + toB64(out);
}
/** A sealed string back to its value. Plain values pass through unchanged. */
export async function open(key, s) {
  if (!isSealed(s)) return s;
  const raw = fromB64(s.slice(PREFIX.length));
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, key, raw.slice(12));
  return JSON.parse(dec.decode(pt));
}

/** A new lock for a passphrase: {lock, key}. The lock is stored in the household. */
export async function makeLock(pass, iter = ITERATIONS) {
  const salt = toB64(crypto.getRandomValues(new Uint8Array(16)));
  const key = await deriveKey(pass, salt, iter);
  return { lock: { v: 1, salt, iter, check: await seal(key, CHECK) }, key };
}
/** The key if the passphrase opens the lock, else null. */
export async function openLock(lock, pass) {
  try {
    const key = await deriveKey(pass, lock.salt, lock.iter || ITERATIONS);
    return (await keyFits(lock, key)) ? key : null;
  } catch { return null; }
}
export async function keyFits(lock, key) {
  try { return (await open(key, lock.check)) === CHECK; } catch { return false; }
}

const KEEP = new Set(['owner', 'lock']);
/** The household's fields, each value sealed (owner and lock stay readable). */
export async function sealMeta(key, meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v === undefined) continue;
    out[k] = KEEP.has(k) ? v : await seal(key, v);
  }
  return out;
}
export async function openMeta(key, meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta)) out[k] = KEEP.has(k) ? v : await open(key, v);
  return out;
}
/** A record as {kind, enc}: the rules need the kind. */
export async function sealRecord(key, rec) {
  const { kind, ...rest } = rec;
  return { kind, enc: await seal(key, rest) };
}
export async function openRecord(key, rec) {
  if (!isSealed(rec.enc)) return rec;
  const { id, kind } = rec;
  return { ...(await open(key, rec.enc)), kind, ...(id ? { id } : {}) };
}
