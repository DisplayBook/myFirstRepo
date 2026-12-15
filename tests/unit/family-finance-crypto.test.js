import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeLock, openLock, keyFits, seal, open, isSealed, sealMeta, openMeta, sealRecord, openRecord, exportKey, importKey,
} from '../../family-finance/js/crypto.js';

const ITER = 1000; // fast for tests; the app uses 600,000

test('a passphrase makes a lock that only the same passphrase opens', async () => {
  const { lock, key } = await makeLock('correct horse battery', ITER);
  assert.equal(lock.iter, ITER);
  assert.ok(isSealed(lock.check));
  assert.ok(await keyFits(lock, key));
  assert.ok(await openLock(lock, 'correct horse battery'));
  assert.equal(await openLock(lock, 'wrong horse battery'), null);
  // A second lock with the same passphrase has its own salt and key.
  const other = await makeLock('correct horse battery', ITER);
  assert.notEqual(other.lock.salt, lock.salt);
  assert.equal(await keyFits(lock, other.key), false);
});

test('sealed values hide the figures and come back exactly', async () => {
  const { key } = await makeLock('pass phrase', ITER);
  const v = { name: 'Aviva', value: 300000, list: [1, 'two', null] };
  const s1 = await seal(key, v);
  const s2 = await seal(key, v);
  assert.ok(isSealed(s1));
  assert.notEqual(s1, s2, 'a fresh IV every time');
  assert.ok(!s1.includes('Aviva') && !s1.includes('300000'));
  assert.deepEqual(await open(key, s1), v);
  assert.equal(await open(key, 'plain text'), 'plain text', 'plain values pass through');
  // The key survives being kept on the device.
  const again = await importKey(await exportKey(key));
  assert.deepEqual(await open(again, s1), v);
});

test('household fields and records: owner, lock and kind stay readable', async () => {
  const { lock, key } = await makeLock('pass phrase', ITER);
  const meta = { owner: 'uid1', lock, people: [{ name: 'Alex', salary: 80000 }], aiOff: true, skip: undefined };
  const sm = await sealMeta(key, meta);
  assert.equal(sm.owner, 'uid1');
  assert.deepEqual(sm.lock, lock);
  assert.ok(isSealed(sm.people) && isSealed(sm.aiOff));
  assert.ok(!('skip' in sm));
  assert.ok(!JSON.stringify(sm).includes('Alex'));
  const { skip: _s, ...expect } = meta;
  assert.deepEqual(await openMeta(key, sm), expect);

  const rec = { kind: 'policy', provider: 'Aviva', cover: 300000, policyNo: 'L123' };
  const sr = await sealRecord(key, rec);
  assert.deepEqual(Object.keys(sr).sort(), ['enc', 'kind']);
  assert.equal(sr.kind, 'policy');
  assert.ok(!JSON.stringify(sr).includes('Aviva'));
  assert.deepEqual(await openRecord(key, { ...sr, id: 'r1' }), { ...rec, id: 'r1' });
  // Records written before encryption are read as they are.
  assert.deepEqual(await openRecord(key, { ...rec, id: 'r2' }), { ...rec, id: 'r2' });
  // The wrong key can't open them.
  const other = await makeLock('another one', ITER);
  await assert.rejects(openRecord(other.key, sr));
});
