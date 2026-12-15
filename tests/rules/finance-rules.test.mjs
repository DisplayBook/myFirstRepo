// Tests for the Family Finance "households" section of travel-planner/firestore.rules.
//
//   npm run test:rules
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection, writeBatch } from 'firebase/firestore';

const HID = 'House0123456789abcdefABCD';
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

async function createHouse(owner = 'alex') {
  const d = db(owner);
  const b = writeBatch(d);
  b.set(doc(d, 'households', HID), { name: 'Us', owner, people: [] });
  b.set(doc(d, 'households', HID, 'members', owner), { at: 'now', name: 'Alex' });
  b.set(doc(d, 'households', HID, 'invites', CODE), { at: 'now' });
  await b.commit();
  await setDoc(doc(d, 'households', HID, 'records', 'r1'), { kind: 'pension', value: 100000 });
}

test('owner creates a household and edits it', async () => {
  await assertSucceeds(createHouse());
  const a = db('alex');
  await assertSucceeds(getDoc(doc(a, 'households', HID)));
  await assertSucceeds(setDoc(doc(a, 'households', HID, 'records', 'r2'), { kind: 'property', value: 250000 }));
  await assertSucceeds(setDoc(doc(a, 'households', HID), { name: 'Us 2', owner: 'alex' }, { merge: true }));
  await assertSucceeds(getDocs(collection(a, 'households', HID, 'invites')));
});

test('outsiders cannot read anything, even knowing the household id', async () => {
  await createHouse();
  for (const uid of ['eve', null]) {
    const e = db(uid);
    await assertFails(getDoc(doc(e, 'households', HID)));
    await assertFails(getDocs(collection(e, 'households', HID, 'records')));
    await assertFails(getDoc(doc(e, 'households', HID, 'records', 'r1')));
    await assertFails(getDocs(collection(e, 'households', HID, 'invites')));
    await assertFails(setDoc(doc(e, 'households', HID, 'records', 'x'), { kind: 'account' }));
  }
  await assertFails(getDocs(collection(db('eve'), 'households')));
});

test('joining needs a valid invite code; then the partner can read and write', async () => {
  await createHouse();
  const p = db('sam');
  await assertFails(setDoc(doc(p, 'households', HID, 'members', 'sam'), { at: 'now', code: 'Wrong0123456789abcdefABCDE' }));
  await assertFails(setDoc(doc(p, 'households', HID, 'members', 'sam'), { at: 'now' }));
  await assertFails(setDoc(doc(p, 'households', HID, 'members', 'other'), { at: 'now', code: CODE }), 'only yourself');
  await assertSucceeds(setDoc(doc(p, 'households', HID, 'members', 'sam'), { at: 'now', code: CODE, name: 'Sam' }));
  await assertSucceeds(getDocs(collection(p, 'households', HID, 'records')));
  await assertSucceeds(setDoc(doc(p, 'households', HID, 'records', 'b1'), { kind: 'bucket', name: 'Japan' }));
  await assertSucceeds(deleteDoc(doc(p, 'households', HID, 'records', 'r1')));
});

test('cannot take over: owner fixed, bad kinds refused, no hijacking a household id', async () => {
  await createHouse();
  const a = db('alex');
  await assertFails(setDoc(doc(a, 'households', HID), { owner: 'eve' }, { merge: true }));
  await assertFails(setDoc(doc(a, 'households', HID, 'records', 'z'), { kind: 'something' }));
  const e = db('eve');
  const b = writeBatch(e);
  b.set(doc(e, 'households', HID), { owner: 'eve' });
  b.set(doc(e, 'households', HID, 'members', 'eve'), { at: 'now' });
  await assertFails(b.commit());
});

test('a new invite code cancels the old link', async () => {
  await createHouse();
  const a = db('alex');
  await assertSucceeds(deleteDoc(doc(a, 'households', HID, 'invites', CODE)));
  await assertSucceeds(setDoc(doc(a, 'households', HID, 'invites', 'Next0123456789abcdefABCDE'), { at: 'later' }));
  await assertFails(setDoc(doc(db('sam'), 'households', HID, 'members', 'sam'), { at: 'now', code: CODE }));
});
