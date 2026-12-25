import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rate } from '../lib/rates.js';

test('knows the rate between two currencies', () => {
  assert.equal(rate('EUR', 'USD'), 1.25);
});

test('names a currency without a rate', () => {
  assert.throws(() => rate('EUR', 'XXX'), /XXX/);
});
