// `crew check`: the check of the card, run on the folder as it is, without handing anything in.
import { deepEqual, equal, match } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CHECK, fine, withCrew, wrong, type Crew } from './crew.ts';
import { cardIn, code, heard, note } from './world.ts';

const SLOW = 'setInterval(() => {}, 1000);\n';
function deal(crew: Crew, check = CHECK): void {
  crew.w.card('C1', ['feat/a.js']);
  crew.w.e.db.run("update cards set check_cmd = ? where id = 'C1'", check);
  equal(cardIn(crew.w.e.next('A', crew.now)), 'C1');
}
const job = (crew: Crew) => crew.w.e.db.one<{ checking: number; bad_checks: number; last_sign: number }>('select * from jobs')!;
const running = async (crew: Crew, commands = 1): Promise<void> => {
  while (crew.ran.length < commands) await new Promise((done) => setTimeout(done, 20));
};

describe('the check that a chat asks for', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'a pass hands nothing in, and the chat hears it once',
    withCrew(async (crew) => {
      deal(crew);
      equal(code(crew.hand.check('A', 'C1', 1, await crew.p.commit({ 'feat/a.js': fine }))), '');
      equal(crew.w.e.next('A', crew.now).kind, 'checking');
      await crew.hand.idle();
      const answer = crew.w.e.next('A', crew.now);
      deepEqual([heard(answer), answer.kind, crew.state('C1')], ['passed C1 1', 'work', 'working']);
      equal(heard(crew.w.e.next('A', crew.now)), '');
      deepEqual(await crew.left('work'), []);
    }),
  );
  test(
    'a failure is told, and does not count as a failed hand-in',
    withCrew(async (crew) => {
      deal(crew);
      const sha = await crew.p.commit({ 'feat/a.js': wrong });
      for (let times = 0; times < 6; times++) {
        crew.hand.check('A', 'C1', 1, sha);
        await crew.hand.idle();
        const { told } = crew.w.e.next('A', crew.now);
        equal(told[0]!.what, 'failed');
        match(told[0]!.text!, /this does not work/);
      }
      deepEqual([crew.state('C1'), job(crew).bad_checks], ['working', 0]);
    }),
  );
  test(
    'a hand-in takes its place, but it never takes the place of a hand-in',
    withCrew(async (crew) => {
      deal(crew, 'node feat/a.js');
      const slow = await crew.p.commit({ 'feat/a.js': SLOW }),
        good = await crew.p.commit({ 'feat/a.js': fine });
      crew.hand.check('A', 'C1', 1, slow);
      await running(crew);
      equal(note(crew.hand.start('A', 'C1', 1, slow, true)), 'replaced', 'also with the same files');
      await running(crew, 2);
      equal(code(crew.hand.check('A', 'C1', 1, good)), 'CHECKING');
      crew.hand.start('A', 'C1', 1, good, true);
      await crew.hand.idle();
      equal(heard(crew.w.e.next('A', crew.now)), 'in C1 1');
    }),
  );
  test(
    'while it runs, the clock of the job stands still, but it is no sign of work',
    withCrew(async (crew) => {
      deal(crew, 'node feat/a.js');
      const { last_sign } = job(crew);
      const pass = (minutes: number): void => {
        for (let n = 0; n < minutes; n++) crew.w.e.tick((crew.now += 60));
      };
      pass(10);
      crew.hand.check('A', 'C1', 1, await crew.p.commit({ 'feat/a.js': SLOW }));
      await running(crew);
      pass(120);
      deepEqual(crew.w.e.overdue(crew.now), []);
      crew.hand.check('A', 'C1', 1, await crew.p.commit({ 'feat/a.js': fine }));
      await crew.hand.idle();
      equal(job(crew).last_sign, last_sign + 7200);
    }),
  );
  test(
    'it ends when the card is given back, and after a new start the chat is told to run it again',
    withCrew(async (crew) => {
      deal(crew, 'node feat/a.js');
      const slow = await crew.p.commit({ 'feat/a.js': SLOW });
      crew.hand.check('A', 'C1', 1, slow);
      await running(crew);
      crew.w.e.restarted(crew.now);
      const { told } = crew.w.e.next('A', crew.now);
      deepEqual(
        told.map(({ what, text }) => [what, text]),
        [['again', 'check']],
      );
      crew.hand.look();
      await crew.hand.idle();
      crew.hand.check('A', 'C1', 1, slow);
      await running(crew, 2);
      equal(code(crew.w.e.giveBack('A', 'C1', 1, 'it cannot be done', null, crew.now)), '');
      crew.hand.look();
      await crew.hand.idle();
      equal(crew.w.e.db.has("select 1 from saved where card = 'C1'"), false, 'what was only looked at is not kept');
      equal(code(crew.hand.check('A', 'C1', 1, slow)), 'STALE');
    }),
  );
  test(
    'what the next chats should know goes with the hand-in',
    withCrew(async (crew) => {
      deal(crew);
      crew.hand.start('A', 'C1', 1, await crew.p.commit({ 'feat/a.js': fine }), true, 'dates are UTC');
      await crew.hand.idle();
      deepEqual(crew.w.e.db.list('select note from tries'), ['dates are UTC']);
    }),
  );
});
