import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convert } from '../lib/temperature.js';

test('converts C to F', () => {
  assert.equal(convert(100, 'C', 'F'), 212);
});

test('names an unknown unit', () => {
  assert.throws(() => convert(1, 'C', 'xx'), /xx/);
});
