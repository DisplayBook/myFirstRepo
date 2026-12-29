// Encryption of what this device keeps (optional, per device).
//
// With it on, everything the app stores in this browser about your money is sealed
// with AES-256-GCM: the household's figures (the copy kept for offline use, or the
// whole household when it is kept on this device only), the adviser chat, the
// remembered household passphrase and an Anthropic API key. Screen preferences and
// the list of which household this device belongs to stay readable.
//
// A random "device key" seals the data. It is itself stored sealed twice over:
//   - with a key made from a device passphrase (PBKDF2-SHA256, 600,000 rounds),
//     which always works;
//   - optionally with a secret that a passkey gives only after Face ID, Touch ID or
//     Windows Hello has checked it's you (the WebAuthn "PRF" extension).
// While the app is unlocked the device key and the opened values live in memory
// only; locking forgets both. Reads are synchronous (from memory); writes update
// memory at once and are sealed and saved a moment later, in order.

import { deriveKey, seal, open, isSealed } from './crypto.js';

const VAULT = 'ff:vault';
const PURGE = 'ff:vault-purge';
const ITERATIONS = 600000;
const enc = new TextEncoder();
const toB64 = (bytes) => { let s = ''; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); };
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const toB64u = (b) => toB64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => fromB64(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));

/** Which stored values are sealed. */
export const isProtected = (k) => /^ff:(house|snap|key|chat):/.test(k) || k === 'ff:anthropicKey';

let dek = null; // the device key, while unlocked
const mem = new Map(); // protected key -> plain string, while unlocked
const chains = new Map(); // protected key -> the last pending write

export function vaultInfo() {
  try { return JSON.parse(localStorage.getItem(VAULT)) || null; } catch { return null; }
}
const saveInfo = (v) => localStorage.setItem(VAULT, JSON.stringify(v));
export const vaultOn = () => !!vaultInfo();
export const vaultOpen = () => !!dek;

// ---------- reading and writing ----------

export function vget(k) {
  if (!vaultOn() || !isProtected(k)) return localStorage.getItem(k);
  return mem.has(k) ? mem.get(k) : null;
}
function writeLater(k) {
  const key = dek;
  const prev = chains.get(k) || Promise.resolve();
  const next = prev.then(async () => {
    if (!mem.has(k)) { localStorage.removeItem(k); return; }
    const sealed = await seal(key, mem.get(k));
    if (dek !== key) return; // locked meanwhile: the value was already saved before, or is gone
    try { localStorage.setItem(k, sealed); } catch (err) { window.dispatchEvent(new CustomEvent('vault-error', { detail: err })); }
  });
  chains.set(k, next.catch(() => {}));
  return next;
}
/** Store a string (null removes it). Throws if the vault is locked. */
export function vset(k, v) {
  if (!vaultOn() || !isProtected(k)) {
    if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v);
    return;
  }
  if (!dek) throw new Error('This device is locked');
  if (v == null) mem.delete(k); else mem.set(k, String(v));
  writeLater(k);
}
export const vremove = (k) => vset(k, null);
/** Wait until everything written so far is saved. */
export const vflush = () => Promise.all([...chains.values()]);

/** Another tab changed a sealed value: open it into memory. */
export async function vrefresh(k) {
  if (!vaultOn() || !dek || !isProtected(k)) return;
  const raw = localStorage.getItem(k);
  if (raw == null) { mem.delete(k); return; }
  try { mem.set(k, await open(dek, raw)); } catch { /* sealed with another key */ }
}

// ---------- the device key ----------

async function dekFromRaw(raw) {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}
const rawOf = async (key) => new Uint8Array(await crypto.subtle.exportKey('raw', key));

// Open every sealed value into memory.
async function loadAll(key) {
  mem.clear();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!isProtected(k)) continue;
    const raw = localStorage.getItem(k);
    try { mem.set(k, isSealed(raw) ? await open(key, raw) : raw); } catch { /* not ours: leave it */ }
  }
  dek = key;
  // Anything still plain (left from before) gets sealed now.
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (isProtected(k) && mem.has(k) && !isSealed(localStorage.getItem(k))) writeLater(k);
  }
}

/** Unlock with the device passphrase. Resolves true, or false if it's wrong. */
export async function unlockWithPass(pass) {
  const v = vaultInfo();
  if (!v?.pass) return false;
  try {
    const wk = await deriveKey(pass, v.pass.salt, v.pass.iter || ITERATIONS);
    const raw = fromB64(await open(wk, v.pass.box));
    await loadAll(await dekFromRaw(raw));
    return true;
  } catch { return false; }
}

/** Forget the device key and the opened values (the sealed copies stay). */
export async function lockVault() {
  await vflush();
  dek = null;
  mem.clear();
}

/**
 * Turn encryption on: a new device key, sealed with the passphrase; everything
 * protected is sealed with it. `iter` is for tests.
 */
export async function enableVault(pass, { after = 1, iter = ITERATIONS } = {}) {
  if (vaultOn()) throw new Error('Already encrypted');
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const salt = toB64(rand(16));
  const wk = await deriveKey(pass, salt, iter);
  const box = await seal(wk, toB64(await rawOf(key)));
  // Read the plain values first, then switch over.
  mem.clear();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (isProtected(k)) mem.set(k, localStorage.getItem(k));
  }
  saveInfo({ v: 1, pass: { salt, iter, box }, after, since: new Date().toISOString() });
  localStorage.setItem(PURGE, '1');
  dek = key;
  for (const k of mem.keys()) writeLater(k);
  await vflush();
}

/** Turn encryption off: everything goes back to plain storage. Needs the vault open. */
export async function disableVault() {
  if (!vaultOn()) return;
  if (!dek) throw new Error('Unlock first');
  await vflush();
  for (const [k, v] of mem) localStorage.setItem(k, v);
  localStorage.removeItem(VAULT);
  dek = null;
  mem.clear();
}

/** A new device passphrase (the vault must be open). */
export async function changePass(pass, { iter = ITERATIONS } = {}) {
  const v = vaultInfo();
  if (!v || !dek) throw new Error('Unlock first');
  const salt = toB64(rand(16));
  const wk = await deriveKey(pass, salt, iter);
  saveInfo({ ...v, pass: { salt, iter, box: await seal(wk, toB64(await rawOf(dek))) } });
}

export function setAfter(after) { const v = vaultInfo(); if (v) saveInfo({ ...v, after }); }

/** Remove everything sealed on this device (when the passphrase is lost). */
export function eraseVault() {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (isProtected(k)) localStorage.removeItem(k);
  }
  localStorage.removeItem(VAULT);
  localStorage.setItem(PURGE, '1');
  dek = null;
  mem.clear();
}

// ---------- Face ID / Touch ID / Windows Hello (passkey with PRF) ----------

const prfInput = (salt) => ({ prf: { eval: { first: fromB64(salt) } } });
async function keyFromPrf(secret) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode('family-finance device key') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function prfSecret(credId, salt, signal) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: rand(32),
      allowCredentials: [{ type: 'public-key', id: fromB64u(credId), transports: ['internal', 'hybrid'] }],
      userVerification: 'required',
      timeout: 60000,
      extensions: prfInput(salt),
    },
    signal,
  });
  const first = cred?.getClientExtensionResults?.().prf?.results?.first;
  if (!first) throw new Error('This device’s passkey can’t unlock the encryption');
  return first;
}

/**
 * Let Face ID (etc.) unlock the device key too: makes a passkey with the PRF
 * extension. Throws with a plain message if this device can't.
 */
export async function addBiometric(label) {
  const v = vaultInfo();
  if (!v || !dek) throw new Error('Unlock first');
  const salt = toB64(rand(32));
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: rand(32),
      rp: { name: 'Family Finance' },
      user: { id: rand(16), name: `Family Finance encryption${label ? ` · ${label}` : ''}`, displayName: label || 'Family Finance' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none',
      timeout: 60000,
      extensions: prfInput(salt),
    },
  });
  if (!cred) throw new Error('No passkey was made');
  const ext = cred.getClientExtensionResults?.().prf;
  if (!ext?.enabled && !ext?.results?.first) throw new Error('This device’s passkeys can’t hold an encryption key, so use the passphrase here.');
  const id = toB64u(cred.rawId);
  // Some devices give the secret straight away, others only when the passkey is used.
  const secret = ext.results?.first || await prfSecret(id, salt);
  const box = await seal(await keyFromPrf(secret), toB64(await rawOf(dek)));
  saveInfo({ ...v, bio: { id, salt, box } });
}
export function removeBiometric() { const v = vaultInfo(); if (v) { const { bio: _b, ...rest } = v; saveInfo(rest); } }

let pending = null;
/** Unlock with Face ID (etc.). Resolves true; throws if it wasn't you or was cancelled. */
export async function unlockWithBiometric() {
  const v = vaultInfo();
  if (!v?.bio) throw new Error('Face ID isn’t set up for this device');
  pending?.abort();
  const ctrl = new AbortController();
  pending = ctrl;
  try {
    const secret = await prfSecret(v.bio.id, v.bio.salt, ctrl.signal);
    const raw = fromB64(await open(await keyFromPrf(secret), v.bio.box));
    await loadAll(await dekFromRaw(raw));
    return true;
  } finally {
    if (pending === ctrl) pending = null;
  }
}
export function cancelBiometric() { pending?.abort(); pending = null; }

// ---------- the browser's own copy of the synced data ----------

/**
 * Firebase keeps its own offline copy of the shared data. With encryption on it
 * keeps it in memory only; the copy it kept before is deleted (before Firebase starts).
 */
export async function purgeSyncCache() {
  if (!localStorage.getItem(PURGE)) return;
  try {
    const list = (await indexedDB.databases?.()) || [];
    await Promise.all(list.filter((d) => d.name?.startsWith('firestore/')).map((d) => new Promise((res) => {
      const r = indexedDB.deleteDatabase(d.name);
      r.onsuccess = r.onerror = r.onblocked = () => res();
    })));
  } catch { /* not supported: nothing to delete */ }
  localStorage.removeItem(PURGE);
}
