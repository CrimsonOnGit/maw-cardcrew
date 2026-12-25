import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { GitFailed } from '../src/shared/git.ts';
import { git, KEY, put, read, why, withProject } from './repo.ts';

describe('taking the files of a card', { concurrency: 4 }, () => {
  test(
    'changed, new and deleted files are taken, and files in a listed folder. Everything else stays behind and is named',
    withProject(async (p) => {
      const dir = await p.folder(),
        marker = path.join(p.base, 'RAN').replaceAll('\\', '/');
      await put(dir, { 'a.txt': 'one\ntwo\nthree\n', 'new/deep/n.js': 'export {}\n', 'habits.json': '{}', 'node_modules/z/i.js': '1', 'docs/b.md': 'B\n' });
      await rm(path.join(dir, 'old.txt'));
      // Programs that the chat's own git settings name must not run.
      await git(dir, 'config', 'core.fsmonitor', `touch "${marker}"`);
      await git(dir, 'config', 'filter.evil.clean', `sh -c 'touch "${marker}"; cat'`);
      await put(dir, { '.git/hooks/pre-commit': `#!/bin/sh\ntouch "${marker}"\n`, '.git/info/attributes': '* filter=evil\n' });
      await chmod(path.join(dir, '.git/hooks/pre-commit'), 0o755);
      const main = await p.vault.main();
      const taken = await p.vault.take(dir, await p.card(['a.txt', 'new/deep/n.js', 'old.txt', 'docs']));
      deepEqual(taken.trouble, []);
      deepEqual(taken.files.toSorted(), ['a.txt', 'docs/b.md', 'new/deep/n.js', 'old.txt']);
      deepEqual(taken.left, ['habits.json']);
      ok(!existsSync(marker));
      deepEqual(await p.filesIn(taken.sha), ['.gitignore', 'a.txt', 'docs/a.md', 'docs/b.md', 'new/deep/n.js', 'run.sh', 'src/x.js']);
      equal(await p.file(taken.sha, 'a.txt'), 'one\ntwo\nthree\n');
      ok((await p.ask('ls-tree', taken.sha, 'run.sh')).startsWith('100755'), 'the flag of a script is kept');
      equal(await p.ask('rev-parse', `${taken.sha}^`), main);
      equal(await p.vault.main(), main);
      equal(await git(p.root, 'status', '--short'), '');
    }),
  );

  test(
    'nothing changed is refused, and so is a change that was undone',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['a.txt']);
      deepEqual(why(await p.vault.take(dir, card)), ['nothing']);
      await put(dir, { 'b.txt': 'x' });
      const other = await p.vault.take(dir, card);
      deepEqual([why(other), other.left, other.sha], [['nothing'], ['b.txt'], card.start]);
    }),
  );

  test(
    'saved work can be handed in without a new change, but not if undoing it leaves nothing',
    withProject(async (p) => {
      const saved = await p.handIn({ 'src/new.js': '1\n' }),
        dir = await p.folder(saved),
        card = await p.card(['src'], { start: saved });
      const taken = await p.vault.take(dir, card);
      deepEqual([taken.trouble, taken.sha, taken.files], [[], saved, []]);
      await rm(path.join(dir, 'src/new.js'));
      deepEqual(why(await p.vault.take(dir, card)), ['nothing']);
    }),
  );

  test(
    'names are taken literally, whatever letters they contain, and in any spelling of the card',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, { 'b[1].txt': 'x', 'b1.txt': 'y', 'docs/Zoë & co.md': 'z', '-rf': 'r', 'src/X2.js': '1\n' });
      const taken = await p.vault.take(dir, await p.card(['b[1].txt', 'docs/Zoë & co.md', '-rf', 'SRC/x2.js']));
      deepEqual(taken.files.toSorted(), ['-rf', 'b[1].txt', 'docs/Zoë & co.md', 'src/X2.js']);
      ok(taken.left.includes('b1.txt'));
    }),
  );

  test(
    'a listed file is taken even if git ignores it. Inside a listed folder such files are only named, a whole folder as one',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, {
        'dist/app.js': 'x',
        'dist/other.js': 'y',
        'docs/run.log': 'x',
        'docs/b.md': 'B\n',
        'docs/node_modules/a/1.js': '',
        'docs/node_modules/a/2.js': '',
      });
      const taken = await p.vault.take(dir, await p.card(['dist/app.js', 'docs']));
      deepEqual((await p.vault.take(dir, await p.card(['docs', 'docs/run.log']))).ignored, ['docs/node_modules/']);
      deepEqual(taken.files.toSorted(), ['dist/app.js', 'docs/b.md']);
      deepEqual(taken.ignored.toSorted(), ['docs/node_modules/', 'docs/run.log']);
      ok((await p.filesIn(taken.sha)).includes('dist/app.js'));
      const whole = await p.vault.take(dir, await p.card(['dist']));
      deepEqual([why(whole), whole.ignored], [['nothing'], ['dist/']]);
      await put(dir, { 'dist/part/x.js': 'x' });
      deepEqual((await p.vault.take(dir, await p.card(['dist/part/']))).ignored, ['dist/part/']);
    }),
  );

  test(
    'a card for the whole project may change every file, but protected ones only by name',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, { 'src/x.js': '2\n', 'package.json': '{}', '.env': 'A=1', 'notes/mine.md': 'x', '.cardcrew/crew': 'ours' });
      const taken = await p.vault.take(dir, await p.card(['.'], { protected: ['notes'] }));
      deepEqual([taken.files, taken.left.toSorted()], [['src/x.js'], ['.env', 'notes/mine.md', 'package.json']]);
      deepEqual((await p.vault.take(dir, await p.card(['package.json']))).files, ['package.json']);
    }),
  );

  test(
    'the same files always give the same commit',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['a.txt']);
      await put(dir, { 'a.txt': 'three\n' });
      const first = await p.vault.take(dir, card);
      await new Promise((done) => setTimeout(done, 1100));
      equal((await p.vault.take(dir, card)).sha, first.sha);
      equal(await p.ask('log', '-1', '--format=%an|%ct|%s', first.sha), 'MAW Cardcrew|1800000000|C1: test');
      const odd = await p.vault.take(dir, { ...card, message: 'C1: Zo\0ë \ud800' });
      ok((await p.ask('log', '-1', '--format=%s', odd.sha)).startsWith('C1: Zoë'));
    }),
  );

  test(
    'whatever a chat does with git in its folder, the hand-in is the same',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['a.txt', 'n.txt']);
      await put(dir, { 'a.txt': 'three\n', 'n.txt': 'n' });
      const { sha } = await p.vault.take(dir, card);
      await git(dir, 'add', '-A');
      await git(dir, 'commit', '-qm', 'mine');
      await git(dir, 'update-index', '--assume-unchanged', 'a.txt');
      equal((await p.vault.take(dir, card)).sha, sha);
      await rm(path.join(dir, '.git'), { recursive: true, force: true, maxRetries: 10 });
      equal((await p.vault.take(dir, card)).sha, sha);
    }),
  );

  test(
    'a file that is not on the card stays, even if a folder with its name should take its place',
    withProject(async (p) => {
      const dir = await p.folder();
      await rm(path.join(dir, 'a.txt'));
      await rm(path.join(dir, 'docs'), { recursive: true });
      await put(dir, { 'a.txt/new.js': '1', docs: 'now a file', 'src/new.js': '1' });
      const taken = await p.vault.take(dir, await p.card(['a.txt/new.js', 'src', 'docs'], { protected: ['a.md'] }));
      deepEqual(why(taken).toSorted(), ['not on the card a.txt', 'not on the card docs/a.md']);
      deepEqual(taken.files, ['src/new.js']);
      equal(await p.ask('diff', '--name-only', 'main', taken.sha), 'src/new.js');
    }),
  );
  test(
    'the crew’s own files in the folder are neither taken nor named',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, { crew: '#!/bin/sh\n', 'crew.cmd': '@echo off\n', '.cardcrew/notes/maple.md': 'x', 'docs/crew': 'a file of the project\n' });
      const { files, left, ignored, trouble } = await p.vault.take(dir, await p.card(['.', '.cardcrew/notes/maple.md']));
      deepEqual([files, left, ignored, trouble], [['docs/crew'], [], [], []]);
    }),
  );
  test(
    'a file can become a folder, and a folder a file',
    withProject(async (p) => {
      const dir = await p.folder();
      await rm(path.join(dir, 'a.txt'));
      await rm(path.join(dir, 'docs'), { recursive: true });
      await put(dir, { 'a.txt/inside.txt': '1', docs: 'now a file' });
      const { sha, trouble } = await p.vault.take(dir, await p.card(['a.txt', 'docs']));
      deepEqual(trouble, []);
      deepEqual(await p.filesIn(sha), ['.gitignore', 'a.txt/inside.txt', 'docs', 'old.txt', 'run.sh', 'src/x.js']);
    }),
  );
});

describe('when things go wrong on the way', { concurrency: 4 }, () => {
  test(
    'files that come and go while they are taken do no harm',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['docs', 'a.txt']);
      await put(dir, { 'a.txt': 'done\n' });
      let busy = true;
      const chat = (async (): Promise<void> => {
        for (let n = 0; busy; n++) {
          await Promise.all(Array.from({ length: 10 }, (_, k) => writeFile(path.join(dir, `docs/tmp${k}`), `${n}`)));
          await Promise.all(Array.from({ length: 10 }, (_, k) => rm(path.join(dir, `docs/tmp${k}`), { force: true, maxRetries: 10 })));
        }
      })();
      try {
        for (let n = 0; n < 12; n++) equal(await p.file((await p.vault.take(dir, card)).sha, 'a.txt'), 'done\n');
      } finally {
        busy = false;
        await chat;
      }
    }),
  );
  test(
    'if git stumbles, the hand-in is tried again. If it keeps failing, git’s own words come back and nothing is lost',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['a.txt']),
        run = p.vault.run.bind(p.vault);
      await put(dir, { 'a.txt': 'done\n' });
      let failures = 2,
        tries = 0;
      p.vault.run = (args, how) => {
        if (args[0] !== 'update-index' || !args.includes('--add')) return run(args, how);
        tries++;
        return failures-- > 0 ? Promise.reject(new GitFailed('git update-index: busy')) : run(args, how);
      };
      equal(await p.file((await p.vault.take(dir, card)).sha, 'a.txt'), 'done\n');
      equal(tries, 3);
      failures = Infinity;
      tries = 0;
      await rejects(p.vault.take(dir, card), /busy/);
      equal(tries, 4);
      equal(await read(dir, 'a.txt'), 'done\n');
      deepEqual(
        (await readdir(p.vaultDir)).filter((name) => name.startsWith('index')),
        [],
      );
    }),
  );
  test(
    'a file that vanishes at the last moment is no change',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['docs']),
        run = p.vault.run.bind(p.vault);
      await put(dir, { 'docs/tmp': 'x' });
      p.vault.run = async (args, how) => {
        if (args.includes('--add')) await rm(path.join(dir, 'docs/tmp'), { force: true });
        return run(args, how);
      };
      const taken = await p.vault.take(dir, card);
      deepEqual([why(taken), taken.files, taken.sha], [['nothing'], [], card.start]);
    }),
  );
  test(
    'a folder that is gone does not look like a chat that deleted everything',
    withProject(async (p) => {
      const dir = await p.folder(),
        card = await p.card(['a.txt', 'docs']);
      await rm(dir, { recursive: true, maxRetries: 10 });
      const taken = await p.vault.take(dir, card);
      deepEqual([why(taken), taken.sha, taken.files], [['no folder'], card.start, []]);
    }),
  );
  test(
    'damaged settings in the folder change nothing',
    withProject(async (p) => {
      for (const text of ['', 'null', '{"autocrlf": "x\\n[alias]", "eol": 7}']) {
        const dir = await p.folder();
        await put(dir, { '.git/crew-settings': text, 'a.txt': 'one\nzwei\n' });
        const card = await p.card(['a.txt']);
        equal(await p.ask('diff', '--numstat', card.start, (await p.vault.take(dir, card)).sha), '1\t1\ta.txt');
      }
    }),
  );
  test(
    'links and projects of its own that main already holds are left in peace',
    withProject(async (p) => {
      const main = await p.vault.main(),
        link = await p.commit({ 'docs/link': '../a.txt' }, main, '120000');
      await p.vault.move(main, await p.commit({ 'docs/other': '' }, link, '160000'));
      const dir = await p.folder();
      await put(dir, { 'docs/a.md': 'new\n' });
      const taken = await p.vault.take(dir, await p.card(['docs']));
      deepEqual([taken.files, taken.trouble, taken.left], [['docs/a.md'], [], []]);
      await rm(path.join(dir, 'docs/other'), { recursive: true });
      await put(dir, { 'docs/k.js': KEY });
      deepEqual(why(await p.vault.take(dir, await p.card(['docs']))), ['key docs/k.js 1']);
    }),
  );
  test(
    'long texts do not hold up everybody else while they are searched for keys',
    withProject(async (p) => {
      const dir = await p.folder(),
        words = 'the token of the user is not here; see https://example.org/a:b and x = "abcdef0123456789"; ';
      await put(dir, { 'docs/lines.txt': (words + '\n').repeat(100_000), 'docs/one-line.js': words.repeat(60_000), 'docs/k.js': KEY });
      let longest = 0,
        last = performance.now();
      const clock = setInterval(() => {
        longest = Math.max(longest, performance.now() - last);
        last = performance.now();
      }, 5);
      const taken = await p.vault.take(dir, await p.card(['docs']));
      clearInterval(clock);
      deepEqual(why(taken), ['key docs/k.js 1']);
      ok(longest < 1000, `everything stood still for ${longest | 0} ms`);
      if (process.env.SHOW) console.log(`longest pause ${longest | 0} ms`);
    }),
  );
});
