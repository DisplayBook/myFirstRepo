// Storage for the household's finances.
//
// Two backends with the same interface:
//   local: this device only (localStorage). For trying the app out.
//   cloud: Firebase Firestore. Both of you see and edit the same data live; it
//          keeps working offline and syncs when back online.
//
// Firestore layout:
//   households/{hid}                 name, people, assumptions, currency, owner
//   households/{hid}/members/{uid}   devices allowed in (join with an invite code)
//   households/{hid}/invites/{code}  the current invite code (members only)
//   households/{hid}/records/{id}    one document per account, pension, debt,
//                                    policy, property or bucket-list item
// One document per record means two people editing different things at the same
// time never overwrite each other.

import { firebaseConfig } from './config.js';
import { importKey, exportKey, keyFits, openLock, makeLock, sealMeta, openMeta, sealRecord, openRecord } from './crypto.js';
import { vget, vset, vremove, vrefresh, vaultOn } from './vault.js';

const FIREBASE_VERSION = '10.14.1';
const SETTINGS = 'ff:settings';
const LOCAL = (id) => `ff:house:${id}`;
const SNAP = (id) => `ff:snap:${id}`;
const KEY = (id) => `ff:key:${id}`;
const BACKUP = (id) => `ff:backup:${id}`;

const readJSON = (k, fallback) => {
  try { const v = JSON.parse(vget(k)); return v ?? fallback; } catch { return fallback; }
};
// Values that hold figures go through the device encryption when it is on (vault.js).
const writeJSON = (k, v) => {
  try { vset(k, JSON.stringify(v)); return true; } catch { return false; }
};

// ---------- device-only preferences ----------

export const DEFAULT_SETTINGS = { name: '', household: '', kind: '' };
export function getSettings() { return { ...DEFAULT_SETTINGS, ...readJSON(SETTINGS, {}) }; }
export function setSettings(patch) { const s = { ...getSettings(), ...patch }; writeJSON(SETTINGS, s); return s; }

/** When this device last downloaded a backup of the household (ISO date or ''). */
export const lastBackup = (id) => localStorage.getItem(BACKUP(id)) || '';
export const markBackup = (id) => localStorage.setItem(BACKUP(id), new Date().toISOString());

/** Everything this device keeps about a household (not the shared copy). */
export function forgetDevice(id) {
  for (const k of [LOCAL(id), SNAP(id), KEY(id), `ff:chat:${id}`]) { try { vremove(k); } catch { localStorage.removeItem(k); } }
  localStorage.removeItem(BACKUP(id));
  keys.delete(id);
}
/** Carry this device's backup date and chat history over to a household's new id. */
export function carryOver(from, to) {
  for (const k of [BACKUP, (id) => `ff:chat:${id}`]) {
    const v = vget(k(from));
    if (v) vset(k(to), v);
  }
}

export const cloudConfigured = () => !!(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId);

export function newId(len = 20) {
  const a = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const b = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(b, (x) => a[x % 62]).join('');
}

// ---------- local backend ----------

const listeners = new Map();
function emitLocal(id) {
  const d = readJSON(LOCAL(id), null);
  for (const cb of listeners.get(id) || []) cb(d);
}
window.addEventListener('storage', (e) => {
  if (e.key && e.key.startsWith('ff:house:')) vrefresh(e.key).then(() => emitLocal(e.key.slice(9)));
});
function mutateLocal(id, fn) {
  const d = readJSON(LOCAL(id), { meta: {}, records: {} });
  fn(d);
  if (!writeJSON(LOCAL(id), d)) throw new Error('Could not save: device storage is full');
  emitLocal(id);
}

const local = {
  kind: 'local',
  open(id, onData, onStatus) {
    const cb = (d) => onData(d ? { meta: d.meta || {}, records: Object.values(d.records || {}), exists: true } : { meta: {}, records: [], exists: false });
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(cb);
    onStatus({ state: 'local' });
    queueMicrotask(() => emitLocal(id));
    return () => listeners.get(id)?.delete(cb);
  },
  async create(id, meta) { writeJSON(LOCAL(id), { meta, records: {} }); emitLocal(id); },
  async saveMeta(id, patch) { mutateLocal(id, (d) => { d.meta = { ...d.meta, ...patch }; }); },
  async saveRecord(id, rec) { mutateLocal(id, (d) => { d.records[rec.id] = rec; }); },
  async deleteRecord(id, recId) { mutateLocal(id, (d) => { delete d.records[recId]; }); },
  async importAll(id, data) {
    mutateLocal(id, (d) => {
      d.meta = { ...d.meta, ...data.meta };
      for (const r of data.records || []) d.records[r.id] = r;
    });
  },
};

// ---------- cloud backend (Firebase) ----------

let cloudPromise = null;
function loadCloud() {
  if (cloudPromise) return cloudPromise;
  cloudPromise = (async () => {
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/`;
    const [appMod, authMod, fs] = await Promise.all([
      import(`${base}firebase-app.js`), import(`${base}firebase-auth.js`), import(`${base}firebase-firestore.js`),
    ]);
    const { emulators, ...config } = firebaseConfig;
    // A named app, so it never clashes with another app's Firebase on the same site.
    const app = appMod.initializeApp(config, 'family-finance');
    const auth = authMod.getAuth(app);
    if (emulators) authMod.connectAuthEmulator(auth, `http://${emulators.auth}`, { disableWarnings: true });
    let db;
    try {
      // With this device encrypted, Firebase's own offline copy stays in memory: the
      // app keeps its sealed copy for opening offline.
      db = fs.initializeFirestore(app, { localCache: vaultOn() ? fs.memoryLocalCache() : fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
    } catch {
      db = fs.getFirestore(app);
    }
    if (emulators) {
      const [host, port] = emulators.firestore.split(':');
      fs.connectFirestoreEmulator(db, host, Number(port));
    }
    const signedIn = new Promise((resolve) => {
      const stop = authMod.onAuthStateChanged(auth, (u) => { if (u) { stop(); resolve(u); } });
      authMod.signInAnonymously(auth).catch(() => { /* offline: cached session still works */ });
    });
    return { fs, db, auth, signedIn };
  })();
  cloudPromise.catch(() => { cloudPromise = null; });
  return cloudPromise;
}
async function ready(msg) {
  const c = await loadCloud();
  await Promise.race([c.signedIn, new Promise((_, no) => setTimeout(() => no(new Error(msg)), 10000))]);
  return c;
}

// ---------- the household passphrase (encrypted shared households) ----------
//
// The key made from the passphrase is kept on each device that has entered it,
// so it isn't asked for every time. Whether a household is encrypted comes
// from the shared copy: its "lock" field.

const keys = new Map(); // household id -> CryptoKey
const locks = new Map(); // household id -> the lock last seen in the shared copy, or null
const owners = new Map(); // household id -> owner uid in the shared copy
const resends = new Map(); // household id -> redo the last update (after unlocking)

async function keyFor(id) {
  if (keys.has(id)) return keys.get(id);
  const b64 = vget(KEY(id));
  if (!b64) return null;
  try { const k = await importKey(b64); keys.set(id, k); return k; } catch { return null; }
}
async function keepKey(id, key) { keys.set(id, key); vset(KEY(id), await exportKey(key)); }
function dropKey(id) { keys.delete(id); try { vremove(KEY(id)); } catch { /* locked */ } }

/** The shared copy, opened with this device's key. */
async function decode(id, meta, records) {
  const lock = meta.lock || null;
  let key = await keyFor(id);
  if (lock && key && !(await keyFits(lock, key))) { dropKey(id); key = null; }
  const strip = ({ lock: _l, ...m }) => m;
  if (lock && !key) return { meta: {}, records: [], locked: true, encrypted: true };
  if (!key) return { meta: strip(meta), records, locked: false, encrypted: false };
  try {
    const m = await openMeta(key, meta);
    const r = await Promise.all(records.map((x) => openRecord(key, x).catch(() => null)));
    return { meta: strip(m), records: r.filter(Boolean), locked: false, encrypted: !!lock };
  } catch {
    return { meta: {}, records: [], locked: true, encrypted: true };
  }
}
async function sealingKey(id) {
  if (!locks.get(id)) return null;
  const key = await keyFor(id);
  if (!key) throw new Error('Enter the household passphrase first');
  return key;
}

const snapTimers = new Map();
function saveSnapshot(id, data) {
  clearTimeout(snapTimers.get(id));
  snapTimers.set(id, setTimeout(() => writeJSON(SNAP(id), { at: new Date().toISOString(), data }), 800));
}

const cloud = {
  kind: 'cloud',
  open(id, onData, onStatus) {
    let stopped = false;
    let live = false;
    const unsubs = [];
    let meta = null, metaExists = null, records = null, member = null, metaMeta = null, recMeta = null;
    let seq = 0;
    const send = async () => {
      if (metaExists === null || records === null || member === null) return;
      const my = ++seq;
      const raw = meta || {};
      locks.set(id, raw.lock || null);
      if (raw.owner) owners.set(id, raw.owner);
      // The other device turned encryption off: forget the old key.
      if (!raw.lock && metaExists && metaMeta && !metaMeta.fromCache && !metaMeta.hasPendingWrites && vget(KEY(id))) dropKey(id);
      const out = await decode(id, raw, records);
      if (my !== seq || stopped) return;
      live = true;
      onData({ meta: out.meta, records: out.records, exists: metaExists, member, locked: out.locked, encrypted: out.encrypted });
      if (metaExists && member && !out.locked) saveSnapshot(id, { meta: out.meta, records: out.records, encrypted: out.encrypted });
      const pending = metaMeta?.hasPendingWrites || recMeta?.hasPendingWrites;
      const cached = metaMeta?.fromCache || recMeta?.fromCache;
      onStatus({ state: pending ? 'pending' : cached ? 'offline' : 'synced' });
    };
    resends.set(id, () => { send(); });
    onStatus({ state: 'connecting' });
    const early = readJSON(SNAP(id), null);
    if (early?.data) queueMicrotask(() => { if (!stopped && !live) onData({ ...early.data, exists: true, member: true }); });
    let retryTimer = null;
    const retry = () => { window.removeEventListener('online', retry); clearTimeout(retryTimer); if (!stopped && !live) start(); };
    const fallBack = (err) => {
      if (stopped) return;
      if (!live && early?.data) onStatus({ state: 'copy', at: early.at });
      else if (!live) onStatus({ state: 'error', message: `Could not start sync (${err.message}). Are you online?` });
      window.addEventListener('online', retry);
      retryTimer = setTimeout(retry, 30000);
    };
    const start = () => loadCloud().then(async ({ fs, db, auth, signedIn }) => {
      await Promise.race([signedIn, new Promise((r) => setTimeout(r, 4000))]);
      if (stopped) return;
      const uid = auth.currentUser?.uid;
      const onErr = (err) => {
        if (err.code === 'permission-denied') { member = false; metaExists = metaExists ?? false; records = records ?? []; send(); onStatus({ state: 'error', message: 'This device is not in the household. Open an invite link to join.' }); } else onStatus({ state: 'error', message: err.message });
      };
      if (!uid) { fallBack(new Error('not signed in')); return; }
      unsubs.push(fs.onSnapshot(fs.doc(db, 'households', id, 'members', uid), (snap) => {
        const was = member;
        member = snap.exists();
        if (!member) { metaExists = metaExists ?? true; records = records ?? []; }
        send();
        if (member && !was) listenData();
      }, onErr));
      let listening = false;
      const listenData = () => {
        if (listening) return;
        listening = true;
        unsubs.push(fs.onSnapshot(fs.doc(db, 'households', id), { includeMetadataChanges: true }, (snap) => {
          meta = snap.data() || null; metaExists = snap.exists(); metaMeta = snap.metadata; send();
        }, onErr));
        unsubs.push(fs.onSnapshot(fs.collection(db, 'households', id, 'records'), { includeMetadataChanges: true }, (snap) => {
          records = snap.docs.map((d) => ({ ...d.data(), id: d.id })); recMeta = snap.metadata; send();
        }, onErr));
      };
    }).catch(fallBack);
    start();
    return () => { stopped = true; resends.delete(id); clearTimeout(retryTimer); window.removeEventListener('online', retry); unsubs.forEach((u) => u()); };
  },
  // The household, its owner's member entry and the first invite code go in one
  // batch; the rules check them together.
  async create(id, meta) {
    const { fs, db, auth } = await ready('Connect to the internet to create a shared household');
    const uid = auth.currentUser.uid;
    const at = new Date().toISOString();
    const batch = fs.writeBatch(db);
    batch.set(fs.doc(db, 'households', id), { ...meta, owner: uid });
    batch.set(fs.doc(db, 'households', id, 'members', uid), { at, name: getSettings().name.slice(0, 60) });
    batch.set(fs.doc(db, 'households', id, 'invites', newId(24)), { at });
    await batch.commit();
  },
  async join(id, code) {
    const { fs, db, auth } = await ready('Connect to the internet to join the household');
    await fs.setDoc(fs.doc(db, 'households', id, 'members', auth.currentUser.uid), { at: new Date().toISOString(), code, name: getSettings().name.slice(0, 60) });
  },
  async inviteCode(id) {
    const { fs, db } = await loadCloud();
    const snap = await fs.getDocs(fs.collection(db, 'households', id, 'invites'));
    const codes = snap.docs.map((d) => ({ code: d.id, at: d.data().at || '' })).sort((a, b) => b.at.localeCompare(a.at));
    return codes[0]?.code || cloud.resetInvite(id);
  },
  async resetInvite(id) {
    const { fs, db } = await loadCloud();
    const old = await fs.getDocs(fs.collection(db, 'households', id, 'invites'));
    const code = newId(24);
    const batch = fs.writeBatch(db);
    old.docs.forEach((d) => batch.delete(d.ref));
    batch.set(fs.doc(db, 'households', id, 'invites', code), { at: new Date().toISOString() });
    await batch.commit();
    return code;
  },
  async members(id) {
    const { fs, db } = await loadCloud();
    const snap = await fs.getDocs(fs.collection(db, 'households', id, 'members'));
    return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
  },
  async removeMember(id, uid) {
    const { fs, db } = await loadCloud();
    await fs.deleteDoc(fs.doc(db, 'households', id, 'members', uid));
  },
  async myUid() { const { auth } = await loadCloud(); return auth.currentUser?.uid; },
  // Writes resolve when the server confirms; offline Firestore queues them, so the
  // app does not wait on them before updating the screen.
  async saveMeta(id, patch) {
    const { fs, db } = await loadCloud();
    const key = await sealingKey(id);
    const { owner: _o, lock: _l, ...p } = clean(patch);
    await fs.setDoc(fs.doc(db, 'households', id), key ? await sealMeta(key, p) : p, { merge: true });
  },
  async saveRecord(id, rec) {
    const { fs, db } = await loadCloud();
    const key = await sealingKey(id);
    const { id: recId, ...data } = clean(rec);
    await fs.setDoc(fs.doc(db, 'households', id, 'records', recId), key ? await sealRecord(key, data) : data);
  },
  async deleteRecord(id, recId) {
    const { fs, db } = await loadCloud();
    await fs.deleteDoc(fs.doc(db, 'households', id, 'records', recId));
  },
  async importAll(id, data) {
    const { fs, db } = await loadCloud();
    const key = await sealingKey(id);
    const { owner: _o, lock: _l, encrypted: _e, ...meta } = clean(data.meta || {});
    let batch = fs.writeBatch(db);
    let n = 0;
    batch.set(fs.doc(db, 'households', id), key ? await sealMeta(key, meta) : meta, { merge: true });
    for (const r of data.records || []) {
      const { id: recId, ...rest } = clean(r);
      batch.set(fs.doc(db, 'households', id, 'records', recId), key ? await sealRecord(key, rest) : rest);
      if (++n % 400 === 0) { await batch.commit(); batch = fs.writeBatch(db); }
    }
    await batch.commit();
  },

  // ----- encryption -----
  /** Is the shared copy encrypted, and can this device open it? */
  lockState(id) { return { encrypted: !!locks.get(id), unlocked: keys.has(id) }; },
  /** Try a passphrase on this device. True if it was right. */
  async unlock(id, pass) {
    const lock = locks.get(id);
    if (!lock) return true;
    const key = await openLock(lock, pass);
    if (!key) return false;
    await keepKey(id, key);
    resends.get(id)?.();
    return true;
  },
  /** Encrypt everything with a (new) passphrase, or with pass = null turn encryption off. */
  async setPassphrase(id, pass, meta, records) {
    const { fs, db } = await ready('Connect to the internet to change encryption');
    const made = pass ? await makeLock(pass) : null;
    const owner = owners.get(id) || meta.owner;
    const { owner: _o, lock: _l, encrypted: _e, ...rest } = clean(meta);
    const doc = made ? { owner, lock: made.lock, ...(await sealMeta(made.key, rest)) } : { owner, ...rest };
    // Know the new key before the change shows up here.
    if (made) { await keepKey(id, made.key); locks.set(id, made.lock); } else locks.set(id, null);
    let batch = fs.writeBatch(db);
    let n = 0;
    batch.set(fs.doc(db, 'households', id), doc);
    for (const r of records) {
      const { id: recId, ...data } = clean(r);
      batch.set(fs.doc(db, 'households', id, 'records', recId), made ? await sealRecord(made.key, data) : data);
      if (++n % 400 === 0) { await batch.commit(); batch = fs.writeBatch(db); }
    }
    await batch.commit();
    if (!made) dropKey(id);
  },
  /** Delete the shared copy for everyone: the figures, invites and devices. */
  async wipe(id) {
    const { fs, db, auth } = await ready('Connect to the internet to delete the shared copy');
    const uid = auth.currentUser.uid;
    const all = async (sub) => (await fs.getDocs(fs.collection(db, 'households', id, sub))).docs;
    const del = async (docs) => {
      for (let i = 0; i < docs.length; i += 400) {
        const batch = fs.writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    };
    await del(await all('records'));
    await del(await all('invites'));
    // The household itself can't be deleted (the rules keep it); empty it instead.
    await fs.setDoc(fs.doc(db, 'households', id), { owner: owners.get(id) || uid, closed: new Date().toISOString() });
    const members = await all('members');
    await del(members.filter((d) => d.id !== uid));
    await del(members.filter((d) => d.id === uid));
  },
  /** Take this device out of the household; the shared copy stays for the others. */
  async leave(id) {
    const { fs, db, auth } = await ready('Connect to the internet to leave the household');
    await fs.deleteDoc(fs.doc(db, 'households', id, 'members', auth.currentUser.uid));
  },
};

// Firestore refuses `undefined`.
function clean(o) { return JSON.parse(JSON.stringify(o)); }

/** This device's sign-in token, for the household's AI server. */
export async function idToken() {
  const { auth, signedIn } = await loadCloud();
  await Promise.race([signedIn, new Promise((_, no) => setTimeout(() => no(new Error('The adviser needs an internet connection')), 10000))]);
  return auth.currentUser.getIdToken();
}

export function backend(kind) { return kind === 'cloud' ? cloud : local; }
export { local, cloud };
