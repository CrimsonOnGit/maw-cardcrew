import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';


test('the project has a name', () => {
  const file = new URL('../package.json', import.meta.url);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).name, 'converter');
});
