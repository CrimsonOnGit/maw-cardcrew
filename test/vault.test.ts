import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { mergeMessage, Vault } from '../src/shared/vault.ts';
import { git, put, read, withProject } from './repo.ts';

describe('main', { concurrency: 4 }, () => {
  test(
    'cards are merged one after the other, and a clash is named',
    withProject(async (p) => {
      const main = await p.vault.main(),
        one = await p.handIn({ 'a.txt': 'x\ntwo\n' }),
        two = await p.handIn({ 'docs/b.md': 'B\n' }),
        clash = await p.handIn({ 'a.txt': 'y\ntwo\n', 'docs/b.md': 'other\n' });
      const first = await p.vault.merge(main, one, 'C1: one'),
        second = await p.vault.merge('sha' in first ? first.sha : '', two, 'C2: two');
      ok('sha' in second);
      equal(await p.ask('log', '-1', '--format=%P|%s|%an', second.sha), `${'sha' in first && first.sha} ${two}|C2: two|MAW Cardcrew`);
      deepEqual(await p.vault.merge(second.sha, clash, 'C3'), { conflict: ['a.txt', 'docs/b.md'] });
      equal(await p.vault.main(), main, 'main has not moved yet');
      deepEqual(
        [await p.vault.contains(second.sha, one), await p.vault.contains(one, second.sha), await p.vault.contains(main, '1'.repeat(40))],
        [true, false, false],
      );
      await rejects(p.vault.merge(main, '1'.repeat(40), 'x'), 'a failure of git is no clash');
    }),
  );
  test(
    'a file that one card moves and another one changes is a clash',
    withProject(async (p) => {
      const main = await p.vault.main(),
        moved = await p.commit({ 'src/x.js': null, 'core/x.js': 'export const x = 1;\n' });
      deepEqual(await p.vault.merge(moved, await p.commit({ 'src/x.js': 'export const x = 1;\n// more\n' }, main), 'x'), { conflict: ['src/x.js'] });
    }),
  );
  test(
    'a moved file and a new file beside its old place do not clash',
    withProject(async (p) => {
      const dir = await p.folder();
      await rm(path.join(dir, 'src/x.js'));
      await put(dir, { 'core/x.js': 'export const x = 1;\n' });
      const { sha } = await p.vault.take(dir, await p.card(['src/x.js', 'core/x.js']));
      ok('sha' in (await p.vault.merge(sha, await p.handIn({ 'src/c.js': 'c\n' }), 'x')));
    }),
  );
  test(
    'moving main says whether it moved, somebody else was faster, or git failed',
    withProject(async (p) => {
      const main = await p.vault.main(),
        one = await p.handIn({ 'a.txt': 'x\n' }),
        two = await p.handIn({ 'a.txt': 'y\n' });
      const lock = path.join(p.vaultDir, 'refs/heads/main.lock');
      await writeFile(lock, '');
      const failed = await p.vault.move(main, one);
      ok(typeof failed === 'object' && /lock/.test(failed.failed), JSON.stringify(failed));
      equal(await p.vault.main(), main);
      // A lock that was left by a crash goes away at the next start.
      p.vault = await Vault.open(p.vaultDir, p.root);
      ok(!existsSync(lock));
      equal(await p.vault.move(main, one), 'moved');
      equal(await p.vault.move(main, two), 'main changed');
      equal(await p.vault.main(), one);
    }),
  );
  test('the message of a merge names the card, who made it and who reviewed it, and calls nobody by accident', () => {
    equal(
      mergeMessage({ id: 'C09', title: 'Show the total, see #12 and @maple', maker: 'maple-8f2a', reviewer: 'birch-0c1d' }),
      'C09: Show the total, see # 12 and @ maple\n\nCard: C09\nMade-by: maple\nReviewed-by: birch',
    );
    equal(mergeMessage({ id: 'own-1', title: 'Your own\nchanges', maker: '', reviewer: '' }), 'own-1: Your own changes\n\nCard: own-1');
  });
});

describe('the owner’s project', { concurrency: 4 }, () => {
  test(
    'main is taken over once. After that the owner’s newer commits are only fetched',
    withProject(async (p) => {
      const main = await p.vault.main();
      equal(main, await git(p.root, 'rev-parse', 'main'));
      await put(p.root, { 'a.txt': 'by the owner\n' });
      await git(p.root, 'commit', '-qam', 'own');
      const own = await p.vault.importProject(p.root, 'main');
      equal(own, await git(p.root, 'rev-parse', 'main'));
      equal(await p.vault.main(), main);
      ok(await p.vault.contains(own, main));
      await git(p.root, 'tag', 'v1');
      await git(p.root, 'commit', '-q', '--amend', '-m', 'own, better');
      equal(await p.vault.importProject(p.root, 'main'), await git(p.root, 'rev-parse', 'main'));
      equal(await p.ask('tag'), '');
    }),
  );
  test(
    'a project without its whole history works too',
    withProject(async (p) => {
      await put(p.root, { 'a.txt': 'second\n' });
      await git(p.root, 'commit', '-qam', 'second');
      const root = path.join(p.base, 'shallow');
      await git(p.base, 'clone', '-q', '--depth', '1', '--no-local', p.root, root);
      equal(await git(root, 'rev-parse', '--is-shallow-repository'), 'true');
      const vault = await Vault.open(path.join(p.base, 'shallow.git'), root),
        main = await vault.importProject(root, 'main'),
        dir = path.join(p.base, 'work/S-1');
      equal(await vault.main(), main);
      await vault.folder(dir, main);
      await put(dir, { 'a.txt': 'third\n' });
      const { sha, trouble } = await vault.take(dir, { ...(await p.card(['a.txt'])), start: main, main });
      deepEqual(trouble, []);
      ok('sha' in (await vault.merge(main, sha, 'x')));
    }),
  );
  test(
    'a project whose commits have the longer kind of name',
    withProject(async (p) => {
      const root = path.join(p.base, 'sha256');
      await mkdir(root);
      await git(root, 'init', '-q', '-b', 'main', '--object-format=sha256');
      await put(root, { 'a.txt': 'x\n' });
      await git(root, 'add', '-A');
      await git(root, 'commit', '-qm', 's');
      const vault = await Vault.open(path.join(p.base, '256.git'), root),
        main = await vault.importProject(root, 'main'),
        dir = path.join(p.base, 'work/L-1');
      equal(main.length, 64);
      await vault.folder(dir, main);
      await put(dir, { 'a.txt': 'y\n' });
      deepEqual((await vault.take(dir, { ...(await p.card(['a.txt'])), start: main, main })).files, ['a.txt']);
      deepEqual((await vault.measure(main)).lines, { 'a.txt': 1 });
    }),
  );
});

describe('what a commit holds', { concurrency: 4 }, () => {
  const long = (first: string): string => first + 'line\n'.repeat(600);
  test(
    'the length of every text file, and how long ones begin',
    withProject(
      async (p) => {
        const { files, lines, heads, generated } = await p.vault.measure(await p.vault.main());
        deepEqual(files.toSorted(), ['.gitattributes', 'Zoë.txt', 'empty.txt', 'gen/api.ts', 'long.ts', 'made.ts', 'picture.png', 'short.ts']);
        deepEqual({ ...lines }, { '.gitattributes': 3, 'Zoë.txt': 2, 'empty.txt': 0, 'gen/api.ts': 600, 'long.ts': 601, 'made.ts': 601, 'short.ts': 1 });
        deepEqual(Object.keys(heads).toSorted(), ['gen/api.ts', 'long.ts', 'made.ts']);
        equal(heads['made.ts'], '// generated, do not edit\nline\nline\nline\nline');
        deepEqual(generated, ['gen/api.ts', 'long.ts']);
      },
      {
        files: {
          '.gitattributes': 'gen/** linguist-generated\nlong.ts linguist-generated=true\nshort.ts linguist-generated\n',
          'Zoë.txt': 'a\nb',
          'empty.txt': '',
          'gen/api.ts': long(''),
          'long.ts': long('// by hand\n'),
          'made.ts': long('// generated, do not edit\n'),
          'picture.png': '\0\0\n\0',
          'short.ts': 'x\n',
        },
      },
    ),
  );
  test(
    'a change is shown as it is, with the size of every file',
    withProject(async (p) => {
      const card = await p.card(['a.txt', 'docs', 'old.txt']),
        dir = await p.folder();
      await put(dir, { 'a.txt': 'one\n2\n', 'docs/Zoë.md': '**new**\n' });
      await rm(path.join(dir, 'old.txt'));
      const { sha } = await p.vault.take(dir, card),
        change = await p.vault.change(card.main, sha);
      deepEqual(change.files, [
        { path: 'a.txt', mode: '100644', size: 6 },
        { path: 'docs/Zoë.md', mode: '100644', size: 8 },
        { path: 'old.txt', mode: '000000', size: 0 },
      ]);
      ok(change.diff.includes('+++ b/docs/Zoë.md') && change.diff.includes('-two\n+2\n') && change.diff.includes('+**new**'));
    }),
  );
  test(
    'a moved file is shown as moved, and not as hundreds of lines',
    withProject(async (p) => {
      const main = await p.vault.main(),
        sha = await p.commit({ 'src/x.js': null, 'core/x.js': 'export const x = 1;\n' }),
        { files, diff } = await p.vault.change(main, sha);
      deepEqual(
        files.map((file) => [file.path, file.mode]),
        [
          ['core/x.js', '100644'],
          ['src/x.js', '000000'],
        ],
      );
      ok(diff.includes('rename from src/x.js\nrename to core/x.js') && !diff.includes('export'), diff);
    }),
  );
  test(
    '5,000 files: measured, laid out and handed in without delay',
    withProject(
      async (p) => {
        const main = await p.vault.main(),
          time = async <T>(work: Promise<T>): Promise<[number, T]> => {
            const start = performance.now(),
              result = await work;
            return [performance.now() - start, result];
          };
        const [measured, { files }] = await time(p.vault.measure(main)),
          [made, dir] = await time(p.folder());
        await put(dir, { 'd1/f1.ts': 'x\n' });
        const [taken] = await time(p.vault.take(dir, await p.card(['d1/f1.ts'])));
        equal(files.length, 5000);
        ok(measured < 5000 && made < 60_000 && taken < 15_000, `measured in ${measured | 0} ms, folder in ${made | 0} ms, hand-in in ${taken | 0} ms`);
        if (process.env.SHOW) console.log(`measured in ${measured | 0} ms, folder in ${made | 0} ms, hand-in in ${taken | 0} ms`);
      },
      { files: Object.fromEntries(Array.from({ length: 5000 }, (_, n) => [`d${n % 100}/f${n}.ts`, `export const v${n} = ${n};\n`.repeat(40)])), large: true },
    ),
  );
});

describe('carrying commits to the other PC', { concurrency: 4 }, () => {
  test(
    'main goes there, a hand-in comes back',
    withProject(async (p) => {
      const main = await p.vault.main(),
        there = await Vault.openAway(path.join(p.base, 'there', 'vault.git'), p.vault.format);
      deepEqual(await readdir(path.join(p.base, 'there')), ['vault.git']);
      await there.unpack(await p.vault.pack(main, []), 'trusted');
      equal(await there.contains(main, main), true);
      const dir = path.join(p.base, 'work/T-1');
      await there.folder(dir, main);
      await put(dir, { 'a.txt': (await read(dir, 'a.txt')).replace('two', 'from there'), 'run.sh': `${await read(dir, 'run.sh')}# more\n` });
      const card = await p.card(['a.txt', 'run.sh']),
        { sha } = await there.take(dir, card),
        bytes = await there.pack(sha, [main]);
      ok(bytes.length < 1000, `${bytes.length} bytes`);
      await p.vault.unpack(bytes);
      deepEqual((await p.vault.accept(sha, card)).trouble, []);
      equal(await p.file(sha, 'a.txt'), 'one\nfrom there\n');
      ok((await p.ask('ls-tree', sha, 'run.sh')).startsWith('100755'), 'the script is still runnable');
    }),
  );
  test(
    'only what is new is sent',
    withProject(async (p) => {
      const main = await p.vault.main(),
        large = randomBytes(200_000).toString('base64').replace(/.{60}/g, '$&\n'),
        first = await p.commit({ 'docs/large.txt': large }),
        bytes = await p.vault.pack(await p.commit({ 'docs/large.txt': `${large}more\n` }, first), [main, first]);
      ok(bytes.length < 2000, `${bytes.length} bytes`);
      await rejects(p.vault.blobs(['1'.repeat(40)]), /missing/);
    }),
  );
  test(
    'an old commit that is not quite in order reaches the other PC, but nothing like it comes back',
    withProject(async (p) => {
      const tree = await p.ask('rev-parse', 'main^{tree}'),
        text = `tree ${tree}\nauthor Z<z@localhost> 1 +0000\ncommitter Z<z@localhost> 1 +0000\n\nold\n`,
        old = spawnSync('git', ['--git-dir', p.vaultDir, 'hash-object', '-t', 'commit', '-w', '--stdin', '--literally'], {
          input: text,
          encoding: 'utf8',
        }).stdout.trim(),
        there = await Vault.openAway(path.join(p.base, 'there.git'), 'sha1'),
        bytes = await p.vault.pack(old, []);
      await rejects(there.unpack(bytes));
      await there.unpack(bytes, 'trusted');
      ok(await there.has(old));
    }),
  );
  test(
    'damaged bytes, and a file named .git, are refused',
    withProject(async (p) => {
      const main = await p.vault.main(),
        bytes = await p.vault.pack(main, []);
      bytes[bytes.length - 30]! ^= 1;
      await rejects(p.vault.unpack(bytes));
      const there = await Vault.open(path.join(p.base, 'there.git'), p.root),
        blob = await p.ask('rev-parse', `${main}:a.txt`);
      const run = (args: string[], input = ''): string => spawnSync('git', ['--git-dir', p.vaultDir, ...args], { input, encoding: 'utf8' }).stdout.trim();
      const tree = run(['mktree'], `100644 blob ${blob}\t.git\n`),
        evil = run(['-c', 'user.name=x', '-c', 'user.email=x', 'commit-tree', tree, '-p', main, '-m', 'x']);
      equal(evil.length, 40);
      await rejects(there.unpack(await p.vault.pack(evil, [])));
    }),
  );
});
