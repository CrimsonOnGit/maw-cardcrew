// No work gets lost: what a chat has done stays on record, and the next one goes on from it. The same goes for the words of the owner.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { UNKNOWN } from '../src/coordinator/engine.ts';
import { code, fresh, from, heard, joined, M, note, planned, type World } from './world.ts';

/** Chat A has fallen silent, so its card is free again. */
function silent(w: World, saved: string | null = 's1'): void {
  w.card('C1', ['a.js']);
  w.e.next('A', 0);
  w.pass(M, 21 * M, [], saved);
  equal(w.row('C1').state, 'ready');
}

test('what a chat gives back stays on record, even if it has lost the card meanwhile', () => {
  const w = fresh('A', 'B', 'C');
  silent(w);
  equal(code(w.e.giveBack('A', 'C1', 1, 'It needs another file.', 's2', 22 * M)), 'STALE');
  ok(w.isSaved('s2'));
  equal(from(w.e.next('B', 23 * M)), 's2', 'the next chat goes on from the newest work');
  equal(heard(w.e.next('A', 24 * M)), 'late C1 1', 'it still hears that it had lost the card before');
});

test('without any work there is nothing to keep, and the card stays as it is', () => {
  const w = fresh('A', 'B', 'C');
  silent(w);
  equal(code(w.e.giveBack('A', 'C1', 1, 'It is too hard.', null, 22 * M)), 'STALE');
  equal(w.row('C1').resume_sha, 's1');
});

test('the same work is on record once, however often it arrives', () => {
  const w = fresh('A', 'B', 'C');
  silent(w);
  for (const now of [22, 23]) w.e.giveBack('A', 'C1', 1, 'It needs another file.', 's2', now * M);
  equal(w.e.db.count("select count(*) from saved where sha = 's2'"), 1);
});

test('nothing is kept for a card that does not exist', () => {
  const w = fresh('A');
  equal(code(w.e.giveBack('A', 'C9', 1, 'It is too hard.', 's1', 1)), 'STALE');
  equal(w.e.db.count('select count(*) from saved'), 0);
});

test('work from an earlier try does not take the place of newer work', () => {
  const w = fresh('A', 'B', 'C');
  silent(w);
  w.e.next('B', 22 * M);
  ok(w.e.giveBack('B', 'C1', 2, 'It is too hard.', 'b1', 23 * M).ok);
  w.e.giveBack('A', 'C1', 1, 'It needs another file.', 's2', 24 * M);
  ok(w.isSaved('s2'));
  equal(w.row('C1').resume_sha, 'b1');
});

test('what has failed its check is on record already', () => {
  const w = fresh('A', 'B');
  w.card('C1', ['a.js']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'C1', 1, 's1', true, 2);
  ok(w.e.checkFailed('A', 'C1', 1, 's1', 'red', 3).ok);
  ok(w.e.takeBack('C1', null, 4).ok);
  equal(w.e.db.count("select count(*) from saved where sha = 's1'"), 1);
});

test('work that is given back too late does not take the place of what somebody else has begun', () => {
  const w = fresh('A', 'B', 'C');
  silent(w);
  w.e.next('B', 22 * M);
  w.e.giveBack('A', 'C1', 1, 'It needs another file.', 's2', 23 * M);
  ok(w.isSaved('s2'));
  deepEqual([w.job('C1')?.chat, w.row('C1').resume_sha], ['B', 's1']);
});

test('what was handed in stays on record, even if the chat gives the card back during the check', () => {
  const w = fresh('A', 'B');
  w.card('C1', ['a.js']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'C1', 1, 's1', true, 2);
  ok(w.e.giveBack('A', 'C1', 1, 'It is too hard.', null, 3).ok); // its folder is as it was at the start
  ok(w.isSaved('s1'));
  equal(from(w.e.next('B', 4)), 's1');
});

/** Chat X on the second PC has a card, and that PC is away. */
function away(...chats: string[]): World {
  const w = fresh(...chats);
  w.e.pcSeen('pc2', 0);
  w.chat('X', 'crew', 0, 'pc2');
  w.card('C1', ['a.js']);
  w.e.next('X', 0);
  w.pass(M, 22 * M, [], UNKNOWN);
  return w;
}

test('the next chat goes on from the late work of the second PC, even if a plan waits for the owner', () => {
  const w = away('A', 'B');
  w.send('', [planned('C2', ['a.js'], { replaces: 'C1' })], 22 * M);
  w.e.pcSeen('pc2', 23 * M);
  w.e.saveLate('X', 'C1', 1, 'x1', 23 * M);
  ok(w.e.approvePlan(24 * M).ok);
  equal(from(w.e.next('A', 25 * M)), 'x1');
});

test('a card that has stopped keeps late work too, for the one that takes over from it', () => {
  const w = away('A', 'B');
  w.e.db.run("update cards set state = 'stopped' where id = 'C1'");
  w.e.pcSeen('pc2', 23 * M);
  w.e.saveLate('X', 'C1', 1, 'x1', 23 * M);
  ok(w.plan('card:C1', [planned('C2', ['a.js'], { replaces: 'C1' })], 24 * M).ok);
  equal(from(w.e.next('A', 25 * M)), 'x1');
});

// ---- the words of the owner ----

test('what the owner changes in a goal while a planner works on it is planned with the new words', () => {
  const w = fresh();
  w.chat('P', 'planner');
  w.e.keepGoing(true, 0);
  const goal = w.e.request('A converter', false, 1);
  equal(w.e.next('P', 2).kind, 'plan');
  ok(w.e.changeRequest(goal, 'A converter that works without the internet', 3).ok);
  equal(code(w.e.sendPlan('P', joined([planned('C1', ['a.js'])]), 4)), 'STALE', 'it was written for the old words');
  const [request] = w.requests();
  deepEqual([request!.state, request!.text], ['open', 'A converter that works without the internet']);
  const job = w.e.next('P', 5);
  equal(job.kind === 'plan' && job.about, `request:${goal}`, 'the same planner gets it again');
  equal(note(w.e.sendPlan('P', joined([planned('C1', ['a.js'])]), 6)), 'counts');
  equal(w.requests()[0]!.state, 'planned');
});

test('a plan for the old words that waits for the owner goes back', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('C1', ['a.js']);
  const goal = w.e.request('A converter', false, 1);
  w.e.next('P', 2);
  ok(w.e.sendPlan('P', joined([planned('C2', ['a.js'], { replaces: 'C1' })]), 3).ok);
  ok(w.e.changeRequest(goal, 'A converter that works without the internet', 4).ok);
  equal(code(w.e.approvePlan(5)), 'NO_PLAN');
  equal(w.row('C1').held, 0, 'the cards that it held are free');
  equal(w.e.next('P', 6).kind, 'plan');
});

test('other plans and planners do not notice', () => {
  const w = fresh();
  w.chat('P', 'planner');
  const [first, second] = [w.e.request('One', false, 1), w.e.request('Two', false, 2)];
  w.e.next('P', 3);
  ok(w.e.changeRequest(second, 'Two and a half', 4).ok);
  ok(w.e.sendPlan('P', joined([planned('C1', ['a.js'])]), 5).ok);
  ok(w.e.changeRequest(second, 'Three', 6).ok);
  ok(w.e.approvePlan(7).ok);
  equal(w.requests().find(({ id }) => id === first)!.state, 'planned');
  equal(code(w.e.changeRequest(first, 'Too late', 8)), 'NOT_OPEN');
});
