// The place where the commands of chats are carried out: one after the other for each chat, with waiting for the next job, and with answers that got lost.
import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as breath } from 'node:timers/promises';
import { brief, DeskWorld, soon } from './desk.ts';

const LONG = 5; // seconds: longer than any of these tests takes

// ---- waiting for a job ----

test('a job is answered at once, and asked again it is the same one', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  const first = await a.say('next');
  equal(brief(first), 'work C1');
  const second = await a.say('next');
  equal(brief(second), 'work C1');
  ok(second!.no > first!.no, 'every answer with a job has a number of its own');
  equal(brief(await d.chat('B').say('next')), 'wait cards');
});

test('a question without a job waits, and is answered the moment there is one', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.waits = LONG;
  const start = performance.now(),
    answer = a.say('next');
  await soon(50);
  d.w.card('C1', ['a.js']);
  d.w.e.pause(false, d.now); // something changes
  equal(brief(await answer), 'work C1');
  ok(performance.now() - start < 1000);
});

test('when the time is over, the chat hears why it waits, and nothing is written down that could get lost', async () => {
  const d = new DeskWorld('A'),
    a = d.chat('A');
  const answer = await a.say('next');
  deepEqual([brief(answer), answer!.no], ['wait start', 0]);
  equal(d.w.e.db.count('select count(*) from answers'), 0);
});

test('a job that somebody else gives back goes to a chat that is waiting', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    b = d.chat('B');
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  await a.say('next');
  const answer = b.say('next');
  await soon();
  a.text = 'I do not know this language.';
  d.waits = 0.05;
  equal(brief(await a.say('giveback')), 'giveback C1, wait cards');
  equal(brief(await answer), 'work C1');
});

test('a chat whose app has ended the command gets nothing', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    gone = new AbortController();
  d.waits = LONG;
  const answer = a.say('next', { signal: gone.signal });
  await soon();
  gone.abort();
  d.w.card('C1', ['a.js']);
  d.w.e.pause(false, d.now);
  equal(await answer, null);
  equal(d.has('A'), '');
  equal(brief(await d.chat('B').say('next')), 'work C1');
});

test('when an app has ended a wait, the next wait of that chat is a short one, and only that one', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    gone = new AbortController();
  d.waits = LONG;
  const answer = a.say('next', { signal: gone.signal });
  await soon();
  gone.abort();
  await answer;
  d.waits = 0.05;
  await d.chat('B').say('next');
  await a.say('next');
  await a.say('next');
  deepEqual(d.asked, ['test', 'test', 'test cut', 'test']);
});

test('a chat that is told to stop, or that has nothing left to do, is not kept waiting', async () => {
  const d = new DeskWorld('A'),
    a = d.chat('A');
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  d.w.e.db.run("update cards set state = 'done'");
  d.w.e.db.run("insert into requests(kind, state, text, at) values('goal', 'planned', 'x', 0)");
  equal(brief(await a.say('next')), 'done');
});

// ---- handing in, and the next job ----

test('a hand-in is answered when its check is over, and the answer holds the next job', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  d.w.card('C2', ['b.js']);
  await a.say('next');
  equal(brief(await a.submit('w1')), 'submit C1, in C1, work C2');
  deepEqual(d.kept, ['w1'], 'its commit has a name before anybody hears about it');
});

test('without a next job a hand-in is answered at once, not after a wait', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  await a.say('next');
  const start = performance.now();
  equal(brief(await a.submit('w1')), 'submit C1, in C1, wait cards');
  ok(performance.now() - start < 1000);
});

test('a failed check goes back to the same chat', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.checks = 'fail';
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  await a.say('next');
  const answer = await a.submit('w1');
  equal(brief(answer), 'submit C1, failed C1, work C1');
  equal(answer!.told[0]!.text, 'it broke');
});

test('a long check does not hold the chat: it hears the result once, with a later command', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.checks = 'run';
  d.w.card('C1', ['a.js']);
  await a.say('next');
  equal(brief(await a.submit('w1')), 'submit C1, checking C1');
  equal(brief(await a.say('next')), 'checking C1');
  d.waits = LONG;
  const answer = a.say('next');
  await soon();
  d.end('A', 'C1', 1, 'w1', true);
  equal(brief(await answer), 'in C1, wait cards');
  d.waits = 0.05;
  equal(brief(await a.say('next')), 'wait cards');
});

test('one more file: the answer stays with that, and no job is looked for', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  a.path = 'b.js';
  equal(brief(await a.say('need')), 'need b.js');
  a.path = 'package.json';
  equal(brief(await a.say('need')), 'need package.json PROTECTED');
});

test('a command without a job in front of the chat says so', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  equal(brief(await a.submit('w1')), 'submit NOT_OPEN, wait start');
  equal(brief(await a.say('approve')), 'approve NOT_OPEN, wait start');
  equal(brief(await a.say('giveback')), 'giveback NOT_OPEN, wait start');
  equal(brief(await a.say('need')), 'need NOT_OPEN');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  equal(brief(await a.say('approve')), 'approve NOT_OPEN, work C1', 'its own card is no review');
  a.sha = null;
  equal(brief(await a.say('submit')), 'submit C1 NOTHING, work C1');
});

test('a review is noted with its text, and work that is given back is kept', async () => {
  const d = new DeskWorld('A', 'B', 'C'),
    a = d.chat('A'),
    b = d.chat('B');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  await a.submit('w1');
  equal(brief(await b.say('next')), 'review C1');
  b.text = 'Problems I found: line 1 is not true.';
  equal(brief(await b.say('changes')), 'changes C1, work C1');
  equal(d.w.e.db.one<{ text: string }>('select text from reviews')!.text, 'line 1 is not true.');
  b.sha = 'w2';
  b.text = 'this is too hard';
  equal(brief(await b.say('giveback')), 'giveback C1, wait cards');
  ok(d.kept.includes('w2') && d.w.isSaved('w2'));
});

// ---- lost answers ----

test('a hand-in that is sent again after its answer got lost does not count for the next card', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  d.w.card('C2', ['b.js']);
  await a.say('next');
  d.waits = LONG;
  equal(brief(await a.submit('w1', { lost: true })), 'submit C1, in C1, work C2');
  a.sha = 'w2'; // whatever lies in the folder of the new card
  const again = await a.say('submit');
  equal(brief(again), 'again, submit C1, in C1, work C2');
  equal(d.has('A'), 'work C2');
  equal(d.kept.includes('w2'), false);
  equal(brief(await a.say('next')), 'work C2', 'now the chat has read it, and commands count again');
});

test('an approval that is sent again does not approve a card that nobody has looked at', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    b = d.chat('B');
  d.w.card('C1', ['a.js']);
  d.w.card('C2', ['b.js']);
  d.waits = 1;
  await a.say('next');
  await a.submit('w1');
  await a.submit('w2');
  equal(brief(await b.say('next')), 'review C1');
  equal(brief(await b.say('approve', { lost: true })), 'approve C1, review C2');
  equal(brief(await b.say('approve', { lost: true })), 'again, approve C1, review C2');
  equal(brief(await b.say('approve')), 'again, approve C1, review C2');
  equal(d.w.row('C2').state, 'review');
  equal(d.w.row('C2').approver, null);
  equal(brief(await b.say('approve')).startsWith('approve C2'), true);
});

test('another command after a lost answer is not carried out, and the chat hears that', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  d.w.card('C2', ['b.js']);
  d.waits = LONG;
  await a.say('next');
  await a.submit('w1', { lost: true });
  equal(brief(await a.say('giveback', { lost: true })), 'again, not giveback, submit C1, in C1, work C2');
  equal(d.has('A'), 'work C2');
  equal(brief(await a.say('next')), 'again, submit C1, in C1, work C2', 'asking for the next job is what the answer does');
});

test('an answer without a job is given again word for word', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  a.path = 'b.js';
  const first = await a.say('need', { lost: true });
  a.path = 'c.js';
  deepEqual(await a.say('need', { lost: true }), { ...first, again: true });
  equal(brief(await a.say('submit')), 'again, not submit, need b.js');
  equal(d.w.e.db.has("select 1 from card_files where path = 'c.js'"), false);
  equal(brief(await a.say('need')), 'need c.js');
});

test('a question that is asked again after a lost job is simply asked again', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  await a.say('next', { lost: true });
  equal(brief(await a.say('next', { lost: true })), 'work C1');
  a.job = undefined; // it has never read the job
  equal(brief(await a.submit('w1')), 'again, not submit, work C1');
});

test('the app ends a hand-in while its check runs: the next command says what became of it', async () => {
  for (const command of ['next', 'submit']) {
    const d = new DeskWorld('A', 'B'),
      a = d.chat('A'),
      gone = new AbortController();
    d.checks = 'run';
    d.waits = LONG;
    d.w.card('C1', ['a.js']);
    d.w.card('C2', ['b.js']);
    await a.say('next');
    const answer = a.submit('w1', { signal: gone.signal });
    await soon();
    gone.abort();
    equal(await answer, null);
    d.end('A', 'C1', 1, 'w1', true);
    equal(d.has('A'), '', 'nothing is dealt to somebody who is not there');
    equal(brief(await a.say(command)), 'again, submit C1, in C1, work C2');
    equal(brief(await a.say('next')), 'work C2');
  }
});

test('a crash after a command loses neither what became of it nor the next job', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.checks = 'run';
  d.waits = LONG;
  d.w.card('C1', ['a.js']);
  await a.say('next');
  void a.submit('w1');
  await soon();
  d.desk.end();
  d.open();
  d.w.e.restarted(d.now);
  equal(brief(await a.say('submit')), 'again, submit C1, again C1, work C1');
  d.waits = 0.05;
  equal(brief(await a.submit('w1')).startsWith('submit C1'), true);
});

test('if the PC of the chat could not prepare the job, the job comes again', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    broken = { after: () => Promise.reject(new Error('git failed')) };
  d.w.card('C1', ['a.js']);
  d.w.card('C2', ['b.js']);
  await a.say('next');
  d.waits = LONG;
  a.sha = 'w1';
  await rejects(a.say('submit', { side: broken }), /git failed/);
  equal(brief(await a.say('submit')), 'again, submit C1, in C1, work C2');
});

test('a command that fails before it does anything is simply sent again', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  a.sha = 'w1';
  await rejects(a.say('submit', { side: { before: () => Promise.reject(new Error('git failed')) } }), /git failed/);
  equal(d.w.job('C1')!.checking, 0);
  d.waits = LONG;
  equal(brief(await a.say('submit')), 'submit C1, in C1, wait cards');
});

test('what a chat has not heard yet stays with it when the wait is ended at that moment', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.checks = 'run';
  d.w.card('C1', ['a.js']);
  await a.say('next');
  await a.submit('w1');
  d.end('A', 'C1', 1, 'w1', true);
  equal(brief(await a.say('next', { lost: true })), 'in C1, wait cards');
  equal(brief(await a.say('next')), 'again, in C1, wait cards');
  equal(brief(await a.say('next')), 'wait cards');
});

test('a database from an older copy does not make a chat hear the same answer for ever', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  a.seen = 40;
  d.w.card('C1', ['a.js']);
  equal((await a.say('next'))!.no, 41);
});

// ---- several commands ----

test('several commands of one chat are carried out one after the other, and a new one ends the wait of the old one', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    log: string[] = [];
  d.waits = LONG;
  const slow = {
    before: async () => {
      log.push('begins');
      await soon(30);
      log.push('goes on');
      return {};
    },
  };
  const start = performance.now(),
    waiting = a.say('next');
  await soon();
  const first = a.say('need', { side: slow }),
    second = a.say('need', { side: slow }),
    third = a.say('next');
  equal(brief(await waiting), 'wait start');
  equal(brief(await first), 'need NOT_OPEN');
  equal(brief(await second), 'again, need NOT_OPEN', 'it was sent before the chat had read the answer to the first');
  deepEqual(log, ['begins', 'goes on']);
  a.seen = 2;
  equal(brief(await third), 'again, need NOT_OPEN');
  ok(performance.now() - start < 1000);
  deepEqual(d.asked, ['test']);
  d.waits = 0.05;
  await a.say('next');
  deepEqual(d.asked, ['test', 'test cut'], 'its app has left the old wait alone, so it does not wait that long');
});

test('a command that does not wait does not use up the short wait', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    gone = new AbortController();
  d.waits = LONG;
  const answer = a.say('next', { signal: gone.signal });
  await soon();
  gone.abort();
  await answer;
  d.waits = 0.05;
  await a.say('approve');
  await a.say('next');
  deepEqual(d.asked, ['test', 'test cut']);
});

test('a chat does not wait for the commands of another', async () => {
  const d = new DeskWorld('A', 'B'),
    never = { before: () => new Promise<never>(() => {}) };
  d.w.card('C1', ['a.js']);
  void d.chat('A').say('need', { side: never });
  equal(brief(await d.chat('B').say('next')), 'work C1');
});

test('a command whose chat has gone before its turn is not carried out', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    gone = new AbortController();
  d.w.card('C1', ['a.js']);
  await a.say('next');
  a.text = 'too hard';
  const first = a.say('need', { side: { before: () => soon(30).then(() => ({})) } }),
    second = a.say('giveback', { signal: gone.signal });
  gone.abort();
  equal(brief(await first), 'need NOT_OPEN');
  equal(await second, null);
  equal(d.has('A'), 'work C1');
});

test('a chat that has gone while its command was prepared finds that nothing was done', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A'),
    gone = new AbortController();
  d.w.card('C1', ['a.js']);
  await a.say('next');
  a.text = 'this is too hard';
  const answer = a.say('giveback', { signal: gone.signal, side: { before: () => soon(30).then(() => ({ job: a.job, text: a.text })) } });
  await soon(10);
  gone.abort();
  equal(await answer, null);
  equal(d.has('A'), 'work C1');
  equal(brief(await a.say('giveback')), 'giveback C1, wait cards');
});

test('a question that was replaced before it began to wait says nothing about its app', async () => {
  const d = new DeskWorld('A'),
    a = d.chat('A'),
    first = a.say('next'),
    second = a.say('next');
  equal(brief(await first), 'wait start');
  equal(brief(await second), 'wait start');
  deepEqual(d.asked, ['test']);
});

test('a command after one that failed is carried out all the same', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  const first = a.say('need', { side: { before: () => Promise.reject(new Error('git failed')) } }),
    second = a.say('next');
  await rejects(first, /git failed/);
  equal(brief(await second), 'work C1');
});

test('a removed chat hears that, and nothing else happens', async () => {
  const d = new DeskWorld('A', 'B'),
    a = d.chat('A');
  d.w.card('C1', ['a.js']);
  await a.say('next');
  d.w.e.removeChat('A', null, d.now);
  for (const command of ['next', 'submit', 'need', 'giveback']) equal(brief(await a.say(command)), 'removed', command);
  equal(d.has('A'), '');
});

test('a chat that is removed while it waits hears it at once', async () => {
  const d = new DeskWorld('A', 'B'),
    answer = ((d.waits = LONG), d.chat('A').say('next'));
  await soon();
  d.w.e.removeChat('A', null, d.now);
  equal(brief(await answer), 'removed');
});

test('an unknown command is refused', async () => {
  const d = new DeskWorld('A');
  for (const command of ['fly', '', 'constructor', '__proto__']) await rejects(d.chat('A').say(command), /unknown command/);
});

test('at the end nobody is kept waiting, and nothing is dealt any more', async () => {
  const d = new DeskWorld('A', 'B');
  d.waits = LONG;
  const answer = d.chat('A').say('next');
  await soon();
  d.desk.end();
  equal(await answer, null);
  d.w.card('C1', ['a.js']);
  equal(await d.chat('B').say('next'), null);
  equal(d.has('B'), '');
});

test('chats that wait look one after the other, and between two of them everything else has its turn', async () => {
  const names = Array.from({ length: 20 }, (_, n) => `W${n}`),
    d = new DeskWorld(...names),
    { e } = d.w;
  d.waits = LONG;
  const waiting = names.map((name) => d.chat(name).say('next'));
  await soon(50);
  let turn = 0,
    over = false;
  const everythingElse = (async () => {
    for (; !over; turn++) await breath();
  })();
  const looks: number[] = [],
    next = e.next.bind(e);
  e.next = (...asked) => (looks.push(turn), next(...asked));
  e.pause(false, d.now);
  await soon(50);
  equal(looks.length, 20);
  equal(new Set(looks).size, 20);
  over = true;
  d.desk.end();
  await Promise.all([...waiting, everythingElse]);
});

test('a wait that is over leaves no clock behind', async () => {
  const clocks = (): number => process.getActiveResourcesInfo().filter((what) => what === 'Timeout').length;
  const d = new DeskWorld('A'),
    before = clocks();
  d.waits = LONG;
  const answer = d.chat('A').say('next');
  await soon();
  for (let n = 0; n < 5; n++) {
    d.w.e.pause(false, d.now);
    await soon(5);
  }
  d.w.card('C1', ['a.js']);
  d.w.e.pause(false, d.now);
  equal(brief(await answer), 'work C1');
  equal(clocks(), before);
});

test('forty chats that wait do not hold up the one that asks', async () => {
  const names = Array.from({ length: 40 }, (_, n) => `W${n}`),
    d = new DeskWorld('A', ...names);
  d.waits = LONG;
  const waiting = names.map((name) => d.chat(name).say('next'));
  await soon(50);
  for (let n = 0; n < 20; n++) d.w.e.pause(false, d.now); // a lot happens
  const start = performance.now();
  d.waits = 0;
  await d.chat('A').say('next');
  ok(performance.now() - start < 300);
  d.desk.end();
  await Promise.all(waiting);
});
