import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { git, put, read, windows, withProject } from './repo.ts';

describe('card folders', { concurrency: 4 }, () => {
  test(
    'a folder is a project of its own: no remote, no history, and nothing says where it came from',
    withProject(async (p) => {
      await p.vault.move(await p.vault.main(), await p.commit({ 'docs/b.md': 'B' }));
      const main = await p.vault.main(),
        dir = await p.folder();
      equal(await read(dir, 'a.txt'), 'one\ntwo\n');
      equal(await git(dir, 'remote'), '');
      equal(await git(dir, 'rev-list', '--count', 'HEAD'), '1');
      equal(await git(dir, 'status', '--short'), '');
      for (const file of await readdir(path.join(dir, '.git'), { recursive: true, withFileTypes: true }))
        if (file.isFile() && !file.parentPath.includes('objects'))
          ok(!/vault|Zoë/.test(await readFile(path.join(file.parentPath, file.name), 'utf8')), file.name);
      await put(dir, { 'a.txt': 'changed\n' });
      await git(dir, 'commit', '-qam', 'x');
      await rejects(git(dir, 'push'));
      equal(await p.vault.main(), main);
    }),
  );
  test(
    'nothing that a chat does with git there reaches the project',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(p.root, { 'a.txt': 'unsaved\n', 'mine.txt': 'mine\n' });
      await put(dir, { 'a.txt': 'x\n', 'b.txt': 'x\n' });
      await git(dir, 'stash');
      await git(dir, 'reset', '-q', '--hard');
      await git(dir, 'clean', '-fdxq');
      equal(await git(p.root, 'stash', 'list'), '');
      equal(await git(p.root, 'status', '--short'), 'M a.txt\n?? mine.txt');
      equal(await read(p.root, 'a.txt'), 'unsaved\n');
    }),
  );
  test(
    'a folder is made once and then left alone, even if the chat deletes its .git. One that was cut off in the middle is made again',
    withProject(async (p) => {
      const main = await p.vault.main(),
        dir = path.join(p.base, 'work/C1-1');
      await put(`${dir}.new`, { 'half.txt': 'cut off' });
      equal(await p.vault.folder(dir, main), 'made');
      ok(!existsSync(`${dir}.new`) && !existsSync(path.join(dir, 'half.txt')));
      await put(dir, { 'a.txt': 'half a day of work\n' });
      equal(await p.vault.folder(dir, main), 'left alone');
      await rm(path.join(dir, '.git'), { recursive: true, force: true, maxRetries: 10 });
      equal(await p.vault.folder(dir, main), 'left alone');
      equal(await read(dir, 'a.txt'), 'half a day of work\n');
    }),
  );
  test(
    'if git fails on the way, there is no folder, and the next try makes it',
    withProject(async (p) => {
      const dir = path.join(p.base, 'work/C1-1');
      await rejects(p.vault.folder(dir, '1'.repeat(40)), /git/i);
      ok(!existsSync(dir));
      equal(await p.vault.folder(dir, await p.vault.main()), 'made');
    }),
  );
  test(
    'many folders at once',
    withProject(async (p) => {
      const dirs = await Promise.all(Array.from({ length: 24 }, () => p.folder()));
      for (const dir of dirs) equal(await read(dir, 'docs/a.md'), 'A\n');
    }),
  );
  test(
    'long paths work',
    withProject(
      async (p) => {
        const dir = await p.folder(),
          file = `${'long-folder-name/'.repeat(12)}file.txt`;
        await put(dir, { [file]: 'changed\n' });
        const { files, trouble } = await p.vault.take(dir, await p.card([file]));
        equal(await git(dir, 'config', '--local', 'core.longpaths'), 'true');
        deepEqual([files, trouble], [[file], []]);
      },
      { files: { [`${'long-folder-name/'.repeat(12)}file.txt`]: 'x\n' }, settings: { 'core.longpaths': 'true' } },
    ),
  );
  test(
    'a script stays runnable',
    withProject(async (p) => {
      const { stdout } = spawnSync(windows ? 'sh' : './run.sh', windows ? ['run.sh'] : [], { cwd: await p.folder(), encoding: 'utf8' });
      equal(stdout, 'hi\n');
    }),
  );
  test(
    'what a reviewer changed in the folder is named. Files that the tests left behind are not',
    withProject(async (p) => {
      const main = await p.vault.main(),
        dir = await p.folder();
      deepEqual(await p.vault.reviewerChanged(dir, main), []);
      await put(dir, { 'a.txt': 'x\n', 'stray.txt': 'x' });
      await rm(path.join(dir, 'old.txt'));
      deepEqual(await p.vault.reviewerChanged(dir, main), ['a.txt', 'old.txt']);
    }),
  );
});

describe('where a card starts', { concurrency: 4 }, () => {
  test(
    'from the newest main, and it stays that way when main moves on',
    withProject(async (p) => {
      const main = await p.vault.main();
      equal(await p.vault.started('C1', 1), null);
      deepEqual(await p.vault.startCommit('C1', 1), { start: main, main, aside: null });
      const newer = await p.handIn({ 'b.txt': 'b' });
      equal(await p.vault.move(main, newer), 'moved');
      deepEqual(await p.vault.startCommit('C1', 1), { start: main, main, aside: null });
      deepEqual(await p.vault.started('C1', 1), { start: main, main, aside: null });
      equal((await p.vault.startCommit('C1', 2)).start, newer);
    }),
  );
  test(
    'asked twice at the same time, there is one folder and one start',
    withProject(async (p) => {
      const saved = { sha: await p.handIn({ 'docs/b.md': 'B\n' }), files: ['docs'] },
        dir = path.join(p.base, 'work/twice');
      await p.vault.move(await p.vault.main(), await p.handIn({ 'a.txt': 'x\n' }));
      const [one, two] = await Promise.all([p.vault.startCommit('C1', 1, saved), p.vault.startCommit('C1', 1)]);
      deepEqual(one, two);
      deepEqual(await p.vault.started('C1', 1), one);
      deepEqual(await Promise.all([p.vault.folder(dir, one.start), p.vault.folder(dir, one.start)]), ['made', 'made']);
      equal(await read(dir, 'docs/b.md'), 'B\n');
    }),
  );
  test(
    'saved work is put on top of the newest main, as one commit',
    withProject(async (p) => {
      const main = await p.vault.main(),
        first = await p.handIn({ 'a.txt': 'saved\n' }),
        saved = await p.handIn({ 'docs/b.md': 'B\n' }, { start: first });
      const newer = await p.handIn({ 'src/x.js': 'landed\n', 'docs/a.md': 'landed too\n' });
      await p.vault.move(main, newer);
      const from = await p.vault.startCommit('C1', 2, { sha: saved, files: ['a.txt', 'docs'] });
      deepEqual([from.main, from.aside], [newer, null]);
      equal(await p.ask('rev-parse', `${from.start}^`), newer);
      equal(await p.file(from.start, 'a.txt'), 'saved\n');
      equal(await p.file(from.start, 'docs/b.md'), 'B\n');
      equal(await p.file(from.start, 'src/x.js'), 'landed\n');
      equal(await p.file(from.start, 'docs/a.md'), 'landed too\n');
      deepEqual(await p.vault.started('C1', 2), from);
    }),
  );
  test(
    'a card that takes over gets only the saved work on its own files',
    withProject(async (p) => {
      const saved = await p.handIn({ 'a.txt': 'half one\n', 'docs/a.md': 'half two\n', 'docs/Zoë.md': 'new\n' }),
        main = await p.vault.main();
      const from = await p.vault.startCommit('C2', 1, { sha: saved, files: ['a.txt'] });
      equal(await p.ask('diff', '--name-only', main, from.start), 'a.txt');
      equal((await p.vault.startCommit('C3', 1, { sha: saved, files: ['src'] })).start, main, 'none of it was for this card');
      equal((await p.vault.startCommit('C5', 1, { sha: saved, files: ['.'], protected: ['a.txt', 'docs'] })).start, main, 'all of it is protected');
      const same = await p.commit({ 'a.txt': 'half one\n' });
      await p.vault.move(main, same);
      equal((await p.vault.startCommit('C6', 1, { sha: saved, files: ['a.txt'] })).start, same, 'main has the same by now');
      await p.vault.move(same, saved);
      equal((await p.vault.startCommit('C4', 1, { sha: saved, files: ['a.txt'] })).start, saved, 'main already has it');
    }),
  );
  test(
    'saved work that made a folder out of a file, and a file out of a folder',
    withProject(async (p) => {
      const dir = await p.folder();
      await rm(path.join(dir, 'a.txt'));
      await rm(path.join(dir, 'docs'), { recursive: true });
      await put(dir, { 'a.txt/inside.txt': '1', docs: 'now a file' });
      const { sha } = await p.vault.take(dir, await p.card(['a.txt', 'docs']));
      await p.vault.move(await p.vault.main(), await p.commit({ 'src/y.js': 'y' }));
      const { start, aside } = await p.vault.startCommit('C1', 2, { sha, files: ['a.txt', 'docs'] });
      equal(aside, null);
      deepEqual(await p.filesIn(start), ['.gitignore', 'a.txt/inside.txt', 'docs', 'old.txt', 'run.sh', 'src/x.js', 'src/y.js']);
    }),
  );
  test(
    'after the owner has rewritten the history, saved work is laid aside',
    withProject(async (p) => {
      const tree = await p.ask('rev-parse', `${await p.handIn({ 'docs/b.md': 'B\n' })}^{tree}`),
        sha = await p.ask('-c', 'user.name=x', '-c', 'user.email=x', 'commit-tree', tree, '-m', 'no history'),
        main = await p.vault.main();
      const { start, aside } = await p.vault.startCommit('C1', 2, { sha, files: ['docs'] });
      equal(start, main);
      ok(aside);
      equal(await p.ask('diff', '--name-only', main, aside), 'docs/b.md');
      deepEqual(await p.vault.startCommit('C2', 1, { sha, files: ['src'] }), { start: main, main, aside: null });
    }),
  );
  test(
    'saved work that no longer fits stays out, and its files can be laid beside the folder',
    withProject(async (p) => {
      const main = await p.vault.main(),
        saved = await p.commit({ 'a.txt': 'one\nmine\n', 'docs/b.md': 'B\n', 'docs/a.md': null, 'src/x.js': 'not on the next card\n' }),
        landed = await p.handIn({ 'a.txt': 'one\ntheirs\n' });
      await p.vault.move(main, landed);
      const from = await p.vault.startCommit('C1', 2, { sha: saved, files: ['a.txt', 'docs'] });
      equal(from.start, landed);
      ok(from.aside);
      deepEqual(await p.vault.started('C1', 2), from);
      const dir = path.join(p.base, 'work/C1-2-saved');
      equal(await p.vault.putAside(dir, from.aside), 'made');
      deepEqual((await readdir(dir, { recursive: true })).toSorted(), ['a.txt', 'docs', path.join('docs', 'b.md')]);
      equal(await read(dir, 'a.txt'), 'one\nmine\n');
      equal(await p.vault.putAside(dir, from.aside), 'left alone');
    }),
  );
  test(
    'git never deletes a commit that was kept, nor one that a card started from',
    withProject(async (p) => {
      const kept = await p.handIn({ 'a.txt': 'kept\n' }),
        lost = await p.handIn({ 'a.txt': 'lost\n' }),
        { start } = await p.vault.startCommit('C1', 2, { sha: await p.handIn({ 'docs/b.md': 'B' }), files: ['docs'] });
      await p.vault.keep('C1', 1, kept);
      await p.vault.keep('C1', 1, kept);
      await p.ask('gc', '-q', '--prune=now');
      await p.ask('cat-file', '-e', kept);
      await p.ask('cat-file', '-e', start);
      await rejects(p.ask('cat-file', '-e', lost));
    }),
  );
});
