// Plans: what they may touch, and what changes when the owner says yes.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { commandsNow } from '../src/coordinator/rules/plan-job.ts';
import { M, cardIn, code, feature, fresh, from, joined, note, planned, problems } from './world.ts';

test('cards that waited for a replaced card wait for those that take over from it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  ok(w.plan('', [planned('c1a', ['a.ts'], { replaces: 'c1' }), planned('c1b', ['d.ts'], { replaces: 'c1' })], 3).ok);
  equal(w.after('c2'), 'c1a c1b');
});

test('that also works twice in a row, and a number that was replaced cannot be used any more', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  w.plan('', [planned('n1', ['a.ts'], { replaces: 'c1' })], 1);
  w.plan('', [planned('n2', ['a.ts'], { replaces: 'n1' })], 3);
  equal(w.after('c2'), 'n2');
  match(problems(w.send('', [planned('n3', ['z.ts'], { after: ['c1'] })], 5)), /c1, which does not exist/);
});

test('a plan cannot take over a card that a chat is working on', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  match(problems(w.send('', [planned('n1', ['a.ts'], { replaces: 'c1' })], 2)), /working on it/);
});

test('a card that a plan takes over is held until the owner answers', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  ok(w.send('', [planned('n1', ['a.ts', 'b.ts'], { replaces: 'c1' })], 1).ok);
  const waits = w.e.next('A', 2);
  equal(waits.kind === 'wait' && waits.why, 'plan');
  ok(w.e.approvePlan(3600).ok);
  equal(cardIn(w.e.next('A', 3601)), 'n1');
  equal(w.row('c1').state, 'replaced');
});

test('sending a plan back frees the held cards', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.send('', [planned('n1', ['b.ts'], { replaces: 'c1' })], 1);
  ok(w.e.answerPlan('No, use the old file.', 2).ok);
  equal(cardIn(w.e.next('A', 3)), 'c1');
  equal(w.send('', [planned('n1', ['b.ts'], { replaces: 'c1' })], 4).ok, false);
});

test('the planner reads why its plan was sent back', () => {
  const w = fresh();
  w.chat('P', 'planner');
  const goal = w.e.request('A converter', false, 1);
  equal(w.e.next('P', 2).kind, 'plan');
  w.e.sendPlan('P', joined([planned('n1', ['a.ts'])]), 3);
  w.e.answerPlan('Use one file.', 4);
  equal(w.e.next('P', 5).kind, 'plan');
  equal(w.e.planJob('P')!.answer, 'Use one file.');
  equal(w.e.planJob('P')!.about, `request:${goal}`);
});

test('a plan that would make cards wait in a circle is refused', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  match(problems(w.send('', [planned('n1', ['a.ts'], { after: ['c2'], replaces: 'c1' })], 1)), /circle/);
});

test('work that arrives for a held card is refused and kept, and the card that takes over goes on from it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M);
  w.send('', [planned('n1', ['a.ts'], { replaces: 'c1' })], 23 * M);
  equal(code(w.handIn('A', 'c1', 1, 's1', 24 * M)), 'STALE');
  w.e.approvePlan(25 * M);
  ok(w.isSaved('s1'));
  equal(w.row('c1').state, 'replaced');
  equal(w.row('n1').resume_sha, 's1');
});

test('a repair cannot wait for ordinary work, and what takes over from a repair is one too', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.mainBroken('red', 1);
  w.card('fix', ['z.ts'], { repair: 1, ord: -1 });
  match(problems(w.send('', [planned('n1', ['z.ts'], { after: ['c1'], replaces: 'fix' })], 3)), /cannot wait for c1/);
  ok(w.plan('', [planned('n1', ['z.ts'], { replaces: 'fix' })], 4).ok);
  equal(cardIn(w.e.next('A', 6)), 'n1');
});

test('a plan cannot wait for your own changes, because they may leave the line again', () => {
  const w = fresh('A', 'B', 'C');
  w.e.land(['o'], ['q.ts'], false, 1);
  equal(w.send('', [planned('n1', ['z.ts'], { after: ['own-1'] })], 2).ok, false);
});

test('the finish card of a feature is held while a plan adds to it, and then waits for the new card', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('fin', ['f.ts'], { after: ['c1'] });
  await w.build('c1', 1);
  ok(w.send('', [planned('n1', ['n.ts'])], 7, { more: [{ id: 'fin', after: ['n1'] }] }).ok);
  equal(w.e.next('A', 8).kind, 'wait');
  w.e.approvePlan(9);
  equal(cardIn(w.e.next('A', 10)), 'n1');
  equal(w.e.next('B', 11).kind, 'wait');
});

test('a card that nobody needs any more can be dropped, and nobody waits for it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  ok(w.plan('', [], 1, { drop: ['c1'] }).ok);
  equal(cardIn(w.e.next('A', 3)), 'c2');
  match(problems(w.send('', [], 4)), /no cards/);
});

test('the owner can drop a card that nobody works on, unless a feature or the check needs it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  w.e.next('A', 1);
  equal(code(w.e.drop('c1', 2)), 'NOT_OPEN');
  w.e.giveBack('A', 'c1', 1, '', null, 3);
  ok(w.e.drop('c1', 4).ok);
  equal(cardIn(w.e.next('B', 5)), 'c2');
  w.plan('', [planned('n1', ['n.ts'])], 6, { features: [feature('lengths', 'n1')] });
  equal(code(w.e.drop('n1', 8)), 'NEEDED');
});

test('the card that takes over goes on from the saved work, and its first author can never review it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', 'work-of-A', 2);
  w.plan('', [planned('n1', ['a.ts', 'b.ts'], { replaces: 'c1' })], 3);
  equal(from(w.e.next('A', 5)), 'work-of-A');
  w.e.giveBack('A', 'n1', 1, '', null, 6);
  equal(from(w.e.next('B', 7)), 'work-of-A');
  w.handIn('B', 'n1', 2, 's', 8);
  equal(w.e.next('A', 9).kind, 'wait', 'also not after it gave the new card back without changes');
  equal(w.e.next('C', 10).kind, 'review');
});

test('a file that a waiting plan counts on is not given away', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.send('', [planned('n1', ['n.ts'], { rely_on: ['b.ts'] })], 2);
  equal(code(w.e.need('A', 'c1', 1, 'b.ts', 3)), 'BUSY');
});

test('a plan stays valid if main breaks while the owner reads it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  ok(w.send('repair', [planned('n1', ['n.ts'], { after: ['c1'] })], 1).ok);
  w.e.mainBroken('red', 2);
  ok(w.e.approvePlan(3).ok);
  equal(w.row('n1').repair, 0, 'it was written for something else, so its cards are ordinary ones');
  equal(w.e.asks(4).planJob, 'repair');
});

test('a planner may give a job back, and a plan from a planner that lost its job is refused', () => {
  const w = fresh();
  w.chat('P', 'planner');
  const goal = w.e.request('A converter', true, 0);
  w.e.next('P', 1);
  ok(w.e.giveBack('P', `request:${goal}`, 0, 'Which units?', null, 2).ok);
  equal(w.e.next('P', 3).kind, 'wait');
  equal(w.e.asks(4).planner, true);
  deepEqual(w.e.asks(4).reasons, ['Which units?']);
  w.chat('Q', 'planner', 5);
  equal(w.e.next('Q', 6).kind, 'plan');
  equal(code(w.e.sendPlan('P', joined([planned('x', ['x'])]), 7)), 'STALE');
});

test('once the owner has changed the request, the same planner may be asked again', () => {
  const w = fresh();
  w.chat('P', 'planner');
  const goal = w.e.request('A converter', true, 0);
  w.e.next('P', 1);
  w.e.giveBack('P', `request:${goal}`, 0, 'Which units?', null, 2);
  ok(w.e.changeRequest(goal, 'A converter for metres and feet', 3).ok);
  equal(w.e.next('P', 4).kind, 'plan');
});

test('with one worker, what it gives back goes to the planner at once', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', null, 2);
  equal(w.e.asks(3).planJob, 'card:c1');
  const job = w.e.next('P', 4);
  equal(job.kind === 'plan' && job.about, 'card:c1');
});

test('new commands of a plan count only after a yes of their own', () => {
  const w = fresh('A');
  w.e.useCommands({ setup: '', check: 'node --test', start: '' }, 0);
  ok(w.plan('', [planned('n1', ['n.ts'])], 1, { proposes: { check: 'node --test && node lint.js' } }).ok);
  const plan = w.e.asks(3).commands!;
  equal(w.e.db.text('check'), 'node --test');
  ok(w.e.acceptCommands(plan, true, 4).ok);
  equal(w.e.db.text('check'), 'node --test', 'it counts from the first card that passes it');
  equal(w.e.db.text('new_check'), 'node --test && node lint.js');
  equal(commandsNow(w.e.db).check, 'node --test && node lint.js', 'the next planner builds on it');
  equal(w.e.asks(5).commands, null);
  equal(code(w.e.acceptCommands(plan, true, 6)), 'NOT_OPEN');
});

test('a project without a check: the first card creates it, and a later plan has to know', async () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.e.request('A converter', false, 0);
  w.e.next('P', 1);
  equal(w.e.planJob('P')!.must.newCheck, true);
  w.e.sendPlan('P', joined([planned('n1', ['test.js']), planned('n2', ['a.js'], { after: ['n1'] })], { proposes: { check: 'node --test' } }), 2);
  w.e.approvePlan(3);
  equal(w.e.db.text('base'), 'n1');
  equal(code(w.e.drop('n1', 4)), 'NEEDED');
  w.e.report('It is too slow.', [], '', 5);
  w.e.next('P', 6);
  equal(w.e.planJob('P')!.must.base, 'n1');
  await w.build('n1', 7);
  equal(w.e.db.text('base'), '');
});

test('a card that a waiting plan counts on cannot be dropped, so the plan stays valid', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.send('', [planned('n1', ['n.ts'], { after: ['c1'] })], 1);
  equal(code(w.e.drop('c1', 2)), 'NEEDED');
  ok(w.e.approvePlan(3).ok);
});

test('what only the owner can do goes onto a list of its own', () => {
  const w = fresh('A');
  w.plan('', [planned('n1', ['n.ts'])], 1, { owner: ['Get a key for the weather service.'] });
  const [item] = w.e.asks(3).list;
  equal(item!.text, 'Get a key for the weather service.');
  ok(w.e.ownerDone(item!.id, 4).ok);
  equal(w.e.asks(5).list.length, 0);
});

test('two plans cannot wait at once', () => {
  const w = fresh('A');
  w.send('', [planned('n1', ['n.ts'])], 1);
  equal(code(w.send('', [planned('n2', ['m.ts'])], 2)), 'BUSY');
  equal(note(w.e.approvePlan(3)), '');
  equal(code(w.e.approvePlan(4)), 'NO_PLAN');
});
