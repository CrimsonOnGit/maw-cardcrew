import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readNumber } from '../lib/number.js';

test('takes a point or a comma', () => {
  assert.equal(readNumber('1.5'), 1.5);
  assert.equal(readNumber('1,5'), 1.5);
});

test('names what is not a number', () => {
  assert.throws(() => readNumber('five'), /five/);
});
