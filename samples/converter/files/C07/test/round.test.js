import assert from 'node:assert/strict';
import { test } from 'node:test';
import { round } from '../lib/round.js';

test('takes away the long tail', () => {
  assert.equal(round(0.1 + 0.2), 0.3);
  assert.equal(round(5000), 5000);
});
