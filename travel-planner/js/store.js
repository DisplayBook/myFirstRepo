// Storage for trips.
//
// Two backends with the same interface:
//   local: this device only (localStorage). Works with no setup.
//   cloud: Firebase Firestore. Everyone with the trip link sees and edits the
//          same plan live, and it keeps working offline (changes sync later).
//          Turned on by filling in js/config.js (see README).
//
// Each trip is one document (trips/{tripId}) holding its settings, plus one
// document per item (trips/{tripId}/items/{itemId}), so two people editing
// different items at the same time never overwrite each other.
// Attached documents: trips/{tripId}/files/{fileId} (name, size, which booking)
// with the bytes in trips/{tripId}/files/{fileId}/chunks/{n}.

import { firebaseConfig } from './config.js';
import { splitBytes, joinBytes, CHUNK_BYTES, idbPut, idbGet, idbDel } from './files.js';
import { newKey, isKey, isEncrypted, seal, open as unseal, sealBytes, openBytes } from './crypt.js';

const FIREBASE_VERSION = '10.14.1';
const MY_TRIPS = 'tp:mytrips';
const SETTINGS = 'tp:settings';
const tripKey = (id) => `tp:trip:${id}`;

const readJSON = (k, fallback) => {
  try { const v = JSON.parse(localStorage.getItem(k)); return v ?? fallback; } catch { return fallback; }
};
const writeJSON = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
};

// ---------- device-only preferences ----------

export const DEFAULT_SETTINGS = { name: '', h12: false, unit: 'km', currentTrip: '', aiKey: '', maps: 'google', tiles: 'compact' };
export function getSettings() { return { ...DEFAULT_SETTINGS, ...readJSON(SETTINGS, {}) }; }
export function setSettings(patch) { const s = { ...getSettings(), ...patch }; writeJSON(SETTINGS, s); return s; }

/** Trips this device knows about: [{id, name, kind: 'local'|'cloud'}]. */
export function myTrips() { return readJSON(MY_TRIPS, []); }
export function rememberTrip(entry) {
  const list = myTrips().filter((t) => t.id !== entry.id);
  list.unshift({ ...myTrips().find((t) => t.id === entry.id), ...entry });
  writeJSON(MY_TRIPS, list);
}
export function forgetTrip(id) {
  writeJSON(MY_TRIPS, myTrips().filter((t) => t.id !== id));
  try { localStorage.removeItem(`tp:snap:${id}`); } catch { /* ignore */ }
}

export const cloudConfigured = () => !!(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId);

// ---------- end-to-end encryption (see crypt.js) ----------
// A shared trip's key is kept in this device's trip list and in the trip's links.

/** This device's key for a shared trip ('' if it has none). */
export const tripKeyOf = (id) => { const k = myTrips().find((t) => t.id === id)?.key; return isKey(k) ? k : ''; };
export { newKey, isKey };
const bindOf = (id, coll, docId) => `${id}/${coll}/${docId}`;
// Meta fields that stay readable: who owns the trip, and whether it's encrypted.
const PLAIN_META = ['owner', 'enc'];

/** One stored document, sealed: { e } (files also keep their size and chunk count, for the rules). */
async function sealDoc(key, id, coll, docId, data) {
  return { e: await seal(key, data, bindOf(id, coll, docId)) };
}
async function sealMeta(key, id, meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    out[k] = PLAIN_META.includes(k) || v === undefined ? v : await seal(key, v, bindOf(id, 'meta', k));
  }
  return out;
}

// Writes on one trip are sealed one after another, so they reach Firestore in the order they were made.
const writeChains = new Map();
function inOrder(id, fn) {
  const next = (writeChains.get(id) || Promise.resolve()).then(fn, fn);
  writeChains.set(id, next.catch(() => {}));
  return next;
}

// Decrypted values, by ciphertext, so each piece is only decrypted once.
const plainCache = new Map();
async function unsealCached(key, text, bind) {
  const ck = `${bind}|${text}`;
  if (plainCache.has(ck)) return plainCache.get(ck);
  const v = await unseal(key, text, bind);
  if (plainCache.size > 5000) plainCache.clear();
  plainCache.set(ck, v);
  return v;
}

/** Turns stored documents back into plain ones. Plain documents (from before encryption) pass through. */
async function openDoc(key, id, coll, d) {
  if (!isEncrypted(d.e)) return d;
  const { e, ...rest } = d;
  return { ...(await unsealCached(key, e, bindOf(id, coll, d.id))), ...rest, id: d.id };
}
async function openMeta(key, id, meta) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (k === 'ideas' && Array.isArray(v)) {
      out.ideas = await Promise.all(v.map(async (x) => {
        if (!isEncrypted(x)) return x;
        const idea = await unsealCached(key, x, bindOf(id, 'meta', 'ideas'));
        if (idea?.id) sealedIdeas.set(`${id}/${idea.id}`, x);
        return idea;
      }));
    } else out[k] = isEncrypted(v) ? await unsealCached(key, v, bindOf(id, 'meta', k)) : v;
  }
  return out;
}
// Removing an idea needs its exact stored (sealed) form.
const sealedIdeas = new Map();

// ---------- local backend ----------

const listeners = new Map(); // tripId -> Set(cb)
function emitLocal(id) {
  const data = readJSON(tripKey(id), null);
  for (const cb of listeners.get(id) || []) cb(data);
}
window.addEventListener('storage', (e) => {
  if (e.key && e.key.startsWith('tp:trip:')) emitLocal(e.key.slice(8));
});

const local = {
  kind: 'local',
  open(id, onData, onStatus) {
    const cb = (data) => onData(data
      ? { meta: data.meta || {}, items: Object.values(data.items || {}), files: Object.values(data.files || {}), packing: Object.values(data.packing || {}), todos: Object.values(data.todos || {}), expenses: Object.values(data.expenses || {}), role: 'admin', exists: true }
      : { meta: {}, items: [], files: [], packing: [], todos: [], expenses: [], role: 'admin', exists: false });
    if (!listeners.has(id)) listeners.set(id, new Set());
    listeners.get(id).add(cb);
    onStatus({ state: 'local' });
    queueMicrotask(() => emitLocal(id));
    return () => listeners.get(id)?.delete(cb);
  },
  async create(id, meta) { writeJSON(tripKey(id), { meta, items: {} }); emitLocal(id); },
  async saveMeta(id, meta) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.meta = { ...d.meta, ...meta };
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async saveItem(id, item) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.items[item.id] = item;
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async deleteItem(id, itemId) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    delete d.items[itemId];
    writeJSON(tripKey(id), d);
    emitLocal(id);
  },
  async deleteTrip(id) {
    const d = readJSON(tripKey(id), null);
    await Promise.all(Object.keys(d?.files || {}).map((f) => idbDel(f).catch(() => {})));
    localStorage.removeItem(tripKey(id));
    emitLocal(id);
  },
  async snapshot(id) {
    const d = readJSON(tripKey(id), null);
    return d ? { meta: d.meta || {}, items: Object.values(d.items || {}), files: Object.values(d.files || {}), packing: Object.values(d.packing || {}), todos: Object.values(d.todos || {}), expenses: Object.values(d.expenses || {}) } : null;
  },
  async addFile(id, meta, blob) {
    await idbPut(meta.id, blob);
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.files = { ...d.files, [meta.id]: meta };
    if (!writeJSON(tripKey(id), d)) { await idbDel(meta.id); throw new Error('Could not save: device storage is full'); }
    emitLocal(id);
  },
  async getFile(id, meta) {
    const blob = await idbGet(meta.id);
    if (!blob) throw new Error('This document is missing from this device');
    return blob;
  },
  async savePack(id, entries) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.packing = { ...d.packing };
    for (const e of [].concat(entries)) d.packing[e.id] = e;
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async deletePack(id, ids) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    for (const x of [].concat(ids)) delete d.packing?.[x];
    writeJSON(tripKey(id), d);
    emitLocal(id);
  },
  async saveTodo(id, todo) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.todos = { ...d.todos, [todo.id]: todo };
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async deleteTodo(id, todoId) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    delete d.todos?.[todoId];
    writeJSON(tripKey(id), d);
    emitLocal(id);
  },
  async saveExpense(id, ex) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.expenses = { ...d.expenses, [ex.id]: ex };
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async deleteExpense(id, exId) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    delete d.expenses?.[exId];
    writeJSON(tripKey(id), d);
    emitLocal(id);
  },
  async addIdea(id, idea) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.meta = { ...d.meta, ideas: [...(d.meta.ideas || []).filter((i) => i.id !== idea.id), idea] };
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async removeIdea(id, idea) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    d.meta = { ...d.meta, ideas: (d.meta.ideas || []).filter((i) => i.id !== idea.id) };
    writeJSON(tripKey(id), d);
    emitLocal(id);
  },
  async updateFile(id, meta) {
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    if (!d.files?.[meta.id]) return;
    d.files[meta.id] = { ...d.files[meta.id], ...meta };
    if (!writeJSON(tripKey(id), d)) throw new Error('Could not save: device storage is full');
    emitLocal(id);
  },
  async deleteFile(id, meta) {
    await idbDel(meta.id).catch(() => {});
    const d = readJSON(tripKey(id), { meta: {}, items: {} });
    if (d.files) delete d.files[meta.id];
    writeJSON(tripKey(id), d);
    emitLocal(id);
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
    const app = appMod.initializeApp(config);
    const auth = authMod.getAuth(app);
    // Local testing only: talk to the Firebase emulators instead of the real project.
    if (emulators) authMod.connectAuthEmulator(auth, `http://${emulators.auth}`, { disableWarnings: true });
    let db;
    try {
      // Bigger offline cache than the default 40 MB, so documents stay available with no signal.
      db = fs.initializeFirestore(app, {
        localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager(), cacheSizeBytes: 200 * 1024 * 1024 }),
      });
    } catch {
      db = fs.getFirestore(app);
    }
    if (emulators) {
      const [host, port] = emulators.firestore.split(':');
      fs.connectFirestoreEmulator(db, host, Number(port));
    }
    // Anonymous sign-in: no accounts, but the security rules can require a signed-in app.
    const signedIn = new Promise((resolve) => {
      const stop = authMod.onAuthStateChanged(auth, (u) => { if (u) { stop(); resolve(u); } });
      authMod.signInAnonymously(auth).catch(() => { /* offline: cached session or cached data still work */ });
    });
    return { fs, db, auth, signedIn };
  })();
  cloudPromise.catch(() => { cloudPromise = null; });
  return cloudPromise;
}

function newCode() {
  const a = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const b = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(b, (x) => a[x % 62]).join('');
}

// A plain copy of each shared trip, kept on the phone: shown if sync can't start
// at all (e.g. opening the app with no signal), until it reconnects.
const SNAP = (id) => `tp:snap:${id}`;
const snapTimers = new Map();
function saveSnapshot(id, data) {
  clearTimeout(snapTimers.get(id));
  snapTimers.set(id, setTimeout(() => {
    // Document text (scanned emails, photos) can be long: keep only what the screens need.
    const files = (data.files || []).map(({ text, ...f }) => f);
    writeJSON(SNAP(id), { at: new Date().toISOString(), data: { ...data, files } });
  }, 800));
}
export const readSnapshot = (id) => readJSON(SNAP(id), null);

/** Write one document of a trip's sub-collection, sealed if the trip is encrypted. */
async function saveSub(id, coll, docData) {
  const { fs, db } = await loadCloud();
  const key = tripKeyOf(id);
  const { id: did, ...data } = docData;
  // A promise for the write itself, returned once it's queued (sealing happens in order first).
  let written;
  await inOrder(id, async () => {
    written = fs.setDoc(fs.doc(db, 'trips', id, coll, did), key ? await sealDoc(key, id, coll, did, data) : data);
  });
  await written;
}

const cloud = {
  kind: 'cloud',
  open(id, onData, onStatus) {
    let stopped = false;
    let live = false;
    const unsubs = [];
    let meta = null, metaExists = null, items = null, files = null, role = null, packing = null, todos = null, expenses = null;
    let metaMeta = null, itemsMeta = null;
    let sendSeq = 0;
    const send = () => {
      if (items === null || metaExists === null || files === null || role === null || packing === null || todos === null || expenses === null) return;
      const seq = ++sendSeq;
      const key = tripKeyOf(id);
      const raw = { meta: meta || {}, items, files, packing, todos, expenses };
      const anySealed = !!raw.meta.enc || Object.values(raw.meta).some(isEncrypted)
        || [items, files, packing, todos, expenses].some((l) => l.some((d) => isEncrypted(d.e)));
      if (anySealed && !key) {
        live = true;
        onStatus({ state: 'locked', message: 'This trip is encrypted and this device doesn\'t have its key. Open the trip\'s link again (the whole link) to unlock it.' });
        return;
      }
      const decode = async () => {
        if (!anySealed) return raw;
        const list = (coll, l) => Promise.all(l.map((d) => openDoc(key, id, coll, d)));
        return {
          meta: await openMeta(key, id, raw.meta), items: await list('items', items), files: await list('files', files),
          packing: await list('packing', packing), todos: await list('todos', todos), expenses: await list('expenses', expenses),
        };
      };
      decode().then((plain) => {
        if (stopped || seq !== sendSeq) return;
        const data = { ...plain, role, exists: metaExists || items.length > 0 };
        live = true;
        onData(data);
        if (data.exists) saveSnapshot(id, data);
        const fromCache = metaMeta?.fromCache || itemsMeta?.fromCache;
        const pending = metaMeta?.hasPendingWrites || itemsMeta?.hasPendingWrites;
        onStatus({ state: pending ? 'pending' : fromCache ? 'offline' : 'synced' });
      }, () => {
        if (stopped || seq !== sendSeq) return;
        live = true;
        onStatus({ state: 'locked', message: 'This trip couldn\'t be unlocked: the key on this device doesn\'t match. Open the trip\'s latest link again.' });
      });
    };
    onStatus({ state: 'connecting' });
    // Show the copy kept on this phone straight away; the live data replaces it as
    // soon as sync has started (usually a second or two).
    const early = readSnapshot(id);
    if (early?.data) queueMicrotask(() => { if (!stopped && !live) onData({ ...early.data, exists: true }); });
    // If sync can't start (no signal and nothing cached yet), show the saved copy
    // and try again as soon as the phone is back online (and every 30 s).
    let retryTimer = null;
    const retry = () => { window.removeEventListener('online', retry); clearTimeout(retryTimer); if (!stopped && !live) start(); };
    const fallBack = (err) => {
      if (stopped) return;
      const snap = readSnapshot(id);
      if (snap && !live) {
        onData({ ...snap.data, exists: true });
        onStatus({ state: 'copy', at: snap.at });
      } else if (!live) {
        onStatus({ state: 'error', message: `Could not load sync (${err.message}). Are you online?` });
      }
      window.addEventListener('online', retry);
      retryTimer = setTimeout(retry, 30000);
    };
    const start = () => loadCloud().then(async ({ fs, db, auth, signedIn }) => {
      // Wait briefly for sign-in so the first read isn't refused; carry on offline.
      await Promise.race([signedIn, new Promise((r) => setTimeout(r, 4000))]);
      if (stopped) return;
      // This device is an admin of the trip if trips/{id}/admins/{uid} exists.
      const uid = auth.currentUser?.uid;
      if (uid) {
        unsubs.push(fs.onSnapshot(fs.doc(db, 'trips', id, 'admins', uid), (snap) => {
          role = snap.exists() ? 'admin' : 'viewer'; send();
        }, () => { role = 'viewer'; send(); }));
      } else {
        role = 'viewer';
      }
      const onErr = (err) => onStatus({ state: 'error', message: err.code === 'permission-denied' ? 'Access refused by the database rules' : err.message });
      unsubs.push(fs.onSnapshot(fs.doc(db, 'trips', id), { includeMetadataChanges: true }, (snap) => {
        meta = snap.data() || null; metaExists = snap.exists(); metaMeta = snap.metadata; send();
      }, onErr));
      unsubs.push(fs.onSnapshot(fs.collection(db, 'trips', id, 'items'), { includeMetadataChanges: true }, (snap) => {
        items = snap.docs.map((d) => ({ ...d.data(), id: d.id })); itemsMeta = snap.metadata; send();
      }, onErr));
      // Lists anyone on the trip can change. If the database rules haven't been
      // updated yet they're refused: show them empty and try again every minute,
      // so they appear as soon as the new rules are published (no restart needed).
      const shared = (name, set) => {
        let unsub = () => {};
        let timer = null;
        const sub = () => {
          unsub = fs.onSnapshot(fs.collection(db, 'trips', id, name), (snap) => {
            set(snap.docs.map((d) => ({ ...d.data(), id: d.id }))); send();
          }, () => {
            set([]); send();
            if (!stopped) timer = setTimeout(sub, 60000);
          });
        };
        sub();
        unsubs.push(() => { clearTimeout(timer); unsub(); });
      };
      shared('packing', (v) => { packing = v; });
      shared('todos', (v) => { todos = v; });
      shared('expenses', (v) => { expenses = v; });
      unsubs.push(fs.onSnapshot(fs.collection(db, 'trips', id, 'files'), (snap) => {
        files = snap.docs.map((d) => ({ ...d.data(), id: d.id })); send();
      }, (err) => { files = []; send(); onErr(err); }));
    }).catch(fallBack);
    start();
    return () => { stopped = true; clearTimeout(retryTimer); window.removeEventListener('online', retry); unsubs.forEach((u) => u()); };
  },
  // Writes resolve when the server confirms. Offline they are queued by Firestore,
  // so callers shouldn't wait for them before updating the screen.
  // The trip, its owner's admin entry and the first admin-link code are written
  // together; the rules check them as one batch.
  async create(id, meta) {
    const { fs, db, auth, signedIn } = await loadCloud();
    await Promise.race([signedIn, new Promise((_, no) => setTimeout(() => no(new Error('Connect to the internet to create a shared trip')), 10000))]);
    const uid = auth.currentUser.uid;
    const at = new Date().toISOString();
    const key = tripKeyOf(id);
    const batch = fs.writeBatch(db);
    batch.set(fs.doc(db, 'trips', id), key ? { ...(await sealMeta(key, id, meta)), owner: uid, enc: 1 } : { ...meta, owner: uid });
    batch.set(fs.doc(db, 'trips', id, 'admins', uid), { at });
    batch.set(fs.doc(db, 'trips', id, 'invites', newCode()), { at });
    await batch.commit();
  },
  /** Become an admin with the code from an admin link. Rejects if the code isn't valid. */
  async joinAsAdmin(id, code, name = '') {
    const { fs, db, auth, signedIn } = await loadCloud();
    await Promise.race([signedIn, new Promise((_, no) => setTimeout(() => no(new Error('Connect to the internet to use an admin link')), 10000))]);
    const data = { at: new Date().toISOString(), code };
    const key = tripKeyOf(id);
    if (name) data.name = key ? await seal(key, name.slice(0, 60), bindOf(id, 'admins', auth.currentUser.uid)) : name.slice(0, 60);
    await fs.setDoc(fs.doc(db, 'trips', id, 'admins', auth.currentUser.uid), data);
  },
  /** The current admin-link code (admins only). */
  async adminCode(id) {
    const { fs, db } = await loadCloud();
    const snap = await fs.getDocs(fs.collection(db, 'trips', id, 'invites'));
    const codes = snap.docs.map((d) => ({ code: d.id, at: d.data().at || '' })).sort((a, b) => b.at.localeCompare(a.at));
    return codes[0]?.code || cloud.resetAdminCode(id);
  },
  /** Make a new admin-link code; old admin links stop working (existing admins stay). */
  async resetAdminCode(id) {
    const { fs, db } = await loadCloud();
    const snap = await fs.getDocs(fs.collection(db, 'trips', id, 'invites'));
    const code = newCode();
    const batch = fs.writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    batch.set(fs.doc(db, 'trips', id, 'invites', code), { at: new Date().toISOString() });
    await batch.commit();
    return code;
  },
  async saveMeta(id, meta) {
    const { fs, db } = await loadCloud();
    const key = tripKeyOf(id);
    await inOrder(id, async () => fs.setDoc(fs.doc(db, 'trips', id), key ? await sealMeta(key, id, meta) : meta, { merge: true }));
  },
  async saveItem(id, item) { await saveSub(id, 'items', item); },
  async deleteItem(id, itemId) { const { fs, db } = await loadCloud(); await fs.deleteDoc(fs.doc(db, 'trips', id, 'items', itemId)); },
  async deleteTrip(id) {
    const { fs, db } = await loadCloud();
    const files = await fs.getDocs(fs.collection(db, 'trips', id, 'files'));
    await Promise.all(files.docs.map((d) => cloud.deleteFile(id, { ...d.data(), id: d.id })));
    const snap = await fs.getDocs(fs.collection(db, 'trips', id, 'items'));
    await Promise.all(snap.docs.map((d) => fs.deleteDoc(d.ref)));
    const pk = await fs.getDocs(fs.collection(db, 'trips', id, 'packing')).catch(() => ({ docs: [] }));
    await Promise.all(pk.docs.map((d) => fs.deleteDoc(d.ref)));
    const td = await fs.getDocs(fs.collection(db, 'trips', id, 'todos')).catch(() => ({ docs: [] }));
    await Promise.all(td.docs.map((d) => fs.deleteDoc(d.ref)));
    const ex = await fs.getDocs(fs.collection(db, 'trips', id, 'expenses')).catch(() => ({ docs: [] }));
    await Promise.all(ex.docs.map((d) => fs.deleteDoc(d.ref)));
    const invites = await fs.getDocs(fs.collection(db, 'trips', id, 'invites'));
    await Promise.all(invites.docs.map((d) => fs.deleteDoc(d.ref)));
    await fs.deleteDoc(fs.doc(db, 'trips', id));
    // Admin entries last (deleting needs admin rights), this device's own very last.
    const uid = (await loadCloud()).auth.currentUser?.uid;
    const admins = await fs.getDocs(fs.collection(db, 'trips', id, 'admins'));
    await Promise.all(admins.docs.filter((d) => d.id !== uid).map((d) => fs.deleteDoc(d.ref)));
    if (uid) await fs.deleteDoc(fs.doc(db, 'trips', id, 'admins', uid)).catch(() => {});
  },
  // Chunks are written first and the file's entry last, so nobody sees a
  // half-uploaded file. Writes are queued in order, so this also works offline.
  async addFile(id, meta, blob) {
    const { fs, db } = await loadCloud();
    const key = tripKeyOf(id);
    let bytes = new Uint8Array(await blob.arrayBuffer());
    if (key) bytes = await sealBytes(key, bytes, bindOf(id, 'files', meta.id));
    const chunks = splitBytes(bytes, CHUNK_BYTES);
    const { id: fid, ...rest } = meta;
    const entry = key ? { ...(await sealDoc(key, id, 'files', fid, rest)), size: meta.size, chunks: chunks.length, enc: 1 } : { ...meta, chunks: chunks.length };
    const writes = [];
    await inOrder(id, async () => {
      chunks.forEach((c, i) => writes.push(fs.setDoc(fs.doc(db, 'trips', id, 'files', fid, 'chunks', String(i)), { i, b: fs.Bytes.fromUint8Array(c) })));
      writes.push(fs.setDoc(fs.doc(db, 'trips', id, 'files', fid), entry));
    });
    await Promise.all(writes);
  },
  // Packing: one document per person/item, so people can tick at the same time.
  async savePack(id, entries) {
    const { fs, db } = await loadCloud();
    const key = tripKeyOf(id);
    const list = [].concat(entries);
    for (let i = 0; i < list.length; i += 400) {
      let commit;
      await inOrder(id, async () => {
        const batch = fs.writeBatch(db);
        for (const e of list.slice(i, i + 400)) {
          const { id: eid, ...data } = e;
          batch.set(fs.doc(db, 'trips', id, 'packing', eid), key ? await sealDoc(key, id, 'packing', eid, data) : data);
        }
        commit = batch.commit();
      });
      await commit;
    }
  },
  async deletePack(id, ids) {
    const { fs, db } = await loadCloud();
    const list = [].concat(ids);
    for (let i = 0; i < list.length; i += 400) {
      const batch = fs.writeBatch(db);
      for (const x of list.slice(i, i + 400)) batch.delete(fs.doc(db, 'trips', id, 'packing', x));
      await batch.commit();
    }
  },
  // To-dos: one document each, so people can add and tick at the same time.
  async saveTodo(id, todo) { await saveSub(id, 'todos', todo); },
  async deleteTodo(id, todoId) {
    const { fs, db } = await loadCloud();
    await fs.deleteDoc(fs.doc(db, 'trips', id, 'todos', todoId));
  },
  // Spending: one document each, like to-dos.
  async saveExpense(id, ex) { await saveSub(id, 'expenses', ex); },
  async deleteExpense(id, exId) {
    const { fs, db } = await loadCloud();
    await fs.deleteDoc(fs.doc(db, 'trips', id, 'expenses', exId));
  },
  // Ideas live in the trip document; arrayUnion/arrayRemove keep two people
  // saving at the same time from overwriting each other.
  async addIdea(id, idea) {
    const { fs, db } = await loadCloud();
    const key = tripKeyOf(id);
    let written;
    await inOrder(id, async () => {
      const v = key ? await seal(key, idea, bindOf(id, 'meta', 'ideas')) : idea;
      written = fs.setDoc(fs.doc(db, 'trips', id), { ideas: fs.arrayUnion(v) }, { merge: true });
    });
    await written;
  },
  async removeIdea(id, idea) {
    const { fs, db } = await loadCloud();
    const v = sealedIdeas.get(`${id}/${idea.id}`) || idea;
    await fs.setDoc(fs.doc(db, 'trips', id), { ideas: fs.arrayRemove(v) }, { merge: true });
  },
  async updateFile(id, meta) {
    const { fs, db } = await loadCloud();
    const key = tripKeyOf(id);
    if (!key) { await fs.setDoc(fs.doc(db, 'trips', id, 'files', meta.id), meta, { merge: true }); return; }
    // Sealed: merge into the whole entry and seal it again.
    const ref = fs.doc(db, 'trips', id, 'files', meta.id);
    const snap = await fs.getDoc(ref);
    if (!snap.exists()) return;
    const cur = await openDoc(key, id, 'files', { ...snap.data(), id: meta.id });
    const { id: fid, size, chunks, enc, ...rest } = { ...cur, ...meta };
    let written;
    await inOrder(id, async () => {
      written = fs.setDoc(ref, { ...(await sealDoc(key, id, 'files', fid, { ...rest, size })), size, chunks, enc: 1 });
    });
    await written;
  },
  async getFile(id, meta) {
    const { fs, db } = await loadCloud();
    const snap = await fs.getDocs(fs.collection(db, 'trips', id, 'files', meta.id, 'chunks'));
    const parts = snap.docs.map((d) => d.data()).sort((a, b) => a.i - b.i);
    if (parts.length < (meta.chunks || 1)) throw new Error(navigator.onLine ? 'This document is still uploading. Try again in a moment.' : 'This document isn\'t saved on this device yet. Open it once while online.');
    let bytes = joinBytes(parts.map((p) => p.b.toUint8Array()));
    if (meta.enc) {
      const key = tripKeyOf(id);
      if (!key) throw new Error('This document is encrypted and this device doesn\'t have the trip\'s key');
      bytes = await openBytes(key, bytes, bindOf(id, 'files', meta.id));
    }
    return new Blob([bytes], { type: meta.type || 'application/octet-stream' });
  },
  async deleteFile(id, meta) {
    const { fs, db } = await loadCloud();
    const n = Math.max(1, meta.chunks || 1);
    await Promise.all([
      fs.deleteDoc(fs.doc(db, 'trips', id, 'files', meta.id)),
      ...Array.from({ length: n }, (_, i) => fs.deleteDoc(fs.doc(db, 'trips', id, 'files', meta.id, 'chunks', String(i)))),
    ]);
  },
  /** Download every document into the offline cache (one at a time, in the background). */
  async prefetch(id, files) {
    const { fs, db } = await loadCloud();
    for (const f of files) {
      try { await fs.getDocsFromServer(fs.collection(db, 'trips', id, 'files', f.id, 'chunks')); } catch { return; }
    }
  },
};

export const backendFor = (kind) => (kind === 'cloud' ? cloud : local);

/** This phone's Firebase sign-in token (refreshed automatically), for the trip's AI server. */
export async function idToken() {
  const { auth, signedIn } = await loadCloud();
  await Promise.race([signedIn, new Promise((_, no) => setTimeout(() => no(new Error('AI features need an internet connection')), 10000))]);
  return auth.currentUser.getIdToken();
}

/**
 * Encrypt a shared trip that was shared before encryption: every document is
 * written again, sealed. Admins only. Safe to run again if it was interrupted
 * (it keeps the key it made). Old links stop showing the trip; share the new ones.
 */
export async function encryptTrip(id, onProgress = () => {}) {
  const { fs, db } = await loadCloud();
  const key = tripKeyOf(id) || newKey();
  rememberTrip({ id, key });
  const tripRef = fs.doc(db, 'trips', id);
  const tripSnap = await fs.getDocFromServer(tripRef);
  if (!tripSnap.exists()) throw new Error('Trip not found');
  const meta = await openMeta(key, id, tripSnap.data());
  const { owner, enc, ideas, ...rest } = meta;
  const sealedIdeas = await Promise.all((ideas || []).map((x) => seal(key, x, bindOf(id, 'meta', 'ideas'))));
  await fs.setDoc(tripRef, { ...(await sealMeta(key, id, rest)), ...(sealedIdeas.length ? { ideas: sealedIdeas } : {}), owner, enc: 1 });
  onProgress('settings');
  for (const coll of ['items', 'packing', 'todos', 'expenses']) {
    const snap = await fs.getDocsFromServer(fs.collection(db, 'trips', id, coll)).catch((e) => { if (coll === 'items') throw e; return { docs: [] }; });
    const docs = await Promise.all(snap.docs.map((d) => openDoc(key, id, coll, { ...d.data(), id: d.id })));
    for (let i = 0; i < docs.length; i += 400) {
      const batch = fs.writeBatch(db);
      for (const d of docs.slice(i, i + 400)) {
        const { id: did, ...data } = d;
        batch.set(fs.doc(db, 'trips', id, coll, did), await sealDoc(key, id, coll, did, data));
      }
      await batch.commit();
    }
    onProgress(coll);
  }
  const files = await fs.getDocsFromServer(fs.collection(db, 'trips', id, 'files'));
  for (const d of files.docs) {
    const f = { ...d.data(), id: d.id };
    if (f.enc) continue;
    const blob = await cloud.getFile(id, f);
    const oldChunks = Math.max(1, f.chunks || 1);
    const { chunks, ...meta } = f;
    await cloud.addFile(id, meta, blob);
    const now = (await fs.getDoc(fs.doc(db, 'trips', id, 'files', f.id))).data()?.chunks || 1;
    for (let i = now; i < oldChunks; i++) await fs.deleteDoc(fs.doc(db, 'trips', id, 'files', f.id, 'chunks', String(i)));
    onProgress('files');
  }
  return key;
}

/** Copy a device-only trip into shared sync (same id), then switch it over. */
export async function moveToCloud(id) {
  const snap = await local.snapshot(id);
  if (!snap) throw new Error('Trip not found on this device');
  // Shared trips are encrypted from the start.
  if (!tripKeyOf(id)) rememberTrip({ id, key: newKey() });
  await cloud.create(id, snap.meta);
  await Promise.all(snap.items.map((it) => cloud.saveItem(id, it)));
  if (snap.packing.length) await cloud.savePack(id, snap.packing).catch(() => {});
  await Promise.all(snap.todos.map((t) => cloud.saveTodo(id, t).catch(() => {})));
  await Promise.all((snap.expenses || []).map((x) => cloud.saveExpense(id, x).catch(() => {})));
  for (const f of snap.files) {
    const blob = await local.getFile(id, f).catch(() => null);
    if (blob) await cloud.addFile(id, f, blob);
  }
  rememberTrip({ id, name: snap.meta.name, kind: 'cloud' });
  await local.deleteTrip(id);
}

export { local as localBackend };
