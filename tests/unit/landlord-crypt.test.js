import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seal, open, newKey, isKey, isEncrypted } from '../../landlord-hub/js/crypt.js';
import { sealDoc, sealMeta, openShared, parseInvite } from '../../landlord-hub/js/sync.js';
import { defaultData, toDocs, sharedMeta, fromShared } from '../../landlord-hub/js/logic.js';

test('crypt: round trip, wrong key, tampering and swapped records all fail', async () => {
  const k = newKey();
  assert.ok(isKey(k));
  assert.notEqual(k, newKey());
  const box = await seal(k, { name: 'Jo Example', phone: '07700 900101' }, 'i:t1');
  assert.ok(isEncrypted(box));
  assert.doesNotMatch(box, /Jo|0770/);
  assert.notEqual(box, await seal(k, { name: 'Jo Example', phone: '07700 900101' }, 'i:t1')); // fresh IV each time
  assert.deepEqual(await open(k, box, 'i:t1'), { name: 'Jo Example', phone: '07700 900101' });
  await assert.rejects(open(newKey(), box, 'i:t1'));
  await assert.rejects(open(k, box, 'i:t2')); // moved to another record
  const bad = box.slice(0, -4) + (box.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  await assert.rejects(open(k, bad, 'i:t1'));
  const big = { notes: 'x'.repeat(200000) };
  assert.deepEqual(await open(k, await seal(k, big), ''), big);
});

test('sync: what is stored holds nothing readable, and reads back exactly', async () => {
  const k = newKey(), pid = 'Port0123456789abcdefABCD';
  const d = { ...defaultData(), properties: [{ id: 'p1', name: '12 Oak Street', rent: 1250 }], tenants: [{ id: 't1', propertyId: 'p1', name: 'Jo Example', phone: '07700 900101' }], todos: [{ id: 'td1', title: 'Call the agent' }] };
  d.settings.people = [{ name: 'Alex' }, { name: 'Sam' }];
  const docs = await Promise.all(Object.entries(toDocs(d)).map(async ([id, doc]) => ({ id, ...(await sealDoc(k, id, doc)) })));
  const meta = await sealMeta(k, pid, sharedMeta(d));
  const stored = JSON.stringify({ docs, meta });
  for (const secret of ['Oak', '1250', 'Jo Example', '0770', 'Call the agent', 'Alex', 'tenant', 'property']) assert.ok(!stored.includes(secret), secret);
  assert.ok(docs.every((x) => x._k === 'date' && Object.keys(x).sort().join() === '_k,e,id'));
  assert.deepEqual(Object.keys(meta).sort(), ['done', 'settings']);
  const back = await openShared(pid, { meta, docs }, k);
  const d2 = fromShared(back.meta, back.docs);
  assert.equal(d2.properties[0].name, '12 Oak Street');
  assert.equal(d2.tenants[0].phone, '07700 900101');
  assert.equal(d2.todos[0].title, 'Call the agent');
  assert.equal(d2.settings.people[1].name, 'Sam');
  // Without the key, or with the wrong one, nothing is applied.
  await assert.rejects(openShared(pid, { meta, docs }, ''), /no key/);
  await assert.rejects(openShared(pid, { meta, docs }, newKey()), /doesn't unlock/);
  // A record copied over another's id is refused.
  await assert.rejects(openShared(pid, { meta, docs: [{ ...docs[0], id: docs[1].id }] }, k));
  // Old unencrypted shares still read.
  const plain = await openShared(pid, { meta: sharedMeta(d), docs: Object.entries(toDocs(d)).map(([id, x]) => ({ ...x, id })) }, '');
  assert.equal(fromShared(plain.meta, plain.docs).properties[0].name, '12 Oak Street');
});

test('sync: invite links carry the key after the #', () => {
  const k = newKey();
  const inv = parseInvite(`https://x.example/landlord-hub/#/join/Port0123456789abcdefABCD/Code0123456789abcdefABCD/${k}`);
  assert.deepEqual(inv, { pid: 'Port0123456789abcdefABCD', code: 'Code0123456789abcdefABCD', key: k });
  assert.equal(parseInvite('#/join/Port0123456789abcdefABCD/Code0123456789abcdefABCD').key, '');
});
