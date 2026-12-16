// App lock with Face ID / Touch ID, using a passkey on this device (WebAuthn).
// No server: the passkey only proves to this app that the phone's owner is
// present (Face ID, or the phone's passcode as a fallback). It hides the app
// on a phone someone else picks up; it doesn't encrypt anything.

const KEY = 'tp:lock';
export const LOCK_AFTER = [[0, 'Straight away'], [60, 'After 1 minute'], [300, 'After 5 minutes'], [900, 'After 15 minutes']];

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

/** { credId, after } when the lock is on for this device, else null. */
export function lockSettings() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    return v?.credId ? { after: 60, ...v } : null;
  } catch { return null; }
}
export function setLockAfter(after) {
  const v = lockSettings();
  if (v) localStorage.setItem(KEY, JSON.stringify({ ...v, after }));
}
export function clearLock() { localStorage.removeItem(KEY); }

/** What the phone calls it: Face ID on iPhone, Touch ID on a Mac… */
export function bioName(ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return 'Face ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'your screen lock';
}

/** Can this device check it's you (Face ID, Touch ID, fingerprint…)? */
export async function lockSupported() {
  try {
    return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch { return false; }
}

/** The flags byte of the authenticator data: did the device verify the person (UV)? */
export function userVerified(authData) {
  const b = new Uint8Array(authData);
  return b.length > 32 && (b[32] & 0x04) === 0x04;
}

/** Turn the lock on: makes a passkey on this device (asks for Face ID). */
export async function enableLock({ after = 60 } = {}) {
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: 'Trip Planner', id: location.hostname },
      user: { id: random(16), name: 'Trip Planner lock', displayName: 'Trip Planner lock (this device)' },
      challenge: random(32),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      timeout: 60000,
      attestation: 'none',
    },
  });
  if (!cred) throw new Error('Face ID was cancelled');
  localStorage.setItem(KEY, JSON.stringify({ credId: b64url(cred.rawId), after }));
  return true;
}

/** Ask for Face ID. Resolves true when it's you; throws if cancelled or failed. */
export async function verify() {
  const s = lockSettings();
  if (!s) return true;
  const res = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: fromB64url(s.credId) }],
      userVerification: 'required',
      timeout: 60000,
    },
  });
  if (!res || !userVerified(res.response.authenticatorData)) throw new Error('Not verified');
  return true;
}

/** True when the app should lock again after being away since `hiddenAt` (ms). */
export function shouldRelock(hiddenAt, now, after) {
  return !!hiddenAt && now - hiddenAt >= after * 1000;
}
