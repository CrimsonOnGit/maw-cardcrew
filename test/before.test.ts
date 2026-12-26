// What is looked at before anything starts: the programs of this PC, the folder, and what could cause trouble in it.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { githubLogin, lookAtFolder, programsMissing, warnings } from '../src/coordinator/before.ts';
import { git, put, withProject } from './repo.ts';

/** A folder without git. */
const withFolder = (work: (dir: string) => Promise<void>) => async (): Promise<void> => {
  const base = await mkdtemp(path.join(tmpdir(), 'crew é ')),
    dir = path.join(base, 'my project');
  await mkdir(dir);
  try {
    await work(dir);
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10 });
  }
};

test('old programs are named, with what to do', () => {
  deepEqual(programsMissing('24.0.0', 'git version 2.38.0'), []);
  deepEqual(programsMissing('26.15.1', 'git version 2.56.1.windows.2'), []);
  match(programsMissing('22.9.0', 'git version 2.56.1')[0]!, /Node 22\.9\.0.*24 or newer/);
  match(programsMissing('26.0.0', 'git version 2.9.5')[0]!, /Git 2\.9\.5.*2\.38 or newer/);
  match(programsMissing('26.0.0', '')[0]!, /Git is missing/);
  equal(programsMissing('22.0.0', '').length, 2);
});

test(
  'a project with git: the folder, and the branch that is open',
  withProject(async (p) => {
    const found = await lookAtFolder(p.root);
    deepEqual([found.kind, found.branch, found.unsaved], ['project', 'main', []]);
    await git(p.root, 'switch', '-qc', 'my/idea');
    await put(p.root, { 'a.txt': 'changed\n', 'new.txt': 'new\n' });
    const later = await lookAtFolder(p.root);
    deepEqual([later.branch, later.unsaved.toSorted()], ['my/idea', ['a.txt', 'new.txt']]);
    match((await warnings(p.root, later)).join('\n'), /2 files.*not saved in git.*last saved version/);
    const packages = ['node_modules/a/index.js', 'web/node_modules/b/index.js'];
    match((await warnings(p.root, { ...later, unsaved: [...packages, 'a.js'] })).join('\n'), /1 file has changes/, 'installed packages are no work of anybody');
    ok(!(await warnings(p.root, { ...later, unsaved: packages })).join('\n').includes('not saved in git'));
  }),
);

test(
  'folders that cannot be used say why',
  withProject(async (p) => {
    const inside = await lookAtFolder(path.join(p.root, 'src'));
    equal(inside.kind, 'no');
    match(inside.why!, /only a part of the project in .*100%25 test project/);
    await git(p.root, 'checkout', '-q', '--detach');
    match((await lookAtFolder(p.root)).why!, /no branch is open/i);
    match((await lookAtFolder(path.join(p.base, 'gone'))).why!, /no such folder/i);
    match((await lookAtFolder(path.join(p.root, 'a.txt'))).why!, /no such folder/i);
    for (const large of [homedir(), path.parse(p.root).root]) match((await lookAtFolder(large)).why!, /folder of its own/);
    match((await lookAtFolder(path.join(p.root, '.git'))).why!, /part of/);
  }),
);

test(
  'an account whose own folder is not there can use the crew all the same',
  withProject(async (p) => {
    const name = process.platform === 'win32' ? 'USERPROFILE' : 'HOME',
      home = process.env[name],
      cwd = process.cwd();
    process.env[name] = path.join(p.base, 'gone');
    process.chdir(p.root); // as the owner does it
    try {
      equal((await lookAtFolder(p.root)).kind, 'project');
    } finally {
      process.chdir(cwd);
      process.env[name] = home;
    }
  }),
);

test(
  'a folder without git, or whose git holds nothing yet, is a plain one',
  withFolder(async (dir) => {
    deepEqual([(await lookAtFolder(dir)).kind, (await lookAtFolder(dir)).branch], ['plain', 'main']);
    await git(dir, 'init', '-q', '-b', 'trunk');
    deepEqual([(await lookAtFolder(dir)).kind, (await lookAtFolder(dir)).branch], ['plain', 'trunk']);
  }),
);

test(
  'warns about OneDrive, large files outside of git, and test programs that would look into the folders of the chats',
  withProject(async (p) => {
    const said = async (env: NodeJS.ProcessEnv = {}): Promise<string> => (await warnings(p.root, await lookAtFolder(p.root), env)).join('\n');
    equal(await said(), '');
    match(await said({ OneDrive: path.dirname(p.root) }), /OneDrive/);
    equal(await said({ OneDrive: p.root.slice(0, -3) }), '', 'a folder whose name only begins the same');
    await put(p.root, { 'art/.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n' });
    await git(p.root, 'add', '-A');
    await git(p.root, 'commit', '-qm', 'art');
    match(await said(), /Git LFS/);
    await rm(path.join(p.root, 'art'), { recursive: true });
    await git(p.root, 'commit', '-qam', 'no art');

    for (const [name, right, wrong] of [
      ['vitest', `exclude: ['.cardcrew/**']`, /Vitest.*\.cardcrew\/\*\*/s],
      ['jest', `testPathIgnorePatterns: ['<rootDir>/.cardcrew/']`, /Jest.*<rootDir>\/\.cardcrew\//s],
    ] as const) {
      const config = `${name}.config.js`;
      await put(p.root, { 'package.json': JSON.stringify({ devDependencies: { [name]: '1' } }), [config]: 'export default {}\n' });
      await git(p.root, 'add', '-A');
      await git(p.root, 'commit', '-qm', name);
      match(await said(), wrong);
      await put(p.root, { [config]: `export default { ${right} }\n` });
      await git(p.root, 'commit', '-qam', 'right');
      equal(await said(), '');
      await rm(path.join(p.root, config));
      await git(p.root, 'commit', '-qam', 'gone');
    }
  }),
);

test('finds a login for GitHub without ever returning it', async () => {
  const pc =
    (answers: Record<string, string>) =>
    async (program: string, args: string[]): Promise<string | null> =>
      answers[[program, ...args].join(' ')] ?? null;
  equal(await githubLogin(pc({}), 'win32'), false);
  equal(await githubLogin(pc({ 'gh auth token': 'gho_x\n' }), 'win32'), true);
  equal(await githubLogin(pc({ 'cmdkey /list': '    Target: LegacyGeneric:target=git:https://github.com\r\n' }), 'win32'), true);
  equal(await githubLogin(pc({ 'cmdkey /list': '    Target: LegacyGeneric:target=git:https://gitlab.com\r\n' }), 'win32'), false);
  equal(await githubLogin(pc({ 'git credential fill': 'protocol=https\nhost=github.com\nusername=me\npassword=x\n' }), 'linux'), true);
  equal(await githubLogin(pc({ 'git credential fill': 'protocol=https\nhost=github.com\nusername=\npassword=\n' }), 'linux'), false);
});
