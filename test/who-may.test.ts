// Nobody passes its own work, under whatever name, and a chat that was removed has nothing to say any more.
import { equal, notEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Given } from '../src/coordinator/desk.ts';
import { UNKNOWN } from '../src/coordinator/engine.ts';
import { DeskWorld } from './desk.ts';
import { cardIn, feature, fresh, M, planned, type World } from './world.ts';

/** A chat joins. mark: what its app says about the session. */
function enters(w: World, role: 'crew' | 'planner', mark: string, now: number, pc = ''): string {
  const chat = w.e.join(w.e.newCode(role, 'claude', now), pc, mark, now);
  ok(chat.ok);
  return chat.id;
}
/** Somebody takes the card and hands it in. */
function builds(w: World, chat: string, card: string, sha: string, now: number): void {
  equal(cardIn(w.e.next(chat, now)), card);
  ok(w.handIn(chat, card, w.row(card).try, sha, now).ok);
}

test('a chat that also joins as the planner does not review its own work', () => {
  const w = fresh(),
    chat = enters(w, 'crew', 'session-7', 1);
  w.card('C1', ['a.js']);
  builds(w, chat, 'C1', 's1', 2);
  const planner = enters(w, 'planner', 'session-7', 3); // the app says that it is the same chat
  notEqual(w.e.next(planner, 4).kind, 'review');
  equal(w.e.next(enters(w, 'planner', 'session-8', 5), 6).kind, 'review', 'another one may');
});

test('nor does a chat that was removed and joins again', () => {
  const w = fresh('B'),
    chat = enters(w, 'crew', 'session-7', 1);
  w.card('C1', ['a.js']);
  builds(w, chat, 'C1', 's1', 2);
  ok(w.e.removeChat(chat, null, 3).ok);
  notEqual(w.e.next(enters(w, 'crew', 'session-7', 4), 5).kind, 'review');
});

test('nor does a chat whose PC was removed and paired again', () => {
  const w = fresh('B');
  w.e.pcSeen('pc2', 0);
  const chat = enters(w, 'crew', 'session-7', 1, 'pc2');
  w.card('C1', ['a.js']);
  builds(w, chat, 'C1', 's1', 2);
  ok(w.e.removePc('pc2', 3).ok);
  w.e.pcSeen('pc3', 4); // a PC that comes back gets a new name
  notEqual(w.e.next(enters(w, 'crew', 'session-7', 5, 'pc3'), 6).kind, 'review');
});

test('chats whose app says nothing about its session are different chats', () => {
  const w = fresh();
  w.card('C1', ['a.js']);
  builds(w, enters(w, 'crew', '', 1), 'C1', 's1', 2);
  equal(w.e.next(enters(w, 'crew', '', 3), 4).kind, 'review');
});

test('a chat does not try a feature that it finished under another name', async () => {
  const w = fresh('B'),
    chat = enters(w, 'crew', 'session-7', 1);
  w.plan('', [planned('C1', ['a.js'])], 2, { features: [feature('f', 'C1')] });
  builds(w, chat, 'C1', w.repo.commit(), 3);
  const other = enters(w, 'planner', 'session-7', 4);
  w.review('B', true, 5);
  await w.land(6);
  notEqual(w.e.next(other, 7).kind, 'test');
  equal(w.e.next('B', 8).kind, 'test');
});

test('a chat that built a part of a feature under another name leaves the try to one that built nothing', async () => {
  const w = fresh('B'),
    chat = enters(w, 'crew', 'session-7', 1);
  w.plan('', [planned('C1', ['a.js'], { feature: 'f' }), planned('C2', ['b.js'], { feature: 'f', after: ['C1'] })], 2, { features: [feature('f', 'C2')] });
  await w.build('C1', 3, chat);
  await w.build('C2', 4, 'B', chat);
  const other = enters(w, 'planner', 'session-7', 5);
  w.chat('D', 'crew', 5);
  notEqual(w.e.next(other, 6).kind, 'test');
  equal(w.e.next('D', 7).kind, 'test');
});

test('the approval of a chat that the owner removes at that moment does not count', async () => {
  const d = new DeskWorld('A', 'B'),
    [a, b] = [d.chat('A'), d.chat('B')];
  d.w.card('C1', ['a.js']);
  await a.say('next');
  await a.submit('s1');
  await b.say('next');
  equal(d.has('B'), 'review C1');
  const before = async (): Promise<Given> => {
    d.w.e.removeChat('B', null, d.now); // while its command is on the way
    return { job: b.job, text: 'It is fine.' };
  };
  await b.say('approve', { side: { before } });
  equal(d.w.row('C1').state, 'review', 'it still needs a review');
});

test('a chat that was removed does not get its card back', () => {
  const w = fresh('A', 'B');
  w.card('C1', ['a.js']);
  w.e.next('A', 0);
  w.pass(M, 21 * M, [], 's1');
  w.e.removeChat('A', null, 22 * M);
  w.e.startCheck('A', 'C1', 1, 's2', true, 22 * M); // it was on the way
  equal(w.row('C1').state, 'ready');
  ok(w.isSaved('s2'), 'its work is kept all the same');
});

test('a chat whose late work arrives from the second PC loses the review of that card', () => {
  const w = fresh('A');
  w.e.pcSeen('pc2', 0);
  w.chat('X', 'crew', 0, 'pc2');
  w.card('C1', ['a.js']);
  w.e.next('X', 0);
  w.pass(M, 22 * M, [], UNKNOWN);
  w.e.pcSeen('pc2', 23 * M);
  w.e.saveLate('X', 'C1', 1, null, 23 * M); // nothing has changed there yet
  w.e.next('A', 24 * M);
  w.handIn('A', 'C1', 2, 's2', 25 * M);
  equal(w.e.next('X', 26 * M).kind, 'review');
  w.e.saveLate('X', 'C1', 1, 'x1', 27 * M); // but it had gone on in its old folder
  w.e.judge('X', 'C1', 2, 's2', 'approve', '', 28 * M);
  equal(w.row('C1').state, 'review', 'whoever has worked on a card never approves it');
});
