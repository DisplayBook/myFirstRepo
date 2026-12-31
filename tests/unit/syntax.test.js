// Every app script must parse: a syntax error stops the whole app loading in the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dirs = ['landlord-hub/js', 'family-finance/js', 'travel-planner/js', 'lease-compare/js', 'launcher/js', 'workers/trip-ai'];
test('every app script parses', () => {
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.js'))) {
      const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(d, f)) });
      assert.equal(r.status, 0, `${d}/${f}: ${String(r.stderr).split('\n').slice(0, 5).join(' ')}`);
    }
  }
});
