import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currencyName } from '../lib/currencies.js';

test('knows the names', () => {
  assert.equal(currencyName('USD'), 'US dollar');
});

test('names an unknown currency', () => {
  assert.throws(() => currencyName('XXX'), /XXX/);
});
