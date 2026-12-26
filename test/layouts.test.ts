// A project from an earlier version goes on with this one.
import { deepEqual, equal, throws } from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Db, LAYOUT } from '../src/coordinator/db.ts';
import { look } from './look.ts';
import { feature, fresh, planned, World } from './world.ts';

/** As the first version kept it. */
function backToFirst(db: Db): void {
  for (const column of ['module', 'request', 'version']) db.run(`alter table cards drop column ${column}`);
  db.set('layout', 1);
}

test('cards of the first layout learn from the plans which request brought them and which version they belong to', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'layout é ')),
    file = path.join(dir, 'crew.db');
  try {
    const old = new World(['A', 'B', 'C'], file),
      goal = old.e.request('A game', true, 1);
    old.plan(`request:${goal}`, [planned('c1', ['a.ts'], { feature: 'play' })], 2, { features: [feature('play', 'c1')], later: ['Sounds', 'Levels'] });
    old.plan('', [planned('c2', ['b.ts'])], 3);
    await old.build('c1', 4);
    old.e.feature('play', false, 'It hangs.', 5);
    const [wish] = old.requests('feature');
    old.plan(`request:${wish!.id}`, [planned('c3', ['c.ts'], { feature: 'play' })], 6, { features: [feature('play', 'c3')] });
    old.e.nextStage(goal, '', 7);
    const [stage] = old.requests('stage');
    old.plan(`request:${stage!.id}`, [planned('c4', ['d.ts'])], 8, { later: ['Levels'] });
    old.plan('card:c4', [planned('c5', ['d.ts'], { replaces: 'c4' })], 9);
    const rows = (w: World): unknown[] => w.e.db.all('select id, request, version from cards order by ord, rowid').map((row) => ({ ...(row as object) }));
    const before = rows(old);
    deepEqual(
      before,
      [
        { id: 'c1', request: goal, version: goal },
        { id: 'c2', request: null, version: goal },
        { id: 'c3', request: wish!.id, version: goal },
        { id: 'c4', request: stage!.id, version: stage!.id },
        { id: 'c5', request: stage!.id, version: stage!.id },
      ].toSorted((a, b) => before.findIndex((row) => (row as { id: string }).id === a.id) - before.findIndex((row) => (row as { id: string }).id === b.id)),
    );
    backToFirst(old.e.db);
    old.e.close();
    const now = new World([], file);
    deepEqual(rows(now), before);
    equal(now.e.db.number('layout'), LAYOUT);
    equal(look(now, 10).version, 'Stage 2');
    now.e.close();
    deepEqual(
      (await readdir(dir)).filter((name) => name.includes('layout')),
      ['crew.db.layout-1'],
      'the old one is kept',
    );
    const again = new Db(path.join(dir, 'crew.db.layout-1'));
    again.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a project from a later version is left alone', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'layout ')),
    file = path.join(dir, 'crew.db');
  try {
    const db = new Db(file);
    db.set('layout', LAYOUT + 1);
    db.close();
    throws(() => new Db(file), /another version/);
    equal(fresh().e.db.number('layout'), LAYOUT);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
