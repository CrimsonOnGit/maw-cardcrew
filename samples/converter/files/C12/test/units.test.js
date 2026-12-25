import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


const script = fileURLToPath(new URL('../units.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('shows the result', () => {
  assert.equal(run().stdout.trimEnd(), 'Length: km, m, cm\nWeight: t, kg, g');
});
