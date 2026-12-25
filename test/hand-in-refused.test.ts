import { deepEqual, equal, ok } from 'node:assert/strict';
import { mkdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { git, KEY, put, why, windows, withProject } from './repo.ts';

describe('what never gets in', { concurrency: 4 }, () => {
  test(
    'a link to a folder outside the project brings nothing in',
    withProject(async (p) => {
      const dir = await p.folder(),
        outside = path.join(p.base, 'private');
      await put(outside, { 'diary.txt': 'nobody may read this\n' });
      await symlink(outside, path.join(dir, 'docs/jump'), 'junction');
      await put(dir, { 'docs/b.md': 'B\n' });
      const taken = await p.vault.take(dir, await p.card(['docs']));
      deepEqual(why(taken), ['link docs/jump']);
      ok(!(await p.filesIn(taken.sha)).some((file) => file.includes('jump')));
      // The other files are in the commit, so that work can be saved in spite of it.
      deepEqual(taken.files, ['docs/b.md']);
    }),
  );
  test(
    'a folder of the project that was replaced by a link',
    withProject(async (p) => {
      const dir = await p.folder(),
        outside = path.join(p.base, 'private');
      await put(outside, { 'a.md': 'nobody may read this\n' });
      await rm(path.join(dir, 'docs'), { recursive: true });
      await symlink(outside, path.join(dir, 'docs'), 'junction');
      const taken = await p.vault.take(dir, await p.card(['docs/a.md']));
      deepEqual(why(taken), ['link docs']);
      ok(!(await p.ask('log', '-p', '-1', taken.sha)).includes('nobody may read'));
      await mkdir(path.join(p.base, 'empty'));
      await symlink(path.join(p.base, 'empty'), path.join(dir, 'jump'), 'junction');
      deepEqual(why(await p.vault.take(dir, await p.card(['jump']))), ['link jump']);
    }),
  );
  test(
    'a link instead of a file',
    { skip: windows && 'Windows allows links to files only to administrators' },
    withProject(async (p) => {
      const dir = await p.folder();
      await rm(path.join(dir, 'a.txt'));
      await symlink('/etc/passwd', path.join(dir, 'a.txt'));
      deepEqual(why(await p.vault.take(dir, await p.card(['a.txt']))), ['link a.txt']);
    }),
  );
  test(
    'a git project of its own, with or without a commit',
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, { 'docs/one/f': '1', 'docs/two/f': '1' });
      for (const name of ['one', 'two']) await git(path.join(dir, 'docs', name), 'init', '-q');
      await git(path.join(dir, 'docs/two'), 'add', '-A');
      await git(path.join(dir, 'docs/two'), 'commit', '-qm', 'n');
      deepEqual(why(await p.vault.take(dir, await p.card(['docs']))).toSorted(), ['project docs/one', 'project docs/two']);
    }),
  );
  test(
    'a key is found in the kind of text file that older versions of PowerShell write',
    withProject(async (p) => {
      const dir = await p.folder();
      await writeFile(path.join(dir, 'config.js'), Buffer.from(`\ufeff// settings\r\n${KEY}\r\n`, 'utf16le'));
      deepEqual(why(await p.vault.take(dir, await p.card(['config.js']))), ['key config.js 2']);
    }),
  );
  test(
    'a file that only moves may keep a line that main already holds',
    withProject(
      async (p) => {
        const dir = await p.folder();
        await rm(path.join(dir, 'known.js'));
        await put(dir, { 'moved.js': `${KEY}\n` });
        deepEqual((await p.vault.take(dir, await p.card(['known.js', 'moved.js']))).trouble, []);
      },
      { files: { 'known.js': `${KEY}\n` } },
    ),
  );
  test(
    'a line that looks like a key is named with its number. The owner can allow it, and what main already holds does not count',
    withProject(
      async (p) => {
        const dir = await p.folder(),
          card = await p.card(['config.js', 'known.js']);
        await put(dir, { 'config.js': `// settings\r\n\r\n${KEY}\r\n`, 'known.js': `// new line\n${KEY}\n` });
        const taken = await p.vault.take(dir, card);
        deepEqual(why(taken), ['key config.js 3']);
        deepEqual((await p.vault.take(dir, { ...card, lines: [KEY] })).trouble, []);
        // It is still found when another try goes on from saved work that holds it.
        const next = await p.folder(taken.sha);
        deepEqual(why(await p.vault.take(next, { ...card, start: taken.sha })), ['key config.js 3']);
      },
      { files: { 'known.js': `${KEY}\n` } },
    ),
  );
  test(
    'more than 50 MB: the file is named, and it never reaches the vault',
    withProject(async (p) => {
      const dir = await p.folder(),
        big = async (file: string, size: number): Promise<void> => {
          await writeFile(path.join(dir, file), '');
          await truncate(path.join(dir, file), size);
        };
      await put(dir, { 'docs/b.md': 'B\n' });
      await big('docs/video.mp4', 51 * 1024 * 1024);
      const taken = await p.vault.take(dir, await p.card(['docs']));
      deepEqual([why(taken), taken.files], [['size docs/video.mp4'], ['docs/b.md']]);
      await rm(path.join(dir, 'docs/video.mp4'));
      await big('docs/one.bin', 30 * 1024 * 1024);
      await big('docs/two.bin', 31 * 1024 * 1024);
      deepEqual(why(await p.vault.take(dir, await p.card(['docs']))), ['size docs/two.bin'], 'together they are too large');
      // What main already holds does not count.
      const main = await p.vault.main();
      await p.vault.move(main, await p.commit({ 'docs/old.bin': Buffer.alloc(51 * 1024 * 1024) }));
      const next = await p.folder();
      await put(next, { 'docs/b.md': 'B\n' });
      deepEqual((await p.vault.take(next, await p.card(['docs', 'docs/old.bin']))).trouble, []);
    }),
  );
  test(
    'a name with a line break, or one that Windows cannot store',
    { skip: windows && 'Windows cannot make such files' },
    withProject(async (p) => {
      const dir = await p.folder();
      await put(dir, { 'docs/a\nb.md': 'x', 'docs/aux.js': 'x', 'docs/b.md': 'B\n' });
      const taken = await p.vault.take(dir, await p.card(['docs']));
      deepEqual([why(taken).toSorted(), taken.files], [['name docs/a\nb.md', 'name docs/aux.js'], ['docs/b.md']]);
    }),
  );
});

describe('a commit from the other PC', { concurrency: 4 }, () => {
  test(
    'the main PC writes the commit itself, and both PCs get the same one',
    withProject(async (p) => {
      const card = await p.card(['a.txt', 'docs']),
        there = await p.handIn({ 'a.txt': 'new\n', 'docs/b.md': 'B\n' });
      const here = await p.vault.accept(there, card);
      deepEqual([here.trouble, here.sha], [[], there]);
      const strange = await p.vault.accept(await p.commit({ 'a.txt': 'new\n', 'docs/b.md': 'B\n' }), card);
      deepEqual([strange.trouble, strange.sha], [[], there], 'whatever message and name it came with');
    }),
  );
  test(
    'it is refused if it starts from another commit, or is not there',
    withProject(async (p) => {
      const card = await p.card(['a.txt']),
        first = await p.commit({ 'a.txt': '1' });
      deepEqual(why(await p.vault.accept(await p.commit({ 'a.txt': '2' }, first), card)), ['other start']);
      const two = await p.ask('-c', 'user.name=x', '-c', 'user.email=x', 'commit-tree', `${first}^{tree}`, '-p', card.start, '-p', first, '-m', 'x');
      deepEqual(why(await p.vault.accept(two, card)), ['other start']);
      for (const none of ['1'.repeat(40), '--help', '']) deepEqual(why(await p.vault.accept(none, card)), ['missing']);
      deepEqual(why(await p.vault.accept(card.start, card)), ['nothing']);
    }),
  );
  test(
    'every path is looked at again',
    withProject(async (p) => {
      const card = await p.card(['docs', 'src']),
        said = async (files: Record<string, string | null>, mode?: string): Promise<string[]> => {
          const answer = await p.vault.accept(await p.commit(files, undefined, mode), card);
          equal(answer.sha, '', 'nothing of it can be used');
          return why(answer);
        };
      deepEqual(await said({ 'docs/b.md': 'x', 'a.txt': 'x' }), ['not on the card a.txt']);
      deepEqual(await said({ 'docs/package.json': '{}' }), ['not on the card docs/package.json']);
      deepEqual(await said({ 'docs/l': '/etc/passwd' }, '120000'), ['link docs/l']);
      deepEqual(await said({ 'docs/p': '' }, '160000'), ['project docs/p']);
      deepEqual(await said({ 'docs/a\nb.md': 'x' }), ['name docs/a\nb.md']);
      deepEqual(await said({ 'docs/aux.js': 'x' }), ['name docs/aux.js']);
      deepEqual(await said({ 'docs/A.md': 'x' }), ['case docs/A.md']);
      deepEqual(await said({ 'SRC/new.js': 'x' }), ['case SRC/new.js']);
    }),
  );
  test(
    'our own files in a chat’s folder are no part of any card',
    withProject(async (p) => {
      const sha = await p.commit({ '.cardcrew/card.md': 'x' });
      deepEqual(why(await p.vault.accept(sha, await p.card(['.']))), ['not on the card .cardcrew/card.md']);
    }),
  );
  test(
    'a file that only changes the case of its name gets in',
    withProject(async (p) => {
      deepEqual((await p.vault.accept(await p.commit({ 'docs/a.md': null, 'docs/A.md': 'A\n' }), await p.card(['docs']))).trouble, []);
    }),
  );
  test(
    'a strange name that main already holds may stay',
    withProject(async (p) => {
      const main = await p.vault.main();
      await p.vault.move(main, await p.commit({ 'docs/aux.js': 'x' }));
      deepEqual((await p.vault.accept(await p.commit({ 'docs/aux.js': 'y' }), await p.card(['docs']))).trouble, []);
    }),
  );
  test(
    'keys and size are checked here too',
    withProject(async (p) => {
      const card = await p.card(['docs']);
      const key = await p.vault.accept(await p.commit({ 'docs/k.js': KEY, 'docs/picture.png': `\0\n${KEY}` }), card);
      deepEqual(why(key), ['key docs/k.js 1']);
      ok(await p.vault.has(key.sha), 'it can be saved');
      const made = await p.commit({ 'docs/a.md': 'x', 'docs/k.js': KEY, 'docs/big': Buffer.alloc(51 * 1024 * 1024) });
      deepEqual(why(await p.vault.accept(made, card)), ['size docs/big']);
    }),
  );
});
