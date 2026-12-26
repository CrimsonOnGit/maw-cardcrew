// The merge line with real git and real checks: what lands and what goes back.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { CHECK, fine, withCrew, wrong, type Crew } from './crew.ts';
import { read } from './repo.ts';
import { card, join, TRY } from './plans.ts';
import { freePort } from './ports.ts';
import { cardIn, code, feature, planned } from './world.ts';

describe('landing', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'an approved card is tested on top of main, lands, and arrives in the folder of the owner',
    withCrew(async (crew) => {
      const before = await crew.main(),
        sha = await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.state('C1'), 'done');
      equal(await read(crew.p.root, 'feat/a.js'), fine);
      equal(crew.line.folder?.state, 'updated');
      equal(await crew.p.ask('log', '-1', '--format=%P', 'main'), `${before} ${sha}`);
      equal(await crew.p.ask('log', '-1', '--format=%B', 'main'), 'C1: Card C1\n\nCard: C1\nMade-by: A\nReviewed-by: B');
      equal(crew.w.e.db.text('main'), await crew.main());
      deepEqual(crew.ran, [CHECK]);
      ok(crew.overtakes, 'the merge line does not queue behind the checks of hand-ins');
      deepEqual(await crew.left(), [], 'nothing of the test stays');
      equal(await crew.line.tick(), false, 'then there is nothing to do');
    }),
  );
  test(
    'a check finds the packages that are installed in the project, and leaves nothing behind for the next one',
    withCrew(
      async (crew) => {
        await crew.write({ 'node_modules/left/index.js': 'module.exports = 1;\n' });
        for (const id of ['C1', 'C2']) await crew.approved(id, { [`feat/${id}.js`]: fine });
        await crew.run();
        equal(crew.state('C1', 'C2'), 'done done');
      },
      { check: `test ! -e made.txt && echo x > made.txt && node -e "require('left')"` },
    ),
  );
  test(
    'cards that are fine alone and wrong together: the later one goes back, and nobody has to pay for the first time',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'lib/words.js': `exports.greet = (name) => 'Hello ' + name;\n` });
      await crew.approved('C2', { 'feat/a.js': `const { hello } = require('../lib/words.js');\nexports.run = () => hello('x');\n` });
      await crew.approved('C3', { 'feat/b.js': fine });
      await crew.run();
      equal(crew.state('C1', 'C2', 'C3'), 'done ready done');
      equal(crew.w.row('C2').fails, 0);
      equal(crew.w.row('C2').back_why, 'merge failed');
      match(crew.output('C2'), /^The check failed\.\nCommand: node check\.js\n[^]*hello is not a function/);
      ok(!crew.broken);
      deepEqual(crew.ran, [CHECK, CHECK, CHECK, CHECK, CHECK], 'one, two for the card that fails, one for main, one');
    }),
  );
  test(
    'a check that fails only once does not send a card back',
    withCrew(async (crew) => {
      const file = crew.outside('again');
      crew.use({ check: `test -e "${file}" || { touch "${file}"; exit 1; }` });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.state('C1'), 'done');
    }),
  );
  test(
    'a check that never ends is stopped, and the card hears why',
    withCrew(async (crew) => {
      crew.use({ check: `test ! -e feat/a.js || node -e "console.log('so far'); setInterval(() => {}, 1000)"` });
      crew.w.e.db.set('limit_check', 2);
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.state('C1'), 'ready');
      match(crew.output('C1'), /^The check was stopped after 2 seconds\.\nCommand: .*\nso far$/);
    }),
  );
  test(
    'only the end of a long output is kept',
    withCrew(async (crew) => {
      crew.use({ check: `test ! -e feat/a.js || { node -e "console.log('x'.repeat(9000) + 'the end')"; exit 1; }` });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok(crew.output('C1').length < 3300);
      match(crew.output('C1'), /x{2900,}the end$/);
    }),
  );
  test(
    'a card that does not fit into the newest version goes back without a failed round, and the next one lands',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'cli.js': 'one\n' });
      await crew.approved('C2', { 'cli.js': 'two\n' });
      await crew.approved('C3', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.state('C1', 'C2', 'C3'), 'done ready done');
      equal(crew.w.row('C2').back_why, 'text conflict');
      equal(crew.w.row('C2').fails, 0);
    }),
  );
});

describe('proofs', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'a finished feature has to go on working, or the card stays out',
    withCrew(async (crew) => {
      crew.finished('hello', 'node cli.js', 'Hello Zoë');
      await crew.approved('C1', { 'lib/words.js': `exports.hello = (name) => 'Bye ' + name;\n` });
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      equal(crew.state('C1', 'C2'), 'ready done');
      equal(
        crew.output('C1'),
        'The proof of card hello1 (hello1) does not show the expected text.\nCommand: node cli.js\nExpected in the output: Hello Zoë\nBye Zoë',
      );
    }),
  );
  test(
    'the old proof of a feature that is being rebuilt no longer counts, and the new one has to pass',
    withCrew(async (crew) => {
      crew.finished('hello', 'node cli.js', 'Hello Zoë');
      crew.w.plan('', [planned('C5', ['lib/words.js'], { proof: { run: 'node cli.js', expect: 'Good day' } })], crew.now, {
        features: [feature('hello', 'C5')],
      });
      await crew.approved('C1', { 'lib/words.js': `exports.hello = (name) => 'Bye ' + name;\n` });
      await crew.approved('C2', { 'cli.js': `console.log('Bye');\n` }, { proof_cmd: 'node cli.js', proof_text: 'Good day' });
      await crew.run();
      equal(crew.state('C1', 'C2'), 'done ready');
      match(crew.output('C2'), /^The proof of card C2 \(Card C2\).*\n.*\nExpected in the output: Good day\nBye$/);
    }),
  );
  test(
    'a proof may show how a mistake is reported, on several lines, but it has to come to an end',
    withCrew(async (crew) => {
      crew.w.e.db.set('limit_proof', 2);
      const print = (more: string): string => `node -e "console.log('no such'); console.error('unit'); ${more}"`;
      await crew.approved('C1', { 'feat/a.js': fine }, { proof_cmd: print('process.exitCode = 3'), proof_text: 'no such\r\nunit' });
      await crew.approved('C2', { 'feat/b.js': fine }, { proof_cmd: print('setInterval(() => {}, 1000)'), proof_text: 'no such\nunit' });
      await crew.run();
      equal(crew.state('C1', 'C2'), 'done ready');
      match(crew.output('C2'), /^The proof of card C2 \(Card C2\) was stopped after 2 seconds\./);
    }),
  );
  test(
    'a second try begins only when nothing of the first one is running any more',
    withCrew(async (crew) => {
      crew.runner.atOnce = 2;
      const port = await freePort(),
        flag = JSON.stringify(crew.outside('tried'));
      // The first time the other proof has the port already, and it keeps it for a while.
      crew.w.e.db.set('limit_proof', 20);
      const late = `const fs = require('fs'), first = !fs.existsSync(${flag});
        fs.writeFileSync(${flag}, '');
        setTimeout(() => require('net').createServer().listen(${port}, '127.0.0.1', function () { console.log('served'); this.close(); }), first ? 1500 : 0);`;
      const long = `require('net').createServer().listen(${port}, '127.0.0.1', function () { setTimeout(() => { console.log('served'); this.close(); }, 4000); });`;
      await crew.approved('C1', { 'late.cjs': late, 'long.cjs': long });
      crew.finished('one', 'node late.cjs', 'served');
      crew.finished('two', 'node long.cjs', 'served');
      await crew.run();
      ok(!crew.broken, crew.w.e.db.text('broken_output'));
      equal(crew.state('C1'), 'done', crew.output('C1'));
    }),
  );
  test(
    'proofs that need the same port do not break the project: they run one after the other from then on',
    withCrew(async (crew) => {
      crew.runner.atOnce = 2; // also on a PC with two cores
      const port = await freePort();
      const serve = `node -e "require('net').createServer().listen(${port}, '127.0.0.1', function () { setTimeout(() => { console.log('served'); this.close(); }, 700); })"`;
      crew.finished('one', serve, 'served');
      crew.finished('two', serve, 'served');
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      ok(!crew.broken);
      equal(crew.state('C1', 'C2'), 'done done', crew.output('C1') + crew.output('C2'));
      equal(crew.ran.filter((command) => command === serve).length, 6, 'twice for the first card, once for the second');
    }),
  );
});

describe('the check of the project', { concurrency: 4, timeout: 60_000 }, () => {
  const passed = (crew: Crew, id: string): string => crew.w.e.db.one<{ passed_with: string }>('select passed_with from line where card = ?', id)!.passed_with;
  /** A plan brings a new check, and the owner says yes to it. */
  const proposes = (crew: Crew, check: string, ...cards: string[]): void => {
    crew.w.plan(
      '',
      cards.map((id) => planned(id, [`${id}.txt`])),
      crew.now,
      { proposes: { check } },
    );
    ok(crew.w.e.acceptCommands(crew.w.e.asks(crew.now).commands!, true, crew.now).ok);
  };
  /** The card of the plan is approved. */
  const enter = async (crew: Crew, id: string, files: Record<string, string>): Promise<void> => {
    const sha = await crew.p.commit(files);
    crew.w.e.db.run("update cards set state = 'merging', try = 1, sha = ? where id = ?", sha, id);
    crew.w.e.db.run("insert into line(card, try, sha, state) values(?, 1, ?, 'waiting')", id, sha);
  };

  test(
    'without one a card lands and is marked as not checked, but proofs count',
    withCrew(
      async (crew) => {
        crew.finished('hello', 'node cli.js', 'Hello Zoë');
        await crew.approved('C1', { 'feat/a.js': wrong });
        await crew.approved('C2', { 'cli.js': '\n' });
        await crew.run();
        equal(crew.state('C1', 'C2'), 'done ready');
        equal(passed(crew, 'C1'), '');
      },
      { check: '' },
    ),
  );
  test(
    'in a new project the first card creates it, and has to pass it',
    withCrew(
      async (crew) => {
        proposes(crew, 'node test.js', 'C1', 'C2');
        equal(crew.w.e.db.text('check'), '', 'it does not count yet');
        await enter(crew, 'C1', { 'test.js': 'process.exit(1);\n' });
        await crew.run();
        equal(crew.state('C1'), 'ready');
        ok(!crew.broken, 'main has nothing to do with it');
        deepEqual(crew.ran, ['node test.js', 'node test.js']);
        equal(crew.w.e.db.text('check'), '');
        await enter(crew, 'C1', { 'test.js': `console.log('fine');\n` });
        await crew.run();
        equal(crew.state('C1'), 'done');
        equal(crew.w.e.db.text('check'), 'node test.js');
        equal(crew.w.e.db.text('base'), '');
        await enter(crew, 'C2', { 'test.js': 'process.exit(1);\n' });
        await crew.run();
        equal(crew.state('C2'), 'ready');
      },
      { check: '' },
    ),
  );
  test(
    'the cards of a second plan wait for the first check too',
    withCrew(
      async (crew) => {
        crew.w.chat('P', 'planner');
        const { e } = crew.w,
          send = (id: string, check: string): void => {
            crew.now += 1;
            equal(e.next('P', crew.now).kind, 'plan');
            const { old, must, state } = e.planJob('P')!,
              cards = [card(id, [`${id}.js`], { feature: `f${id}`, proof: { run: 'echo shown', expect: 'shown' } })];
            const plan = join(old, { features: [{ id: `f${id}`, title: id, finish: id, try: TRY }], cards, check }, state, must, ['cli.js']);
            deepEqual(plan.problems, []);
            equal(code(e.sendPlan('P', plan, crew.now)), '');
            ok(e.approvePlan(crew.now).ok);
          };
        e.request('one', false, crew.now);
        send('C1', 'node test.js');
        ok(e.acceptCommands(e.asks(crew.now).commands!, true, crew.now).ok);
        e.request('two', false, crew.now);
        send('C2', '');
        equal(cardIn(e.next('A', crew.now)), 'C1');
        equal(e.next('B', crew.now).kind, 'wait', 'nothing can be tested yet');
        crew.w.e.db.run('delete from jobs');
        await enter(crew, 'C1', { 'test.js': '' });
        await crew.run();
        ok(['A', 'B'].map((chat) => cardIn(e.next(chat, crew.now))).includes('C2'), 'one of them tries the first feature');
      },
      { check: '' },
    ),
  );
  test(
    'a changed one counts from the first card that passes it, and until then the old one',
    withCrew(async (crew) => {
      proposes(crew, 'node new.js', 'C1', 'C2');
      await crew.approved('C3', { 'feat/a.js': fine });
      await crew.approved('C4', { 'feat/b.js': wrong });
      await crew.run();
      equal(crew.state('C3', 'C4'), 'done ready');
      equal(passed(crew, 'C3'), CHECK);
      match(crew.output('C4'), /Command: node check\.js/, 'the one that counts today');
      ok(!crew.broken);
      equal(crew.w.e.db.text('check'), CHECK);
      await enter(crew, 'C1', { 'new.js': '' });
      await crew.run();
      equal(crew.w.e.db.text('check'), 'node new.js');
      await crew.approved('C5', { 'feat/c.js': wrong });
      await crew.run();
      equal(crew.state('C5'), 'done', 'the old one is out of force');
    }),
  );
});
