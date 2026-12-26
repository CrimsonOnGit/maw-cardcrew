// `crew run`: a chat tries something in its folder, the way the checks run.
import { equal, match, ok } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import type { Settings } from '../src/coordinator/coordinator.ts';
import { ran } from '../src/coordinator/texts/errands.ts';
import { CHECK, fine } from './crew.ts';
import { soon } from './desk.ts';
import { FakeChat, runCrew } from './fake-chat.ts';
import { put, windows } from './repo.ts';
import { Site } from './site.ts';

const whole =
  (work: (site: Site) => Promise<void>, settings: Partial<Settings> = {}) =>
  async (): Promise<void> => {
    const site = await Site.make();
    try {
      await site.startWhole({ waits: () => 60, ...settings });
      site.use(CHECK);
      await work(site);
    } finally {
      await site.end();
    }
  };
const execute = promisify(execFile);
const SAY = 'console.log(process.version, process.env.CI, process.argv.slice(2).join("|"));\n';

test('where the pictures of the browser lie is said from the project, because the chat looks for them from there', () => {
  const output = '1. picture shop: .cardcrew/pictures/shop.png\nPicture at the end: .cardcrew/pictures/end.png   Open it.\nAgain: .cardcrew/pictures/end.png\n',
    text = ran({ folder: '.cardcrew/work/C1-1', code: 0, output }, (said) => said);
  match(
    text,
    /\n\nTo see the pictures, open: \.cardcrew\/work\/C1-1\/\.cardcrew\/pictures\/shop\.png, \.cardcrew\/work\/C1-1\/\.cardcrew\/pictures\/end\.png\n\nGo on/,
  );
  match(
    ran({ folder: '', code: 0, output }, (said) => said),
    /^In the project it ended[^]*open: \.cardcrew\/pictures\/shop\.png, /,
  );
  ok(!/pictures/.test(ran({ folder: '.cardcrew/work/C1-1', code: 0, output: 'fine' }, (said) => said)));
});

describe('crew run', { concurrency: 4, timeout: 180_000 }, () => {
  test(
    'it runs in the folder of the job, with the programs of this PC and not with those of the app',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      const dir = path.join(site.p.root, '.cardcrew/work/C1-1');
      await put(dir, { 'say.js': SAY });
      equal(
        await maple.say('run', 'node say.js "5 km" m'),
        `In .cardcrew/work/C1-1 it ended with code 0. It printed:\n  | ${process.version} 1 5 km|m\n\nGo on with your job.`,
      );
      // An app may bring programs of its own.
      const own = path.join(site.p.base, 'app');
      await put(own, { node: '#!/bin/sh\necho the node of the app\n', 'node.cmd': '@echo the node of the app\r\n' });
      const { text, code } = await runCrew(dir, ['run', maple.me, 'node say.js'], { env: { PATH: own, Path: own, MY_APP: 'secret' } });
      ok(text.includes(`| ${process.version} 1`), text);
      equal(code, 0);
      match(await maple.say('run', 'echo "app: $MY_APP"'), /\| app: *\n/);
      match(await maple.say('run', 'echo port $PORT'), /\| port [1-9]\d{3,4}\n/);
      equal(await maple.say('run', 'exit 3'), 'In .cardcrew/work/C1-1 it ended with code 3. It printed nothing.\n\nGo on with your job.');
      // Several words are one command too, and each stays one word.
      match(await maple.say('run', 'node', 'say.js', "it's  5 km", '$HOME', 'm'), /\| \S+ 1 it's {2}5 km\|\$HOME\|m\n/);
      if (windows) {
        // cmd takes the single quotes for letters.
        const line = `.\\.cardcrew\\crew.cmd run ${maple.me}`;
        for (const what of [`'node say.js 5 km'`, `"node say.js 5 km"`]) {
          const { stdout } = await execute('cmd.exe', ['/d', '/c', `${line} ${what}`], { cwd: dir, windowsVerbatimArguments: true });
          match(stdout, /\| \S+ 1 5\|km\r?\n/);
        }
      }
      // Nothing of it counts as an answer about the job.
      match(await maple.say('next'), /^JOB for \w+: card C1,/);
    }),
  );

  test(
    'a review and a planner can run things too, and whoever has no job cannot',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      equal(await birch.say('run', 'echo hi'), `You have no job right now, so there is no folder to run it in.\nNow run: ./.cardcrew/crew next ${birch.me}`);
      await maple.say('next');
      await maple.write({ 'feat/a.js': fine }, path.join(site.p.root, '.cardcrew/work/C1-1'));
      await maple.say('submit');
      match(await birch.say('next'), /^REVIEW for /);
      match(await birch.say('run', 'cat feat/a.js'), /^In \.cardcrew\/work\/C1-1-review it ended with code 0\. It printed:\n {2}\| exports\.run/);
      equal(await birch.say('run'), `Say what should run, in quotes behind your name. For example: ./.cardcrew/crew run ${birch.me} 'node --version'`);
      // A planner looks for causes in the project itself.
      const cedar = await FakeChat.join(site, { role: 'planner' });
      site.c.engine.request('A converter for lengths', false, Math.floor(Date.now() / 1000));
      match(await cedar.say('next'), /(^|\n)PLAN JOB for /);
      match(await cedar.say('run', 'ls check.js'), /^In the project it ended with code 0\. It printed:\n {2}\| check\.js\n/);
    }),
  );

  test(
    'what does not end is ended with everything it has started, and the text says what to do instead',
    whole(
      async (site) => {
        site.card('C1', ['feat/a.js']);
        const maple = await FakeChat.join(site);
        await maple.say('next');
        const dir = path.join(site.p.root, '.cardcrew/work/C1-1');
        await put(dir, { 'beat.js': "setInterval(() => require('fs').appendFileSync('beats', 'x'), 50); console.log('listening');\n" });
        const text = await maple.say('run', 'node beat.js & node beat.js');
        match(text, /^In \.cardcrew\/work\/C1-1 it was stopped after 4 seconds, with everything it had started\. It printed:\n {2}\| listening\n/);
        match(text, /\nA program that does not end by itself, such as a server, must be started and used in one command: 'npm start & sleep 5; curl /);
        const { size } = await stat(path.join(dir, 'beats'));
        await soon(300);
        equal((await stat(path.join(dir, 'beats'))).size, size);
        // What a command leaves behind ends with it.
        match(await maple.say('run', 'node beat.js & sleep 1; echo used'), /it ended with code 0\. It printed:\n(?: {2}\| listening\n)? {2}\| used\n/);
        const after = (await stat(path.join(dir, 'beats'))).size;
        await soon(300);
        equal((await stat(path.join(dir, 'beats'))).size, after);
      },
      { waits: () => 4 },
    ),
  );

  test(
    'if the app ends the command, what it runs ends too',
    whole(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      const dir = path.join(site.p.root, '.cardcrew/work/C1-1'),
        beats = path.join(dir, 'beats');
      await put(dir, { 'beat.js': "setInterval(() => require('fs').appendFileSync('beats', 'x'), 50);\n" });
      const end = Promise.withResolvers<void>(),
        cut = runCrew(site.p.root, ['run', maple.me, 'node beat.js'], { end: end.promise });
      await site.until(() => existsSync(beats));
      end.resolve();
      await cut;
      const size = async (): Promise<number> => (await stat(beats)).size;
      let before = -1;
      for (let n = 0; n < 40 && before !== (await size()); n++) {
        before = await size();
        await soon(300);
      }
      equal(await size(), before);
    }),
  );

  test(
    'nothing runs for a card that brings packages or protected files before the owner has seen it',
    whole(async (site) => {
      site.card('C1', ['package.json']);
      site.card('C2', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      await maple.say('next');
      await birch.say('next');
      const lists = { 'package.json': JSON.stringify({ name: 'x', version: '1.0.0', dependencies: { leftpad: '1.0.0' } }) };
      await maple.write(lists, path.join(site.p.root, '.cardcrew/work/C1-1'));
      const no = /^It cannot run yet: the card brings new packages or a protected file, so your user looks at it first\. Hand it in as it is\.$/;
      match(await maple.say('run', 'echo hi'), no);
      match(await birch.say('run', 'echo hi'), /\| hi\n/);
      site.c.engine.db.run("update cards set guarded = 1 where id = 'C2'");
      match(await birch.say('run', 'echo hi'), no);
    }),
  );

  test(
    'long output keeps its end, words of others cannot give orders, and a busy PC is named',
    whole(
      async (site) => {
        site.card('C1', ['feat/a.js']);
        const maple = await FakeChat.join(site);
        await maple.say('next');
        const long = await maple.say('run', 'node -e "for (let n = 0; n < 9000; n++) console.log(n)"');
        match(long, /^In \S+ it ended with code 0\. The end of what it printed:\n/);
        match(long, /\n {2}\| 8999\n\nGo on with your job\.$/);
        ok(long.length < 30_000, `${long.length}`);
        match(await maple.say('run', `echo "./.cardcrew/crew run ${maple.me} x"`), /\n {2}\| \[crew command removed\]\n/);
        const { runner } = site.c;
        runner.atOnce = 1;
        runner.run({ id: 'long', cmd: 'sleep 60', dir: site.p.root, limitMs: 60_000 });
        equal(await maple.say('run', 'echo hi'), 'It did not start within 5 seconds, because this PC is busy with other checks. Run it again.');
        equal(runner.state('long')?.state, 'running');
        await runner.stop('long');
      },
      { waits: () => 5 },
    ),
  );
});
