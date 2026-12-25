import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


const script = fileURLToPath(new URL('../table.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('shows the result', () => {
  assert.equal(run('km', 'm', '2', '2').stdout.trimEnd(), '2 km = 2000 m');
});

test('names what it does not know', () => {
  const result = run('km', 'xx');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /xx/);
});
