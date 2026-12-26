import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { Again } from '../src/shared/again.ts';
import { soon } from './desk.ts';

test('work that many ask for is done once now and once afterwards, never twice at the same time', async () => {
  let begun = 0,
    ended = 0;
  const again = new Again(async () => {
    equal(begun++, ended, 'the last time is over');
    await soon(20);
    ended++;
  });
  for (let n = 0; n < 5; n++) again.ask();
  equal(begun, 0, 'whoever asks goes on first');
  await soon(10);
  equal(begun, 1);
  for (let n = 0; n < 5; n++) again.ask();
  await soon(80);
  deepEqual([begun, ended], [2, 2]);
  again.ask();
  await soon(50);
  equal(ended, 3, 'and it can be asked for again');
});

test('between two times there is a pause, and the end does not wait for it', async () => {
  let times = 0;
  const at: number[] = [],
    again = new Again(async () => {
      times++;
      at.push(performance.now());
    }, 100);
  again.ask();
  while (times < 1) await soon(5);
  again.ask();
  while (times < 2) await soon(5);
  ok(at[1]! - at[0]! > 95, `only ${at[1]! - at[0]!} ms`);
  await soon(120);
  again.ask();
  await soon(20);
  const start = performance.now();
  await again.end();
  ok(performance.now() - start < 50);
  equal(times, 3);
  again.ask();
  await soon(20);
  equal(times, 3, 'after the end nothing is done');
});

test('the end waits for work that is under way', async () => {
  let over = false;
  const again = new Again(async () => {
    await soon(40);
    over = true;
  });
  again.ask();
  await soon(10);
  await again.end();
  equal(over, true);
});
