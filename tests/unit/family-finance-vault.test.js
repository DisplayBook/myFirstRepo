import { test } from 'node:test';
import assert from 'node:assert/strict';

// A small localStorage for Node.
const data = new Map();
globalThis.localStorage = {
  get length() { return data.size; },
  key: (i) => [...data.keys()][i] ?? null,
  getItem: (k) => (data.has(k) ? data.get(k) : null),
  setItem: (k, v) => { data.set(k, String(v)); },
  removeItem: (k) => { data.delete(k); },
  clear: () => data.clear(),
};
globalThis.window ??= { dispatchEvent() {} };

const V = await import('../../family-finance/js/vault.js');
const ITER = 1000; // fast for tests

test('device encryption: seals figures, opens with the passphrase, locks and turns off', async () => {
  localStorage.clear();
  const house = JSON.stringify({ meta: { name: 'H' }, records: { a: { id: 'a', kind: 'account', balance: 123456 } } });
  localStorage.setItem('ff:house:H1', house);
  localStorage.setItem('ff:chat:H1', '[{"role":"user","text":"secret question"}]');
  localStorage.setItem('ff:anthropicKey', 'sk-ant-xyz');
  localStorage.setItem('ff:settings', '{"household":"H1","kind":"local"}');
  localStorage.setItem('ff-money', 'actual');

  await V.enableVault('correct horse', { iter: ITER });
  assert.ok(V.vaultOn() && V.vaultOpen());
  // Stored sealed; read back plain.
  for (const k of ['ff:house:H1', 'ff:chat:H1', 'ff:anthropicKey']) {
    assert.match(localStorage.getItem(k), /^e1:/, `${k} sealed`);
    assert.doesNotMatch(localStorage.getItem(k), /123456|secret|sk-ant/);
  }
  assert.equal(V.vget('ff:house:H1'), house);
  // Settings and screen preferences stay readable.
  assert.equal(localStorage.getItem('ff:settings'), '{"household":"H1","kind":"local"}');
  assert.equal(V.vget('ff-money'), 'actual');

  // A write is sealed too.
  V.vset('ff:snap:H1', '{"x":1}');
  assert.equal(V.vget('ff:snap:H1'), '{"x":1}');
  await V.vflush();
  assert.match(localStorage.getItem('ff:snap:H1'), /^e1:/);

  // Locked: nothing readable, writes refused.
  await V.lockVault();
  assert.equal(V.vaultOpen(), false);
  assert.equal(V.vget('ff:house:H1'), null);
  assert.throws(() => V.vset('ff:house:H1', 'x'), /locked/);

  // Wrong passphrase, then the right one.
  assert.equal(await V.unlockWithPass('wrong'), false);
  assert.equal(await V.unlockWithPass('correct horse'), true);
  assert.equal(V.vget('ff:house:H1'), house);
  assert.equal(V.vget('ff:snap:H1'), '{"x":1}');

  // A new passphrase replaces the old one.
  await V.changePass('battery staple', { iter: ITER });
  await V.lockVault();
  assert.equal(await V.unlockWithPass('correct horse'), false);
  assert.equal(await V.unlockWithPass('battery staple'), true);

  // Off: plain again.
  await V.disableVault();
  assert.equal(V.vaultOn(), false);
  assert.equal(localStorage.getItem('ff:house:H1'), house);
  assert.equal(localStorage.getItem('ff:anthropicKey'), 'sk-ant-xyz');
  assert.equal(V.vget('ff:chat:H1'), '[{"role":"user","text":"secret question"}]');
});

test('device encryption: erase removes what was sealed, keeps the rest', async () => {
  localStorage.clear();
  localStorage.setItem('ff:house:H2', '{"meta":{}}');
  localStorage.setItem('ff:settings', '{"household":"H2"}');
  await V.enableVault('pass phrase', { iter: ITER });
  await V.lockVault();
  V.eraseVault();
  assert.equal(V.vaultOn(), false);
  assert.equal(localStorage.getItem('ff:house:H2'), null);
  assert.equal(localStorage.getItem('ff:settings'), '{"household":"H2"}');
});
