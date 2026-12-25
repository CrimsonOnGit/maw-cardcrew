import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { Turns } from '../src/shared/turns.ts';
import { soon } from './desk.ts';

test('work for the same one is never done at the same time, however it overlaps', async () => {
  const turns = new Turns(),
    log: string[] = [];
  let busy = 0;
  const take = (name: string): Promise<void> =>
    turns.take('A', async () => {
      equal(++busy, 1, name);
      await soon(30);
      log.push(name);
      busy--;
    });
  const all = [take('one'), take('two')];
  await soon(45); // the first is over, the second is not
  all.push(take('three'));
  await soon(5);
  all.push(take('four'));
  await Promise.all(all);
  deepEqual(log, ['one', 'two', 'three', 'four']);
});

test('whoever comes later hurries the one before, and nobody else', async () => {
  const turns = new Turns(),
    hurried: string[] = [];
  const take = (who: string, name: string): Promise<void> =>
    turns.take(who, async (hurry) => {
      await soon(20);
      if (hurry.aborted) hurried.push(name);
    });
  await Promise.all([take('A', 'one'), take('A', 'two'), take('B', 'three')]);
  deepEqual(hurried, ['one']);
});
