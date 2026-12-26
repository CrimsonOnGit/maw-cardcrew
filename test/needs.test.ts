// What the owner is needed for: every reason, in the order in which it matters.
import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { kinds, look, need } from './look.ts';
import { H, M, feature, fresh, planned, type World } from './world.ts';

const park = (w: World, ...chats: string[]): void => chats.forEach((chat) => w.e.db.run('update chats set parked = 1 where id = ?', chat));
/** A feature that is built and tried, and waits for the owner. */
async function ready(later: string[] = []): Promise<World> {
  const w = fresh('A', 'B', 'C');
  const goal = w.e.request('A converter', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry' })], 2, { features: [feature('entry', 'a1')], later });
  await w.build('a1', 3);
  w.e.next('C', 4);
  w.e.tried('C', 'entry', 1, true, 'fine', 5);
  return w;
}

test('nothing is needed while nothing was asked for', () => equal(kinds(fresh('A', 'B'), 1), ''));

test('a plan waits, and names the finished features that it changes', async () => {
  const w = await ready();
  w.e.feature('entry', true, '', 6);
  w.send('', [planned('b1', ['b.ts'], { feature: 'more' })], 7, { features: [feature('entry', 'a1'), feature('more', 'b1')] });
  deepEqual(need(w, 8, 'plan').changes, []);
  w.e.answerPlan('No.', 9);
  w.send('', [planned('b2', ['a.ts'], { feature: 'entry' })], 10, { features: [{ ...feature('entry', 'b2'), title: 'Type numbers' }] });
  deepEqual(need(w, 11, 'plan').changes, ['entry'], 'as it is called now');
});

test('new commands and new packages wait for a yes', () => {
  const w = fresh('A');
  w.plan('', [planned('c1', ['package.json'])], 1, { proposes: { setup: 'npm ci' } });
  equal(need(w, 2, 'commands').id, `commands:${w.e.asks(2).commands}`);
  w.e.acceptCommands(w.e.asks(2).commands!, true, 2);
  w.e.next('A', 3);
  w.e.startCheck('A', 'c1', 1, 's', true, 4);
  w.e.needsClick('A', 'c1', 1, 's', '', 5);
  equal(need(w, 6, 'click').card, 'c1');
});

test('a broken project and a stopped merge line', () => {
  const w = fresh('A');
  w.chat('P', 'planner', 1);
  w.e.next('A', 1);
  w.e.next('P', 1);
  w.e.mainBroken('two tests are red', 1);
  equal(look(w, 2).broken!.output, 'two tests are red');
  equal(kinds(w, 2), '', 'the planner looks at it, so nobody has to do anything');
  w.send('repair', [], 2, { note: true, owner: ['Get a key.'] });
  equal(need(w, 2, 'broken').output, 'two tests are red');
  equal(need(w, 2, 'line', { stopped: { why: 'git', text: 'no space' } }).text, 'no space');
  equal(kinds(w, 2, { stopped: { why: 'moved', main: 'x', lost: false, commits: [] } }), 'broken line list');
});

test('a chat with a job that gives no sign for ten minutes: the owner looks at it, unless its PC is away', () => {
  const w = fresh('A');
  w.chat('X', 'crew', 0, 'pc2');
  w.e.pcSeen('pc2', 0);
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.next('A', 0);
  w.e.next('X', 0);
  for (let now = 60; now <= 10 * M; now += 60) w.e.tick(now);
  equal(kinds(w, 10 * M).includes('silent'), false);
  const { chat, app } = need(w, 10 * M + 1, 'silent');
  deepEqual([chat, app], ['A', 'test']);
  w.e.sign('A', 'c1', 1, 0, 10 * M + 2);
  equal(kinds(w, 10 * M + 3).includes('silent'), false);
});

test('a feature to try; and as the prototype it is one entry with all that has to be tried', async () => {
  equal(need(await ready(), 6, 'try').feature, 'entry');
  const w = await ready(['Weights']);
  equal(kinds(w, 6), 'prototype');
  deepEqual(need(w, 6, 'prototype').features, ['entry']);
});

test('after the prototype works, the next stage is offered', async () => {
  const w = await ready(['Weights', 'Colours']);
  w.e.feature('entry', true, '', 7);
  equal(kinds(w, 8), 'stage');
  deepEqual(need(w, 8, 'stage').later, ['Weights', 'Colours']);
});

test('a feature with three faults in a row says so', async () => {
  const w = await ready();
  w.e.db.run('update features set faults = 3');
  equal(kinds(w, 6), 'again');
  deepEqual([need(w, 6, 'again').feature, need(w, 6, 'again').card], ['entry', '']);
});

test('a card that was cut anew twice waits for the owner who is away', () => {
  const w = fresh('A');
  w.chat('P', 'planner', 1);
  w.card('c1', ['a.ts']);
  w.e.db.run("update cards set state = 'stopped', recut = 2");
  equal(kinds(w, 2), 'stronger', 'the planner goes on, and a stronger model may help');
  w.e.keepGoing(true, 3);
  equal(kinds(w, 4), 'again');
  equal(need(w, 4, 'again').card, 'c1');
});

test('a card that no chat may review', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's', 2);
  equal(need(w, 3, 'review').card, 'c1');
});

test('without a planner: a stopped card, a job that was given back, and a new request are three different things', () => {
  const stopped = fresh('A');
  stopped.card('c1', ['a.ts']);
  stopped.e.db.run("update cards set state = 'stopped'");
  equal(kinds(stopped, 1), 'stopped');
  equal(need(stopped, 1, 'stopped').card, 'c1');
  const asked = fresh('A');
  asked.e.next('A', 1);
  asked.e.request('A converter', true, 1);
  equal(kinds(asked, 2), 'planner');
  asked.chat('P', 'planner', 2);
  asked.e.next('P', 3);
  asked.e.giveBack('P', 'request:1', 0, 'I do not know what to convert.', null, 4);
  equal(kinds(asked, 5), 'given back');
  deepEqual(need(asked, 5, 'given back').reasons, ['I do not know what to convert.']);
});

test('after a new request to a parked crew, all chats that have something to do are named in one entry', () => {
  const w = fresh('A', 'B', 'C', 'D');
  w.e.db.run("update chats set name = 'maple-8f2a', app = 'Freebuff' where id = 'A'");
  park(w, 'A', 'B', 'C', 'D');
  w.plan(
    '',
    [0, 1, 2, 3].map((n) => planned(`c${n}`, [`f${n}.ts`])),
    1,
  );
  const { chats } = need(w, 2, 'wake');
  equal(kinds(w, 2), 'wake');
  deepEqual(chats.map(({ id }) => id).sort(), ['A', 'B', 'C', 'D']);
  deepEqual(
    chats.find(({ id }) => id === 'A'),
    { id: 'A', name: 'maple', app: 'Freebuff', pc: '' },
  );
});

test('no chat at all, and a chat that does nothing', () => {
  const w = fresh();
  w.card('c1', ['a.ts']);
  equal(kinds(w, 1), 'chat');
  w.chat('A');
  w.e.next('A', 2);
  w.e.db.run("update chats set lazy = 1, parked = 1 where id = 'A'");
  deepEqual(need(w, 3, 'lazy').chats[0]!.id, 'A');
});

test('a PC that is away for more than five minutes', () => {
  const w = fresh('A');
  w.e.pcSeen('pc2', 0);
  w.e.db.run("update pcs set name = 'Laptop'");
  for (let now = 60; now <= 7 * M; now += 60) w.e.next('A', now);
  equal(kinds(w, 5 * M), '');
  deepEqual([need(w, 7 * M, 'pc').pc, need(w, 7 * M, 'pc').name], ['pc2', 'Laptop']);
});

test('a card that one chat has had for more than two hours', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.next('A', 0);
  for (let now = 60; now <= 2 * H + 60; now += 60) w.e.sign('A', 'c1', 1, 0, now);
  deepEqual([need(w, 2 * H + 60, 'slow').card, need(w, 2 * H + 60, 'slow').chat], ['c1', 'A']);
});

test('the folder of the owner is behind, somebody has changed files, and things that only the owner can do', () => {
  const w = fresh('A');
  w.e.next('A', 1);
  const folder = { state: 'behind' as const, by: 3, files: ['a.ts'] };
  deepEqual([need(w, 2, 'folder', { folder }).by, need(w, 2, 'folder', { folder }).files], [3, ['a.ts']]);
  equal(kinds(w, 2, { folder: { state: 'updated', by: 0 } }), '');
  w.e.strayEdits(['b.ts', 'c.ts'], 3);
  deepEqual(need(w, 4, 'edits').files, ['b.ts', 'c.ts']);
  w.plan('', [planned('c1', ['x.ts'])], 5, { owner: ['Get a key.', 'Buy a name.'] });
  w.e.next('A', 6);
  equal(kinds(w, 7, { folder }), 'edits folder list list');
});

test('ideas are named once, when nothing else is left to plan', () => {
  const w = fresh('A');
  w.e.next('A', 1);
  w.e.idea('Dark mode', 2);
  w.e.idea('Sounds', 20);
  equal(need(w, 21, 'ideas').count, 2);
});

test('the order is the one in which it matters, and every entry has a name of its own that stays', async () => {
  const w = await ready();
  w.e.strayEdits(['z.ts'], 6);
  w.e.mainBroken('red', 6);
  w.send('', [planned('b1', ['b.ts'])], 7);
  equal(kinds(w, 8, { folder: { state: 'behind', by: 1 } }), 'plan try edits folder');
  const ids = (now: number): string[] => look(w, now).needs.map(({ id }) => id);
  equal(new Set(ids(8)).size, 3);
  deepEqual(ids(9), ids(8));
});

test('a paused crew needs no chats', () => {
  const w = fresh('A');
  park(w, 'A');
  w.card('c1', ['a.ts']);
  equal(kinds(w, 1), 'wake');
  w.e.pause(true, 2);
  equal(kinds(w, 3), '');
});
