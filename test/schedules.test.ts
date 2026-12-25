// Many made-up projects in which everything goes wrong that can go wrong, and nights without the owner. What must always be true is checked after every step.
// LONG=1 plays 5000 projects and takes some minutes; it runs before a release.
import { deepEqual, ok } from 'node:assert/strict';
import { availableParallelism } from 'node:os';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

const long = !!process.env.LONG,
  projects = long ? 5000 : 200,
  nights = long ? 2500 : 100;

test(`${projects} projects and ${nights} nights without the owner: all rules hold`, async (t) => {
  const next = new Int32Array(new SharedArrayBuffer(4));
  const parts = await Promise.all(
    Array.from(
      { length: Math.max(2, availableParallelism() - 2) },
      () =>
        new Promise<{ counts: Record<string, number>; failed: string[] }>((done, fail) => {
          const worker = new Worker(new URL('./schedule/worker.ts', import.meta.url), { workerData: { next, projects, nights, steps: 200 } });
          worker.on('message', done);
          worker.on('error', fail);
        }),
    ),
  );
  deepEqual(
    parts.flatMap(({ failed }) => failed),
    [],
  );
  const total = (what: string): number => parts.reduce((sum, { counts }) => sum + (counts[what] ?? 0), 0);
  // A test in which nothing happens would prove nothing.
  for (const what of [
    'quiet chat lost its work',
    'late work got its card back',
    'a newer hand-in replaced the older',
    'work of the second PC kept late',
    'crash while landing',
    'PC slept',
    'main repaired',
    'work gave way to a repair',
    'chat tried a feature',
    'owner says "Doesn\'t work"',
    'a protected file waits for the owner',
    'plan for stage counted by itself',
    'plan sent back',
    'check after the click: passed',
    'check after the click: lost',
    'left in the morning: a plan with later',
    'chat heard "done"',
    'a chat got a second name',
    'something while git was at work',
    'verdict of a chat that was removed',
    'work given back too late, kept',
    'owner changed a goal while it was being planned',
    'strange work from the second PC: ok',
  ]) {
    ok(total(what) > 0, `it never happened: ${what}`);
    t.diagnostic(`${what}: ${total(what)}`);
  }
});
