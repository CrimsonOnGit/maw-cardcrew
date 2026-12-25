// A project without a check gets its first one from a plan. The owner may say yes to it early, late or not at all.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fine, FILES, withCrew, wrong, type Crew } from './crew.ts';
import { fresh, planned, type World } from './world.ts';

const CHECK = 'node check.js';

/** Two cards, and the first one creates the check. Nobody has said yes to it yet. */
const plan = (w: World, now: number): void =>
  void w.plan('', [planned('C1', ['check.js']), planned('C2', ['feat/a.js'], { after: ['C1'] })], now, { proposes: { check: CHECK } });
const accept = ({ e }: World, now: number, yes = true): void => ok(e.acceptCommands(e.asks(now).commands!, yes, now).ok);
/** Built and approved, so it waits in the merge line. */
async function enter(crew: Crew, id: string, files: Record<string, string>): Promise<void> {
  const { db } = crew.w.e,
    sha = await crew.p.commit(files);
  db.run("update cards set state = 'merging', try = 1, sha = ? where id = ?", sha, id);
  db.run("insert into line(card, try, sha, state) values(?, 1, ?, 'waiting')", id, sha);
}
/** The card that creates the check has landed before the owner looked at the command. */
const late = (first: string, work: (crew: Crew) => Promise<void>): (() => Promise<void>) =>
  withCrew(
    async (crew) => {
      plan(crew.w, crew.now);
      await enter(crew, 'C1', { 'check.js': first });
      await crew.run();
      equal(crew.state('C1'), 'done');
      deepEqual(crew.ran, [], 'nobody has allowed the command yet');
      accept(crew.w, crew.now);
      await work(crew);
    },
    { check: '' },
  );

describe('the first check', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'accepted late, it counts for every card from then on, although the card that creates it has landed',
    late(`${FILES['check.js']}// the first check\n`, async (crew) => {
      await crew.run();
      deepEqual([crew.w.e.db.text('check'), crew.w.e.db.text('new_check'), crew.broken], [CHECK, '', false]);
      await enter(crew, 'C2', { 'feat/a.js': wrong });
      await crew.run();
      equal(crew.state('C2'), 'ready');
      await enter(crew, 'C2', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.state('C2'), 'done');
    }),
  );
  test(
    'accepted late, and main does not pass it: main is repaired, and no card is blamed',
    late('process.exit(1);\n', async (crew) => {
      await enter(crew, 'C2', { 'feat/a.js': fine });
      await crew.run();
      deepEqual([crew.broken, crew.state('C2'), crew.w.e.asks(crew.now).planJob], [true, 'merging', 'repair']);
      await crew.approved('R1', { 'check.js': FILES['check.js'] }, { repair: 1 });
      await crew.run();
      deepEqual([crew.broken, crew.state('R1', 'C2')], [false, 'done done']);
    }),
  );
  test('accepted while its card has been tested but has not landed yet, it counts too', async () => {
    const w = fresh('A', 'B');
    w.e.tick(0);
    plan(w, 1);
    const job = w.e.next('A', 2);
    equal(job.kind === 'work' && job.card, 'C1');
    w.handIn('A', 'C1', 1, w.repo.commit(), 3);
    w.review('B', true, 4);
    w.e.lineResult(await w.e.lineBuild(w.repo, 5, 5), true, '', 5); // there was nothing to check
    accept(w, 6);
    equal(w.e.db.text('check'), '', 'the card that creates it is still on its way');
    await w.e.lineFinish(w.repo, 7);
    deepEqual([w.e.db.text('check'), w.e.db.text('new_check'), w.e.db.number('test_main')], [CHECK, '', 1]);
  });
  test('refused, it never counts', async () => {
    const w = fresh('A', 'B');
    plan(w, 1);
    await w.build('C1', 2);
    accept(w, 3, false);
    deepEqual([w.e.db.text('check'), w.e.db.text('new_check'), w.e.db.number('test_main')], ['', '', 0]);
  });
});
