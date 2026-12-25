import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


const script = fileURLToPath(new URL('../money.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('shows the result', () => {
  assert.equal(run('10', 'EUR', 'USD').stdout.trimEnd(), '12.50 US dollar');
});

test('names what it does not know', () => {
  const result = run('10', 'EUR', 'XXX');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /XXX/);
});
