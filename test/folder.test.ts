// Bringing the owner's folder up to date: only forward, and never over anything of the owner's.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { appendFile, chmod, copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { updateFolder, type Folder } from '../src/shared/folder.ts';
import { git, hold, put, read, windows, withProject, type Project } from './repo.ts';

const update = async (p: Project, root = p.root, branch = 'main'): Promise<Folder> => updateFolder(p.vault, root, branch, await p.vault.main());
const short = ({ state, by, why, files }: Folder): unknown[] => [state, by, why, files];

/** Everything in the folder, and what git thinks of it. */
async function picture(root: string): Promise<Record<string, string>> {
  const seen: Record<string, string> = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name),
      name = path.relative(root, file).replaceAll('\\', '/');
    if (name === '.git' || name.startsWith('.git/')) continue;
    seen[name] = entry.isFile() ? (await readFile(file)).toString('latin1') : 'folder';
  }
  for (const args of ['status --porcelain --ignored', 'ls-files --stage -v', 'rev-parse HEAD', 'symbolic-ref -q HEAD', 'stash list', 'for-each-ref'])
    seen[`git ${args}`] = await git(root, ...args.split(' ')).catch(() => 'no');
  return seen;
}
/** Does this, and nothing in the folder may be different afterwards. */
async function nothingChanges(root: string, work: () => Promise<Folder>): Promise<Folder> {
  const before = await picture(root),
    result = await work();
  deepEqual(await picture(root), before);
  return result;
}
describe('the folder gets what has landed', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'changed, new and deleted files arrive, and what git does not know stays',
    withProject(async (p) => {
      await put(p.root, { 'my notes.txt': 'mine\n', 'app.log': 'written by the product\n', 'data/new.db': 'the same\n' });
      const long = `${'long-folder-name/'.repeat(14)}file.txt`;
      await p.land({ 'a.txt': 'new\n', 'docs/Zoë & b[1].md': 'Z\n', [long]: 'l\n' });
      await p.vault.run(['tag', 'a-name', await p.vault.main()]);
      await p.land({ 'old.txt': null, 'src/x.js': null, 'src/y.js': 'y\n' });
      deepEqual(short(await update(p)), ['updated', 0, undefined, undefined]);
      equal(await read(p.root, 'a.txt'), 'new\n');
      equal(await read(p.root, 'docs/Zoë & b[1].md'), 'Z\n');
      equal(await read(p.root, long), 'l\n');
      ok(!existsSync(path.join(p.root, 'old.txt')));
      deepEqual(await readdir(path.join(p.root, 'src')), ['y.js']);
      equal(await read(p.root, 'my notes.txt'), 'mine\n');
      equal(await read(p.root, 'app.log'), 'written by the product\n');
      equal(await git(p.root, '-c', 'core.longpaths=true', 'status', '--porcelain'), '?? data/\n?? "my notes.txt"');
      equal(await git(p.root, 'rev-parse', 'main'), await p.vault.main());
      equal(await git(p.root, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main', 'no other name is left behind');
      ok(!existsSync(path.join(p.root, '.git', 'FETCH_HEAD')));
      deepEqual(short(await update(p)), ['updated', 0, undefined, undefined], 'asked again, nothing happens');
    }),
  );
  test(
    'a file that becomes a folder, and a folder that becomes a file',
    withProject(async (p) => {
      await p.land({ 'a.txt': null, 'a.txt/part.txt': 'p\n', 'docs/a.md': null, docs: 'one file\n' });
      equal((await update(p)).state, 'updated');
      equal(await read(p.root, 'a.txt/part.txt'), 'p\n');
      equal(await read(p.root, 'docs'), 'one file\n');
    }),
  );
  test(
    'a name that changes only between upper and lower case',
    withProject(async (p) => {
      await p.land({ 'docs/a.md': null, 'docs/A.md': 'other\n' });
      equal((await update(p)).state, 'updated');
      deepEqual(await readdir(path.join(p.root, 'docs')), ['A.md']);
      equal(await git(p.root, 'status', '--porcelain'), '');
    }),
  );
  test(
    "the owner's settings for files count, and those that would refuse, stash or ask do not",
    withProject(
      async (p) => {
        await p.land({ 'a.txt': 'one\nmore\n' });
        equal((await update(p)).state, 'updated');
        equal(await read(p.root, 'a.txt'), 'one\r\nmore\r\n');
        equal(await git(p.root, 'status', '--porcelain'), '');
      },
      { settings: { 'core.autocrlf': 'true', 'merge.ff': 'false', 'merge.verifySignatures': 'true', 'merge.autostash': 'true', 'protocol.version': '0' } },
    ),
  );
  test(
    'a project that was fetched without its history, and one that is a second folder of a repository',
    withProject(async (p) => {
      const other = `${p.root} 2`,
        shallow = `${p.root} 3`;
      await git(p.root, 'commit', '-qm', 'second', '--allow-empty');
      await git(p.root, 'worktree', 'add', '-q', '-b', 'side', other);
      await git(p.base, 'clone', '-q', '-c', 'core.autocrlf=false', '--depth', '1', `file://${p.root.replaceAll('\\', '/').replace(/%/g, '%25')}`, shallow);
      for (const [root, branch] of [
        [other, 'side'],
        [shallow, 'main'],
      ] as const) {
        const own = await p.another(root, branch);
        await own.land({ 'a.txt': 'new\n' });
        deepEqual(short(await update(own, root, branch)), ['updated', 0, undefined, undefined]);
        equal(await read(root, 'a.txt'), 'new\n');
      }
    }),
  );
  test(
    'no hook runs, wherever it is written down',
    withProject(async (p) => {
      const events = ['post-merge', 'post-checkout', 'reference-transaction', 'post-index-change'];
      await put(p.root, Object.fromEntries(events.map((name) => [`.git/hooks/${name}`, `#!/bin/sh\ntouch ran-${name}\n`])));
      if (!windows) for (const name of events) await chmod(path.join(p.root, '.git/hooks', name), 0o755);
      await git(p.root, 'config', 'hook.my.own=x.command', 'touch ran-setting #');
      for (const name of events) await git(p.root, 'config', '--add', 'hook.my.own=x.event', name);
      await p.land({ 'a.txt': 'new\n' });
      await rm(path.join(p.root, 'ran-setting'), { force: true });
      equal((await update(p)).state, 'updated');
      deepEqual(
        (await readdir(p.root)).filter((name) => name.startsWith('ran-')),
        [],
      );
    }),
  );
});

describe('it stays as it is, and the reason is named', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'unsaved changes in files that git knows',
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n' });
      await p.land({ 'a.txt': 'newer\n' });
      await p.land({ 'docs/a.md': 'new\n' });
      await put(p.root, { 'src/x.js': 'mine, not saved\r\n' });
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 3, 'unsaved', ['src/x.js']]);
      await git(p.root, 'add', 'src/x.js');
      await rm(path.join(p.root, 'old.txt'));
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 3, 'unsaved', ['old.txt', 'src/x.js']]);
      await git(p.root, 'reset', '-q', '--hard');
      deepEqual(short(await update(p)), ['updated', 0, undefined, undefined]);
    }),
  );
  test(
    'changes that git was told not to mention',
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n', 'docs/a.md': 'new\n', 'old.txt': null });
      for (const [flag, file] of [
        ['--assume-unchanged', 'a.txt'],
        ['--skip-worktree', 'docs/a.md'],
        ['--skip-worktree', 'old.txt'],
      ] as const) {
        const before = await read(p.root, file);
        await git(p.root, 'update-index', flag, file);
        await put(p.root, { [file]: 'my own settings\n' });
        deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'unsaved', [file]]);
        await put(p.root, { [file]: before });
        await git(p.root, 'update-index', flag.replace('--', '--no-'), file);
      }
      equal((await update(p)).state, 'updated');
    }),
  );
  test(
    'a file of the owner has the name of one that is to arrive, whether git sees it, ignores it or knows its content',
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n', 'TODO.md': 'from a card\n', 'zz/new.txt': 'n\n', 'deep/er/f.txt': 'f\n', 'dist/app.js': 'x\n', 'Zoë 1.md': 'z\n' });
      await put(p.root, { '.git/info/exclude': 'TODO.md\n' });
      for (const [mine, text] of [
        ['TODO.md', 'three weeks of notes\n'],
        ['zz/new.txt', 'my own\n'],
        ['zz/new.txt', 'n\n'],
        ['dist/app.js', 'built here\n'],
        ['Zoë 1.md', 'mine\n'],
      ] as const) {
        await put(p.root, { [mine]: text });
        deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'in the way', [mine]]);
        await rm(path.join(p.root, mine));
      }
      await put(p.root, { deep: 'a file where a folder is needed\n' });
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'in the way', ['deep']]);
      await rm(path.join(p.root, 'deep'));
      equal((await update(p)).state, 'updated');
    }),
  );
  test(
    'a folder of the owner stands where a file is to arrive, also one that git ignores',
    withProject(async (p) => {
      await p.land({ dist: 'a file now\n', 'docs/a.md': null, docs: 'a file now\n' });
      await put(p.root, { 'dist/app.js': 'built here\n' });
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'in the way', ['dist']]);
      await rm(path.join(p.root, 'dist'), { recursive: true });
      await put(p.root, { 'docs/mine.log': 'mine\n' });
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'in the way', ['docs']]);
    }),
  );
  test(
    'another branch is open, or none',
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n' });
      await git(p.root, 'switch', '-q', '-c', 'my-idea');
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'other branch', undefined]);
      await git(p.root, 'switch', '-q', '--detach');
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'other branch', undefined]);
      await git(p.root, 'branch', '-m', 'main', 'renamed');
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'other branch', undefined]);
      await git(p.root, 'merge', '-q', '--ff-only', await p.vault.main());
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 0, 'other branch', undefined], 'the next card would not arrive');
    }),
  );
  test(
    'a merge, a rebase, or something else of git is under way',
    withProject(async (p) => {
      await p.land({ 'old.txt': 'new\n' });
      await git(p.root, 'switch', '-q', '-c', 'side');
      await put(p.root, { 'a.txt': 'side\n' });
      await git(p.root, 'commit', '-qam', 'side');
      await git(p.root, 'switch', '-q', 'main');
      await git(p.root, 'merge', '-q', '--no-commit', '--no-ff', '-s', 'ours', 'side');
      equal(await git(p.root, 'status', '--porcelain'), '', 'nothing to see in the files');
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'busy', undefined]);
      await git(p.root, 'merge', '--abort');
      for (const name of ['CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge/done', 'rebase-apply/next', 'sequencer/todo']) {
        const text = `${await git(p.root, 'rev-parse', 'side')}\n`;
        await put(p.root, { [`.git/${name}`]: text });
        deepEqual(short(await update(p)), ['behind', 1, 'busy', undefined], name);
        await rm(path.join(p.root, '.git', name.split('/')[0]!), { recursive: true });
      }
      equal((await update(p)).state, 'updated');
    }),
  );
  test(
    'own commits that the crew does not have',
    withProject(async (p) => {
      await put(p.root, { 'mine.txt': 'mine\n' });
      await git(p.root, 'add', '-A');
      await git(p.root, 'commit', '-qm', 'mine');
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['updated', 0, undefined, undefined], 'everything of the crew is there');
      await p.land({ 'a.txt': 'new\n' });
      deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'own commits', undefined]);
    }),
  );
  test(
    'git itself says no, or there is no folder any more',
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n' });
      await put(p.root, { '.git/index.lock': '' });
      const result = await nothingChanges(p.root, () => update(p));
      deepEqual(short(result), ['behind', 1, 'git', undefined]);
      match(result.text!, /index\.lock.*exists/i);
      ok(existsSync(path.join(p.root, '.git/index.lock')), 'it may belong to a program that is still working');
      await rename(p.root, `${p.root} moved`);
      equal((await update(p)).why, 'no folder');
      await mkdir(p.root);
      equal((await update(p)).why, 'no folder', 'an empty folder is no project');
      await rm(p.root, { recursive: true });
      await rename(`${p.root} moved`, p.root);
    }),
  );
});

describe('the owner does something at this very moment', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'a file is saved after the look at the folder',
    withProject(
      async (p) => {
        await p.land({ 'a.txt': 'new\n', 'zz/new.txt': 'n\n' });
        const changes = p.vault.changes.bind(p.vault);
        p.vault.changes = async (...args) => {
          await put(p.root, { 'a.txt': 'saved just now\n' });
          return changes(...args);
        };
        deepEqual(short(await update(p)), ['behind', 1, 'unsaved', ['a.txt']]);
        equal(await read(p.root, 'a.txt'), 'saved just now\n');
        equal(await git(p.root, 'stash', 'list'), '');
        ok(!existsSync(path.join(p.root, 'zz')));
      },
      { settings: { 'merge.autostash': 'true' } },
    ),
  );
  test(
    'files are written while the work of git is put back',
    withProject(async (p) => {
      await p.land({ 'TODO.md': 'from a card\n', 'zz/new.txt': 'n\n' });
      await put(p.root, { 'TODO.md': 'mine\n' });
      const withIndex = p.vault.withIndex.bind(p.vault);
      p.vault.withIndex = (async (work) => {
        await put(p.root, { 'zz/new.txt': 'written just now\n', 'a.txt': 'saved just now\n' });
        return withIndex(work);
      }) as typeof withIndex;
      deepEqual(short(await update(p)), ['behind', 1, 'in the way', ['TODO.md']]);
      equal(await read(p.root, 'zz/new.txt'), 'written just now\n');
      equal(await read(p.root, 'a.txt'), 'saved just now\n');
      equal(await read(p.root, 'TODO.md'), 'mine\n');
    }),
  );
});

describe('another program holds a file', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    'on Windows a file that is open somewhere is noticed before anything is touched, and the next try works',
    { skip: !windows && 'only on Windows' },
    withProject(async (p) => {
      await p.land({ 'a.txt': 'new\n', 'docs/a.md': 'new\n', 'old.txt': null, 'zz/new.txt': 'n\n' });
      for (const file of ['docs/a.md', 'old.txt']) {
        const free = await hold(path.join(p.root, file));
        deepEqual(short(await nothingChanges(p.root, () => update(p))), ['behind', 1, 'held', [file]]);
        await free();
      }
      const other = await hold(path.join(p.root, 'src/x.js'));
      deepEqual(short(await update(p)), ['updated', 0, undefined, undefined], 'a held file that does not change is no obstacle');
      await other();
      ok(!existsSync(path.join(p.root, 'old.txt')));
    }),
  );

  const NEW = {
    'a.txt': 'one\ntwo\nnew\n',
    'b[1].txt': 'new\n',
    '-q.txt': 'new\n',
    [windows ? "docs/Zoë '1'.txt" : 'docs/Zoë "1".txt']: 'z\n',
    'old.txt': null,
    'src/x.js': null,
    'src/X.js': 'a new spelling\n',
    'new/deep/er.txt': 'n\n',
    'mine/theirs.txt': 't\n',
    'lonely/theirs.txt': 't\n',
  };
  const OLD = { 'a.txt': 'one\ntwo\n', 'b[1].txt': 'b\n', 'b1.txt': 'b1\n', '-q.txt': 'q\n', 'old.txt': 'bye\n', 'src/x.js': 'x\n', 'zz/tool': 'tool\n' };
  /** Everything but one file is written, then git gives up. */
  const halfway = (
    settings: Record<string, string>,
    file: string,
    stop: (p: Project) => Promise<{ own: Project; free: () => Promise<void> }>,
  ): (() => Promise<void>) =>
    withProject(
      async (p) => {
        for (const name of Object.keys(OLD)) await rm(path.join(p.root, name));
        await git(p.root, 'checkout', '-q', '--', '.'); // with the line endings that git writes here
        const { own, free } = await stop(p);
        for (const name of ['mine/empty', 'lonely']) await mkdir(path.join(p.root, name), { recursive: true });
        await put(p.root, { 'new notes.txt': 'mine\n' });
        const result = await nothingChanges(p.root, () => update(own)).finally(free);
        deepEqual(short(result), ['behind', 1, 'held', [file]], JSON.stringify(result));
        deepEqual(short(await update(own)), ['updated', 0, undefined, undefined]);
        ok(!existsSync(path.join(p.root, 'old.txt')));
        deepEqual(await readdir(path.join(p.root, 'src')), ['X.js']);
        equal(await read(p.root, 'new notes.txt'), 'mine\n');
        equal(await git(p.root, 'status', '--porcelain'), '?? "new notes.txt"');
      },
      { files: OLD, settings },
    );
  for (const autocrlf of ['false', 'true'])
    test(
      `if git stops halfway, exactly what it has written is put back (core.autocrlf=${autocrlf})`,
      { skip: !windows && process.getuid?.() === 0 && 'root may write everywhere' },
      halfway({ 'core.autocrlf': autocrlf }, windows ? 'zz/tool.exe' : 'zz/tool', async (p) => {
        if (!windows) {
          await p.land({ ...NEW, 'zz/tool': 'new\n' });
          await chmod(path.join(p.root, 'zz'), 0o555);
          return { own: p, free: () => chmod(path.join(p.root, 'zz'), 0o755) };
        }
        // A program that is running can be renamed, so only git finds out.
        const tool = path.join(p.root, 'zz/tool.exe');
        await copyFile('C:/Windows/System32/PING.EXE', tool);
        await git(p.root, 'add', '-A');
        await git(p.root, 'commit', '-qm', 'tool');
        const own = await p.another(p.root, 'main'),
          copy = path.join(p.base, 'tool.exe');
        await copyFile(tool, copy);
        await appendFile(copy, 'new');
        await own.land({ ...NEW, 'zz/tool.exe': await readFile(copy) });
        const child = spawn(tool, ['-n', '60', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
        await once(child, 'spawn');
        const free = async (): Promise<void> => {
          child.kill();
          await once(child, 'exit');
        };
        return { own, free };
      }),
    );
});
