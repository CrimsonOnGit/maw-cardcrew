// The number of a card is also the name of its folder and of its commits, on every PC.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { card, join, none, TRY } from './plans.ts';
import { code, fresh } from './world.ts';

/** A small plan whose only card has this number. */
const plan = (id: string) => ({
  features: [{ id: 'f', title: 'f', finish: id, try: TRY }],
  cards: [card(id, ['b.js'], { proof: { run: 'node b.js', expect: 'ok' } })],
  check: 'npm test',
});

test('two cards never have numbers that differ only in upper and lower case', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('C05', ['a.js']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'C05', 1, 'Nobody needs it.', 's1', 2); // its folder C05-1 stays
  ok(w.e.drop('C05', 3).ok);
  w.e.request('One more', false, 4);
  w.e.next('P', 5);
  const { old, must, state } = w.e.planJob('P')!,
    send = (id: string) => w.e.sendPlan('P', join(old, plan(id), state, must), 6);
  const refused = send('c05'); // on Windows its folder c05-1 would be the same as C05-1
  equal(code(refused), 'PROBLEMS');
  match(refused.ok ? '' : refused.problems!.join(), /^c05: this number is taken\. Use a new one\.$/);
  ok(send('C06').ok);
});

test('nor two new ones in the same plan', () => {
  const { features, cards, check } = plan('C1');
  match(join(none, { features, cards: [...cards, card('c1', ['c.js'])], check }).problems.join('\n'), /c1: this id is used twice/);
});

test('no card has a number that Windows cannot use as a name', () => {
  for (const id of ['C1', 'con-1', 'COM', 'auxiliary']) deepEqual(join(none, plan(id)).problems, [], id);
  for (const id of ['con', 'aux', 'nul', 'COM1'])
    deepEqual(join(none, plan(id)).problems, [`"${id}" cannot be the id of a card, because Windows cannot use it as a name. Use one such as C01.`]);
});

test("no card has a number of the owner's own changes, so that they can always land", () => {
  for (const id of ['own-1', 'OWN-27'])
    deepEqual(join(none, plan(id)).problems, [`"${id}" cannot be the id of a card, because the changes of your user are called that. Use one such as C01.`]);
  deepEqual(join(none, plan('owner')).problems, []);
});
