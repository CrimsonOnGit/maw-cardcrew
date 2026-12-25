// The database: what belongs together is written together, and one program works in it at a time.
import { deepEqual, equal, throws } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Db } from '../src/coordinator/db.ts';
import { fresh } from './world.ts';

test('a step inside of another step counts only together with it', () => {
  const db = new Db(':memory:');
  throws(
    () =>
      db.tx(() => {
        db.set('one', 1);
        db.tx(() => db.set('two', 2));
        throw new Error('ended');
      }),
    /ended/,
  );
  deepEqual([db.number('one'), db.number('two')], [0, 0]);
  equal(
    db.tx(() => {
      db.set('one', 1);
      return db.tx(() => (db.set('two', 2), 'both'));
    }),
    'both',
  );
  deepEqual([db.number('one'), db.number('two')], [1, 2]);
});

test('an inner step that fails takes the outer one with it, and the database goes on', () => {
  const db = new Db(':memory:');
  throws(() =>
    db.tx(() => {
      db.set('one', 1);
      db.tx(() => {
        throw new Error('ended');
      });
    }),
  );
  equal(db.number('one'), 0);
  db.tx(() => db.set('one', 3));
  equal(db.number('one'), 3);
});

test('a second program cannot work with the same project, and a copy can be made meanwhile', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'db é ')),
    file = path.join(dir, 'crew.db'),
    db = new Db(file);
  try {
    db.set('one', 1);
    throws(() => new Db(file), /already running/);
    db.copyTo(path.join(dir, 'copy.db'));
    db.set('one', 2);
    const copy = new Db(path.join(dir, 'copy.db'));
    equal(copy.number('one'), 1);
    copy.close();
  } finally {
    db.close();
    const again = new Db(file);
    equal(again.number('one'), 2);
    again.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('whoever waits hears of every change, but not of a question that changed nothing', async () => {
  const w = fresh('A', 'B');
  let changes = 0;
  w.e.changed = () => void changes++;
  const during = (work: () => unknown): number => {
    changes = 0;
    work();
    return changes;
  };
  equal(
    during(() => w.e.next('A', 1)),
    0,
    'nothing to do',
  );
  equal(
    during(() => w.e.asks(1)),
    0,
  );
  equal(
    during(() => w.e.request('A game', true, 1)),
    1,
  );
  w.card('C1', ['a.js']);
  equal(
    during(() => w.e.next('A', 2)),
    1,
    'a job was dealt',
  );
  equal(
    during(() => w.e.startCheck('A', 'C1', 1, 'w1', true, 3)),
    1,
  );
  equal(
    during(() => w.e.next('A', 3)),
    0,
    'its check is running',
  );
  equal(
    during(() => w.e.checkPassed('A', 'C1', 1, 'w1', '', 4)),
    1,
  );
  changes = 0;
  await w.e.lineBuild(w.repo, 1, 5);
  equal(changes, 0, 'nothing waits in the merge line');
});
