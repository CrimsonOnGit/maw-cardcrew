import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';


const script = fileURLToPath(new URL('../cli.js', import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('shows the result', () => {
  assert.equal(run('5', 'km', 'm').stdout.trimEnd(), '5000 m');
});

test('names what it does not know', () => {
  const result = run('5', 'km', 'xx');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /xx/);
});
