// The owner's folder: brings it up to date after a card has landed. Only forward, and never over anything of the owner's.
import { existsSync } from 'node:fs';
import { lstat, rename, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { git, parts, withoutHooks, type How, type Said } from './git.ts';
import { covers } from './paths.ts';
import type { Changed, Vault } from './vault.ts';

export type WhyBehind =
  | 'no folder'
  | 'other branch'
  /** A merge, a rebase or the like is under way. */
  | 'busy'
  | 'unsaved'
  /** The owner has commits that the crew does not know. */
  | 'own commits'
  /** A file that git does not know has the name of one that is to arrive. */
  | 'in the way'
  /** Another program has the file open. */
  | 'held'
  | 'git';
export interface Folder {
  state: 'updated' | 'behind';
  /** How many cards are missing in the folder. */
  by: number;
  why?: WhyBehind;
  files?: string[];
  /** What git said. */
  text?: string;
}

const windows = process.platform === 'win32';
const OFF = {
  'core.hooksPath': '/dev/null',
  'core.longpaths': 'true',
  'submodule.recurse': 'false',
  'gc.auto': '0',
  'maintenance.auto': 'false',
  'protocol.version': '2',
};
const UNDER_WAY = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG', 'rebase-merge', 'rebase-apply', 'sequencer'];

type Run = (args: string[], how?: How) => Promise<Said>;
const line = async (said: Promise<Said>): Promise<string> => (await said).out.toString().trim();

/** to: the newest `main`. branch: the one that the crew works on. Whatever goes wrong here is a reason and never an error: the crew goes on. */
export async function updateFolder(vault: Vault, root: string, branch: string, to: string): Promise<Folder> {
  let by = 0;
  try {
    if (!existsSync(path.join(root, '.git'))) return { state: 'behind', by, why: 'no folder' };
    const env = await withoutHooks(root),
      before = Object.entries(OFF).flatMap(([name, value]) => ['-c', `${name}=${value}`]),
      run: Run = (args, how) => git(args, { cwd: root, owner: true, ...how, before, env: { ...env, ...how?.env } });
    await run(['fetch', '-q', '--no-recurse-submodules', '--no-write-fetch-head', '--update-shallow', vault.dir, to]);
    const known = (await run(['rev-parse', '-q', '--verify', `refs/heads/${branch}`], { fine: [1] })).code === 0,
      from = await line(run(['rev-parse', known ? `refs/heads/${branch}` : 'HEAD']));
    by = Number(await line(run(['rev-list', '--count', '--first-parent', to, `^${from}`])));
    if (!by && known) return { state: 'updated', by };
    return { by, ...(await bring(vault, run, root, branch, from, to)) };
  } catch (error) {
    return { state: 'behind', by, why: 'git', text: (error as Error).message };
  }
}

type Outcome = Omit<Folder, 'by'> & { by?: number };
const behind = (why: WhyBehind, files?: string[], text?: string): Outcome => ({ state: 'behind', why, files, text });

async function bring(vault: Vault, run: Run, root: string, branch: string, from: string, to: string): Promise<Outcome> {
  if ((await line(run(['symbolic-ref', '-q', 'HEAD'], { fine: [1] }))) !== `refs/heads/${branch}`) return behind('other branch');
  const own = await line(run(['rev-parse', '--absolute-git-dir']));
  if (UNDER_WAY.some((name) => existsSync(path.join(own, name)))) return behind('busy');
  const unsaved = await changedByOwner(run);
  if (unsaved.length) return behind('unsaved', unsaved);
  if ((await run(['merge-base', '--is-ancestor', from, to], { fine: [1] })).code) return behind('own commits');

  const changed = await vault.changes(from, to),
    held = windows ? await firstHeld(root, changed) : undefined;
  if (held) return behind('held', [held]);
  const mine = await alreadyThere(root, changed);
  try {
    await run(['merge', '-q', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '--no-verify-signatures', to]);
    return { state: 'updated', by: 0 };
  } catch (error) {
    const text = (error as Error).message;
    await putBack(vault, run, root, changed, mine);
    const named = text.split('\n').filter((entry) => entry.startsWith('\t')),
      files = named.map((entry) => entry.slice(1)),
      blocked = /unable to (?:unlink(?: old)?|create(?: file)?|write(?: file)?) '?(.+?)'?(?:: |$)/m.exec(text)?.[1];
    if (/untracked/.test(text) && files.length) return behind('in the way', files);
    if (/local changes/.test(text) && files.length) return behind('unsaved', files);
    if (blocked) return behind('held', [blocked], text);
    return behind('git', undefined, text);
  }
}

/** Files that git knows and that differ from what is saved. New files do not count. */
async function changedByOwner(run: Run): Promise<string[]> {
  const { out } = await run(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=no', '--ignore-submodules=dirty']);
  return parts(out).map((entry) => entry.slice(3));
}

/** What has changed in the owner's folder of these files, new ones too. For a chat that has worked in the wrong place. */
export async function changedIn(root: string, files: string[], more: string[] = []): Promise<string[]> {
  const env = await withoutHooks(root),
    before = Object.entries(OFF).flatMap(([name, value]) => ['-c', `${name}=${value}`]);
  const { out } = await git(['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'], { cwd: root, owner: true, before, env });
  return parts(out)
    .map((entry) => entry.slice(3))
    .filter((file) => covers(files, file, more));
}

/** Files and folders of the owner that git ignores. A folder counts as one. */
export async function ignoredIn(root: string): Promise<string[]> {
  const env = await withoutHooks(root);
  const { out } = await git(['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'], { cwd: root, owner: true, env });
  return parts(out);
}

/**
 * On Windows git cannot replace a file that is open in another program, and it notices that only halfway. If the file is to be deleted, it even
 * goes on and leaves it behind. Giving a file its own name changes nothing, but it fails in the same cases.
 */
async function firstHeld(root: string, changed: Changed[]): Promise<string | undefined> {
  for (const file of changed.filter(({ isNew }) => !isNew)) {
    const place = path.join(root, file.path),
      error = await rename(place, place).then(
        () => null,
        (reason: NodeJS.ErrnoException) => reason,
      );
    if (error && ['EBUSY', 'EPERM', 'EACCES'].includes(error.code ?? '')) return file.path;
  }
  return undefined;
}

// ---- if git stops halfway ----

const isThere = (file: string): Promise<boolean> =>
  lstat(file).then(
    () => true,
    () => false,
  );
/** a/b/c.js: a, a/b */
const above = (file: string): string[] =>
  file
    .split('/')
    .slice(1)
    .map((_, n) => file.split('/', n + 1).join('/'));

/** What stands in the places of new files and their folders before the update. All of it belongs to the owner. */
async function alreadyThere(root: string, changed: Changed[]): Promise<Set<string>> {
  const fresh = changed.filter(({ isNew }) => isNew).map((file) => file.path),
    mine = new Set<string>();
  for (const name of new Set(fresh.flatMap((file) => [...above(file), file]))) if (await isThere(path.join(root, name))) mine.add(name);
  return mine;
}

/** Git has written some of the files but still stands at the old commit. Exactly those files are put back. */
async function putBack(vault: Vault, run: Run, root: string, changed: Changed[], mine: Set<string>): Promise<void> {
  const arrived = await newVersions(vault, run, changed);
  for (const { path: file, isNew } of changed)
    if (isNew && arrived.has(file) && !mine.has(file)) await rm(path.join(root, file), { force: true, maxRetries: 10 });
  const folders = new Set(changed.filter(({ isNew }) => isNew).flatMap((file) => above(file.path)));
  for (const folder of [...folders].toSorted((a, b) => b.length - a.length)) if (!mine.has(folder)) await rmdir(path.join(root, folder)).catch(() => {});

  // What differs from the saved state and is gone, or holds the new version, was changed by git. Everything was saved a moment ago.
  const spelled = new Set([...arrived].map((file) => file.toLowerCase())),
    lost: string[] = [];
  for (const file of await changedByOwner(run)) if (spelled.has(file.toLowerCase()) || !(await isThere(path.join(root, file)))) lost.push(file);
  await run(['checkout-index', '-f', '-u', '-z', '--stdin'], { input: lost.map((file) => `${file}\0`).join(''), fine: [1, 128] });
}

/** The changed files that hold their new version now. Git compares them, because line endings may differ. */
async function newVersions(vault: Vault, run: Run, changed: Changed[]): Promise<Set<string>> {
  const files = changed.filter(({ mode }) => mode !== '000000');
  return vault.withIndex(async (env) => {
    await run(['update-index', '-z', '--index-info'], { env, input: files.map(({ mode, blob, path: file }) => `${mode} ${blob}\t${file}\0`).join('') });
    await run(['update-index', '-q', '--refresh'], { env, fine: [1] });
    const other = new Set(parts((await run(['diff-files', '--name-only', '-z'], { env })).out));
    return new Set(files.map((file) => file.path).filter((file) => !other.has(file)));
  });
}
