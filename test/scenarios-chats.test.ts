// Joining, waiting, stopping and coming back, on one PC and on two.
import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { UNKNOWN } from '../src/coordinator/engine.ts';
import { H, M, cardIn, code, fresh, from, heard, note, type World } from './world.ts';

/** Chats on the second PC, and chats on this one. */
function two(there: string[], here: string[]): World {
  const w = fresh(...here);
  for (const chat of there) w.chat(chat, 'crew', 0, 'pc2');
  w.e.pcSeen('pc2', 0);
  return w;
}
/** Nobody can look into the folders of the second PC, because it is away. */
function away(w: World, start: number, end: number): void {
  w.pass(start, end, [], UNKNOWN);
}
const wake = (w: World, now: number): string => w.e.asks(now).wake.sort().join();
const park = (w: World, ...chats: string[]): void => chats.forEach((chat) => w.e.db.run('update chats set parked = 1 where id = ?', chat));

// ---- joining ----

test('a line for joining works for several chats, and each gets a name and a key of its own', () => {
  const w = fresh();
  const line = w.e.newCode('crew', 'freebuff', 1);
  equal(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(line), true, line);
  const chats = Array.from({ length: 60 }, (_, n) => w.e.join(line.toLowerCase().replace('-', ' '), '', '', 2 + n));
  ok(chats.every((chat) => chat.ok));
  for (const what of ['id', 'name', 'key'] as const) equal(new Set(chats.map((chat) => chat.ok && chat[what])).size, 60, what);
  const [first] = chats;
  ok(first!.ok && first.app === 'freebuff' && first.role === 'crew');
  equal(w.e.db.has('select 1 from chats where key_hash = ?', first!.ok ? first.key : ''), false, 'only the hash of a key is kept');
  equal(w.e.db.has('select 1 from codes where code_hash = ?', line), false, 'and only the hash of the line');
});

test('a line is good for 12 hours, and an unknown one never works', () => {
  const w = fresh();
  const line = w.e.newCode('planner', 'claude', 1);
  for (let now = 60; now <= 12 * H; now += 60) w.e.tick(now);
  ok(w.e.join(line, '', '', 12 * H).ok);
  for (let now = 12 * H; now <= 12 * H + 120; now += 60) w.e.tick(now);
  const late = w.e.join(line, '', '', 12 * H + 120);
  equal(late.ok || late.code, 'OLD');
  const wrong = w.e.join('AAAA-AAAA', '', '', 2);
  equal(wrong.ok || wrong.code, 'NOT_OPEN');
});

test('a chat that joins a second time gets its name back, and its old key ends', () => {
  const w = fresh();
  const line = w.e.newCode('crew', 'claude', 1);
  const first = w.e.join(line, '', 'session-7', 2),
    again = w.e.join(line, '', 'session-7', 3),
    other = w.e.join(line, 'pc2', 'session-7', 4);
  ok(first.ok && again.ok && other.ok);
  equal(again.id, first.id);
  equal(again.note, 'again');
  notEqual(again.key, first.key);
  notEqual(other.id, first.id, 'on another PC the same mark means nothing');
});

// ---- waiting and stopping ----

test('chats that join before the first goal is written wait for it', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  for (const chat of ['A', 'P']) {
    const answer = w.e.next(chat, 1);
    equal(answer.kind === 'wait' && answer.why, 'start');
  }
  w.e.request('A converter', true, 2);
  equal(w.e.next('P', 3).kind, 'plan');
});

test('idle chats may stop after three hours, but the last one that could review an open card stays', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  const stopped: string[] = [];
  for (let now = 60; now <= 4 * H; now += 60) {
    w.e.sign('A', 'c1', 1, 0, now);
    for (const chat of ['B', 'C']) if (!stopped.includes(chat) && w.e.next(chat, now).kind === 'park') stopped.push(chat);
    if (now < 3 * H) equal(stopped.length, 0);
  }
  equal(stopped.length, 1);
});

test('since when a chat waits counts, not how often it asks', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  for (let n = 0; n < 500; n++) equal(w.e.next('B', 2 + n / 10).kind, 'wait');
  let end = 0;
  for (let now = 60; now <= 4 * H && !end; now += 60) {
    w.e.sign('A', 'c1', 1, 0, now);
    if (now % (25 * M) === 0 && w.e.next('C', now).kind === 'park') end = now;
    if (now % (10 * M) === 0) w.e.next('B', now); // somebody else could review
  }
  ok(end >= 3 * H && end <= 3 * H + 50 * M, String(end));
});

test('the time the PC slept does not count as waiting', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  for (const chat of ['A', 'B', 'C']) w.e.next(chat, 2);
  equal(w.e.next('B', 8 * H).kind, 'wait');
});

test('a night of sleep does not make a card look two hours old, but two hours of work do', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.tick(60);
  w.e.tick(60 + 8 * H);
  deepEqual(w.e.asks(61 + 8 * H).slow, []);
  for (let now = 9 * H; now <= 12 * H; now += 60) w.e.sign('A', 'c1', 1, 0, now);
  deepEqual(w.e.asks(12 * H).slow, ['c1']);
});

test('a review that nobody asks for wakes a chat that may do it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.next('B', 2);
  w.e.next('C', 50);
  w.handIn('A', 'c1', 1, 's', 60);
  equal(wake(w, 70), '');
  for (let now = 120; now <= 420; now += 60) w.e.tick(now);
  equal(wake(w, 430), 'C', 'the one that was seen last');
});

test('without a planner the board asks for one, and without a chat for a chat', () => {
  const w = fresh('A', 'B');
  w.e.request('A converter', true, 1);
  equal(w.e.asks(2).planner, true);
  equal(wake(w, 2), '');
  const empty = fresh();
  empty.card('c1', ['a.ts']);
  equal(empty.e.asks(1).chats, true);
});

test('after a finished round a new request brings back every chat that has something to do, not just one', () => {
  const w = fresh('A', 'B', 'C');
  park(w, 'A', 'B', 'C');
  for (const n of [0, 1, 2, 3]) w.card(`c${n}`, [`f${n}`]);
  equal(wake(w, 1), 'A,B,C');
  for (const chat of ['A', 'B', 'C']) w.e.next(chat, 2);
  equal(wake(w, 3), '');
  equal(w.e.asks(3).chats, false);
});

test('but only as many as can work side by side', () => {
  const w = fresh('A', 'B', 'C');
  park(w, 'A', 'B', 'C');
  for (const n of [0, 1, 2, 3]) w.card(`c${n}`, ['same.ts']);
  equal(w.e.asks(1).wake.length, 1);
  w.e.next('A', 2);
  equal(w.e.asks(3).wake.length, 0);
});

test('a card waits while one chat is busy and others were told to stop: one of those is woken', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  park(w, 'B', 'C');
  w.e.next('A', 1);
  const names = w.e.asks(2).wake;
  equal(names.length, 1);
  notEqual(names[0], 'A');
});

test('nobody is woken for a card that still waits for another one', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  park(w, 'B');
  w.e.next('A', 1);
  deepEqual(w.e.asks(2).wake, []);
});

test('hand-ins that nobody can review do not stop the only chat from building until there are three', () => {
  const w = fresh('A');
  for (const n of [0, 1, 2, 3]) w.card(`c${n}`, [`f${n}`]);
  for (const n of [0, 1, 2]) {
    equal(cardIn(w.e.next('A', n * 10 + 1)), `c${n}`);
    w.handIn('A', `c${n}`, 1, `s${n}`, n * 10 + 2);
  }
  equal(w.e.next('A', 40).kind, 'wait');
  equal(w.e.asks(41).reviewer.length, 3);
});

// ---- the second PC ----

test('the second PC was away for 8 minutes: its chat still has its card', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.next('X', 1);
  away(w, 60, 8 * M);
  w.e.pcSeen('pc2', 8 * M);
  const job = w.e.next('X', 8 * M);
  equal(job.kind === 'work' && `${job.card} ${job.try}`, 'c1 1');
});

test('it stays away: its card goes to somebody else, and its work is kept when it comes back', () => {
  const w = two(['X'], ['A', 'B']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 1);
  away(w, 60, 22 * M);
  equal(w.row('c1').state, 'ready');
  w.e.next('A', 22 * M);
  w.e.pcSeen('pc2', 24 * M);
  ok(w.e.saveLate('X', 'c1', 1, 'x1', 24 * M).ok);
  ok(w.isSaved('x1'));
  equal(w.job('c1')?.chat, 'A', 'the card stays where it is');
  w.handIn('A', 'c1', 2, 's2', 25 * M);
  const answer = w.e.next('X', 26 * M);
  equal(heard(answer), 'late c1 1');
  equal(answer.kind, 'wait', 'it worked on the card, so it never reviews it');
  equal(w.e.next('B', 26 * M).kind, 'review');
});

test('nobody had taken the card meanwhile: the next chat goes on from the work of the second PC', () => {
  const w = two(['X'], ['A', 'B']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 1);
  away(w, 60, 22 * M);
  w.e.pcSeen('pc2', 23 * M);
  w.e.saveLate('X', 'c1', 1, 'x1', 23 * M);
  equal(from(w.e.next('A', 24 * M)), 'x1');
});

test('if it had changed nothing there, it may review the card', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 1);
  away(w, 60, 22 * M);
  w.e.pcSeen('pc2', 23 * M);
  equal(note(w.e.saveLate('X', 'c1', 1, null, 23 * M)), 'nothing');
  w.e.next('A', 24 * M);
  w.handIn('A', 'c1', 2, 's2', 25 * M);
  equal(w.e.next('X', 26 * M).kind, 'review');
});

test('a chat on a PC that is away is not named, another one is; when the PC is back it counts again', () => {
  const w = two(['X', 'Y'], ['A']);
  park(w, 'X', 'Y', 'A');
  w.e.db.run("update chats set seen = case id when 'A' then 1 else 50 end");
  w.e.pcSeen('pc2', 100);
  w.card('c1', ['a.ts']);
  equal(wake(w, 150), 'X');
  for (let now = 160; now <= 100 + 5 * M; now += 60) w.e.tick(now);
  equal(wake(w, 100 + 5 * M), 'A');
  equal(w.e.pcsAway(100 + 5 * M).join(), 'pc2');
  w.e.pcSeen('pc2', 100 + 6 * M);
  equal(wake(w, 100 + 6 * M + 5), 'X');
});

test('the board says when a PC has not reported for more than five minutes', () => {
  const w = two(['X'], ['A']);
  for (let now = 60; now <= 7 * M; now += 60) w.e.tick(now);
  equal(w.e.asks(5 * M).pcs.join(), '');
  equal(w.e.asks(7 * M).pcs.join(), 'pc2');
});

test('a card kept for the chat that already worked on it is not kept for one whose PC is off', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 1);
  w.handIn('X', 'c1', 1, 's1', 2);
  w.review('A', false, 3);
  w.e.pcSeen('pc2', 5);
  equal(w.e.next('A', 6).kind, 'wait');
  for (let now = 60; now <= 4 * M; now += 60) w.e.tick(now);
  equal(w.e.next('A', 4 * M).kind, 'work');
});

test('a report from the second PC only ever moves the last sign of work forward', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 2);
  for (let now = 60; now <= 600; now += 60) w.e.pcSeen('pc2', now);
  const last = (): number => w.job('c1')!.last_sign;
  equal(last(), 2);
  w.e.sign('X', 'c1', 1, 5, 620);
  equal(last(), 615);
  w.e.sign('X', 'c1', 1, 9000, 640);
  equal(last(), 615);
});

test('after its PC was away a chat begins to wait anew and is not told to stop with its first question', () => {
  const w = two(['X'], ['A', 'B']);
  w.card('c1', ['a.ts']);
  w.e.next('A', 2);
  w.e.next('X', 3);
  for (let now = 60; now <= 4 * H; now += 60) {
    w.e.sign('A', 'c1', 1, 0, now);
    if (now % (20 * M) === 0 && w.e.next('B', now).kind === 'park') w.e.next('B', now);
  }
  w.e.pcSeen('pc2', 4 * H + 1);
  equal(w.e.next('X', 4 * H + 2).kind, 'wait');
});

test('a chat whose PC was asleep keeps its card for the full time after its return, and loses it only if it stays silent', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 2);
  for (let now = 60; now <= 15 * M; now += 60) w.e.tick(now);
  const overdue = new Map<number, number>();
  for (let now = 16 * M; now <= 37 * M; now += 60) {
    w.e.pcSeen('pc2', now);
    overdue.set(now, w.e.overdue(now).length);
  }
  equal(overdue.get(25 * M), 0);
  equal(overdue.get(37 * M), 1);
});

test('a PC that keeps dropping out for a moment does not let a dead chat keep its card', () => {
  const w = two(['X'], ['A']);
  w.card('c1', ['a.ts']);
  w.e.next('X', 2);
  let gone = 0;
  for (let now = 60; now <= 2 * H && !gone; now += 60) {
    if (now % (15 * M) >= 2 * M) w.e.pcSeen('pc2', now);
    if (w.e.overdue(now).length) gone = now;
  }
  ok(gone > 0 && gone < 30 * M, String(gone));
});

test('a PC is removed while its chats have jobs: every job goes back, and nothing of that PC counts any more', () => {
  const w = two(['X', 'Y'], ['A', 'B']);
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.next('X', 1);
  w.e.next('A', 1);
  w.handIn('A', 'c2', 1, 's', 2);
  equal(w.e.next('Y', 3).kind, 'review');
  ok(w.e.removePc('pc2', 4).ok);
  equal(w.e.db.count('select count(*) from jobs'), 0);
  equal(w.row('c1').state, 'ready');
  equal(w.e.next('X', 5).kind, 'removed');
  equal(code(w.e.pcSeen('pc2', 6)), 'NOT_OPEN');
  equal(w.e.join(w.e.newCode('crew', 'claude', 6), 'pc2', '', 6).ok, false);
  equal(code(w.handIn('X', 'c1', 1, 'x', 6)), 'STALE');
  equal(w.e.next('B', 7).kind, 'review');
  equal(cardIn(w.e.next('A', 8)), 'c1');
});

test('a chat that is removed loses its key and its job at once, with the work saved', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  ok(w.e.removeChat('A', 'half', 2).ok);
  equal(w.e.next('A', 3).kind, 'removed');
  equal(from(w.e.next('B', 3)), 'half');
});

test('a chat that the owner believes gone comes back as soon as it asks', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.chatGone('A', 1);
  equal(w.e.asks(2).chats, true);
  equal(w.e.next('A', 3).kind, 'work');
});

test('files that somebody changed in the owner’s folder wait for the answer whose they are', () => {
  const w = fresh('A');
  w.e.strayEdits(['a.ts', 'b.ts'], 1);
  w.e.strayEdits(['a.ts'], 2);
  deepEqual(w.e.asks(3).edits, ['a.ts', 'b.ts']);
  ok(w.e.whoseEdit(['a.ts'], true, 4).ok);
  deepEqual(w.e.asks(5).edits, ['b.ts']);
  equal(code(w.e.whoseEdit(['c.ts'], true, 6)), 'NOT_OPEN');
});

// ---- the planner builds too ----

test('a planner builds if there is more to do than the others can take, and plans first', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  equal(w.e.next('P', 1).kind, 'wait', 'A and B can take both');
  w.card('c3', ['c.ts']);
  equal(cardIn(w.e.next('P', 2)), 'c1');
  equal(cardIn(w.e.next('A', 3)), 'c2');
  equal(cardIn(w.e.next('B', 3)), 'c3');
});

test('cards that cannot be open at the same time are no reason for the planner to build', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.card('c2', ['a.ts']);
  w.card('c3', ['b.ts'], { after: ['c1'] });
  equal(w.e.next('P', 1).kind, 'wait');
  equal(cardIn(w.e.next('A', 2)), 'c1');
  w.card('c4', ['d.ts']);
  equal(cardIn(w.e.next('P', 3)), 'c4', 'A is busy');
});

test('a planner does not build while the project is broken', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts'], { repair: 1 });
  w.card('c2', ['b.ts'], { repair: 1 });
  w.e.mainBroken('red', 1);
  equal(w.e.next('P', 2).kind, 'wait');
});
