import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convert } from '../lib/length.js';

test('converts km to m', () => {
  assert.equal(convert(5, 'km', 'm'), 5000);
});

test('names an unknown unit', () => {
  assert.throws(() => convert(1, 'km', 'xx'), /xx/);
});
