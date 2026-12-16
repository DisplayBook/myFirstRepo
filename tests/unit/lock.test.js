import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bioName, userVerified, shouldRelock, LOCK_AFTER } from '../../travel-planner/js/lock.js';

test('lock: what the device calls it', () => {
  assert.equal(bioName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)', 5), 'Face ID');
  assert.equal(bioName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), 'Face ID', 'iPad reports itself as a Mac');
  assert.equal(bioName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0), 'Touch ID');
  assert.equal(bioName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0), 'Windows Hello');
  assert.equal(bioName('Mozilla/5.0 (Linux; Android 15)', 5), 'your screen lock');
});

test('lock: the user-verified flag in authenticator data', () => {
  const data = (flags) => { const b = new Uint8Array(37); b[32] = flags; return b.buffer; };
  assert.equal(userVerified(data(0x05)), true, 'UP + UV');
  assert.equal(userVerified(data(0x01)), false, 'presence only');
  assert.equal(userVerified(new ArrayBuffer(10)), false, 'too short');
});

test('lock: when to lock again', () => {
  assert.equal(shouldRelock(0, 10_000, 0), false, 'never hidden');
  assert.equal(shouldRelock(1000, 1000, 0), true, 'straight away');
  assert.equal(shouldRelock(1000, 1000 + 59_000, 60), false);
  assert.equal(shouldRelock(1000, 1000 + 60_000, 60), true);
  assert.deepEqual(LOCK_AFTER.map(([v]) => v), [0, 60, 300, 900]);
});
