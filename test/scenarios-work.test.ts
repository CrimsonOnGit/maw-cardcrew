// The way of a card: who gets it, who may review it, and what happens when a chat falls silent.
import { equal, notEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { M, cardIn, code, fresh, from, heard, note, planned } from './world.ts';

test('a silent chat loses its card, the next one goes on with its work, and the silent one never reviews it', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M, ['B'], 's1');
  const job = w.e.next('B', 22 * M);
  equal(job.kind, 'work');
  equal(from(job), 's1');
  w.handIn('B', 'c1', 2, 's2', 23 * M);
  equal(w.e.next('A', 24 * M).kind, 'wait');
  equal(w.e.next('C', 24 * M).kind, 'review');
});

test('a chat that gave a card back with changes may not review it, and the board asks for a reviewer', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', 'g1', 2);
  w.e.next('B', 3);
  w.handIn('B', 'c1', 2, 's2', 4);
  equal(w.e.next('A', 5).kind, 'wait');
  equal(w.e.asks(6).reviewer.join(), 'c1');
});

test('a chat that gave it back without changes may review it', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', null, 2);
  w.e.next('B', 3);
  w.handIn('B', 'c1', 2, 's2', 4);
  equal(w.e.next('A', 5).kind, 'review');
});

test('in a crew of two, the author gives a card back: the reviewer takes it', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's1', 2);
  w.review('B', false, 3);
  equal(w.e.next('A', 5).kind, 'work');
  w.e.giveBack('A', 'c1', 2, '', 's2', 6);
  equal(w.e.next('B', 7).kind, 'work');
});

test('a lone chat gets another card after giving one back, and the planner is asked about the first', () => {
  const w = fresh('A');
  for (const n of [0, 1, 2, 3]) w.card(`c${n}`, [`f${n}.ts`]);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c0', 1, 'the file is missing', null, 2);
  equal(cardIn(w.e.next('A', 3)), 'c1');
  w.handIn('A', 'c1', 1, 'x', 4);
  equal(w.e.asks(5).planJob, 'card:c0');
});

test('a review that was given back is not offered to the same chat again', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's1', 2);
  w.e.next('B', 3);
  w.e.giveBack('B', 'c1', 1, '', null, 4);
  equal(w.e.next('B', 5).kind, 'wait');
  equal(w.e.asks(6).reviewer.join(), 'c1');
});

test('a card that waits for a file keeps its place, and nobody else gets that file on the way', () => {
  const w = fresh('A', 'B', 'C');
  w.card('u0', ['u0.ts'], { rely: ['core.ts'] });
  w.card('u1', ['u1.ts'], { rely: ['core.ts'] });
  w.card('k', ['core.ts']);
  for (const chat of ['A', 'B', 'C']) w.e.next(chat, 1);
  w.pass(60, 17 * M, ['A', 'B']);
  w.card('u2', ['u2.ts'], { rely: ['core.ts'] });
  w.card('free', ['z.ts']);
  equal(cardIn(w.e.next('C', 17 * M)), 'free');
  equal(code(w.e.need('C', 'free', 1, 'core.ts', 17 * M)), 'BUSY');
});

test('a card that cannot start before the owner has clicked keeps no place, so the others go on all night', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['package.json', 'a.ts']);
  w.card('c2', ['a.ts', 'b.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's', true, 2);
  w.e.needsClick('A', 'c1', 1, 's', '', 3);
  w.pass(60, 20 * M, ['B']);
  w.card('c3', ['b.ts']);
  equal(cardIn(w.e.next('B', 20 * M)), 'c3');
  w.card('c4', ['d.ts']);
  equal(cardIn(w.e.next('C', 20 * M)), 'c4');
  w.e.clicked('c1', 'refused', '', 20 * M + 1);
  equal(w.row('c2').state, 'ready');
  equal(note(w.e.need('C', 'c4', 1, 'e.ts', 20 * M + 2)), '');
});

test('a chat that changes files for 40 minutes stays online and keeps its card', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.next('A', 1);
  for (let now = 60; now < 41 * M; now += 60) {
    w.e.sign('A', 'c1', 1, 0, now);
    w.e.next('B', now);
    w.collect(now);
  }
  equal(w.job('c1')?.chat, 'A');
  ok(w.e.db.one<{ seen: number }>("select seen from chats where id = 'A'")!.seen > 39 * M);
});

test('after 8 hours of sleep the first question takes no card away', () => {
  const w = fresh('A', 'B', 'C', 'D');
  for (const n of [0, 1, 2]) w.card(`c${n}`, [`f${n}.ts`]);
  for (const chat of ['A', 'B', 'C']) w.e.next(chat, 10);
  w.e.tick(60);
  const morning = 60 + 8 * 60 * M;
  equal(w.e.next('D', morning).kind, 'wait');
  equal(w.e.db.count('select count(*) from jobs'), 3);
  equal(w.e.overdue(morning + 1).length, 0);
});

test('a card that the owner took back cannot be handed in, but the work is kept', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.takeBack('c1', 't1', 2);
  equal(code(w.handIn('A', 'c1', 1, 's1', 3)), 'STALE');
  ok(w.isSaved('t1') && w.isSaved('s1'));
});

test('a slow verdict still counts if nobody else took the review', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's1', 2);
  w.e.next('B', 3);
  w.pass(60, 24 * M, ['A']);
  equal(w.job('c1'), undefined);
  ok(w.e.judge('B', 'c1', 1, 's1', 'approve', '', 24 * M).ok);
});

test('the question of an idle chat never takes a job away: only the coordinator does, after saving', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  for (let now = 60; now <= 21 * M; now += 60) equal(w.e.next('B', now).kind, 'wait');
  equal(w.e.overdue(21 * M).length, 1);
  equal(w.job('c1')?.chat, 'A');
});

test('if a sign of work comes in while the files are saved, the chat keeps its card', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  for (let now = 60; now <= 21 * M; now += 60) w.e.tick(now);
  equal(w.e.overdue(21 * M).length, 1);
  w.e.sign('A', 'c1', 1, 0, 21 * M + 1);
  equal(code(w.e.reclaim('A', 'c1', 1, 's', 21 * M + 2)), 'CAME_BACK');
});

test('a late hand-in is refused if its files changed on main meanwhile, and stays on record', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M);
  equal(code(w.handIn('A', 'c1', 1, 's1', 23 * M, false)), 'STALE');
  equal(w.e.db.one<{ why: string }>("select why from saved where sha = 's1'")?.why, 'too late');
});

test('three failed rounds stop the card', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  const rounds = [
    ['A', 'B'],
    ['A', 'B'],
    ['A', 'C'],
  ] as const;
  rounds.forEach(([author, reviewer], n) => {
    w.e.next(author, 10 * n + 1);
    w.handIn(author, 'c1', n + 1, `s${n}`, 10 * n + 2);
    w.review(reviewer, false, 10 * n + 3);
  });
  equal(w.row('c1').state, 'stopped');
  equal(w.e.asks(40).planJob, 'card:c1');
});

test('five failed checks end the try: the work is saved and the files are free', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['a.ts']);
  w.e.next('A', 1);
  const results = [1, 2, 3, 4, 5].map((n) => {
    w.e.startCheck('A', 'c1', 1, `f${n}`, true, n * 60);
    return w.e.checkFailed('A', 'c1', 1, `f${n}`, 'red', n * 60 + 5);
  });
  ok(results.slice(0, 4).every((result) => result.ok));
  equal(code(results[4]!), 'TRY_OVER');
  equal(w.row('c1').resume_sha, 'f5');
  equal(w.row('c1').fails, 1);
  equal(w.e.db.count('select count(*) from locks'), 0);
});

test('a check that runs for 40 minutes does not cost the chat its card, and a take-back meanwhile makes its result worthless', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's1', true, 2);
  w.pass(60, 40 * M, ['B']);
  equal(w.job('c1')?.chat, 'A');
  w.e.takeBack('c1', 'z', 41 * M);
  equal(code(w.e.checkPassed('A', 'c1', 1, 's1', '', 42 * M)), 'OLD');
  equal(w.row('c1').state, 'ready');
});

test('a long check: asking says "checking", passing hands in by itself, and the chat hears it once', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's1', true, 2);
  equal(code(w.e.startCheck('A', 'c1', 1, 's1', true, 3)), 'CHECKING');
  equal(w.e.next('A', 4).kind, 'checking');
  w.pass(60, 25 * M);
  w.e.checkPassed('A', 'c1', 1, 's1', '', 25 * M);
  equal(w.row('c1').state, 'review');
  equal(w.row('c1').sha, 's1');
  equal(heard(w.e.next('A', 25 * M + 5)), 'in c1 1');
  equal(heard(w.e.next('A', 25 * M + 9)), '');
});

test('a failed or interrupted check leaves the job with its chat, which is told', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's1', true, 2);
  w.e.checkFailed('A', 'c1', 1, 's1', 'line 3 is wrong', 60);
  const failed = w.e.next('A', 65);
  equal(failed.kind, 'work');
  equal(heard(failed), 'failed c1 1');
  equal(failed.told[0]!.text, 'line 3 is wrong');
  w.e.startCheck('A', 'c1', 1, 's2', true, 70);
  w.e.restarted(90);
  const again = w.e.next('A', 95);
  equal(again.kind, 'work');
  equal(heard(again), 'again c1 1');
});

test('after a restart in the middle of a long check the chat has time to hand in again', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's', true, 10);
  for (let now = 60; now <= 21 * M; now += 60) w.e.tick(now);
  w.e.restarted(21 * M + 30);
  equal(w.e.overdue(21 * M + 40).length, 0);
  equal(heard(w.e.next('A', 21 * M + 50)), 'again c1 1');
});

test('late work gets its card back while it is checked, so nobody else can take it meanwhile', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 25 * M);
  equal(w.row('c1').state, 'ready');
  equal(note(w.e.startCheck('A', 'c1', 1, 's1', true, 26 * M)), 'late');
  equal(w.e.next('B', 26 * M + 5).kind, 'wait');
  w.e.checkPassed('A', 'c1', 1, 's1', '', 40 * M);
  equal(w.row('c1').state, 'review');
});

test('refused late work is what the next chat goes on from, not the older half', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 25 * M, [], 'half');
  equal(code(w.e.startCheck('A', 'c1', 1, 'finished', false, 26 * M)), 'STALE');
  equal(from(w.e.next('B', 27 * M)), 'finished');
});

test('late work gets its card back only if everything it waits for is done', () => {
  const w = fresh('A', 'B', 'C');
  w.card('fin', ['cli.js']);
  w.e.next('A', 1);
  w.pass(60, 22 * M);
  w.plan('', [planned('n1', ['new.js'])], 23 * M, { more: [{ id: 'fin', after: ['n1'] }] });
  equal(code(w.e.startCheck('A', 'fin', 1, 's', true, 25 * M)), 'STALE');
  equal(w.row('fin').state, 'ready');
  equal(w.row('fin').resume_sha, 's');
});

test('asking again and again is no sign of work', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 25 * M, ['A']);
  equal(w.row('c1').try, 2);
});

test('asking again and again for a file that is taken is no sign of work either', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.next('A', 1);
  w.e.next('B', 1);
  const lost: string[] = [];
  for (let now = 60; now < 30 * M; now += 60) {
    w.e.sign('B', 'c2', 1, 0, now);
    w.e.need('A', 'c1', 1, 'b.ts', now);
    lost.push(...w.collect(now));
  }
  equal(lost.join(), 'A');
});

test('a chat whose card was taken back hears that once', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M, [], 'half');
  equal(heard(w.e.next('A', 23 * M)), 'late c1 1');
  equal(heard(w.e.next('A', 24 * M)), '');
});

test('a newer hand-in replaces the older one, whose result counts for nothing and is told to nobody', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 'loop', true, 2);
  equal(note(w.e.startCheck('A', 'c1', 1, 'new', true, 60)), 'replaced');
  w.e.checkPassed('A', 'c1', 1, 'new', '', 100);
  w.review('B', false, 110);
  equal(code(w.e.checkFailed('A', 'c1', 1, 'loop', 'red', 900)), 'OLD');
  const job = w.e.next('A', 901);
  equal(heard(job), 'in c1 1');
  equal(from(job), 'new');
});

test('while the newer hand-in is still being checked, the end of the older check counts for nothing', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 'old', true, 2);
  w.e.startCheck('A', 'c1', 1, 'new', true, 3);
  equal(code(w.e.checkFailed('A', 'c1', 1, 'old', 'red', 4)), 'OLD');
  equal(code(w.e.checkPassed('A', 'c1', 1, 'old', '', 4)), 'OLD');
  equal(w.row('c1').state, 'working');
  ok(w.e.checkPassed('A', 'c1', 1, 'new', '', 5).ok);
  equal(w.row('c1').sha, 'new');
});

test('if nobody can save its files, a card taken back during its check goes on from what was handed in', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 'sent', true, 2);
  w.e.takeBack('c1', null, 300);
  equal(from(w.e.next('B', 310)), 'sent');
});

test('a chat that seemed to have changed nothing and then hands in too late never reviews that card', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M);
  equal(code(w.handIn('A', 'c1', 1, 's1', 23 * M, false)), 'STALE');
  w.e.next('B', 24 * M);
  w.handIn('B', 'c1', 2, 's2', 24 * M);
  equal(w.e.next('A', 25 * M).kind, 'wait');
  equal(w.e.next('C', 25 * M).kind, 'review');
});

test('nobody can hand in for the try of another chat', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  equal(code(w.handIn('B', 'c1', 1, 'x', 2)), 'STALE');
  w.pass(60, 22 * M);
  equal(code(w.handIn('B', 'c1', 1, 'y', 23 * M)), 'STALE');
});

test('a late verdict does not count once somebody else reviews, nor from a chat that gave the review back', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's1', 2);
  w.e.next('B', 3);
  w.pass(60, 24 * M);
  equal(w.e.next('C', 24 * M).kind, 'review');
  equal(code(w.e.judge('B', 'c1', 1, 's1', 'approve', '', 25 * M)), 'STALE');
  w.e.giveBack('C', 'c1', 1, '', null, 25 * M);
  equal(code(w.e.judge('C', 'c1', 1, 's1', 'approve', '', 26 * M)), 'STALE');
});

test('a card that nobody here can take keeps no file from the others', () => {
  const w = fresh('A', 'B');
  w.chat('C', 'crew', 0);
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', null, 2);
  w.e.db.run("insert into declined(card, chat, kind, try) values('c1', 'B', 'work', 1)");
  w.card('c2', ['z.ts']);
  equal(cardIn(w.e.next('C', 3)), 'c1');
  w.e.takeBack('c1', null, 4);
  w.e.chatGone('C', 5);
  w.e.db.run("update cards set waiting_since = 5 where id = 'c1'");
  w.card('c3', ['a.ts']);
  w.e.db.run("update cards set state = 'ready' where id = 'c1'");
  equal(cardIn(w.e.next('A', 6)), 'c2');
  for (let now = 60; now <= 17 * M; now += 60) w.e.sign('A', 'c2', 1, 0, now);
  equal(cardIn(w.e.next('B', 17 * M)), 'c3');
});

test('a card taken back during its check goes on from the newest files, and its chat is told', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 'sent', true, 2);
  w.e.takeBack('c1', 'newer', 300);
  equal(code(w.e.checkPassed('A', 'c1', 1, 'sent', '', 400)), 'OLD');
  equal(from(w.e.next('B', 410)), 'newer');
  equal(heard(w.e.next('A', 411)), 'late c1 1');
});

test('a chat that takes three jobs in a row and does nothing is told to stop, and the owner sees it', () => {
  const w = fresh('A', 'B', 'C');
  for (const n of [0, 1, 2, 3]) w.card(`c${n}`, [`f${n}`]);
  let now = 60;
  for (let n = 0; n < 3; n++) {
    equal(w.e.next('A', now).kind, 'work');
    w.pass(now, now + 22 * M);
    now += 23 * M;
  }
  const answer = w.e.next('A', now);
  equal(answer.kind === 'park' && answer.why, 'no work');
  equal(w.e.asks(now).lazy.join(), 'A');
});

test('new packages wait for the click: the chat goes on with another card, and nobody reviews before', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['package.json']);
  w.card('c2', ['b.ts']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's', true, 2);
  w.e.needsClick('A', 'c1', 1, 's', '', 3);
  const next = w.e.next('A', 4);
  equal(cardIn(next), 'c2');
  equal(heard(next), 'click c1 1');
  equal(w.e.next('B', 5).kind, 'wait');
  equal(w.e.asks(6).clicks.join(), 'c1');
  w.e.clicked('c1', 'passed', '', 7);
  equal(w.e.next('B', 8).kind, 'review');
});

test('if the owner says no to a package, the card goes back with the work saved', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['package.json']);
  w.e.next('A', 1);
  w.e.startCheck('A', 'c1', 1, 's', true, 2);
  w.e.needsClick('A', 'c1', 1, 's', '', 3);
  w.e.clicked('c1', 'refused', 'not this one', 4);
  equal(from(w.e.next('B', 5)), 's');
  equal(w.row('c1').fails, 1);
});

test('one more file: a single free file is given, a folder, a protected file and a fourth one are not', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['src/a.ts'], { rely: ['src/r.ts'] });
  w.card('c2', ['lib/deep/b.ts']);
  w.e.next('A', 1);
  const need = (path: string): string => {
    const result = w.e.need('A', 'c1', 1, path, 2);
    return code(result) || note(result) || 'yours';
  };
  equal(need('src/a.ts'), 'already yours');
  for (const folder of ['.', 'src/', 'src', 'lib/deep', '../x', 'a\\']) equal(need(folder), 'NOT_A_FILE', folder);
  equal(need('package.json'), 'PROTECTED');
  equal(need('src/r.ts'), 'yours');
  equal(need('src/two.ts'), 'yours');
  equal(need('src/Two.ts'), 'already yours');
  equal(need('src/three.ts'), 'yours');
  equal(need('src/four.ts'), 'TOO_MANY');
  equal(w.e.db.has("select 1 from locks where card = 'c1' and kind = 'rely'"), false, 'what it only read it may now change');
  w.e.protect(['notes.md'], 3);
  equal(need('notes.md'), 'PROTECTED');
});

test('a card that is given back after a file was refused goes to the planner at once', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  equal(code(w.e.need('A', 'c1', 1, 'package.json', 2)), 'PROTECTED');
  w.e.giveBack('A', 'c1', 1, 'It needs package.json.', 'half', 3);
  equal(w.row('c1').state, 'stopped');
  equal(w.e.asks(4).planJob, 'card:c1');
});

test('a card that two chats gave back goes to the planner, although a third one is here', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.giveBack('A', 'c1', 1, '', null, 2);
  equal(w.row('c1').state, 'ready');
  equal(cardIn(w.e.next('B', 3)), 'c1');
  w.e.giveBack('B', 'c1', 2, '', null, 4);
  equal(w.row('c1').state, 'stopped');
  notEqual(cardIn(w.e.next('C', 5)), 'c1');
});

test('the owner may review a card too, as long as nobody has decided', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  equal(code(w.e.ownerJudge('c1', 'approve', '', 1)), 'NOT_OPEN');
  w.e.next('A', 1);
  w.handIn('A', 'c1', 1, 's', 2);
  w.e.next('B', 3);
  ok(w.e.ownerJudge('c1', 'approve', 'fine', 4).ok);
  equal(w.row('c1').state, 'merging');
  equal(code(w.e.judge('B', 'c1', 1, 's', 'changes', '', 5)), 'STALE');
});
