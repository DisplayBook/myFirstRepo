// Landlord Hub: sharing one portfolio between devices (you and your partner) through Firebase Firestore.
//
// Firestore layout (same project as the Trip Planner and Family Finance):
//   portfolios/{pid}                 owner, shared settings, ticked-off checks
//   portfolios/{pid}/members/{uid}   devices allowed in (each joins with the invite link)
//   portfolios/{pid}/invites/{code}  the current invite code (members only)
//   portfolios/{pid}/items/{id}      one document per property, mortgage, policy, certificate, date, cost, contact, job, tenant or company
// Only member devices can read or write; the rules in travel-planner/firestore.rules enforce it.
// Firestore keeps its own offline copy, so edits made without a connection sync when back online.
//
// Encrypted end to end (see crypt.js): with a key, what is stored is
//   portfolios/{pid}                 { owner, at, settings: { e: <settings and ticks, encrypted> }, done: {} }
//   portfolios/{pid}/members/{uid}   { at, code, name: <device name, encrypted> }
//   portfolios/{pid}/items/{id}      { _k: 'date', e: <the record and its kind, encrypted> }
// so Firebase sees only ids, dates of change and how many records there are. Portfolios shared before
// encryption existed (no key) are still read and written as plain records.
import { firebaseConfig } from './config.js';
import { seal, open, isEncrypted, isKey, newKey } from './crypt.js';
export { newKey, isKey };

const FIREBASE_VERSION = '10.14.1';
const SYNC_KEY = 'landlordhub.sync';

export const cloudConfigured = () => !!(firebaseConfig && firebaseConfig.apiKey && firebaseConfig.projectId);

/** This device's sharing settings: { pid, name, key } (pid empty when not shared; key empty for an old, unencrypted share). */
export function getSync() {
  try { return { pid: '', name: '', ...(JSON.parse(localStorage.getItem(SYNC_KEY)) || {}) }; } catch { return { pid: '', name: '' }; }
}
export function setSync(patch) {
  const s = { ...getSync(), ...patch };
  localStorage.setItem(SYNC_KEY, JSON.stringify(s));
  return s;
}

export function newId(len = 24) {
  const a = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  return Array.from(crypto.getRandomValues(new Uint8Array(len)), (x) => a[x % 62]).join('');
}
/** The invite link. The key goes after the "#", so it never reaches a server. */
export const inviteLink = (pid, code, key = '') => `${location.origin}${location.pathname}#/join/${pid}/${code}${key ? `/${key}` : ''}`;
/** Reads "…#/join/<pid>/<code>[/<key>]" from a pasted link (or the codes on their own). */
export function parseInvite(text) {
  const m = String(text || '').match(/([0-9A-Za-z]{20,40})\/([0-9A-Za-z]{20,40})(?:\/([A-Za-z0-9_-]{43}))?/);
  return m ? { pid: m[1], code: m[2], key: m[3] || '' } : null;
}

// ---------- encryption of what is stored ----------
const sealName = (key, uid, name) => (key ? seal(key, String(name || '').slice(0, 60), `m:${uid}`) : String(name || '').slice(0, 60));
/** What to store for one record. */
export async function sealDoc(key, id, doc) {
  if (!key) return doc;
  return { _k: 'date', e: await seal(key, doc, `i:${id}`) };
}
/** What to store for the shared settings and ticks. */
export async function sealMeta(key, pid, meta) {
  if (!key) return meta;
  return { settings: { e: await seal(key, meta, `p:${pid}`) }, done: {} };
}
const opened = new Map(); // ciphertext -> record, so each snapshot only decrypts what changed
/**
 * The shared copy as plain records: { meta, docs }. Throws (and nothing should be applied) if any part
 * can't be unlocked with `key`: a wrong or missing key, or changed data.
 */
export async function openShared(pid, { meta, docs }, key) {
  const lock = () => new Error(key ? 'This device\'s key doesn\'t unlock the shared portfolio. Join again with a new invite link.'
    : 'The shared portfolio is encrypted and this device has no key. Join again with the full invite link.');
  let m = meta || {};
  if (isEncrypted(m.settings?.e)) {
    if (!key) throw lock();
    try { m = await open(key, m.settings.e, `p:${pid}`); } catch { throw lock(); }
  }
  const out = await Promise.all(docs.map(async (d) => {
    if (!isEncrypted(d.e)) return d;
    if (!key) throw lock();
    const k = `${d.id}|${d.e}`;
    if (!opened.has(k)) {
      try { opened.set(k, await open(key, d.e, `i:${d.id}`)); } catch { throw lock(); }
    }
    return { ...opened.get(k), id: d.id };
  }));
  if (opened.size > 5000) opened.clear();
  return { meta: m, docs: out };
}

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
    const app = appMod.initializeApp(config, 'landlord-hub');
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
      authMod.signInAnonymously(auth).catch(() => { /* offline: a cached session still works */ });
    });
    return { fs, db, auth, signedIn };
  })();
  cloudPromise.catch(() => { cloudPromise = null; });
  return cloudPromise;
}
/** This device's sign-in token, for the reminder server. */
export async function idToken() {
  const { auth } = await ready();
  return auth.currentUser.getIdToken();
}
async function ready(msg = 'Connect to the internet and try again.') {
  const c = await loadCloud().catch(() => { throw new Error(msg); });
  await Promise.race([c.signedIn, new Promise((_, no) => setTimeout(() => no(new Error(msg)), 10000))]);
  return c;
}

/**
 * Listens to a shared portfolio. onData({ meta, docs }) on every change; onStatus({ state, message })
 * with state: connecting | synced | pending (changes waiting to upload) | offline | removed | error.
 * Returns a function that stops listening.
 */
export function listen(pid, onData, onStatus) {
  let stopped = false;
  const unsubs = [];
  let meta, docs, metaInfo, docsInfo;
  const send = () => {
    if (meta === undefined || docs === undefined) return;
    onData({ meta, docs });
    const pending = metaInfo?.hasPendingWrites || docsInfo?.hasPendingWrites;
    const cached = metaInfo?.fromCache || docsInfo?.fromCache;
    onStatus({ state: pending ? 'pending' : cached ? 'offline' : 'synced' });
  };
  onStatus({ state: 'connecting' });
  let retryTimer;
  const retry = () => { window.removeEventListener('online', retry); clearTimeout(retryTimer); if (!stopped) start(); };
  const start = () => loadCloud().then(async ({ fs, db, auth, signedIn }) => {
    await Promise.race([signedIn, new Promise((r) => setTimeout(r, 5000))]);
    if (stopped) return;
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('not signed in');
    const onErr = (err) => onStatus(err.code === 'permission-denied'
      ? { state: 'removed', message: 'This device is no longer in the shared portfolio. Ask your partner for a new invite link.' }
      : { state: 'error', message: err.message });
    let listening = false;
    unsubs.push(fs.onSnapshot(fs.doc(db, 'portfolios', pid, 'members', uid), (snap) => {
      if (!snap.exists()) {
        if (!snap.metadata.fromCache) onStatus({ state: 'removed', message: 'This device is no longer in the shared portfolio. Ask your partner for a new invite link.' });
        return;
      }
      if (listening) return;
      listening = true;
      unsubs.push(fs.onSnapshot(fs.doc(db, 'portfolios', pid), { includeMetadataChanges: true }, (s) => { meta = s.data() || {}; metaInfo = s.metadata; send(); }, onErr));
      unsubs.push(fs.onSnapshot(fs.collection(db, 'portfolios', pid, 'items'), { includeMetadataChanges: true }, (s) => {
        docs = s.docs.map((d) => ({ ...d.data(), id: d.id }));
        docsInfo = s.metadata;
        send();
      }, onErr));
    }, onErr));
  }).catch((err) => {
    if (stopped) return;
    onStatus({ state: 'offline', message: `Not connected (${err.message}). Using the copy on this device.` });
    window.addEventListener('online', retry);
    retryTimer = setTimeout(retry, 30000);
  });
  start();
  return () => { stopped = true; clearTimeout(retryTimer); window.removeEventListener('online', retry); unsubs.forEach((u) => u()); };
}

/** Writes a diff (see diffData) to the shared copy, in batches Firestore accepts, encrypted with `key`.
 *  Writes go out in the order they were asked for, even though encrypting takes a moment. */
let pushQueue = Promise.resolve();
export function push(pid, diff, key = '') {
  const run = pushQueue.then(() => pushNow(pid, diff, key));
  pushQueue = run.catch(() => {});
  return run;
}
async function pushNow(pid, { sets, deletes, meta }, key) {
  if (!sets.length && !deletes.length && !meta) return;
  const { fs, db } = await loadCloud();
  const sealedMeta = meta ? await sealMeta(key, pid, meta) : null;
  const sealed = await Promise.all(sets.map(async ({ id, doc }) => ({ id, doc: await sealDoc(key, id, doc) })));
  const ops = [
    ...(sealedMeta ? [(b) => b.set(fs.doc(db, 'portfolios', pid), { ...sealedMeta, at: new Date().toISOString() },
      // Encrypted: replace the whole settings field, so nothing readable is left beside the sealed copy.
      key ? { mergeFields: ['settings', 'done', 'at'] } : { merge: true })] : []),
    ...sealed.map(({ id, doc }) => (b) => b.set(fs.doc(db, 'portfolios', pid, 'items', id), doc)),
    ...deletes.map((id) => (b) => b.delete(fs.doc(db, 'portfolios', pid, 'items', id))),
  ];
  for (let i = 0; i < ops.length; i += 400) {
    const b = fs.writeBatch(db);
    ops.slice(i, i + 400).forEach((op) => op(b));
    // Don't wait for the server: offline writes are queued and the listener reports them as pending.
    b.commit().catch((e) => console.warn('Sync write failed', e));
  }
}

/** Creates a shared portfolio from this device's data, encrypted with `key`. Returns { pid, code }. */
export async function create(meta, name, key) {
  const { fs, db, auth } = await ready('Connect to the internet to share your portfolio.');
  const uid = auth.currentUser.uid;
  const pid = newId(24), code = newId(24), at = new Date().toISOString();
  // The portfolio, its owner's member entry and the first invite code go in one batch; the rules check them together.
  const b = fs.writeBatch(db);
  b.set(fs.doc(db, 'portfolios', pid), { ...(await sealMeta(key, pid, meta)), owner: uid, at });
  b.set(fs.doc(db, 'portfolios', pid, 'members', uid), { at, name: await sealName(key, uid, name) });
  b.set(fs.doc(db, 'portfolios', pid, 'invites', code), { at });
  await b.commit();
  return { pid, code };
}

/** Adds this device with an invite code. */
export async function join(pid, code, name, key = '') {
  const { fs, db, auth } = await ready('Connect to the internet to join.');
  const uid = auth.currentUser.uid;
  try {
    await fs.setDoc(fs.doc(db, 'portfolios', pid, 'members', uid), { at: new Date().toISOString(), code, name: await sealName(key, uid, name) });
  } catch (e) {
    if (e.code === 'permission-denied') throw new Error('That invite link isn\'t valid any more. Ask for a new one.');
    throw e;
  }
}

export async function inviteCode(pid) {
  const { fs, db } = await ready();
  const snap = await fs.getDocs(fs.collection(db, 'portfolios', pid, 'invites'));
  return snap.docs[0]?.id || newInvite(pid);
}
/** Replaces the invite code, which cancels the old link. */
export async function newInvite(pid) {
  const { fs, db } = await ready();
  const old = await fs.getDocs(fs.collection(db, 'portfolios', pid, 'invites'));
  const code = newId(24);
  const b = fs.writeBatch(db);
  old.docs.forEach((d) => b.delete(d.ref));
  b.set(fs.doc(db, 'portfolios', pid, 'invites', code), { at: new Date().toISOString() });
  await b.commit();
  return code;
}

/**
 * Deletes the shared copy for everyone: the other devices' entries first (so nothing new arrives), then
 * invites and records, then the portfolio, and this device's own entry last. Each device keeps its own
 * copy. If the published rules don't allow deleting the portfolio itself yet, it is emptied instead
 * (only an anonymous owner id and a date remain). Returns { gone }.
 */
export async function deleteShared(pid) {
  const { fs, db, auth } = await ready('Connect to the internet to delete the shared copy.');
  await pushQueue;
  await fs.waitForPendingWrites(db).catch(() => {});
  const uid = auth.currentUser.uid;
  const list = async (c) => (await fs.getDocsFromServer(fs.collection(db, 'portfolios', pid, c))).docs;
  const remove = async (docs) => {
    for (let i = 0; i < docs.length; i += 400) {
      const b = fs.writeBatch(db);
      docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
      await b.commit();
    }
  };
  await remove((await list('members')).filter((d) => d.id !== uid));
  await remove(await list('invites'));
  await remove(await list('items'));
  const ref = fs.doc(db, 'portfolios', pid);
  let gone = true;
  try { await fs.deleteDoc(ref); } catch {
    gone = false;
    await fs.setDoc(ref, { settings: {}, done: {}, at: new Date().toISOString() }, { mergeFields: ['settings', 'done', 'at'] });
  }
  await fs.deleteDoc(fs.doc(db, 'portfolios', pid, 'members', uid));
  return { gone };
}

/** Devices in the portfolio: [{ uid, name, at, me }]. */
export async function members(pid, key = '') {
  const { fs, db, auth } = await ready();
  const snap = await fs.getDocs(fs.collection(db, 'portfolios', pid, 'members'));
  return Promise.all(snap.docs.map(async (d) => {
    let name = d.data().name || '';
    if (isEncrypted(name)) name = key ? await open(key, name, `m:${d.id}`).catch(() => '') : '';
    return { uid: d.id, name, at: d.data().at || '', me: d.id === auth.currentUser.uid };
  }));
}
export async function removeMember(pid, uid) {
  const { fs, db } = await ready();
  await fs.deleteDoc(fs.doc(db, 'portfolios', pid, 'members', uid));
}
