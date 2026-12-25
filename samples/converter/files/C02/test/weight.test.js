import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convert } from '../lib/weight.js';

test('converts kg to g', () => {
  assert.equal(convert(2, 'kg', 'g'), 2000);
});

test('names an unknown unit', () => {
  assert.throws(() => convert(1, 'kg', 'xx'), /xx/);
});
