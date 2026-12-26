// What has to be so before the crew can start in a folder, and what the owner should know first.
import { spawn } from 'node:child_process';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { git, GitFailed, parts } from '../shared/git.ts';

// ---- the programs ----

const NODE = [24, 0],
  GIT = [2, 38];

const reaches = (version: string, wanted: number[]): boolean => {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > wanted[0]! || (major === wanted[0]! && minor >= wanted[1]!);
};
/** gitSays: what `git --version` prints, or '' if there is no git. */
export function programsMissing(node: string, gitSays: string): string[] {
  const version = /\d+\.\d+(\.\d+)?/.exec(gitSays)?.[0];
  return [
    ...(reaches(node, NODE) ? [] : [`This is Node ${node}. MAW Cardcrew needs Node ${NODE[0]} or newer: https://nodejs.org`]),
    ...(version === undefined ? ['Git is missing. Install it first: https://git-scm.com'] : []),
    ...(version === undefined || reaches(version, GIT)
      ? []
      : [`This is Git ${version}. MAW Cardcrew needs Git ${GIT.join('.')} or newer: https://git-scm.com`]),
  ];
}
export const gitVersion = (): Promise<string> =>
  git(['--version']).then(
    ({ out }) => out.toString().trim(),
    () => '',
  );

// ---- the folder ----

export interface Folder {
  /** plain: there is no saved version yet. no: it cannot be used, and why. */
  kind: 'project' | 'plain' | 'no';
  why?: string;
  branch: string;
  /** Files that differ from the last saved version, new ones too. */
  unsaved: string[];
}
const no = (why: string): Folder => ({ kind: 'no', why, branch: '', unsaved: [] });
const same = (a: string, b: string): boolean => path.relative(a, b) === '';

export async function lookAtFolder(root: string): Promise<Folder> {
  if (!(await stat(root).catch(() => null))?.isDirectory()) return no(`There is no such folder: ${root}`);
  const real = await realpath(root),
    home = await realpath(homedir()).catch(() => null);
  if (same(real, path.parse(real).root) || (home !== null && same(real, home)))
    return no(`${root} holds much more than one project. Make a folder of its own for the project, and start there.`);
  const ask = (...args: string[]) => git(args, { cwd: root, owner: true, fine: [1, 128] });

  const top = await ask('rev-parse', '--show-toplevel');
  if (top.code) {
    if (/not a git repository/.test(top.error)) return { kind: 'plain', branch: 'main', unsaved: [] };
    if (/must be run in a work tree/.test(top.error)) return no(`${root} is a part of git itself. Start in the folder of the project.`);
    return no(`Git cannot work in this folder. It says:\n${top.error}`);
  }
  const above = path.resolve(top.out.toString().replace(/\r?\n$/, ''));
  if (!same(await realpath(above), real)) return no(`This folder is only a part of the project in ${above}. Start there, or move this folder out of it.`);
  const branch = (await ask('symbolic-ref', '-q', '--short', 'HEAD')).out.toString().trim();
  if (!branch) return no('In this project no branch is open. Open one first, for example with: git switch main');
  if ((await ask('rev-parse', '-q', '--verify', 'HEAD^{commit}')).code) return { kind: 'plain', branch, unsaved: [] };
  const status = await git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], { cwd: root, owner: true });
  return { kind: 'project', branch, unsaved: parts(status.out).map((entry) => entry.slice(3)) };
}

// ---- what to know first ----

const within = (folder: string, file: string): boolean => {
  const way = path.relative(folder, file);
  return !path.isAbsolute(way) && way.split(path.sep)[0] !== '..';
};
function inOneDrive(root: string, env: NodeJS.ProcessEnv): boolean {
  const known = [env.OneDrive, env.OneDriveConsumer, env.OneDriveCommercial].filter((folder) => !!folder);
  return (
    known.some((folder) => within(folder!, root)) ||
    path
      .resolve(root)
      .split(path.sep)
      .some((name) => /^OneDrive( - .+)?$/i.test(name))
  );
}

/** Does a .gitattributes of the project send files to Git LFS? */
async function usesLfs(root: string): Promise<boolean> {
  try {
    const { code } = await git(['grep', '-q', '-e', 'filter=lfs', 'HEAD', '--', ':(glob)**/.gitattributes'], { cwd: root, owner: true, fine: [1] });
    return code === 0;
  } catch (error) {
    if (error instanceof GitFailed) return false;
    throw error;
  }
}

const RUNNERS = [
  {
    name: 'Vitest',
    is: /"vitest"\s*:/,
    config: /^(vitest|vite)\.config\.\w+$|^vitest\.workspace\.\w+$/,
    add: `exclude: [...configDefaults.exclude, '.cardcrew/**']`,
  },
  {
    name: 'Jest',
    is: /"(jest|react-scripts)"\s*:/,
    config: /^jest\.config\.\w+$|^package\.json$/,
    add: `testPathIgnorePatterns: ['/node_modules/', '<rootDir>/.cardcrew/'], modulePathIgnorePatterns: ['<rootDir>/.cardcrew/']`,
  },
];
/** Some test programs look into every folder, so they would also find the tests in the folders of the chats. */
async function strayTests(root: string): Promise<string[]> {
  const text = (name: string): Promise<string> => readFile(path.join(root, name), 'utf8').catch(() => ''),
    list = await text('package.json'),
    names = await readdir(root);
  const found: string[] = [];
  for (const { name, is, config, add } of RUNNERS) {
    if (!is.test(list)) continue;
    const settings = await Promise.all(names.filter((file) => config.test(file)).map(text));
    if (settings.some((entry) => entry.includes('.cardcrew'))) continue;
    found.push(`${name} would also run the tests in the folders of the chats when you start it yourself. Add this to its settings:\n  ${add}`);
  }
  return found;
}

/** One sentence or two for each. */
export async function warnings(root: string, { kind, unsaved }: Folder, env: NodeJS.ProcessEnv = process.env): Promise<string[]> {
  // Installed packages lie there by the thousand, and nobody has written them.
  const own = unsaved.filter((file) => !file.split('/').includes('node_modules')),
    files = own.length === 1 ? '1 file has' : `${own.length} files have`;
  return [
    ...(inOneDrive(root, env)
      ? [
          'This folder lies in OneDrive. OneDrive can hold files while the crew works, and it copies all folders of the chats. Better move the project out of it.',
        ]
      : []),
    ...(kind === 'project' && (await usesLfs(root))
      ? ['This project uses Git LFS. MAW Cardcrew does not know it, so chats see only small stand-ins for those files.']
      : []),
    ...(await strayTests(root)),
    ...(own.length ? [`${files} changes that are not saved in git. The crew starts from the last saved version, and does not touch these files.`] : []),
  ];
}

// ---- GitHub ----

/** What the program prints, or null if it fails or is not there. */
type Ask = (program: string, args: string[]) => Promise<string | null>;
const ask: Ask = (program, args) =>
  new Promise((done) => {
    const child = spawn(program, args, {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_ASKPASS: 'true', SSH_ASKPASS: 'true' },
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 10_000,
    });
    let text = '';
    child.stdout.on('data', (part: Buffer) => (text += part));
    child.stdin.on('error', () => {});
    child.stdin.end(program === 'git' ? 'protocol=https\nhost=github.com\n\n' : '');
    child.on('error', () => done(null)).on('close', (code) => done(code === 0 ? text : null));
  });

/** Could every program in this account use a login for GitHub? The login itself is never kept or shown. */
export async function githubLogin(run: Ask = ask, platform: string = process.platform): Promise<boolean> {
  if ((await run('gh', ['auth', 'token']))?.trim()) return true;
  // On Windows git could open a window to ask, so only the list of names is read.
  if (platform === 'win32') return /git:https:\/\/(\S+@)?github\.com/i.test((await run('cmdkey', ['/list'])) ?? '');
  return /^password=./m.test((await run('git', ['credential', 'fill'])) ?? '');
}
export const GITHUB =
  'In this account of your PC a login for GitHub is stored. Every chat here could use it. If you do not want that, let the crew work in a spare account of this PC.';
