// Lock the app on this device with Face ID, Touch ID or a fingerprint.
//
// Uses a passkey kept by the device (WebAuthn, platform authenticator, user
// verification required): unlocking asks the phone to check your face or finger
// (or its passcode if that fails). Nothing is sent anywhere and nothing about it is
// shared with the household. It's a screen lock for the app: it stops someone who
// picks up your unlocked phone from opening your figures, but it does not encrypt
// what this device stores.

const KEY = 'ff:applock';

export function lockSettings() {
  try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; }
}
export function saveLockSettings(s) {
  if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY);
}

/** Can this device check a face or fingerprint for us? */
export async function biometricsAvailable() {
  try {
    return !!(window.PublicKeyCredential && navigator.credentials
      && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch { return false; }
}

/** What to call it on this device. */
export function biometricName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'Face ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  if (/Android/.test(ua)) return 'fingerprint or face unlock';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'fingerprint or face';
}

const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const toB64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

// Byte 32 of the authenticator data holds the flags; 0x04 = the user was verified.
const verified = (authData) => (new Uint8Array(authData)[32] & 0x04) !== 0;

/** Make the device's passkey for the lock (asks for Face ID once). Returns the settings to keep. */
export async function createLock(label) {
  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: rand(32),
      rp: { name: 'Family Finance' },
      user: { id: rand(16), name: `Family Finance lock${label ? ` · ${label}` : ''}`, displayName: label || 'Family Finance' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
      attestation: 'none',
      timeout: 60000,
    },
  });
  if (!cred) throw new Error('No passkey was made');
  const authData = cred.response.getAuthenticatorData?.();
  if (authData && !verified(authData)) throw new Error('The device did not check your face or fingerprint');
  return { id: toB64u(cred.rawId), after: 1 };
}

let pending = null;
/** Ask the device to check it's you. Resolves true, or throws if it wasn't. */
export async function verifyUser(settings = lockSettings()) {
  if (!settings) return true;
  pending?.abort();
  const ctrl = new AbortController();
  pending = ctrl;
  try {
    const cred = await navigator.credentials.get({
      publicKey: {
        challenge: rand(32),
        allowCredentials: [{ type: 'public-key', id: fromB64u(settings.id), transports: ['internal', 'hybrid'] }],
        userVerification: 'required',
        timeout: 60000,
      },
      signal: ctrl.signal,
    });
    if (!cred || !verified(cred.response.authenticatorData)) throw new Error('Not verified');
    return true;
  } finally {
    if (pending === ctrl) pending = null;
  }
}
export function cancelVerify() { pending?.abort(); pending = null; }
