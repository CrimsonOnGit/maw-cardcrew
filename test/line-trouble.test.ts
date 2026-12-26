// The merge line with real git and real checks: a broken `main`, crashes, and the folder of the owner.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import path from 'node:path';
import { describe, test } from 'node:test';
import { CHECK, fine, withCrew, wrong } from './crew.ts';
import { git, hold, read, windows } from './repo.ts';

describe('main is broken', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'red from the start: nobody is blamed, only the repair lands, and then the others follow',
    withCrew(
      async (crew) => {
        await crew.approved('C1', { 'feat/a.js': fine });
        await crew.run();
        equal(crew.state('C1'), 'merging');
        ok(crew.broken);
        match(crew.w.e.db.text('broken_output'), /^The check failed\.\nCommand: node check\.js\n[^]*this does not work/);
        deepEqual(crew.ran, [CHECK, CHECK, CHECK, CHECK], 'the card twice and main twice');
        await crew.run();
        equal(crew.ran.length, 4, 'nothing is tested again right away');
        await crew.approved('R1', { 'feat/bad.js': fine }, { repair: 1 });
        await crew.run();
        equal(crew.state('R1', 'C1'), 'done done');
        ok(!crew.broken);
      },
      { files: { 'check.js': `for (const file of require('fs').readdirSync('feat')) require('./feat/' + file).run();\n`, 'feat/bad.js': wrong } },
    ),
  );
  test(
    'a repair that does not help goes back like any other card',
    withCrew(async (crew) => {
      await crew.p.land({ 'feat/bad.js': wrong });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok(crew.broken);
      await crew.approved('R1', { 'feat/b.js': fine }, { repair: 1 });
      await crew.run();
      equal(crew.state('R1', 'C1'), 'ready merging');
      ok(crew.broken);
    }),
  );
  test(
    'a port in use looks like a broken project, and once the port is free it ends by itself',
    withCrew(async (crew) => {
      const server = createServer().listen(0, '127.0.0.1');
      await once(server, 'listening');
      const { port } = server.address() as { port: number };
      try {
        crew.use({ check: `node -e "require('net').createServer().listen(${port}, '127.0.0.1', function () { this.close(); })"` });
        await crew.approved('C1', { 'feat/a.js': fine });
        await crew.run();
        ok(crew.broken);
        match(crew.w.e.db.text('broken_output'), /EADDRINUSE/);
      } finally {
        server.close();
        await once(server, 'close');
      }
      const before = crew.ran.length;
      crew.now += 9 * 60;
      await crew.run();
      ok(crew.broken, 'it is tested every ten minutes');
      equal(crew.ran.length, before);
      crew.now += 61;
      await crew.run();
      ok(!crew.broken);
      equal(crew.state('C1'), 'done');
    }),
  );
  test(
    'the owner can have main tested at once, and one failure alone does not break it',
    withCrew(async (crew) => {
      const file = crew.outside('again'),
        flag = crew.outside('red');
      crew.use({ check: `test ! -e "${flag}" && { test -e "${file}" || { touch "${file}"; exit 1; }; }` });
      crew.w.e.testMain(crew.now);
      await crew.run();
      ok(!crew.broken);
      equal(crew.ran.length, 2);
      await crew.write({ '../red': '' });
      crew.w.e.testMain(crew.now);
      await crew.run();
      ok(crew.broken);
      const before = crew.ran.length;
      crew.now += 10 * 60;
      await crew.run();
      equal(crew.ran.length, before + 1, 'a broken one is tested once, every ten minutes');
      crew.now += 9 * 60;
      await crew.run();
      equal(crew.ran.length, before + 1);
      equal(crew.w.e.db.count("select count(*) from events where type = 'main.broken'"), 1, 'it is news only once');
      await rm(flag);
      crew.w.e.testMain(crew.now);
      await crew.run();
      ok(!crew.broken);
    }),
  );
  test(
    'whoever asks for a test of main while one is under way gets another one',
    withCrew(async (crew) => {
      const flag = crew.outside('red'),
        begun = crew.outside('begun');
      crew.use({ check: `test ! -e "${flag}" && touch "${begun}" && sleep 1` });
      crew.w.e.testMain(crew.now);
      const first = crew.line.tick();
      while (!existsSync(begun)) await new Promise((go) => setTimeout(go, 10));
      await crew.write({ '../red': '' }); // this test does not see it any more
      crew.w.e.testMain(crew.now);
      await first;
      ok(!crew.broken);
      await crew.run();
      ok(crew.broken);
    }),
  );
  test(
    'the proof of a finished feature can break main too',
    withCrew(async (crew) => {
      const file = crew.outside('tomorrow');
      crew.finished('date', `test ! -e "${file}" && echo today`, 'today');
      await crew.write({ '../tomorrow': '' });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok(crew.broken);
      equal(crew.state('C1'), 'merging');
    }),
  );
  test(
    'a project that names its packages by their path fails with those of the owner’s folder, so from then on every new folder gets its own',
    withCrew(async (crew) => {
      // Node finds what lies further up, but a server that gives out node_modules/… does not.
      await crew.write({ 'node_modules/left/index.js': 'x\n' });
      const setup = 'mkdir -p node_modules/left && echo x > node_modules/left/index.js',
        check = 'test -e node_modules/left/index.js && node check.js';
      crew.use({ setup, check });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.approved('C2', { 'feat/b.js': wrong });
      await crew.run();
      ok(!crew.broken);
      equal(crew.w.e.db.count("select count(*) from events where type = 'main.broken'"), 0, 'nobody is asked for a repair');
      equal(crew.state('C1', 'C2'), 'done ready', 'and a card that is wrong still goes back');
      equal(crew.w.e.db.number('setup_always'), 1);
    }),
  );
  test(
    'a project that is called broken for that reason comes back by itself',
    withCrew(async (crew) => {
      crew.use({ setup: 'echo x > made.txt', check: 'test -e made.txt && node check.js' });
      crew.w.e.mainBroken('404', crew.now);
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok(!crew.broken);
      equal(crew.state('C1'), 'done');
    }),
  );
  test(
    'a project that is really broken stays so, and is not set up anew each time for nothing',
    withCrew(async (crew) => {
      await crew.p.land({ 'feat/bad.js': wrong });
      crew.use({ setup: 'echo x > made.txt' });
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run();
      ok(crew.broken);
      equal(crew.w.e.db.number('setup_always'), 0);
      match(crew.w.e.db.text('broken_output'), /this does not work/);
    }),
  );
});

describe('crashes, and the folder of the owner', { concurrency: 4, timeout: 90_000 }, () => {
  test(
    'a program that still holds a file of the last test does not stop the next one',
    { skip: !windows && 'only on Windows' },
    withCrew(async (crew) => {
      await crew.write({ '.cardcrew/line/1/a/b/c/held.txt': 'x\n' });
      const free = await hold(path.join(crew.p.root, '.cardcrew/line/1/a/b/c/held.txt'));
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.run().finally(free);
      equal(crew.state('C1'), 'done');
      deepEqual(await crew.left(), ['1']);
      await crew.approved('C2', { 'feat/b.js': fine });
      await crew.run();
      deepEqual(await crew.left(), []);
    }),
  );
  test(
    'a restart after every single step changes nothing',
    withCrew(async (crew) => {
      const start = await crew.main();
      await crew.approved('C1', { 'feat/a.js': fine });
      await crew.approved('C2', { 'feat/b.js': wrong });
      await crew.approved('C3', { 'feat/c.js': fine });
      while (await crew.line.tick()) await crew.restart();
      equal(crew.state('C1', 'C2', 'C3'), 'done ready done');
      equal(await crew.p.ask('rev-list', '--count', '--first-parent', `${start}..main`), '2');
      equal(await read(crew.p.root, 'feat/c.js'), fine);
    }),
  );
  test(
    'a crash between moving main and noting it: the card lands once, and the folder follows',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'feat/a.js': fine });
      const move = crew.p.vault.move.bind(crew.p.vault),
        crash = Promise.withResolvers<void>();
      crew.p.vault.move = async (...args) => {
        await move(...args);
        crash.resolve(); // and this is where the power fails
        return new Promise(() => {});
      };
      const { line } = crew;
      void (async () => {
        while (await line.tick());
      })();
      await crash.promise;
      equal(crew.state('C1'), 'merging');
      await crew.restart();
      await crew.run();
      equal(crew.state('C1'), 'done');
      equal(crew.line.stopped, null);
      equal(await read(crew.p.root, 'feat/a.js'), fine);
      equal(crew.ran.length, 1, 'it is not tested again');
    }),
  );
  test(
    'if everything is stopped during a test, the card is tested again later',
    withCrew(async (crew) => {
      const file = crew.outside('started');
      crew.use({ check: `test -e "${file}" || { touch "${file}"; sleep 60; }` });
      await crew.approved('C1', { 'feat/a.js': fine });
      const work = crew.run();
      while (!existsSync(file)) await new Promise((done) => setTimeout(done, 20));
      await crew.runner.end();
      await work;
      equal(crew.state('C1'), 'merging');
      await crew.restart();
      await crew.run();
      equal(crew.state('C1'), 'done');
    }),
  );
  test(
    'three cards land beside an unsaved edit and a private file, and nothing of the owner is touched',
    withCrew(async (crew) => {
      await crew.write({ 'cli.js': 'my unsaved idea\r\n', 'private.txt': 'three weeks of notes\n', 'app.log': 'the product wrote this\n' });
      for (const id of ['C1', 'C2', 'C3']) await crew.approved(id, { [`feat/${id}.js`]: fine });
      await crew.run();
      equal(crew.state('C1', 'C2', 'C3'), 'done done done');
      deepEqual(crew.line.folder, { state: 'behind', by: 3, why: 'unsaved', files: ['cli.js'], text: undefined });
      ok(!crew.inRoot('feat'));
      for (const [file, text] of [
        ['cli.js', 'my unsaved idea\r\n'],
        ['private.txt', 'three weeks of notes\n'],
        ['app.log', 'the product wrote this\n'],
      ] as const)
        equal(await read(crew.p.root, file), text);
      await git(crew.p.root, 'checkout', '-q', 'cli.js');
      equal((await crew.line.updateFolder()).state, 'updated');
      ok(crew.inRoot('feat/C3.js'));
      equal(await read(crew.p.root, 'app.log'), 'the product wrote this\n', 'and what git does not know does not count as unsaved');
    }),
  );
  test(
    'without the folder of the owner the line goes on',
    withCrew(async (crew) => {
      await crew.approved('C1', { 'feat/a.js': fine });
      await rm(path.join(crew.p.root, '.git'), { recursive: true, force: true, maxRetries: 10 });
      await crew.run();
      equal(crew.state('C1'), 'done');
      equal(crew.line.folder?.why, 'no folder');
    }),
  );
});
