// Tests for the Landlord Hub "portfolios" section of travel-planner/firestore.rules.
//
//   npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, writeBatch } from 'firebase/firestore';

const PID = 'Port0123456789abcdefABCD';
const CODE = 'Code0123456789abcdefABCDE';
let env;

before(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8085').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-trips',
    firestore: { host, port: Number(port), rules: fs.readFileSync(new URL('../../travel-planner/firestore.rules', import.meta.url), 'utf8') },
  });
});
after(() => env?.cleanup());
beforeEach(async () => { await env.clearFirestore(); });

const db = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

async function createPortfolio(owner = 'alex') {
  const d = db(owner);
  const b = writeBatch(d);
  b.set(doc(d, 'portfolios', PID), { owner, settings: { warnDays: 60 }, done: {}, at: 'now' });
  b.set(doc(d, 'portfolios', PID, 'members', owner), { at: 'now', name: 'Alex' });
  b.set(doc(d, 'portfolios', PID, 'invites', CODE), { at: 'now' });
  await b.commit();
  await setDoc(doc(d, 'portfolios', PID, 'items', 'p1'), { _k: 'property', name: '12 Oak Street', rent: 1150 });
}

test('owner shares a portfolio and edits it', async () => {
  await assertSucceeds(createPortfolio());
  const a = db('alex');
  await assertSucceeds(getDoc(doc(a, 'portfolios', PID)));
  await assertSucceeds(setDoc(doc(a, 'portfolios', PID, 'items', 'r1'), { _k: 'record', type: 'gas', issued: '2026-12-01' }));
  await assertSucceeds(setDoc(doc(a, 'portfolios', PID), { settings: { warnDays: 30 }, at: 'later' }, { merge: true }));
  await assertSucceeds(deleteDoc(doc(a, 'portfolios', PID, 'items', 'r1')));
});

test('a portfolio must be created with its owner as first member', async () => {
  const a = db('alex');
  await assertFails(setDoc(doc(a, 'portfolios', PID), { owner: 'alex', settings: {}, done: {}, at: 'now' }));
  const b = writeBatch(a);
  b.set(doc(a, 'portfolios', PID), { owner: 'sam', settings: {}, done: {}, at: 'now' });
  b.set(doc(a, 'portfolios', PID, 'members', 'alex'), { at: 'now' });
  await assertFails(b.commit());
});

test('outsiders cannot read or write, even knowing the portfolio id', async () => {
  await createPortfolio();
  for (const uid of ['eve', null]) {
    const e = db(uid);
    await assertFails(getDoc(doc(e, 'portfolios', PID)));
    await assertFails(getDocs(collection(e, 'portfolios', PID, 'items')));
    await assertFails(getDocs(collection(e, 'portfolios', PID, 'invites')));
    await assertFails(setDoc(doc(e, 'portfolios', PID, 'items', 'x'), { _k: 'property' }));
  }
  await assertFails(getDocs(collection(db('eve'), 'portfolios')));
});

test('joining needs the invite code; then the partner can read and write', async () => {
  await createPortfolio();
  const s = db('sam');
  await assertFails(setDoc(doc(s, 'portfolios', PID, 'members', 'sam'), { at: 'now', code: 'Wrong0123456789abcdefABCDE' }));
  await assertFails(setDoc(doc(s, 'portfolios', PID, 'members', 'sam'), { at: 'now' }));
  await assertFails(setDoc(doc(s, 'portfolios', PID, 'members', 'eve'), { at: 'now', code: CODE }));
  await assertSucceeds(setDoc(doc(s, 'portfolios', PID, 'members', 'sam'), { at: 'now', code: CODE, name: 'Sam' }));
  await assertSucceeds(getDocs(collection(s, 'portfolios', PID, 'items')));
  await assertSucceeds(setDoc(doc(s, 'portfolios', PID, 'items', 'm1'), { _k: 'mortgage', lender: 'Bank', kind: 'btl' }));
});

test('items must be a known kind; the owner cannot be changed; removed devices lose access', async () => {
  await createPortfolio();
  const a = db('alex');
  await assertFails(setDoc(doc(a, 'portfolios', PID, 'items', 'x'), { _k: 'secret' }));
  await assertFails(setDoc(doc(a, 'portfolios', PID, 'items', 'x'), { name: 'no kind' }));
  await assertFails(setDoc(doc(a, 'portfolios', PID), { owner: 'eve' }, { merge: true }));
  await assertFails(setDoc(doc(a, 'portfolios', PID), { extra: 1 }, { merge: true }));
  await setDoc(doc(db('sam'), 'portfolios', PID, 'members', 'sam'), { at: 'now', code: CODE });
  await assertSucceeds(deleteDoc(doc(a, 'portfolios', PID, 'members', 'sam')));
  await assertFails(getDocs(collection(db('sam'), 'portfolios', PID, 'items')));
});

test('a new invite code cancels the old link', async () => {
  await createPortfolio();
  const a = db('alex');
  const b = writeBatch(a);
  b.delete(doc(a, 'portfolios', PID, 'invites', CODE));
  b.set(doc(a, 'portfolios', PID, 'invites', 'New00123456789abcdefABCDE'), { at: 'now' });
  await assertSucceeds(b.commit());
  await assertFails(setDoc(doc(db('sam'), 'portfolios', PID, 'members', 'sam'), { at: 'now', code: CODE }));
});
