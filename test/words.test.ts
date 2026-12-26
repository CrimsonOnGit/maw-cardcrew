// What the page says about time.
import { equal } from 'node:assert/strict';
import { test } from 'node:test';

const { ago } = (await import(new URL('../src/board/words.js', import.meta.url).href)) as { ago: (seconds: number) => string };

test('how long ago something was, in whole numbers', () => {
  const said: [number, string][] = [
    [0.4, 'just now'],
    [5.2, '5 seconds ago'],
    [54.80800008773804, '54 seconds ago'],
    [59.9, '59 seconds ago'],
    [60, '1 minute ago'],
    [3599.9, '59 minutes ago'],
    [7300.5, '2 hours ago'],
    [90_000.1, '1 day ago'],
  ];
  for (const [seconds, words] of said) equal(ago(seconds), words);
});
