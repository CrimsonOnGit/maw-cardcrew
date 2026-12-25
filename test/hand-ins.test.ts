// The check of what a chat hands in, and new packages: nothing of them runs before the owner has clicked.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { CHECK, fine, withCrew, wrong, type Crew } from './crew.ts';
import { cardIn, code, feature, heard, joined, note, planned } from './world.ts';

/** Chat A takes the card and hands this in. */
async function handIn(crew: Crew, id: string, files: Record<string, string>, chat = 'A'): Promise<string> {
  const job = crew.w.e.next(chat, crew.now);
  equal(cardIn(job), id);
  const sha = await crew.p.commit(files);
  equal(code(await crew.hand.start(chat, id, crew.w.row(id).try, sha, true)), '');
  return sha;
}
function deal(crew: Crew, id: string, files: string[], check = CHECK): void {
  crew.w.card(id, files);
  crew.w.e.db.run('update cards set check_cmd = ? where id = ?', check, id);
}
const review = (id: string, round = 1): string => path.join('.cardcrew', 'work', `${id}-${round}-review`);

const PACKAGES = JSON.stringify({ dependencies: { left: '1.0.0' } });
/** Installs "left" and leaves a trace outside the project, so that a test can see whether anything ran. */
const setup = (crew: Crew): string =>
  `echo ran >> "${crew.outside('setup')}" && mkdir -p node_modules/left && echo "module.exports = 1;" > node_modules/left/index.js`;
const setups = async (crew: Crew): Promise<number> => (await readFile(crew.outside('setup'), 'utf8').catch(() => '')).split('\n').length - 1;
const usesLeft = `const left = require('left');\nexports.run = () => { if (left !== 1) throw new Error('left'); };\n`;

describe('the check of a hand-in', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'a pass brings the card into review, and its folder is there for the reviewer',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['feat/a.js']);
      const sha = await handIn(crew, 'C1', { 'feat/a.js': fine });
      equal(crew.w.e.next('A', crew.now).kind, 'checking');
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
      equal(heard(crew.w.e.next('A', crew.now)), 'in C1 1');
      equal(await readFile(path.join(crew.p.root, review('C1'), 'feat/a.js'), 'utf8'), fine);
      equal(note(await crew.hand.start('A', 'C1', 1, sha, true)), 'repeat');
      deepEqual(crew.ran, [CHECK]);
    }),
  );
  test(
    'a card that is only reviewed needs no check, however the planner spells that',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['docs/a.md'], ' Review ONLY ');
      await handIn(crew, 'C1', { 'docs/a.md': 'Hello\n' });
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
      deepEqual(crew.ran, []);
    }),
  );
  test(
    'a failure goes back to the same chat with the end of the output',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['feat/a.js']);
      await handIn(crew, 'C1', { 'feat/a.js': wrong });
      await crew.hand.idle();
      const { told } = crew.w.e.next('A', crew.now);
      equal(told[0]!.what, 'failed');
      match(told[0]!.text!, /^The check failed\.\nCommand: node check\.js\n[^]*this does not work/);
      ok(!crew.inRoot(review('C1')));
    }),
  );
  test(
    'a newer hand-in takes the place of the one that is being checked, and its folder holds the newer files',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['feat/a.js'], 'node feat/a.js');
      await handIn(crew, 'C1', { 'feat/a.js': 'setInterval(() => {}, 1000);\n' });
      while (!crew.ran.length) await new Promise((done) => setTimeout(done, 20));
      const second = await crew.p.commit({ 'feat/a.js': fine });
      equal(note(await crew.hand.start('A', 'C1', 1, second, true)), 'replaced');
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
      equal(crew.w.row('C1').sha, second);
      equal(await readFile(path.join(crew.p.root, review('C1'), 'feat/a.js'), 'utf8'), fine);
    }),
  );
  test(
    'there is nothing to send back while the check of a chat is running, and it goes on',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['feat/a.js'], 'sleep 1');
      await handIn(crew, 'C1', { 'feat/a.js': fine });
      while (!crew.ran.length) await new Promise((done) => setTimeout(done, 20));
      equal(code(await crew.hand.refuse('C1', 'no')), 'NOT_OPEN');
      equal(code(await crew.hand.allow('C1')), 'NOT_OPEN');
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
    }),
  );
  test(
    'a card that only reading can judge goes straight into review',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['text.md'], 'review only');
      await handIn(crew, 'C1', { 'text.md': 'x\n' });
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
      deepEqual(crew.ran, []);
      ok(crew.inRoot(`${review('C1')}/text.md`));
    }),
  );
  test(
    'if git fails, the chat is asked to hand in again',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['feat/a.js']);
      const folder = crew.p.vault.folder.bind(crew.p.vault);
      crew.p.vault.folder = async () => {
        throw new Error('the disk is full');
      };
      const sha = await handIn(crew, 'C1', { 'feat/a.js': fine });
      await crew.hand.idle();
      crew.p.vault.folder = folder;
      const answer = crew.w.e.next('A', crew.now);
      equal(heard(answer), 'again C1 1');
      equal(cardIn(answer), 'C1');
      equal(code(await crew.hand.start('A', 'C1', 1, sha, true)), '');
      await crew.hand.idle();
      equal(crew.state('C1'), 'review');
    }),
  );
});

describe('new packages', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'they wait for the click while the chat goes on, then setup runs in every folder that needs it, and never in that of the owner',
    withCrew(async (crew) => {
      crew.use({ setup: setup(crew) });
      await crew.run();
      deal(crew, 'C1', ['package.json', 'feat/a.js']);
      deal(crew, 'C2', ['feat/b.js']);
      await handIn(crew, 'C1', { 'package.json': PACKAGES, 'feat/a.js': usesLeft });
      await crew.hand.idle();
      deepEqual(crew.ran, [], 'nothing of it has run');
      equal(crew.w.row('C1').click, 1);
      deepEqual(crew.w.e.asks(crew.now).clicks, ['C1']);
      deepEqual(await crew.hand.newPackages('C1'), [{ file: 'package.json', entry: 'left 1.0.0' }]);
      const next = crew.w.e.next('A', crew.now);
      equal(heard(next), 'click C1 1');
      equal(cardIn(next), 'C2', 'the chat has something else to do');
      equal(crew.w.e.next('B', crew.now).kind, 'wait', 'and nobody reviews it yet');

      ok((await crew.hand.allow('C1')).ok);
      equal(code(await crew.hand.allow('C1')), 'NOT_OPEN');
      deepEqual(crew.w.e.asks(crew.now).clicks, []);
      await crew.hand.idle();
      equal(await setups(crew), 1);
      equal(crew.w.row('C1').click, 0);
      ok(crew.w.review('B', true, crew.now).ok);
      await crew.run();
      equal(crew.state('C1'), 'done');
      equal(await setups(crew), 2);
      ok(!crew.inRoot('node_modules'));
      await crew.approved('C3', { 'feat/c.js': fine });
      await crew.run();
      equal(await setups(crew), 3, 'as long as the folder of the owner does not have them');
    }),
  );
  test(
    'a no, or a check that fails after the yes, is a failed round, and the packages are gone',
    withCrew(async (crew) => {
      crew.use({ setup: setup(crew) });
      await crew.run();
      deal(crew, 'C1', ['package.json', 'feat/a.js']);
      await handIn(crew, 'C1', { 'package.json': PACKAGES, 'feat/a.js': wrong });
      await crew.hand.idle();
      ok((await crew.hand.refuse('C1', 'Please without a package.')).ok);
      equal(crew.state('C1'), 'ready');
      equal(crew.w.row('C1').fails, 1);
      equal(crew.w.e.db.one<{ text: string }>('select text from reviews')!.text, 'Please without a package.');
      equal(code(await crew.hand.refuse('C1', '')), 'NOT_OPEN');
      equal(await setups(crew), 0);

      await handIn(crew, 'C1', { 'package.json': PACKAGES, 'feat/a.js': wrong });
      await crew.hand.idle();
      ok((await crew.hand.allow('C1')).ok);
      await crew.hand.idle();
      equal(crew.state('C1'), 'ready');
      equal(crew.w.row('C1').fails, 2);
      match(crew.w.e.db.list('select text from reviews order by n').at(-1)!, /^The check failed\./);
      deepEqual(await crew.left('work'), []);
    }),
  );
  test(
    'what was allowed once needs no second click, and neither does a list without packages or with fewer',
    withCrew(
      async (crew) => {
        await crew.run();
        const lists: Record<string, string>[] = [
          { 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'node check.js' }, dependencies: { old: '1.0.0', older: '1.0.0' } }) },
          { 'package.json': JSON.stringify({ dependencies: { older: '1.0.0' } }), 'web/package.json': '{ "type": "module" }' },
        ];
        for (const [n, files] of lists.entries()) {
          deal(crew, `C${n}`, Object.keys(files));
          await handIn(crew, `C${n}`, files);
          await crew.hand.idle();
          equal(crew.w.row(`C${n}`).click, 0, `C${n}`);
          ok(crew.w.e.ownerJudge(`C${n}`, 'approve', '', crew.now).ok);
          await crew.run();
          equal(crew.state(`C${n}`), 'done');
        }
        const files = { 'web/package.json': PACKAGES };
        deal(crew, 'C5', Object.keys(files));
        await handIn(crew, 'C5', files, 'C');
        await crew.hand.idle();
        equal(crew.w.row('C5').click, 1);
        ok((await crew.hand.allow('C5')).ok);
        await crew.hand.idle();
        ok(crew.w.e.ownerJudge('C5', 'changes', 'more', crew.now).ok);
        await handIn(crew, 'C5', files, 'C');
        await crew.hand.idle();
        equal(crew.w.row('C5').click, 0);
        equal(crew.state('C5'), 'review');
      },
      { files: { 'check.js': '', 'package.json': JSON.stringify({ dependencies: { old: '1.0.0', older: '1.0.0' } }) } },
    ),
  );
  test(
    'packages that have changed on main since the card started are not the fault of the card',
    withCrew(
      async (crew) => {
        await crew.run();
        const start = await crew.main();
        deal(crew, 'C1', ['feat/a.js']);
        await crew.approved('C9', { 'package.json': '{}' });
        await crew.run();
        equal(cardIn(crew.w.e.next('A', crew.now)), 'C1');
        ok((await crew.hand.start('A', 'C1', 1, await crew.p.commit({ 'feat/a.js': fine }, start), true)).ok);
        await crew.hand.idle();
        equal(crew.w.row('C1').click, 0);
      },
      { files: { 'check.js': '', 'package.json': PACKAGES } },
    ),
  );
  test(
    'a yes is not forgotten when everything is restarted in the middle of it',
    withCrew(async (crew) => {
      const file = crew.outside('started');
      crew.use({ setup: `test -e "${file}" || { touch "${file}"; sleep 60; }` });
      await crew.run();
      deal(crew, 'C1', ['package.json']);
      await handIn(crew, 'C1', { 'package.json': PACKAGES });
      await crew.hand.idle();
      ok((await crew.hand.allow('C1')).ok);
      while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20));
      await crew.restart();
      equal(crew.state('C1'), 'review');
      equal(crew.w.e.next('B', crew.now).kind, 'wait');
      crew.hand.resume();
      await crew.hand.idle();
      equal(crew.w.e.next('B', crew.now).kind, 'review');
    }),
  );
  test(
    'if the card is taken back during the check after the yes, that check says nothing about the next try',
    withCrew(async (crew) => {
      const file = crew.outside('started');
      crew.use({ setup: `touch "${file}"; sleep 1` });
      await crew.run();
      deal(crew, 'C1', ['package.json']);
      await handIn(crew, 'C1', { 'package.json': PACKAGES });
      await crew.hand.idle();
      ok((await crew.hand.allow('C1')).ok);
      while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20));
      ok(crew.w.e.takeBack('C1', null, crew.now).ok);
      const job = crew.w.e.next('A', crew.now);
      equal(cardIn(job), 'C1');
      const sha = await crew.p.commit({ 'package.json': JSON.stringify({ dependencies: { left: '2.0.0' } }) });
      ok(crew.w.e.startCheck('A', 'C1', 2, sha, true, crew.now).ok);
      ok(crew.w.e.needsClick('A', 'C1', 2, sha, '', crew.now).ok);
      await crew.hand.idle();
      equal(crew.w.row('C1').click, 1);
      equal(crew.state('C1'), 'review');
    }),
  );
  test(
    'if git fails after the yes, the owner is asked once more',
    withCrew(async (crew) => {
      await crew.run();
      deal(crew, 'C1', ['package.json']);
      await handIn(crew, 'C1', { 'package.json': PACKAGES });
      await crew.hand.idle();
      const folder = crew.p.vault.folder.bind(crew.p.vault);
      crew.p.vault.folder = async () => {
        throw new Error('the disk is full');
      };
      ok((await crew.hand.allow('C1')).ok);
      await crew.hand.idle();
      equal(crew.w.row('C1').click, 1);
      crew.p.vault.folder = folder;
      ok((await crew.hand.allow('C1')).ok);
      await crew.hand.idle();
      equal(crew.w.e.next('B', crew.now).kind, 'review');
    }),
  );
  test(
    'a protected file that the owner has not seen waits too, and nothing of it runs',
    withCrew(async (crew) => {
      deal(crew, 'C1', ['.github/x.yml']);
      crew.w.e.db.run('update cards set guarded = 1');
      await handIn(crew, 'C1', { '.github/x.yml': 'x\n' });
      await crew.hand.idle();
      equal(crew.w.row('C1').click, 1);
      deepEqual(crew.ran, []);
      ok((await crew.hand.allow('C1')).ok);
      await crew.hand.idle();
      equal(crew.w.row('C1').click, 0);
      equal(crew.w.e.next('B', crew.now).kind, 'review');
    }),
  );
  test(
    'setup also runs without new packages if every new folder needs it, and its failure is named',
    withCrew(async (crew) => {
      crew.use({ setup: `test ! -e feat/b.js || { echo "no network"; exit 1; }; echo x > made.txt`, check: 'test -e made.txt' });
      crew.w.e.db.set('setup_always', 1);
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      equal(crew.state('C1', 'C2'), 'done ready');
      match(crew.output('C2'), /^Setup failed\.\nCommand: .*\nno network$/);
    }),
  );
});

describe('the proof of something that does not work', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'has to fail today, or it does not show the fault',
    withCrew(async (crew) => {
      ok(await crew.hand.proofFailsToday({ run: 'node cli.js', expect: 'Good day' }));
      ok(!(await crew.hand.proofFailsToday({ run: 'node cli.js', expect: 'Hello Zoë' })));
      deepEqual(await crew.left('proof'), []);
    }),
  );
  test(
    'a plan for a broken feature, or for a report, is looked at in this way',
    withCrew(async (crew) => {
      crew.w.chat('P', 'planner');
      crew.w.plan('', [planned('C1', ['cli.js'], { proof: { run: 'node cli.js', expect: 'Hello' } })], crew.now, { features: [feature('hello', 'C1')] });
      const plan = (expect: string) =>
        joined(
          [
            planned('C2', ['lib/words.js'], { proof: { run: 'node cli.js', expect } }),
            planned('C3', ['x.js'], { proof: { run: 'node cli.js', expect: 'Hello' } }),
          ],
          {
            features: [feature('hello', 'C2'), feature('other', 'C3')],
          },
        );
      crew.w.e.db.run("update cards set state = 'done'");
      crew.w.e.db.run("update features set state = 'try'");
      ok(crew.w.e.feature('hello', false, 'It should say good day.', crew.now).ok);
      equal(crew.w.e.next('P', crew.now).kind, 'plan');
      deepEqual(await crew.hand.notShown('P', plan('Hello')), [
        'C2: its proof does not show the fault. "node cli.js" prints "Hello" today already. Choose one that fails now and passes after the repair.',
      ]);
      deepEqual(await crew.hand.notShown('P', plan('Good day')), []);
      deepEqual(await crew.hand.notShown('A', plan('Hello')), [], 'a chat without such a job');
      crew.w.e.db.run('delete from requests');
      crew.w.e.db.run('delete from jobs');
      ok(crew.w.e.report('It is slow.', [], '', crew.now).ok);
      equal(crew.w.e.next('P', crew.now).kind, 'plan');
      equal((await crew.hand.notShown('P', plan('Good day'))).length, 1, 'here every repaired feature counts');
    }),
  );
});
