// What the page shows: every chat with a word, every card in its place, how far the work is, and how many chats are useful.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { useful } from '../src/coordinator/limit.ts';
import { look } from './look.ts';
import { H, M, feature, fresh, planned, type World } from './world.ts';

const seat = (w: World, chat: string, now: number) => look(w, now).chats.find(({ id }) => id === chat)!;
const word = (w: World, chat: string, now: number): string => seat(w, chat, now).word;
const place = (w: World, card: string, now: number): string => look(w, now).cards.find(({ id }) => id === card)!.place;
const text = (w: World, now: number): string => look(w, now).limit.text;

// ---- chats ----

test('a chat has the word of what it does', async () => {
  const w = fresh('A', 'B', 'C');
  w.chat('P', 'planner', 0);
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  w.e.request('A converter', true, 2);
  w.e.next('P', 3);
  w.e.next('A', 3);
  w.e.next('C', 3);
  deepEqual(
    ['P', 'A', 'C'].map((chat) => [word(w, chat, 4), seat(w, chat, 4).job]),
    [
      ['planning', 'request:1'],
      ['working', 'a1'],
      ['waiting', ''],
    ],
  );
  w.e.startCheck('A', 'a1', 1, 's1', true, 5);
  equal(word(w, 'A', 6), 'checking');
  w.e.checkPassed('A', 'a1', 1, 's1', '', 7);
  w.e.next('B', 8);
  deepEqual([word(w, 'B', 9), seat(w, 'B', 9).job], ['reviewing', 'a1']);
  w.e.judge('B', 'a1', 1, 's1', 'approve', '', 10);
  await w.land(11);
  w.e.next('C', 12);
  deepEqual([word(w, 'C', 13), seat(w, 'C', 13).job], ['trying', 'entry']);
});

test('a chat keeps the word of its job when it gives no sign, and after five minutes the page says for how long', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.next('A', 0);
  for (let now = 60; now <= 5 * M; now += 60) w.e.next('A', now); // asking again is no sign of work
  const stands = (now: number) => {
    const { word: does, since, silent } = seat(w, 'A', now);
    return [does, since, silent];
  };
  deepEqual(stands(5 * M), ['working', 5 * M, 0]);
  deepEqual(stands(5 * M + 1), ['working', 5 * M + 1, 5 * M + 1]);
  w.e.sign('A', 'c1', 1, 0, 5 * M + 2);
  deepEqual(stands(5 * M + 3), ['working', 5 * M + 3, 0]);
  w.e.startCheck('A', 'c1', 1, 's', true, 6 * M);
  for (let now = 6 * M; now <= 14 * M; now += 60) w.e.tick(now);
  deepEqual(stands(14 * M), ['checking', 8 * M, 0], 'the check has its own time');
});

test('a chat that waits says since when, and not when it has asked last', () => {
  const w = fresh('A');
  w.e.next('A', 60);
  for (let now = 120; now <= 9 * M; now += 60) {
    w.e.tick(now);
    w.e.next('A', now);
  }
  deepEqual([word(w, 'A', 9 * M), seat(w, 'A', 9 * M).since], ['waiting', 8 * M]);
});

test('a chat that is out of hours gives its job back at once, stays in sight, and is back when it asks again', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  ok(w.e.chatOut('A', 's1', 2).ok);
  deepEqual([word(w, 'A', 3), place(w, 'c1', 3)], ['out', 'deck']);
  ok(w.isSaved('s1'));
  ok(look(w, 3).feed.some(({ text: said }) => said === 'c1 went back to the others, because its chat has no hours left.'));
  const job = w.e.next('B', 4);
  ok(job.kind === 'work' && job.card === 'c1');
  w.handIn('B', 'c1', 1 + 1, 's2', 5);
  w.e.next('C', 6);
  ok(w.e.chatOut('C', null, 7).ok);
  equal(w.e.db.count("select count(*) from jobs where kind = 'review'"), 0);
  w.e.next('A', 8);
  equal(word(w, 'A', 9), 'waiting');
  equal(w.e.chatOut('nobody', null, 9).ok, false);
});

test('a chat without a job is quiet when it has not asked for two minutes, and parked when it was told to stop', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 0);
  w.e.next('B', 0);
  equal(word(w, 'B', 2 * M), 'waiting');
  w.e.tick(60);
  w.e.tick(120);
  equal(word(w, 'B', 2 * M + 1), 'quiet');
  equal(seat(w, 'B', 2 * M + 1).since, 2 * M + 1);
  w.e.db.run("update chats set parked = 1 where id = 'B'");
  equal(word(w, 'B', 2 * M + 1), 'parked');
});

test('every chat on a PC that is away is quiet, whatever it was doing', () => {
  const w = fresh();
  for (const chat of ['X', 'Y']) w.chat(chat, 'crew', 0, 'pc2');
  w.e.pcSeen('pc2', 0);
  w.card('c1', ['a.ts']);
  w.e.next('X', 60);
  w.e.next('Y', 90);
  equal(word(w, 'X', 2 * M), 'working');
  deepEqual(
    look(w, 2 * M).pcs.map(({ id, away }) => [id, away]),
    [['pc2', false]],
  );
  deepEqual([word(w, 'X', 2 * M + 1), word(w, 'Y', 2 * M + 1)], ['quiet', 'quiet']);
  equal(look(w, 2 * M + 1).pcs[0]!.away, true);
});

test('a chat has left when it was removed, when it is gone, or after twelve quiet hours', () => {
  const w = fresh('A', 'B', 'C', 'D');
  w.e.removeChat('A', null, 1);
  w.e.chatGone('B', 1);
  w.e.db.run("update chats set parked = 1 where id = 'C'");
  for (let now = 60; now <= 12 * H + 60; now += 60) w.e.tick(now);
  deepEqual(
    ['A', 'B', 'C', 'D'].map((chat) => word(w, chat, 12 * H)),
    ['left', 'left', 'parked', 'quiet'],
  );
  deepEqual([word(w, 'C', 12 * H + 1), word(w, 'D', 12 * H + 1)], ['left', 'left']);
  w.e.next('B', 12 * H + 2);
  equal(word(w, 'B', 12 * H + 3), 'waiting', 'if it asks again, it is back');
});

test('a chat is shown with its short name, its app and its PC', () => {
  const w = fresh('A');
  w.e.db.run("update chats set name = 'maple-8f2a', app = 'OpenCode' where id = 'A'");
  const { name, app, pc, role } = seat(w, 'A', 1);
  deepEqual([name, app, pc, role], ['maple', 'OpenCode', '', 'crew']);
});

// ---- cards ----

test('a card has a place from the deck to the pile of its feature', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' }), planned('a2', ['b.ts'], { feature: 'entry', after: ['a1'] })], 1, {
    features: [feature('entry', 'a2')],
  });
  equal(place(w, 'a1', 1), 'deck');
  w.e.next('A', 2);
  equal(place(w, 'a1', 2), 'seat:A');
  w.handIn('A', 'a1', 1, w.repo.commit(), 3);
  equal(place(w, 'a1', 3), 'review');
  w.review('B', true, 4);
  equal(place(w, 'a1', 4), 'line');
  deepEqual(look(w, 4).line, [{ card: 'a1', testing: false }]);
  await w.e.lineBuild(w.repo, 1, 5);
  deepEqual(look(w, 5).line, [{ card: 'a1', testing: true }]);
  w.e.lineResult([1], true, '', 5);
  await w.e.lineFinish(w.repo, 6);
  equal(place(w, 'a1', 6), 'pile:entry');
  deepEqual(look(w, 6).line, []);
});

test('a card says what it waits for, who has it and who reviews it', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts'], { after: ['c1'] });
  const card = (id: string) => look(w, 9).cards.find((one) => one.id === id)!;
  deepEqual(card('c2').waits, ['c1']);
  w.e.next('A', 1);
  deepEqual([card('c1').worker, card('c1').reviewer, card('c1').checking], ['A', '', false]);
  w.e.startLook('A', 'c1', 1, 's0', 2);
  equal(card('c1').checking, true);
  w.e.endLook('A', 'c1', 1, 's0', null, 1, 3);
  w.handIn('A', 'c1', 1, 's1', 4);
  equal(card('c1').reviewer, '');
  w.e.next('B', 5);
  deepEqual([card('c1').worker, card('c1').reviewer], ['A', 'B']);
});

test('a card that only the owner can bring on lies with what needs the owner', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['package.json']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's', true, 2);
  w.e.needsClick('A', 'c1', 1, 's', '', 3);
  equal(place(w, 'c1', 4), 'needs');
  w.e.allow('c1', [], 5);
  equal(place(w, 'c1', 6), 'review', 'its check is running');
});

test('a stopped card lies in the deck while a planner can cut it anew, and with the owner if there is none', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.db.run("update cards set state = 'stopped'");
  equal(place(w, 'c1', 1), 'needs');
  w.chat('P', 'planner', 1);
  equal(place(w, 'c1', 2), 'deck');
});

test('replaced cards are not shown', () => {
  const w = fresh('A');
  w.plan('', [planned('c1', ['a.ts'])], 1);
  w.plan('', [planned('c2', ['a.ts'], { replaces: 'c1' })], 2);
  deepEqual(
    look(w, 3).cards.map(({ id }) => id),
    ['c2'],
  );
});

// ---- features and progress ----

test('a feature counts only when the owner has said that it works', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  const count = (now: number) => look(w, now).progress.features;
  deepEqual(count(1), { done: 0, all: 1 });
  await w.build('a1', 2);
  deepEqual(count(3), { done: 0, all: 1 });
  w.e.next('C', 4);
  w.e.tried('C', 'entry', 1, true, 'All of it works.', 5);
  deepEqual(count(6), { done: 0, all: 1 });
  const [shown] = look(w, 6).features;
  deepEqual([shown!.state, shown!.tried], ['try', { by: 'C', text: 'All of it works.' }]);
  w.e.feature('entry', true, '', 7);
  deepEqual(count(8), { done: 1, all: 1 });
});

test('a finished part that nothing uses yet does not raise the number of features', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' }), planned('a2', ['b.ts'], { feature: 'entry', after: ['a1'] })], 1, {
    features: [feature('entry', 'a2')],
  });
  await w.build('a1', 2);
  const { progress, features } = look(w, 3);
  deepEqual(progress, { cards: { done: 1, all: 2 }, features: { done: 0, all: 1 } });
  deepEqual([features[0]!.state, features[0]!.done, features[0]!.all], ['building', 1, 2]);
});

test('it counts the cards that landed in the last hour, each of them once', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  await w.build('c1', 10);
  equal(look(w, 11).lastHour, 1);
  for (let now = 60; now < H; now += 60) w.e.tick(now);
  equal(look(w, H + 9).lastHour, 1);
  equal(look(w, H + 11).lastHour, 0);
});

test('what has happened stands there in words, the newest first, with the title of a feature and not its id', async () => {
  const w = fresh('A', 'B', 'C');
  w.e.db.run("update chats set name = 'maple-8f2a' where id = 'A'");
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [{ ...feature('entry', 'a1'), title: 'Type <b>numbers</b>' }] });
  await w.build('a1', 2);
  w.e.next('C', 3);
  w.e.tried('C', 'entry', 1, true, 'fine', 4);
  const { feed } = look(w, 5);
  equal(feed[0]!.text, 'The feature "Type <b>numbers</b>" is ready for you to try.');
  ok(feed.some((line) => line.text === 'maple took a1.' && line.card === 'a1' && line.chat === 'A'));
  ok(feed.every((line, n) => !n || line.seq < feed[n - 1]!.seq));
});

test('a long history is cut', () => {
  const w = fresh('A');
  for (let n = 0; n < 200; n++) w.e.request(`Goal ${n}`, true, n);
  const { feed } = look(w, 300);
  equal(feed.length, 50);
  match(feed[0]!.text, /Goal 199/);
});

test('both switches are in the picture', () => {
  const w = fresh('A');
  deepEqual([look(w, 1).paused, look(w, 1).alone], [false, false]);
  w.e.pause(true, 2);
  w.e.keepGoing(true, 2);
  deepEqual([look(w, 3).paused, look(w, 3).alone], [true, true]);
});

// ---- how many chats are useful ----

test('how many chats are useful follows from the cards that can be open side by side', () => {
  const none = { most: 0, plannerToo: false };
  equal(useful({ together: 12, left: 30, cards: 40, ...none }), 15);
  equal(useful({ together: 4, left: 15, cards: 20, ...none }), 5);
  equal(useful({ together: 6, left: 8, cards: 8, ...none }), 3, 'in a small plan more chats cost more than they bring');
  equal(useful({ together: 1, left: 1, cards: 20, ...none }), 2, 'one builds, one reviews');
  equal(useful({ together: 0, left: 0, cards: 20, ...none }), 0);
  equal(useful({ together: 12, left: 30, cards: 40, most: 5, plannerToo: true }), 4);
  equal(useful({ together: 12, left: 30, cards: 40, most: 5, plannerToo: false }), 5);
  equal(useful({ together: 1, left: 1, cards: 20, most: 1, plannerToo: true }), 0);
});

test('the same from the cards of a real plan, with the app that the chats use', async () => {
  const w = fresh('A', 'B');
  const cards = Array.from({ length: 20 }, (_, n) => planned(`c${n}`, [n < 12 ? `f${n}.ts` : 'f0.ts']));
  w.plan('', cards, 1);
  deepEqual([look(w, 2).limit.useful, look(w, 2).limit.here], [15, 2]);
  w.e.chatsUse('Freebuff', 'free', 3);
  equal(look(w, 3).limit.useful, 5);
  w.chat('P', 'planner', 3);
  equal(look(w, 3).limit.useful, 5, 'the planner is in another app');
  w.e.db.run("update chats set app = 'Freebuff' where id = 'P'");
  equal(look(w, 3).limit.useful, 4);
  equal(look(w, 3).limit.here, 2, 'the planner is counted apart');
  w.e.chatsUse('OpenCode', '', 4);
  equal(look(w, 4).limit.useful, 15, 'nobody knows how many this one allows');
});

test('a card that waits for another one makes no chat useful', () => {
  const w = fresh('A');
  w.plan(
    '',
    Array.from({ length: 12 }, (_, n) => planned(`c${n}`, [`f${n}.ts`], { after: n ? [`c${n - 1}`] : [] })),
    1,
  );
  equal(look(w, 2).limit.useful, 2);
});

// ---- the sentence ----

test('the sentence names a pause before anything else', () => {
  const w = fresh('A');
  w.e.mainBroken('red', 1);
  equal(text(w, 1), "The project's own check fails. Only its repair goes on.");
  w.e.pause(true, 2);
  equal(text(w, 2), 'The crew is paused.');
});

test('the crew waits for the planner, then for the answer, and only if no card can be dealt until then', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner', 1);
  equal(text(w, 1), '');
  w.e.request('A converter', true, 1);
  w.e.next('P', 2);
  equal(text(w, 2), 'The planner is writing the plan.');
  w.card('c0', ['z.ts']);
  equal(text(w, 3), '', 'there is something to do meanwhile');
  w.e.next('A', 4);
  equal(text(w, 5), '');
  w.e.db.run("delete from jobs where chat = 'A'");
  w.e.db.run('delete from cards');
  w.e.db.run('delete from locks');
  w.e.db.run("delete from jobs where chat = 'P'");
  w.send('request:1', [planned('c1', ['a.ts'])], 6);
  equal(text(w, 7), 'The crew waits for your answer to the plan.');
  w.e.approvePlan(8);
  equal(text(w, 9), '');
});

test('a waiting plan holds nobody up while other cards can be built', () => {
  const w = fresh('A');
  w.card('c0', ['z.ts']);
  w.send('', [planned('c1', ['a.ts'])], 1);
  equal(text(w, 2), '');
  w.e.next('A', 3);
  equal(text(w, 4), '', 'somebody works');
  const held = fresh('A');
  held.plan('', [planned('c1', ['a.ts'])], 1);
  held.send('', [planned('c2', ['a.ts'], { replaces: 'c1' })], 2);
  equal(text(held, 3), 'The crew waits for your answer to the plan.', 'the only card is held by the plan');
});

test('the prototype, and the end', async () => {
  const w = fresh('A', 'B', 'C');
  const goal = w.e.request('A converter', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry', of_goal: goal } as object)], 2, {
    features: [feature('entry', 'a1')],
    later: ['Weights'],
  });
  await w.build('a1', 3);
  w.e.next('C', 4);
  w.e.tried('C', 'entry', 1, true, 'fine', 5);
  equal(text(w, 6), 'The prototype is ready. Try it, then the next stage can be planned.');
  w.e.feature('entry', true, '', 7);
  w.e.dropLater(goal, null, 8);
  equal(text(w, 9), 'All cards are finished.');
  w.e.request('Something new', true, 10);
  equal(text(w, 11), '', 'it still has to be planned');
});
