// A test runs inside the project, so that the installed packages are found there. Nothing else of the owner's folder may take part.
import { deepEqual, equal, match } from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { closeOff, linkOwn } from '../src/shared/apart.ts';
import { withCrew, type Crew } from './crew.ts';
import { put } from './repo.ts';

/** A project with packages of its own. The second one uses the first one, and the third one is a command. */
const SHOP = {
  '.gitignore': 'node_modules/\n.cardcrew/\n',
  'package.json': '{ "name": "shop", "private": true, "workspaces": ["packages/*"], "scripts": { "test": "node packages/b/test.js", "tool": "shop-tool" } }\n',
  'packages/a/package.json': '{ "name": "@shop/a", "version": "1.0.0", "main": "index.js" }\n',
  'packages/a/index.js': 'exports.price = () => 10;\n',
  'packages/b/package.json': '{ "name": "@shop/b", "version": "1.0.0", "main": "index.js" }\n',
  'packages/b/index.js': "exports.total = (count) => count * require('@shop/a').price();\n",
  'packages/b/test.js': "const total = require('./index.js').total(2);\nif (!(total >= 20)) throw new Error('wrong total: ' + total);\n",
  'packages/tool/package.json': '{ "name": "tool", "version": "1.0.0", "bin": { "shop-tool": "cli.js" } }\n',
  'packages/tool/cli.js': "#!/usr/bin/env node\nconsole.log('fine');\n",
};
const TEST_SHOP = 'node packages/b/test.js',
  INSTALL = 'npm install --offline --no-audit --no-fund';

/** What `npm install` makes in the owner's folder: the project's own packages are links into that same folder. */
async function installed(crew: Crew): Promise<void> {
  const link = async (from: string, to: string): Promise<void> => {
    await mkdir(path.dirname(path.join(crew.p.root, from)), { recursive: true });
    await symlink(path.join(crew.p.root, to), path.join(crew.p.root, from), 'junction');
  };
  for (const name of ['a', 'b']) await link(`node_modules/@shop/${name}`, `packages/${name}`);
  await link('node_modules/tool', 'packages/tool');
  crew.use({ check: TEST_SHOP, setup: INSTALL });
}
const shop = (work: (crew: Crew) => Promise<void>): (() => Promise<void>) =>
  withCrew(
    async (crew) => {
      await installed(crew);
      await work(crew);
    },
    { files: SHOP },
  );

describe("the project's own packages", { concurrency: 4, timeout: 60_000 }, () => {
  test(
    "a card is tested with its own version of them, not with that in the owner's folder",
    shop(async (crew) => {
      await crew.approved('C1', { 'packages/a/index.js': 'exports.cost = () => 10;\n' }); // package b still asks for price()
      await crew.run();
      equal(crew.state('C1'), 'ready', 'it breaks the project, so it goes back');
      match(crew.output('C1'), /price is not a function/);
    }),
  );
  test(
    'a card that changes two of them together can land',
    shop(async (crew) => {
      await crew.approved('C1', {
        'packages/a/index.js': 'exports.price = () => 10;\nexports.tax = () => 2;\n',
        'packages/b/index.js': "const a = require('@shop/a');\nexports.total = (count) => count * (a.price() + a.tax());\n",
      });
      await crew.run();
      equal(crew.state('C1'), 'done', 'it is right, so nothing speaks against it');
      deepEqual(crew.ran, [TEST_SHOP], 'nothing has to be installed for that');
    }),
  );
  test(
    "one that a card deletes is not taken from the owner's folder",
    shop(async (crew) => {
      await crew.approved('C1', { 'packages/a/package.json': null, 'packages/a/index.js': null });
      crew.w.e.db.set('setup', ''); // also in a project that has no command for installing
      await crew.run();
      equal(crew.state('C1'), 'ready', 'package b cannot work without it');
      match(crew.output('C1'), /@shop.a.this-package-is-no-longer-part-of-the-project/);
    }),
  );
  test(
    'one that a card adds is there when the card is tested',
    shop(async (crew) => {
      await crew.approved('C1', {
        'packages/c/package.json': '{ "name": "@shop/c", "version": "1.0.0", "main": "index.js" }\n',
        'packages/c/index.js': 'exports.tax = () => 2;\n',
        'packages/b/index.js': "exports.total = (count) => count * (require('@shop/a').price() + require('@shop/c').tax());\n",
      });
      await crew.run();
      equal(crew.state('C1'), 'done');
    }),
  );
  test(
    'their commands are those of the card too',
    shop(async (crew) => {
      crew.use({ check: 'npm run tool', setup: INSTALL });
      equal(spawnSync(INSTALL, { cwd: crew.p.root, shell: true, windowsHide: true }).status, 0); // it makes node_modules/.bin
      await crew.approved('C1', { 'packages/tool/cli.js': "#!/usr/bin/env node\nthrow new Error('this does not work');\n" });
      await crew.run();
      equal(crew.state('C1'), 'ready');
    }),
  );
});

describe('what is linked and what is left alone', { concurrency: 4 }, () => {
  /** An owner's folder with the test folder in it. */
  const withFolders =
    (work: (root: string, dir: string, base: string) => Promise<void>): (() => Promise<void>) =>
    async () => {
      const base = await mkdtemp(path.join(tmpdir(), 'cardcrew-apart-')),
        root = path.join(base, 'shop'),
        dir = path.join(root, '.cardcrew', 'work', 'C1');
      try {
        await mkdir(dir, { recursive: true });
        await work(root, dir, base);
      } finally {
        await rm(base, { recursive: true, force: true, maxRetries: 5 });
      }
    };
  const link = async (from: string, to: string): Promise<void> => {
    await mkdir(path.dirname(from), { recursive: true });
    await symlink(to, from, 'junction');
  };
  const modules = (dir: string): Promise<string[]> => readdir(path.join(dir, 'node_modules')).catch(() => []);

  test(
    'installed packages are found further up, also those that are links',
    withFolders(async (root, dir, base) => {
      await put(root, { 'node_modules/left/package.json': '{}', 'node_modules/.pnpm/right/package.json': '{}' });
      await put(base, { 'other/package.json': '{}' });
      await link(path.join(root, 'node_modules', 'right'), path.join(root, 'node_modules', '.pnpm', 'right'));
      await link(path.join(root, 'node_modules', 'other'), path.join(base, 'other')); // a package that the owner works on elsewhere
      await linkOwn(root, dir);
      deepEqual(await modules(dir), []);
    }),
  );
  test(
    'a link that leads nowhere is no reason to stop',
    withFolders(async (root, dir) => {
      await put(root, { 'packages/a/package.json': '{}' });
      await put(dir, { 'packages/a/package.json': '{}' });
      await link(path.join(root, 'node_modules', '0'), path.join(root, 'packages', 'gone'));
      await link(path.join(root, 'node_modules', 'a'), path.join(root, 'packages', 'a'));
      await linkOwn(root, dir);
      deepEqual(await modules(dir), ['a']);
    }),
  );
  test(
    'it does not matter by which way the project is reached',
    withFolders(async (root, dir, base) => {
      await put(root, { 'packages/a/package.json': '{}' });
      await put(dir, { 'packages/a/package.json': '{ "name": "a" }' });
      await link(path.join(root, 'node_modules', 'a'), path.join(root, 'packages', 'a'));
      const way = path.join(base, 'way');
      await link(way, root);
      await linkOwn(way, path.join(way, path.relative(root, dir)));
      equal(await readFile(path.join(dir, 'node_modules', 'a', 'package.json'), 'utf8'), '{ "name": "a" }');
    }),
  );
  test(
    'commands: one without a name of its own is called like its package, and none leads out of the folder',
    withFolders(async (root, dir) => {
      await put(root, { 'packages/a/x.js': '', 'packages/b/x.js': '', 'node_modules/.bin/a': 'a', 'secret.txt': 'secret' });
      await put(dir, { 'packages/a/package.json': '{ "bin": "x.js" }', 'packages/b/package.json': '{ "bin": { "../../secret.txt": "x.js" } }' });
      for (const name of ['a', 'b']) await link(path.join(root, 'node_modules', '@shop', name), path.join(root, 'packages', name));
      await linkOwn(root, dir);
      deepEqual(await readdir(path.join(dir, 'node_modules', '.bin')), ['a']);
      equal(existsSync(path.join(dir, 'secret.txt')), false);
    }),
  );
  test(
    'a command of the project is found in this folder, also if git stores its file as one that cannot be run',
    { skip: process.platform === 'win32' && 'Windows does not ask whether a file may be run' },
    withFolders(async (root, dir) => {
      const tool = (words: string): string => `#!/usr/bin/env node\nconsole.log('${words}', ...process.argv.slice(2));\n`,
        own = path.join(dir, 'packages/a/x y.js');
      await put(root, { 'packages/a/x y.js': tool('the owner'), 'packages/a/package.json': '{ "bin": "x y.js" }' });
      await put(dir, { 'packages/a/x y.js': tool('the card'), 'packages/a/package.json': '{ "bin": "x y.js" }' });
      await chmod(path.join(root, 'packages/a/x y.js'), 0o755);
      await chmod(own, 0o644);
      await link(path.join(root, 'node_modules', 'a'), path.join(root, 'packages', 'a'));
      await mkdir(path.join(root, 'node_modules', '.bin'));
      await symlink('../a/x y.js', path.join(root, 'node_modules', '.bin', 'a'));
      await linkOwn(root, dir);
      const bins = [dir, root].map((folder) => path.join(folder, 'node_modules', '.bin')),
        run = spawnSync('a', ['one two', '*'], { cwd: dir, env: { ...process.env, PATH: [...bins, process.env.PATH].join(':') }, encoding: 'utf8' });
      equal(run.stdout, 'the card one two *\n', run.stderr);
      equal((await stat(own)).mode & 0o777, 0o644, 'git would take another mode for a change of the chat');
    }),
  );
  test(
    'a folder gets a package.json only if there is one further up that npm would find',
    withFolders(async (root, dir) => {
      await closeOff(root, dir);
      deepEqual(await readdir(dir), [], 'a project without npm');
      await put(root, { 'package.json': '{}' });
      await closeOff(root, dir);
      deepEqual(await readdir(dir), ['package.json']);
    }),
  );
});

/** A project whose check is started by npm. */
const SMALL = {
  '.gitignore': 'node_modules/\n.cardcrew/\n',
  'package.json': '{ "name": "small", "private": true, "scripts": { "test": "node check.js" } }\n',
  'check.js': "console.log('fine');\n",
};

describe('files further up', { concurrency: 4, timeout: 60_000 }, () => {
  test(
    "a file that a card deletes is not taken from the owner's folder when the card is tested",
    withCrew(
      async (crew) => {
        await crew.approved('C1', { 'package.json': null, 'check.js': "throw new Error('nothing works any more');\n" });
        await crew.run();
        equal(crew.state('C1'), 'ready', 'without package.json there is no "npm test"');
      },
      { files: SMALL, check: 'npm test' },
    ),
  );
  test(
    "the setup never installs anything in the owner's folder",
    withCrew(
      async (crew) => {
        crew.use({ check: 'node check.js', setup: INSTALL });
        await crew.approved('C1', { 'package.json': null, 'app/package.json': '{ "name": "small", "private": true }\n' });
        await crew.run();
        deepEqual([crew.inRoot('node_modules'), crew.inRoot('package-lock.json')], [false, false]);
      },
      {
        files: {
          ...SMALL,
          'package.json': '{ "name": "small", "private": true, "dependencies": { "words": "file:./words" } }\n',
          'words/package.json': '{ "name": "words", "version": "1.0.0", "main": "index.js" }\n',
          'words/index.js': "exports.hello = 'Hello';\n",
        },
      },
    ),
  );
  /** Prints where Python looks first for modules. A package that was installed with "pip install -e" leads to the owner's folder, and comes after that. */
  const LOOKS = `node -e "console.log(require('path').relative(process.cwd(), (process.env.PYTHONPATH || 'nowhere').split(require('path').delimiter)[0]) || 'top')"`;
  for (const [what, files, place] of [
    ['a Python project with a folder src is tested with its own files', { 'pyproject.toml': '[project]\nname = "shop"\n', 'src/shop/__init__.py': '' }, 'src'],
    ['a Python project without such a folder too', { 'setup.py': 'from setuptools import setup\nsetup()\n', 'shop/__init__.py': '' }, 'top'],
    ['every other project does not hear of Python', { 'src/a.js': '' }, 'nowhere'],
  ] as const)
    test(
      what,
      withCrew(
        async (crew) => {
          crew.finished('f', LOOKS, `${place}\n`);
          await crew.approved('C1', { 'b.txt': 'b\n' });
          await crew.run();
          equal(crew.state('C1'), 'done', crew.output('C1'));
        },
        { files: { '.gitignore': '.cardcrew/\n', ...files }, check: '' },
      ),
    );
});

describe('packages that a program opens by their path', { concurrency: 4, timeout: 60_000 }, () => {
  /** Not through the search of Node, which looks further up. */
  const SERVE = "const text = require('fs').readFileSync('node_modules/drawing/build/drawing.js', 'utf8');\nif (text !== 'draw') throw new Error(text);\n";
  const FILES = {
    '.gitignore': 'node_modules/\n.cardcrew/\n',
    'package.json':
      '{ "name": "game", "private": true, "dependencies": { "drawing": "1.0.0", "@big/one": "1.0.0", "missing": "1.0.0" }, "devDependencies": { "helper": "1.0.0" } }\n',
    'serve.js': SERVE,
  };
  const game = (work: (crew: Crew) => Promise<void>): (() => Promise<void>) =>
    withCrew(
      async (crew) => {
        await put(crew.p.root, {
          'node_modules/drawing/build/drawing.js': 'draw',
          'node_modules/@big/one/index.js': '1',
          'node_modules/helper/index.js': '1',
          'node_modules/deep/index.js': '1',
        });
        crew.use({ check: 'node serve.js', setup: INSTALL });
        await work(crew);
      },
      { files: FILES },
    );
  test(
    'they lie in the folder of a test and of a card too, as links',
    game(async (crew) => {
      await crew.approved('C1', { 'a.js': '1\n' });
      await crew.run();
      equal(crew.state('C1'), 'done', crew.output('C1'));
      deepEqual(crew.ran, ['node serve.js'], 'nothing has to be installed for that');
      const dir = path.join(crew.p.root, '.cardcrew', 'work', 'C2-1');
      await put(dir, { 'package.json': FILES['package.json'] });
      await linkOwn(crew.p.root, dir);
      deepEqual((await readdir(path.join(dir, 'node_modules'))).sort(), ['@big', 'drawing', 'helper'], 'only what package.json names');
      equal(await readFile(path.join(dir, 'node_modules/drawing/build/drawing.js'), 'utf8'), 'draw');
      await rm(dir, { recursive: true });
      equal(existsSync(path.join(crew.p.root, 'node_modules/drawing/build/drawing.js')), true, "the owner's stay when the folder goes");
    }),
  );
  test(
    'a folder with an installation of its own is left alone',
    game(async (crew) => {
      const dir = path.join(crew.p.root, '.cardcrew', 'work', 'C2-1');
      await put(dir, { 'package.json': FILES['package.json'], 'node_modules/.package-lock.json': '{}', 'node_modules/helper/index.js': '2' });
      await linkOwn(crew.p.root, dir);
      deepEqual((await readdir(path.join(dir, 'node_modules'))).sort(), ['.package-lock.json', 'helper']);
    }),
  );
});
