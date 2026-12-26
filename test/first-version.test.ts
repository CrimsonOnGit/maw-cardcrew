// A folder that git does not know yet: what its first version would hold, and that nothing happens before the owner says yes.
import { deepEqual, equal, match } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { firstVersion, saveFirst } from '../src/coordinator/first-version.ts';
import { git, KEY, put, read } from './repo.ts';

const withPlain = (work: (dir: string, scratch: string) => Promise<void>) => async (): Promise<void> => {
  const base = await mkdtemp(path.join(tmpdir(), 'crew é ')),
    dir = path.join(base, "Zoë's plain folder");
  await mkdir(dir);
  try {
    await work(dir, path.join(base, 'scratch'));
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10 });
  }
};
const tracked = async (dir: string): Promise<string[]> => (await git(dir, '-c', 'core.quotepath=false', 'ls-files')).split('\n').filter(Boolean);

test(
  'keys, packages, build folders and very large files stay out, each with its reason, and nothing is saved yet',
  withPlain(async (dir, scratch) => {
    await put(dir, {
      'package.json': '{}',
      'src/grün.js': 'export {};\n',
      'src/config.js': `// settings\n${KEY}\n`,
      '.env': 'NAME=x\n',
      '.env.example': 'NAME=\n',
      'certs/server.pem': 'x\n',
      'node_modules/x/index.js': '1\n',
      'packages/a/node_modules/y/index.js': '1\n',
      'dist/app.js': '1\n',
      'site/dist/page.html': 'no project file lies beside this one\n',
      'tool/env/pyvenv.cfg': 'home = x\n',
      'tool/env/lib/a.py': '1\n',
      'tool/__pycache__/a.pyc': '1\n',
      'other/a.txt': 'a\n',
      'data/image [1].bin': 'a\0b',
    });
    await git(path.join(dir, 'other'), 'init', '-q');
    const large = await open(path.join(dir, 'data', 'film #1.mp4'), 'w');
    await large.truncate(51 * 1024 * 1024);
    await large.close();
    const before = (await readdir(dir)).toSorted();

    const first = await firstVersion(dir, scratch);
    deepEqual(first.files.toSorted(), ['.env.example', '.gitignore', 'data/image [1].bin', 'package.json', 'site/dist/page.html', 'src/grün.js']);
    const why = Object.fromEntries(first.left.map((entry) => [entry.path, entry.why]));
    deepEqual(Object.keys(why).toSorted(), [
      '.env',
      'certs/server.pem',
      'data/film #1.mp4',
      'dist/',
      'node_modules/',
      'other/',
      'packages/a/node_modules/',
      'src/config.js',
      'tool/__pycache__/',
      'tool/env/',
    ]);
    match(why['src/config.js']!, /line 2 looks like a key/);
    match(why['data/film #1.mp4']!, /larger than 50 MB/);
    match(why['node_modules/']!, /installed packages/);
    match(why['tool/env/']!, /installed packages/);
    match(why['dist/']!, /built/);
    match(why['other/']!, /git project of its own/);
    equal(JSON.stringify(first).includes('a1B2c3D4'), false, 'the key itself is never named');
    deepEqual((await readdir(dir)).toSorted(), before);
    equal(existsSync(scratch), false, 'nothing is left behind');

    equal(await saveFirst(dir, scratch, 'main', first), 'saved');
    deepEqual((await tracked(dir)).toSorted(), first.files.toSorted());
    equal(await git(dir, 'status', '--porcelain', '--untracked-files=all'), '');
    equal(await git(dir, 'branch', '--show-current'), 'main');
    match(await read(dir, '.gitignore'), /^node_modules\/$/m);
  }),
);

test(
  'an empty folder gets an empty first version',
  withPlain(async (dir, scratch) => {
    const first = await firstVersion(dir, scratch);
    deepEqual([first.files, first.left, first.gitignore], [[], [], '']);
    equal(await saveFirst(dir, scratch, 'main', first), 'saved');
    equal(await git(dir, 'rev-list', '--count', 'HEAD'), '1');
    deepEqual(await readdir(dir), ['.git']);
  }),
);

test(
  'a .gitignore that is there counts and is only added to, and a git folder without a version keeps its branch',
  withPlain(async (dir, scratch) => {
    await git(dir, 'init', '-q', '-b', 'trunk');
    await put(dir, { '.gitignore': 'private/\n*.log', 'private/diary.txt': 'x\n', 'a.log': 'x\n', 'a.txt': 'x\n', '.env': 'x\n', '.cardcrew/crew': 'x\n' });
    const first = await firstVersion(dir, scratch);
    deepEqual(first.files.toSorted(), ['.gitignore', 'a.txt']);
    deepEqual(
      first.left.map((entry) => entry.path),
      ['.env'],
      'what the owner ignores needs no word',
    );
    equal(await saveFirst(dir, scratch, 'trunk', first), 'saved');
    equal(await read(dir, '.gitignore'), 'private/\n*.log\n/.env\n');
    equal(await git(dir, 'branch', '--show-current'), 'trunk');
  }),
);

test(
  'if the folder has changed since the owner has seen the list, nothing is saved',
  withPlain(async (dir, scratch) => {
    await put(dir, { 'a.txt': 'x\n', 'b.js': '1\n' });
    const first = await firstVersion(dir, scratch);
    await put(dir, { 'b.js': `${KEY}\n` });
    equal(await saveFirst(dir, scratch, 'main', first), 'changed');
    deepEqual((await readdir(dir)).toSorted(), ['a.txt', 'b.js']);
  }),
);
