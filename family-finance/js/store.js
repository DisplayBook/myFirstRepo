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

const FIREBASE_VERSION = '10.14.1';
const SETTINGS = 'ff:settings';
const LOCAL = (id) => `ff:house:${id}`;
const SNAP = (id) => `ff:snap:${id}`;

const readJSON = (k, fallback) => {
  try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fallback; } catch { return fallback; }
};
const writeJSON = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
};

// ---------- device-only preferences ----------

export const DEFAULT_SETTINGS = { name: '', household: '', kind: '' };
export function getSettings() { return { ...DEFAULT_SETTINGS, ...readJSON(SETTINGS, {}) }; }
export function setSettings(patch) { const s = { ...getSettings(), ...patch }; writeJSON(SETTINGS, s); return s; }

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
  if (e.key && e.key.startsWith('ff:house:')) emitLocal(e.key.slice(9));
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
      db = fs.initializeFirestore(app, { localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }) });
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
    const send = () => {
      if (metaExists === null || records === null || member === null) return;
      live = true;
      const data = { meta: meta || {}, records, exists: metaExists, member };
      onData(data);
      if (metaExists && member) saveSnapshot(id, { meta: meta || {}, records });
      const pending = metaMeta?.hasPendingWrites || recMeta?.hasPendingWrites;
      const cached = metaMeta?.fromCache || recMeta?.fromCache;
      onStatus({ state: pending ? 'pending' : cached ? 'offline' : 'synced' });
    };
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
    return () => { stopped = true; clearTimeout(retryTimer); window.removeEventListener('online', retry); unsubs.forEach((u) => u()); };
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
    await fs.setDoc(fs.doc(db, 'households', id), clean(patch), { merge: true });
  },
  async saveRecord(id, rec) {
    const { fs, db } = await loadCloud();
    const { id: recId, ...data } = rec;
    await fs.setDoc(fs.doc(db, 'households', id, 'records', recId), clean(data));
  },
  async deleteRecord(id, recId) {
    const { fs, db } = await loadCloud();
    await fs.deleteDoc(fs.doc(db, 'households', id, 'records', recId));
  },
  async importAll(id, data) {
    const { fs, db } = await loadCloud();
    const { owner, ...meta } = data.meta || {};
    let batch = fs.writeBatch(db);
    let n = 0;
    batch.set(fs.doc(db, 'households', id), clean(meta), { merge: true });
    for (const r of data.records || []) {
      const { id: recId, ...rest } = r;
      batch.set(fs.doc(db, 'households', id, 'records', recId), clean(rest));
      if (++n % 400 === 0) { await batch.commit(); batch = fs.writeBatch(db); }
    }
    await batch.commit();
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
