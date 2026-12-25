// When nothing may land any more until the owner has decided: git does not work, or somebody else has moved `main`.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fine, withCrew, wrong, type Crew } from './crew.ts';
import { code } from './world.ts';

/** Somebody pushes straight into the vault. */
async function push(crew: Crew, files: Record<string, string>): Promise<string> {
  const sha = await crew.p.commit(files);
  await crew.p.ask('update-ref', 'refs/heads/main', sha);
  return sha;
}

describe('git does not work', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'once is an accident, twice in a row stops the line, and the button lets it go on',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'feat/a.js': fine });
      const { vault } = crew.p,
        move = vault.move.bind(vault);
      let failures = 1;
      vault.move = async (from, to) => (failures-- > 0 ? { failed: 'git update-ref: the disk is full' } : move(from, to));
      await crew.run();
      equal(crew.state('C1'), 'done');
      equal(crew.line.stopped, null);
      failures = 2;
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      equal(crew.state('C2'), 'merging');
      deepEqual(crew.line.stopped, { why: 'git', text: 'git update-ref: the disk is full' });
      equal(await crew.line.tick(), false);
      equal(crew.state('C2'), 'merging', 'it waits for the owner');
      crew.line.go();
      equal(crew.line.stopped, null);
      await crew.run();
      equal(crew.state('C2'), 'done');
      equal(crew.w.e.db.count("select count(*) from events where type = 'line.stopped'"), 1);
    }),
  );
  test(
    'the same when it cannot build or lay out what is to be tested',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'feat/a.js': fine });
      const { vault } = crew.p,
        [merge, folder] = [vault.merge.bind(vault), vault.folder.bind(vault)];
      const fails = async (): Promise<never> => {
        throw new Error('no memory');
      };
      vault.merge = fails;
      await crew.run();
      deepEqual(crew.line.stopped, { why: 'git', text: 'no memory' });
      vault.merge = merge;
      vault.folder = fails;
      crew.line.go();
      await crew.run();
      deepEqual(crew.line.stopped, { why: 'git', text: 'no memory' });
      vault.folder = folder;
      crew.line.go();
      await crew.run();
      equal(crew.state('C1'), 'done');
    }),
  );
});

describe('somebody else has moved main', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'the line stops and names the unknown commits, also after a restart',
    withCrew(async (crew) => {
      await crew.run();
      await crew.approved('C1', { 'feat/a.js': fine });
      const first = await push(crew, { 'x.txt': 'x\n', 'dir/ü "1".txt': 'y\n' }),
        second = await push(crew, { 'y.txt': 'y\n' });
      for (let n = 0; n < 2; n++) {
        await crew.run();
        equal(crew.state('C1'), 'merging');
        const { stopped } = crew.line;
        ok(stopped?.why === 'moved');
        equal(stopped.main, second);
        equal(stopped.lost, false);
        deepEqual(
          stopped.commits.map((commit) => ({ ...commit })),
          [
            { sha: second, author: 'Zoë', title: 'from the other PC', files: ['y.txt'] },
            { sha: first, author: 'Zoë', title: 'from the other PC', files: ['dir/ü "1".txt', 'x.txt'] },
          ],
        );
        await crew.restart();
      }
    }),
  );
  test(
    '"Take them over": main is tested first, then the line goes on',
    withCrew(async (crew) => {
      await crew.run();
      const sha = await push(crew, { 'x.txt': 'x\n' });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      equal(crew.ran.length, 0);
      ok((await crew.line.adopt()).ok);
      equal(crew.w.e.db.text('main'), sha);
      equal(await crew.line.tick(), true);
      equal(crew.ran.length, 1);
      equal(await crew.main(), sha, 'nothing has landed yet');
      await crew.run();
      equal(crew.state('C1'), 'done');
      ok(await crew.has('x.txt'));
      equal(crew.line.folder?.state, 'updated');
      equal(code(await crew.line.adopt()), 'NOT_OPEN');
    }),
  );
  test(
    'without any card, what was taken over arrives in the folder of the owner once it has passed',
    withCrew(async (crew) => {
      await crew.run();
      await push(crew, { 'x.txt': 'x\n' });
      await crew.run();
      ok((await crew.line.adopt()).ok);
      ok(!crew.inRoot('x.txt'));
      await crew.run();
      ok(crew.inRoot('x.txt'));
      equal(crew.w.e.db.text('main'), await crew.main());
    }),
  );
  test(
    'if git cannot put main back, the question stays',
    withCrew(async (crew) => {
      await crew.run();
      const sha = await push(crew, { 'x.txt': 'x\n' });
      await crew.run();
      const move = crew.p.vault.move.bind(crew.p.vault);
      crew.p.vault.move = async () => ({ failed: 'the disk is full' });
      equal(code(await crew.line.restore()), 'STALE');
      equal(crew.line.stopped?.why, 'moved');
      crew.p.vault.move = move;
      ok((await crew.line.restore()).ok);
      ok((await crew.main()) !== sha);
    }),
  );
  test(
    'if what was taken over does not pass, it is a broken main and not the fault of a card',
    withCrew(async (crew) => {
      await crew.run();
      await push(crew, { 'feat/bad.js': wrong });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok((await crew.line.adopt()).ok);
      await crew.run();
      ok(crew.broken);
      equal(crew.state('C1'), 'merging');
      equal(crew.ran.length, 2);
    }),
  );
  test(
    '"Put main back": the unknown commits are kept under a name of their own',
    withCrew(async (crew) => {
      const before = await crew.main();
      await crew.run();
      const sha = await push(crew, { 'x.txt': 'x\n' });
      await crew.approved('C1', { 'feat/a.js': fine }, {}, before);
      await crew.run();
      ok((await crew.line.restore()).ok);
      equal(crew.line.stopped, null);
      equal(await crew.main(), before);
      equal(await crew.p.ask('for-each-ref', '--format=%(refname)', '--points-at', sha), `refs/crew/put-aside/${sha}`);
      await crew.run();
      equal(crew.state('C1'), 'done');
      ok(!(await crew.has('x.txt')));
      equal(code(await crew.line.restore()), 'NOT_OPEN');
    }),
  );
  test(
    'only what the owner has seen is taken over or put aside',
    withCrew(async (crew) => {
      await crew.run();
      await push(crew, { 'x.txt': 'x\n' });
      await crew.run();
      for (const button of ['adopt', 'restore'] as const) {
        const newest = await push(crew, { [`${button}.txt`]: 'x\n' });
        equal(code(await crew.line[button]()), 'STALE');
        ok(crew.line.stopped?.why === 'moved');
        equal(crew.line.stopped.main, newest, 'the list is new');
        equal(await crew.main(), newest);
      }
      equal(crew.line.stopped?.why === 'moved' && crew.line.stopped.commits.length, 3);
      ok((await crew.line.adopt()).ok);
    }),
  );
  test(
    'if what had landed is gone from main, it can only be put back',
    withCrew(async (crew) => {
      const before = await crew.main();
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      const landed = await crew.main();
      for (const broken of [before, '']) {
        if (broken) await crew.p.ask('update-ref', 'refs/heads/main', broken);
        else await crew.p.ask('update-ref', '-d', 'refs/heads/main');
        await crew.run();
        ok(crew.line.stopped?.why === 'moved');
        deepEqual(crew.line.stopped, { why: 'moved', main: broken, lost: true, commits: [] });
        equal(code(await crew.line.adopt()), 'NOT_OPEN');
        ok((await crew.line.restore()).ok);
        equal(await crew.main(), landed);
      }
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      equal(crew.state('C2'), 'done');
    }),
  );
  test(
    'moved while a card is being tested: nothing lands on top of it',
    withCrew(async (crew) => {
      const file = crew.outside('go');
      crew.use({ check: `touch "${file}.started"; while test ! -e "${file}"; do sleep 0.1; done` });
      await crew.approved('C1', { 'feat/a.js': fine });
      const work = crew.run(),
        started = async (): Promise<boolean> => (await import('node:fs')).existsSync(`${file}.started`);
      while (!(await started())) await new Promise((done) => setTimeout(done, 20));
      const sha = await push(crew, { 'x.txt': 'x\n' });
      await crew.write({ '../go': '' });
      await work;
      equal(await crew.main(), sha);
      equal(crew.state('C1'), 'merging');
      match(String(crew.line.stopped?.why), /moved/);
      ok((await crew.line.adopt()).ok);
      await crew.run();
      equal(crew.state('C1'), 'done');
    }),
  );
});
