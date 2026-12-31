import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { APPS, appFor, cleanUrl, readLinks } from '../../launcher/js/apps.js';

test('every app in the repo is on the dashboard, and works offline there', () => {
  const folders = fs.readdirSync('.', { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name !== 'launcher' && fs.existsSync(path.join(d.name, 'manifest.webmanifest')))
    .map((d) => `../${d.name}/`);
  assert.deepEqual(APPS.map((a) => a.path).sort(), ['../', ...folders].sort());
  const sw = fs.readFileSync('launcher/sw.js', 'utf8');
  for (const a of APPS) {
    assert.ok(fs.existsSync(path.join('launcher', a.path, 'icons/icon.svg')), a.id);
    assert.ok(sw.includes(`'${a.path}icons/icon.svg'`), `${a.id} icon is cached`);
  }
  assert.equal(new Set(APPS.map((a) => a.id)).size, APPS.length);
});

test('addresses pick the app', () => {
  assert.equal(appFor('#/finance').name, 'Family Finance');
  for (const h of ['', '#/', '#/nope']) assert.equal(appFor(h), null);
});

test('typed web addresses are completed or refused', () => {
  assert.equal(cleanUrl(' example.com/a '), 'https://example.com/a');
  assert.equal(cleanUrl('http://example.com'), 'http://example.com/');
  assert.equal(cleanUrl('localhost:3000'), 'https://localhost:3000/');
  for (const bad of ['', 'two words', 'javascript:alert(1)', 'data:text/html,x', 'https://', null]) assert.equal(cleanUrl(bad), null, String(bad));
});

test('damaged saved links are ignored', () => {
  const good = { name: 'A', url: 'https://a.test/' };
  assert.deepEqual(readLinks(JSON.stringify([good, null, { name: 'B', url: 'javascript:1' }, { url: 'https://c.test' }])), [good]);
  for (const j of [null, '{', '{}']) assert.deepEqual(readLinks(j), []);
});

test('no app deletes another app’s offline files', () => {
  for (const f of ['sw.js', ...fs.readdirSync('.').map((d) => `${d}/sw.js`).filter((p) => fs.existsSync(p))]) {
    assert.match(fs.readFileSync(f, 'utf8'), /keys\.filter\(\(k\) => k\.startsWith\('/, f);
  }
});
