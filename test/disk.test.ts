import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { deleted, emptied, writeWhole } from '../src/shared/disk.ts';
import { hold, put, windows } from './repo.ts';

const withFolder = (work: (dir: string) => Promise<void>) => async (): Promise<void> => {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew é '));
  try {
    await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

describe('deleting', { concurrency: 4, timeout: 30_000 }, () => {
  test(
    'a folder with everything in it, or one that is not there',
    withFolder(async (dir) => {
      await put(dir, { 'a/b/c/d.txt': 'x', 'a/e.txt': 'x' });
      await deleted(path.join(dir, 'a'));
      await deleted(path.join(dir, 'a'));
      deepEqual(await readdir(dir), []);
    }),
  );
  test(
    'a held file deep inside is given up after a moment, and one that is let go in time does not matter',
    { skip: !windows && 'only on Windows' },
    withFolder(async (dir) => {
      await put(dir, { 'a/b/c/d/e/f.txt': 'x' });
      const file = path.join(dir, 'a/b/c/d/e/f.txt'),
        free = await hold(file),
        start = performance.now();
      await rejects(deleted(path.join(dir, 'a')), { code: 'EBUSY' });
      ok(performance.now() - start < 8000);
      const gone = deleted(path.join(dir, 'a'));
      await free();
      await gone;
      ok(!existsSync(path.join(dir, 'a')));
    }),
  );
  test(
    'an emptied folder offers a free name in it',
    withFolder(async (dir) => {
      const place = path.join(dir, 'line');
      equal(await emptied(place), path.join(place, '1'), 'also if it is not there yet');
      await put(place, { '1/x.txt': 'x', '7/y.txt': 'y', 'z.txt': 'z' });
      equal(await emptied(place), path.join(place, '1'));
      deepEqual(await readdir(place), []);
      if (!windows) return;
      await put(place, { '1/x.txt': 'x', '2/y.txt': 'y' });
      const free = await hold(path.join(place, '1/x.txt'));
      equal(await emptied(place), path.join(place, '2'));
      await free();
    }),
  );
});

test(
  'a file is written as a whole',
  withFolder(async (dir) => {
    const file = path.join(dir, 'new/plan.md');
    for (const text of ['one\n', 'Zoë\n']) {
      await writeWhole(file, text);
      equal(await readFile(file, 'utf8'), text);
    }
    deepEqual(await readdir(path.dirname(file)), ['plan.md']);
  }),
);

test(
  'also if another program holds the old one for a moment',
  { skip: !windows && 'only on Windows', timeout: 30_000 },
  withFolder(async (dir) => {
    await put(dir, { 'plan.md': 'one\n' });
    const file = path.join(dir, 'plan.md'),
      free = await hold(file),
      written = writeWhole(file, 'two\n');
    written.catch(() => {}); // it is looked at below
    await sleep(300);
    equal(existsSync(`${file}.new`), true, 'it waits');
    await free();
    await written;
    equal(await readFile(file, 'utf8'), 'two\n');
  }),
);
