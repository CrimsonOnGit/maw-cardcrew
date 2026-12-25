import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rows } from '../lib/table.js';

test('makes one row for every number', () => {
  assert.deepEqual(rows('km', 'm', 1, 3), [
    [1, 1000],
    [2, 2000],
    [3, 3000],
  ]);
});
