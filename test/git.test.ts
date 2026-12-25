import { deepEqual, equal, ok, rejects } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { makeOnce, removeLocks } from '../src/shared/disk.ts';
import { git as ours, settingsFrom, settingsIn } from '../src/shared/git.ts';
import { git, put, read, withProject } from './repo.ts';

describe('running git', { concurrency: 4 }, () => {
  test(
    'a failure brings git’s own words, and a git that ends early does no harm',
    withProject(async (p) => {
      await rejects(ours(['cat-file', '-t', '1'.repeat(40)], { cwd: p.root }), /^Error: git cat-file: fatal: .*could not get object info/);
      equal((await ours(['rev-parse', '--git-dir'], { cwd: p.root, input: Buffer.alloc(8 * 1024 * 1024) })).out.toString().trim(), '.git');
    }),
  );
  test(
    'the settings of the project are understood in every way that git allows',
    withProject(async (p) => {
      await put(p.root, { '.git/config': '[core]\n\tautocrlf = TRUE\n\teol = CRLF\n\tsymlinks = no\n\tfilemode = 0\n\tignorecase\n' });
      deepEqual(await settingsIn(p.root), { autocrlf: 'true', eol: 'crlf', symlinks: 'false', filemode: 'false', ignorecase: 'true' });
      const usual = { autocrlf: 'false', eol: 'native', symlinks: 'true', filemode: 'true', ignorecase: 'false' };
      deepEqual(settingsFrom({ eol: 'x\n[alias]' }), usual);
      deepEqual(settingsFrom({ eol: 'x', filemode: 'yes' }, { ...usual, eol: 'lf', filemode: 'false' }), { ...usual, eol: 'lf', filemode: 'true' });
    }),
  );
  test(
    'what the owner has set for git counts for line endings and nothing else, and no hook of theirs runs',
    withProject(async (p) => {
      const home = path.join(p.base, 'home'),
        marker = path.join(p.base, 'RAN').replaceAll('\\', '/');
      await git(p.root, 'config', '--unset', 'core.autocrlf');
      await put(home, {
        '.gitconfig': `[core]\n\tautocrlf = input\n\thooksPath = "${home.replaceAll('\\', '/')}/hooks"\n\texcludesFile = "${home.replaceAll('\\', '/')}/.config/git/ignore"\n`,
        '.config/git/ignore': '*.md\n',
        '.config/git/attributes': '* -text\n',
        'hooks/reference-transaction': `#!/bin/sh\ntouch "${marker}"\n`,
      });
      await chmod(path.join(home, 'hooks/reference-transaction'), 0o755);
      const code = `
        const { Vault } = await import(${JSON.stringify(pathToFileURL(path.resolve('src/shared/vault.ts')).href)});
        const { writeFile } = await import('node:fs/promises');
        const [base, root] = process.argv.slice(1), vault = await Vault.open(base + '/new.git', root), main = await vault.importProject(root, 'main'), dir = base + '/work/new';
        await vault.folder(dir, main);
        await writeFile(dir + '/docs/b.md', 'x\\r\\ny\\r\\n');
        const taken = await vault.take(dir, { start: main, main, files: ['docs'], message: 'x', when: 1 });
        console.log(JSON.stringify([taken.files, taken.trouble, (await vault.run(['cat-file', 'blob', taken.sha + ':docs/b.md'])).out.toString()]));`;
      const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code, p.base, p.root], {
        encoding: 'utf8',
        // GIT_DIR and the others are set when a program runs inside a git hook.
        env: { ...process.env, HOME: home, XDG_CONFIG_HOME: '', GIT_DIR: path.join(p.base, 'nowhere'), GIT_INDEX_FILE: path.join(p.base, 'nothing') },
      });
      equal(stderr, '');
      deepEqual(JSON.parse(stdout), [['docs/b.md'], [], 'x\ny\n']);
      ok(!existsSync(marker), 'the hook has run');
    }),
  );
});

describe('folders that are complete or not there', { concurrency: 4 }, () => {
  test(
    'another program that still looks at the new files does not stop it',
    withProject(async (p) => {
      const dir = path.join(p.base, 'made');
      equal(
        await makeOnce(dir, async (draft) => {
          await put(draft, { 'sub/a.txt': 'x' });
          const held = await open(path.join(draft, 'sub/a.txt'));
          setTimeout(() => void held.close(), 400);
        }),
        'made',
      );
      equal(await read(dir, 'sub/a.txt'), 'x');
    }),
  );
  test(
    'what a crash has left in the vault goes away, and nothing else',
    withProject(async (p) => {
      const dir = path.join(p.base, 'some.git');
      await mkdir(dir);
      await put(dir, {
        'packed-refs.lock': '',
        'index-9-1': '',
        'index-9-2.lock': '',
        'refs/crew/C1/1/start.lock': '',
        'refs/crew/C1/1/start': 'x',
        config: 'x',
      });
      await removeLocks(dir);
      const left = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);
      deepEqual(left.toSorted(), ['config', 'start']);
    }),
  );
});
