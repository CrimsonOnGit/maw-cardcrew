// How a PC writes numbers, dates and lists.
import { deepEqual, equal, match } from 'node:assert/strict';
import { test } from 'node:test';
import { habits, inWords, ofLanguage } from '../src/shared/writes.ts';

test('the settings become one sentence', () => {
  equal(
    inWords({ decimal: ',', thousand: '.', date: 'dd/MM/yyyy', list: ';' }, 2026),
    "Your user's PC writes 1.234,50 and 25/12/2026 and separates lists with ;",
  );
  match(inWords({ decimal: '.', thousand: ',', date: 'M/d/yy', list: ',' }, 2026), /1,234\.50 and 12\/25\/26 and .* with ,$/);
  match(inWords({ decimal: ',', thousand: '.', date: 'dd.MMM.yyyy', list: ';' }, 2026), / and 25\.Dec\.2026 and /);
});
test('a language has its own way', () => {
  deepEqual(ofLanguage('de-DE'), { decimal: ',', thousand: '.', date: 'dd.MM.yyyy', list: ';' });
  deepEqual(ofLanguage('en-US'), { decimal: '.', thousand: ',', date: 'MM/dd/yyyy', list: ',' });
});
test('this PC has settings', async () => match(inWords(await habits()), /^Your user's PC writes 1.?234.50 and .*25.* and separates lists with \S/));
