// The end of a round, and how the next one begins: nobody goes too early, and everybody comes back.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { kinds, look, need } from './look.ts';
import { feature, fresh, H, M, planned, type World } from './world.ts';

const CREW = ['A', 'B', 'C'];
const answers = (w: World, now: number, chats = ['P', ...CREW]): string[] => chats.map((chat) => w.e.next(chat, now).kind);
/** A project with one feature that waits for the owner. */
async function almost(): Promise<World> {
  const w = fresh(...CREW);
  w.chat('P', 'planner');
  const goal = w.e.request('A converter', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')], later: [] });
  await w.build('a1', 2);
  equal(w.e.next('C', 3).kind, 'test');
  ok(w.e.tried('C', 'entry', 1, true, 'fine', 3).ok);
  return w;
}

test('while the owner has something to try nobody goes for three hours, and after the last "Works" everybody hears the end', async () => {
  const w = await almost();
  for (let now = 60; now < 3 * H; now += 60) {
    w.e.tick(now);
    deepEqual(answers(w, now), ['wait', 'wait', 'wait', 'wait'], `after ${now / M} minutes`);
    equal(kinds(w, now), 'try');
  }
  ok(w.e.feature('entry', true, '', 3 * H).ok);
  deepEqual(answers(w, 3 * H), ['done', 'done', 'done', 'done']);
  equal(kinds(w, 3 * H + 1), '');
});

test('a new request after the end names the planner within two minutes, and after the yes every chat that has something to do', async () => {
  const w = await almost();
  w.e.feature('entry', true, '', 10);
  deepEqual(answers(w, 11), ['done', 'done', 'done', 'done']);
  for (const quiet of [20, 5 * H]) {
    const goal = w.e.request(`The same for temperatures ${quiet}`, false, quiet);
    w.e.tick(quiet + 2 * M);
    deepEqual(
      need(w, quiet + 2 * M, 'wake').chats.map(({ id }) => id),
      ['P'],
    );
    equal(w.e.next('P', quiet + 3 * M).kind, 'plan');
    equal(kinds(w, quiet + 3 * M), '', 'it has heard');
    w.e.db.run("delete from jobs where chat = 'P'");
    w.plan(
      `request:${goal}`,
      CREW.map((chat) => planned(`${chat}${quiet}`, [`${chat}${quiet}.ts`])),
      quiet + 4 * M,
    );
    deepEqual(
      need(w, quiet + 6 * M, 'wake')
        .chats.map(({ id }) => id)
        .sort(),
      CREW,
    );
    for (const chat of CREW) {
      const job = w.e.next(chat, quiet + 7 * M);
      ok(job.kind === 'work');
    }
    equal(kinds(w, quiet + 7 * M), '');
    w.e.db.run('delete from jobs');
    w.e.db.run("update cards set state = 'done'");
    deepEqual(answers(w, quiet + 8 * M), ['done', 'done', 'done', 'done']);
  }
});

test('a prototype with two features is tried after the second "Works", also while a card of another goal is still being built', async () => {
  const w = fresh(...CREW);
  const goal = w.e.request('A converter', true, 1),
    other = w.e.request('A game', false, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry' }), planned('a2', ['b.ts'], { feature: 'list' })], 2, {
    features: [feature('entry', 'a1'), feature('list', 'a2')],
    later: ['Weights'],
  });
  w.plan(`request:${other}`, [planned('q1', ['q.ts'])], 2);
  await w.build('a1', 3);
  await w.build('a2', 4);
  w.e.db.run("update features set state = 'try'");
  equal(w.e.next('A', 5).kind, 'work');
  deepEqual(need(w, 6, 'prototype').features.sort(), ['entry', 'list']);
  w.e.feature('entry', true, '', 7);
  ok(kinds(w, 8).includes('prototype') && !kinds(w, 8).includes('stage'), 'one of two is not enough');
  w.e.feature('list', true, '', 9);
  equal(w.row('q1').state, 'working');
  equal(need(w, 10, 'stage').goal, goal);
});

test('in a stage with four cards left and five chats the next one is offered', async () => {
  const w = fresh(...CREW, 'D', 'E');
  const goal = w.e.request('A converter', false, 1),
    cards = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
  w.plan(
    `request:${goal}`,
    cards.map((id) => planned(id, [`${id}.ts`])),
    2,
    { later: ['Weights', 'Colours'] },
  );
  ok(!kinds(w, 3).includes('stage'), 'six are enough work for five');
  await w.build('b1', 4);
  await w.build('b2', 5);
  deepEqual(need(w, 6, 'stage').open, ['b3', 'b4', 'b5', 'b6']);
});

test('what is repaired after a report without a feature lies under what is ready to try', async () => {
  const w = await almost();
  w.e.feature('entry', true, '', 10);
  ok(w.e.report('What happens: It is slow.\nWhere in the code it may be: a.ts', ['blue.png'], '', 11).ok);
  equal(w.e.next('P', 12).kind, 'plan');
  w.e.db.run("delete from jobs where chat = 'P'");
  w.plan(`request:${w.requests('report')[0]!.id}`, [planned('r1', ['a.ts'], { feature: 'entry' })], 13, { features: [feature('entry', 'r1')] });
  await w.build('r1', 14);
  equal(w.e.next('C', 15).kind, 'test');
  w.e.tried('C', 'entry', 2, true, 'It is fast now.', 15);
  const shown = look(w, 16);
  equal(shown.features[0]!.state, 'try');
  ok(shown.needs.some((one) => (one.kind === 'try' && one.feature === 'entry') || (one.kind === 'prototype' && one.features.includes('entry'))));
});
