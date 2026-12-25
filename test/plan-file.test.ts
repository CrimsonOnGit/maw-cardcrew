// The readable copy of the plan in .cardcrew/PLAN.md.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { planText, writePlanFile } from '../src/coordinator/plan-file.ts';
import { fine, withCrew, wrong } from './crew.ts';
import { read } from './repo.ts';
import { feature, fresh, planned } from './world.ts';

test('it names every goal, feature and card, says how each one stands, and what has happened', async () => {
  const w = fresh('A', 'B', 'C');
  const now = Date.UTC(2026, 11, 25, 12) / 1000;
  w.e.db.run("update chats set name = 'maple-8f2a' where id = 'A'");
  w.e.db.run("update chats set name = 'birch-77aa' where id = 'B'");
  const goal = w.e.request('A converter\nfor lengths', true, now);
  const cards = [
    planned('C1', ['a.js'], { feature: 'lengths', title: 'Lengths *now*' }),
    planned('C2', ['b.js'], { feature: 'lengths', after: ['C1'] }),
    planned('C3', ['c.js']),
    planned('C4', ['d.js']),
    planned('C5', ['e.js']),
    planned('C6', ['f.js'], { after: ['C2', 'C5'] }),
  ];
  w.plan(`request:${goal}`, cards, now, { features: [feature('lengths', 'C2')], later: ['Weights', 'Colours'] });
  await w.build('C1', now + 60);
  w.e.next('A', now + 120);
  w.e.next('B', now + 120);
  w.handIn('B', 'C3', 1, 's3', now + 130);
  w.plan('', [planned('C7', ['d.js'], { replaces: 'C4' })], now + 140, { drop: ['C5'] });
  w.e.idea('Dark mode', now + 150);
  const text = planText(w.e.db);
  equal(
    text.split('\n## History')[0],
    `# The plan

MAW Cardcrew writes this file after every change. What you write into it is lost.

1 of 5 cards is finished.

## Goals

- A converter for lengths

Later:

- Weights
- Colours

## lengths (being built)

- [x] **C1** Lengths \\*now\\* (made by maple, reviewed by birch)
- [ ] **C2** C2 (maple is working on it)

## Other cards

- [ ] **C3** C3 (waits for its review)
- [ ] **C7** C7 (ready, takes over from C4)
- [ ] **C6** C6 (waits for C2)
- ~~**C4** C4~~ (replaced by C7)
- ~~**C5** C5~~ (dropped)

## Ideas

- Dark mode
`,
  );
  const history = text.split('\n## History\n\n')[1]!.trimEnd().split('\n');
  ok(history.every((line) => /^- \d{4}-\d\d-\d\d \d\d:\d\d /.test(line)));
  const events = history.map((line) => line.slice(19));
  equal(events[0], 'The plan was approved.', 'the newest comes first');
  for (const line of [
    'C5 was dropped.',
    'C1 has landed.',
    'birch approved C1.',
    'maple handed in C1.',
    'maple took C1.',
    'The plan was approved.',
    'C4 was replaced by C7.',
  ])
    ok(events.includes(line), `${line}\n${events.join('\n')}`);
});

test('other states of cards and features', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('C1', ['a.js'], { feature: 'f' }), planned('C2', ['b.js'])], 1, { features: [feature('f', 'C1')] });
  match(planText(w.e.db), /^0 of 2 cards are finished\.$/m);
  await w.build('C1', 2);
  match(planText(w.e.db), /^## f \(a chat will try it\)$/m);
  for (const [state, text] of [
    ['try', 'ready to try'],
    ['works', 'works'],
    ['broken', 'does not work, a repair is planned'],
  ] as const) {
    w.e.db.run('update features set state = ?', state);
    ok(planText(w.e.db).includes(`## f (${text})`), text);
  }
  for (const [change, text] of [
    ["state = 'stopped'", 'stopped, the planner looks at it'],
    ["state = 'merging'", 'approved, waits to land'],
    ["state = 'review', click = 1", 'waits for your click'],
    ["state = 'review', click = 2", 'is being checked after your click'],
  ] as const) {
    w.e.db.run(`update cards set ${change} where id = 'C2'`);
    ok(planText(w.e.db).includes(`**C2** C2 (${text})`), planText(w.e.db));
  }
  equal(planText(fresh('A').e.db).includes('There are no cards yet.'), true);
});

test(
  'it is written after every landing and every return, complete or not at all, and a place that cannot be written stops nothing',
  { timeout: 60_000 },
  withCrew(async (crew) => {
    const file = '.cardcrew/PLAN.md';
    for (const [id, text] of [
      ['C1', fine],
      ['C2', wrong],
      ['C3', fine],
    ] as const) {
      await crew.approved(id, { [`feat/${id}.js`]: text });
      await crew.run();
      const plan = await read(crew.p.root, file);
      for (const card of crew.w.e.db.list('select id from cards')) ok(plan.includes(`**${card}** Card ${card}`), card);
      ok(plan.includes(id === 'C2' ? 'The merge line sent C2 back: it did not pass together with the newest version.' : `${id} has landed.`), plan);
    }
    deepEqual(
      (await readdir(path.join(crew.p.root, '.cardcrew'))).filter((name) => name.startsWith('PLAN')),
      ['PLAN.md'],
    );
    equal(await writePlanFile(crew.w.e.db, crew.p.root), 'as it was');
    await rm(path.join(crew.p.root, file));
    equal(await writePlanFile(crew.w.e.db, crew.p.root), 'written');
    await rm(path.join(crew.p.root, file));
    await mkdir(path.join(crew.p.root, file, 'in the way'), { recursive: true });
    equal(await writePlanFile(crew.w.e.db, crew.p.root), 'not possible');
    await crew.approved('C4', { 'feat/C4.js': fine });
    await crew.run();
    equal(crew.state('C4'), 'done');
  }),
);
