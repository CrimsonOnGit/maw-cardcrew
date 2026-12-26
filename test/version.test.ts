// Which cards belong to what is being built now, and in which order they come.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { look } from './look.ts';
import { feature, fresh, planned, type World } from './world.ts';

const now = (w: World, at: number): string =>
  look(w, at)
    .cards.filter((card) => card.now)
    .map(({ id }) => id)
    .join(' ');
const deck = (w: World): string => w.e.db.list("select id from cards where state <> 'replaced' order by ord, rowid").join(' ');
async function first(): Promise<{ w: World; goal: number }> {
  const w = fresh('A', 'B', 'C'),
    goal = w.e.request('A game', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'play' }), planned('a2', ['b.ts'])], 2, {
    features: [feature('play', 'a1')],
    later: ['Sounds', 'Levels'],
  });
  return { w, goal };
}

test('the first version, what is added to it, and the next stage', async () => {
  const { w, goal } = await first();
  deepEqual([look(w, 3).version, look(w, 3).nextStage, now(w, 3)], ['First version', 2, 'a1 a2']);
  const more = w.e.request('A pause button', false, 4);
  w.plan(`request:${more}`, [planned('b1', ['c.ts'])], 5);
  deepEqual([look(w, 6).version, now(w, 6)], ['First version', 'b1 a1 a2']);
  await w.build('b1', 7);
  await w.build('a1', 8);
  await w.build('a2', 9);
  equal(now(w, 10), 'b1 a1 a2', 'it stays there until something else begins');
  w.e.nextStage(goal, '', 11);
  equal(look(w, 11).nextStage, 3, 'the second one is being planned');
  w.plan(`request:${w.requests('stage')[0]!.id}`, [planned('d1', ['e.ts'])], 12, { later: [] });
  deepEqual([look(w, 13).version, look(w, 13).nextStage, now(w, 13)], ['Stage 2', null, 'd1']);
  await w.build('d1', 14);
  const again = w.e.request('A high score', false, 15);
  w.plan(`request:${again}`, [planned('e1', ['f.ts'])], 16);
  deepEqual([look(w, 17).version, now(w, 17)], ['Your request', 'e1']);
});

test('what the owner wants now comes before cards that nobody has begun, and what is broken before that', async () => {
  const { w } = await first();
  w.e.next('A', 3);
  const wish = w.e.request('A pause button', false, 4);
  w.plan(`request:${wish}`, [planned('b1', ['c.ts']), planned('b2', ['d.ts'])], 5);
  equal(deck(w), 'a1 b1 b2 a2', 'a1 is being built');
  w.e.report('It hangs.', [], '', 6);
  w.plan(`request:${w.requests('report')[0]!.id}`, [planned('r1', ['e.ts'])], 7);
  equal(deck(w), 'a1 r1 b1 b2 a2');
  const other = w.e.request('A menu', false, 8);
  w.plan(`request:${other}`, [planned('b3', ['f.ts'])], 9);
  equal(deck(w), 'a1 r1 b3 b1 b2 a2', 'nothing goes before a repair');
  w.e.report('It is blue.', [], '', 10);
  w.plan(`request:${w.requests('report')[1]!.id}`, [planned('r2', ['g.ts'])], 11);
  equal(deck(w), 'a1 r1 r2 b3 b1 b2 a2', 'what broke first is repaired first');
});

test('a stage and a split card keep their usual place', async () => {
  const { w, goal } = await first();
  w.plan('', [planned('a3', ['b.ts'], { replaces: 'a2' })], 3);
  w.e.nextStage(goal, '', 4);
  w.plan(`request:${w.requests('stage')[0]!.id}`, [planned('d1', ['e.ts'])], 5, { later: ['Levels'] });
  equal(deck(w), 'a1 a3 d1');
  deepEqual([look(w, 6).version, now(w, 6)], ['Stage 2', 'a1 a3 d1'], 'what is left of the first one still shows');
});

test('a card says what it is good for, what it needs first, and for how long somebody has had it', async () => {
  const w = fresh('A', 'B');
  w.plan('', [planned('c1', ['a.ts'], { context: 'Everything stands on it.' }), planned('c2', ['b.ts'], { after: ['c1'] })], 1);
  await w.build('c1', 2);
  w.e.next('A', 10);
  const [one, two] = look(w, 40).cards;
  deepEqual([one!.says, two!.after, two!.waits, two!.since], ['Everything stands on it.', ['c1'], [], 30]);
});

test('how a broken project is getting on', async () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner', 0);
  const step = (at: number): unknown => look(w, at).broken?.step;
  equal(look(w, 1).broken, null);
  w.e.mainBroken('two tests are red', 1);
  equal(look(w, 1).broken!.output, 'two tests are red');
  equal(step(1), 'look');
  w.send('repair', [planned('r1', ['a.ts'])], 2);
  equal(step(2), 'answer');
  w.e.approvePlan(3);
  equal(step(3), 'build');
  w.e.next('A', 4);
  w.handIn('A', 'r1', 1, w.repo.commit(), 5);
  equal(step(5), 'review');
  w.review('B', true, 6);
  equal(step(6), 'join');
  await w.land(7);
  w.e.mainFine(8);
  ok(!look(w, 8).broken);
});
