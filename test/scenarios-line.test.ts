// The merge line, a broken main, and the owner's own changes.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { M, cardIn, code, feature, fresh, from, joined, note, planned, type World } from './world.ts';

/** Built, checked and approved. */
function approved(w: World, card: string, sha: string, now: number, author = 'A', reviewer = 'B'): void {
  equal(cardIn(w.e.next(author, now)), card);
  w.handIn(author, card, w.row(card).try, sha, now);
  w.review(reviewer, true, now);
}

test('a card that is landing cannot be taken back', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  await w.e.lineBuild(w.repo, 1, 5);
  equal(code(w.e.takeBack('c1', null, 6)), 'LANDING');
});

test('a text conflict sends the card back without a failed round', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', 's1', 1);
  w.repo.merge = async () => null;
  deepEqual(await w.e.lineBuild(w.repo, 1, 5), []);
  equal(w.row('c1').state, 'ready');
  equal(w.row('c1').fails, 0);
  equal(w.row('c1').resume_sha, 's1');
});

test('the same approval again is answered with yes', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', 's1', 1);
  equal(note(w.e.judge('B', 'c1', 1, 's1', 'approve', '', 5)), 'repeat');
});

test("the first failure in the merge line is nobody's failed round, the second one is", async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  for (const [round, fails] of [
    [1, 0],
    [2, 1],
  ] as const) {
    approved(w, 'c1', w.repo.commit(), round * 10);
    w.e.lineResult(await w.e.lineBuild(w.repo, 1, round * 10), false, 'red', round * 10);
    equal(w.row('c1').fails, fails);
  }
});

test('cards that fail together are tested one by one, so that the right one goes back', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  approved(w, 'c2', w.repo.commit(), 2);
  const both = await w.e.lineBuild(w.repo, 4, 3);
  equal(both.length, 2);
  w.e.lineResult(both, false, 'red', 4);
  equal(w.row('c1').state, 'merging');
  equal((await w.e.lineBuild(w.repo, 1, 5)).length, 1);
});

test('a crash between moving main and noting it: the cards land once', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  w.e.lineResult(await w.e.lineBuild(w.repo, 1, 5), true, '', 5);
  const row = w.e.db.one<{ base: string; candidate: string }>('select base, candidate from line')!;
  await w.repo.move(row.base, row.candidate);
  equal(await w.e.lineFinish(w.repo, 6), 'landed');
  equal(w.row('c1').state, 'done');
  equal(w.repo.log.length, 2);
  equal(await w.e.lineFinish(w.repo, 7), 'nothing');
});

test('if main has moved meanwhile, everything is built and tested again', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  w.e.lineResult(await w.e.lineBuild(w.repo, 1, 5), true, '', 5);
  w.repo.log.push(w.repo.commit('o', w.repo.head));
  equal(await w.e.lineFinish(w.repo, 6), 'build again');
  equal(w.row('c1').state, 'merging');
  await w.land(7);
  equal(w.row('c1').state, 'done');
});

test('if git cannot move main, the owner hears why and nothing is lost', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  w.e.lineResult(await w.e.lineBuild(w.repo, 1, 5), true, '', 5);
  const move = w.repo.move.bind(w.repo);
  w.repo.move = async () => ({ failed: 'a.ts is open in another program' });
  deepEqual(await w.e.lineFinish(w.repo, 6), { failed: 'a.ts is open in another program' });
  w.repo.move = move;
  equal(await w.e.lineFinish(w.repo, 7), 'landed');
});

test('a merge result that comes too late does not take the card from its new chat', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', 's', 1);
  w.repo.merge = async () => {
    w.e.takeBack('c1', 's', 5);
    w.e.next('C', 6);
    return null;
  };
  await w.e.lineBuild(w.repo, 1, 7);
  equal(w.job('c1')?.chat, 'C');
});

test('a card taken back while the candidate is built is not part of it, and the others are built again', async () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  approved(w, 'c2', w.repo.commit(), 2);
  const merge = w.repo.merge.bind(w.repo);
  w.repo.merge = async (tip, sha, card) => {
    if (card === 'c2') w.e.takeBack('c1', null, 3);
    return merge(tip, sha);
  };
  deepEqual(await w.e.lineBuild(w.repo, 4, 3), []);
  equal(w.row('c1').state, 'ready');
  w.repo.merge = merge;
  equal((await w.e.lineBuild(w.repo, 4, 4)).length, 1);
});

test('once main works again, nobody plans its repair any more, and a late word about it does not stop the next repair', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.e.mainBroken('red', 1);
  equal(w.e.next('P', 2).kind, 'plan');
  w.e.mainFine(3);
  equal(code(w.e.sendPlan('P', joined([], { note: true, owner: ['Close the program on port 3000.'] }), 4)), 'STALE');
  const answer = w.e.next('P', 5);
  equal(answer.kind, 'wait');
  equal(answer.told[0]!.what, 'fine');
  w.e.mainBroken('red', 6);
  equal(w.e.planJob('P'), null);
  const again = w.e.next('P', 7);
  equal(again.kind === 'plan' && again.about, 'repair');
});

test('a broken main stops new work and blames nobody; the repair starts even if waiting work holds its file', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  const work = w.repo.commit();
  approved(w, 'c1', work, 1);
  w.e.next('C', 5);
  await w.e.lineBuild(w.repo, 1, 6);
  w.e.mainBroken('3 tests failed', 7);
  equal(w.e.next('A', 8).kind, 'wait');
  equal(w.e.asks(8).planJob, 'repair');
  equal(w.row('c1').fails, 0);
  w.plan('repair', [planned('fix', ['a.ts'])], 9);
  const [holder, ...others] = w.e.inTheWay();
  equal(others.length, 0);
  equal(holder!.card, 'c1');
  ok(w.e.clearWay('c1', holder!.try, null, 10).ok);
  equal(cardIn(w.e.next('A', 10)), 'fix');
  equal(w.row('c1').state, 'ready');
  equal(w.row('c1').resume_sha, work);
});

test('late work on an ordinary card does not get its card back while main is broken, but it is kept', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.pass(60, 22 * M);
  w.e.mainBroken('red', 23 * M);
  equal(code(w.e.startCheck('A', 'c1', 1, 's', true, 24 * M)), 'STALE');
  equal(w.row('c1').resume_sha, 's');
});

test('a card that only reads the same file as the repair goes on', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts'], { rely: ['base.ts'] });
  w.e.next('A', 1);
  w.e.mainBroken('red', 2);
  w.card('fix', ['z.ts'], { rely: ['base.ts'], ord: -1, repair: 1 });
  equal(w.e.inTheWay().length, 0);
  equal(code(w.e.clearWay('c1', 1, null, 3)), 'NOT_OPEN');
  equal(cardIn(w.e.next('B', 61)), 'fix');
});

test('the first repair that lands ends the repair mode, and ordinary work goes on', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.mainBroken('red', 1);
  w.plan('repair', [planned('fix', ['z.ts']), planned('fix2', ['y.ts'])], 2);
  approved(w, 'fix', w.repo.commit(), 3);
  await w.land(7);
  equal(w.row('fix').state, 'done');
  equal(w.row('fix2').repair, 0);
  equal(w.e.db.number('broken'), 0);
  equal(w.e.next('C', 10).kind, 'work');
});

test('a false alarm ends by itself when main passes again', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.mainBroken('red', 1);
  equal(w.e.next('A', 2).kind, 'wait');
  w.e.mainFine(600);
  equal(cardIn(w.e.next('A', 601)), 'c1');
  equal(w.e.asks(602).planJob, null);
});

test('if the cause lies outside the project, the planner writes a note, and nobody plans before the owner has looked at it', () => {
  const w = fresh('A', 'B', 'C');
  w.chat('P', 'planner');
  w.e.mainBroken('port 3000 is in use', 1);
  const job = w.e.next('P', 2);
  equal(job.kind === 'plan' && job.about, 'repair');
  equal(note(w.e.sendPlan('P', joined([], { note: true, owner: ['Close the program on port 3000.'] }), 3)), 'note');
  equal(w.e.next('P', 4).kind, 'wait');
  const asks = w.e.asks(5);
  ok(asks.note);
  equal(asks.planJob, null);
  equal(asks.list[0]!.text, 'Close the program on port 3000.');
  ok(w.e.noteDone(6).ok);
  equal(w.e.db.number('test_main'), 1, 'main is tested again');
  equal(w.e.asks(6).list.length, 0);
  equal(w.e.next('P', 7).kind, 'plan');
});

test('your own changes to a file that a card holds have to wait, others go at once', () => {
  const w = fresh('A');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  equal(code(w.e.land(['o'], ['a.ts'], false, 2)), 'BUSY');
  ok(w.e.land(['o'], ['b.ts'], false, 2).ok);
});

test('they can also wait for the file and then go by themselves', () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.card('c2', ['a.ts']);
  w.e.next('A', 1);
  equal(note(w.e.land(['o'], ['a.ts'], true, 3)), 'waits');
  w.pass(60, 16 * M);
  w.e.db.run('update jobs set last_sign = ?', 16 * M);
  w.e.giveBack('A', 'c1', 1, '', null, 16 * M);
  w.e.ownTurn(16 * M + 1);
  equal(w.row('own-1').state, 'merging');
  equal(w.e.next('B', 17 * M).kind, 'wait');
});

test('while main is broken your own change counts as a repair, also if it was already waiting', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.land([w.repo.commit('o')], ['a.ts'], true, 2);
  w.e.mainBroken('red', 60);
  w.e.giveBack('A', 'c1', 1, '', null, 70);
  w.e.ownTurn(80);
  w.e.land([w.repo.commit('o')], ['q.ts'], false, 85);
  equal((await w.e.lineBuild(w.repo, 4, 90)).length, 2);
});

test('while the crew is paused nobody gets a new job, but a running one may be finished', () => {
  const w = fresh('A', 'B');
  w.card('c1', ['a.ts']);
  w.e.next('A', 1);
  w.e.pause(true, 2);
  const answer = w.e.next('B', 3);
  equal(answer.kind === 'wait' && answer.why, 'paused');
  equal(w.e.next('A', 3).kind, 'work');
  ok(w.handIn('A', 'c1', 1, 's', 4).ok);
  w.e.pause(false, 5);
  equal(w.e.next('B', 6).kind, 'review');
});

test('while main is broken only repairs land, and afterwards the others are built again', async () => {
  const w = fresh('A', 'B', 'C');
  w.card('c1', ['a.ts']);
  approved(w, 'c1', w.repo.commit(), 1);
  await w.e.lineBuild(w.repo, 1, 2);
  w.e.mainBroken('red', 3);
  equal((await w.e.lineBuild(w.repo, 1, 4)).length, 0, 'only a repair may land now');
  w.e.mainFine(5);
  equal((await w.e.lineBuild(w.repo, 1, 6)).length, 1);
});

test('a feature is ready to be tried only when its finish card has landed', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('n1', ['a.ts']), planned('n2', ['b.ts'], { after: ['n1'] })], 1, { features: [feature('lengths', 'n2')] });
  await w.build('n1', 3);
  equal(w.feature('lengths').state, 'building');
  await w.build('n2', 5);
  equal(w.feature('lengths').state, 'test');
  equal(from(w.e.next('C', 6)), null);
});
