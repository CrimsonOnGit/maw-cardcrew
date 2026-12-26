// The first version of a folder that git does not know yet: what would be in it, and what stays out and why. Nothing is saved without a yes.
import { existsSync } from 'node:fs';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { looksLikeKey } from '../shared/clean.ts';
import { deleted } from '../shared/disk.ts';
import { git, parts } from '../shared/git.ts';
import { MOST_BYTES, textOf } from '../shared/hand-in.ts';

export interface First {
  /** The files of the first version, .gitignore included if there is one. */
  files: string[];
  bytes: number;
  left: { path: string; why: string }[];
  /** What the .gitignore would hold. '' if none is needed. */
  gitignore: string;
}

const PACKAGES = 'installed packages, which can be installed again',
  BUILT = 'it is built from the other files';
/** These folders never hold anything that somebody wrote. */
const ALWAYS: Record<string, string> = {
  node_modules: PACKAGES,
  ...Object.fromEntries(
    ['__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.next', '.nuxt', '.svelte-kit', '.turbo', '.parcel-cache', '.gradle'].map(
      (name) => [name, BUILT],
    ),
  ),
};
/** These only if a file beside them says that something is built here. */
const BESIDE: { folders: string[]; beside: RegExp }[] = [
  { folders: ['dist', 'build', 'out', 'coverage'], beside: /^(package\.json|pyproject\.toml|setup\.py|CMakeLists\.txt|build\.gradle(\.kts)?)$/ },
  { folders: ['target'], beside: /^(Cargo\.toml|pom\.xml)$/ },
  { folders: ['bin', 'obj'], beside: /\.(cs|fs|vb)proj$/ },
  { folders: ['Library', 'Temp', 'Logs', 'obj'], beside: /^ProjectSettings$/ }, // Unity
];
const KEY_FILE = /^(\.env(?!\.(example|sample|template|dist)$)(\..+)?|.+\.(pem|key|p12|pfx|jks|keystore)|id_(rsa|dsa|ecdsa|ed25519))$/i;

/** A name with letters that mean something in a .gitignore. */
const asRule = (file: string): string => `/${file.replace(/[\\*?[\]]/g, '\\$&').replace(/ (?=\/?$)/, '\\ ')}`;

/** What stays out of a folder. names: everything that lies in it. */
export function folderToLeave(name: string, beside: string[]): string | undefined {
  if (Object.hasOwn(ALWAYS, name)) return ALWAYS[name];
  return BESIDE.some(({ folders, beside: sign }) => folders.includes(name) && beside.some((other) => sign.test(other))) ? BUILT : undefined;
}

/** Git itself says which files count, so that a .gitignore means here what it will mean later. Its folder lies in `scratch` and is gone afterwards. */
async function seenByGit(root: string, scratch: string, rules: string[]): Promise<string[]> {
  await deleted(scratch);
  try {
    await git(['init', '-q', '--bare', '--template=', scratch], { owner: true });
    await writeFile(path.join(scratch, 'more'), ['/.cardcrew/', ...rules, ''].join('\n'));
    const { out } = await git(['ls-files', '--others', '--exclude-standard', '--exclude-from', path.join(scratch, 'more'), '-z'], {
      before: ['--git-dir', scratch, '--work-tree', root, '-c', 'core.bare=false', '-c', 'core.longpaths=true', '-c', 'core.quotepath=false'],
      cwd: root,
      owner: true,
    });
    return parts(out);
  } finally {
    await deleted(scratch);
  }
}

/** a/b/c.js: a, a/b */
const above = (file: string): string[] =>
  file
    .split('/')
    .slice(1)
    .map((_, n) => file.split('/', n + 1).join('/'));

/** Folders that stay out as a whole, the outermost only. */
function foldersToLeave(files: string[]): Map<string, string> {
  const inside = new Map<string, Set<string>>([['', new Set()]]);
  for (const file of files)
    for (const place of [...above(file), file.replace(/\/$/, '')]) {
      const up = path.posix.dirname(place),
        list = inside.get(up === '.' ? '' : up) ?? new Set();
      inside.set(up === '.' ? '' : up, list.add(path.posix.basename(place)));
    }
  const found = new Map<string, string>();
  for (const [folder, names] of [...inside].sort(([a], [b]) => a.length - b.length)) {
    if (above(`${folder}/x`).some((up) => found.has(up))) continue;
    if (folder && names.has('pyvenv.cfg')) found.set(folder, PACKAGES);
    for (const name of names) {
      const place = folder ? `${folder}/${name}` : name,
        why = inside.has(place) ? folderToLeave(name, [...names]) : undefined;
      if (why && !found.has(folder)) found.set(place, why);
    }
  }
  return found;
}

/** Why this file stays out, if it does. */
async function fileToLeave(root: string, file: string): Promise<{ why?: string; bytes: number }> {
  const place = path.join(root, file),
    stat = await lstat(place);
  if (stat.isSymbolicLink()) return { why: 'it is a link to another place', bytes: 0 };
  if (KEY_FILE.test(path.posix.basename(file))) return { why: 'files with this name usually hold passwords or keys', bytes: 0 };
  if (stat.size > MOST_BYTES) return { why: `it is larger than ${MOST_BYTES / 1024 / 1024} MB`, bytes: 0 };
  const line = textOf(await readFile(place)).findIndex(looksLikeKey);
  return line < 0 ? { bytes: stat.size } : { why: `line ${line + 1} looks like a key. Take it out of the file, and it can be part of the project`, bytes: 0 };
}

/** Looks only. scratch: a folder outside of the project that may be made and deleted. */
export async function firstVersion(root: string, scratch: string): Promise<First> {
  const all = await seenByGit(root, scratch, []),
    folders = foldersToLeave(all),
    left: First['left'] = [...folders].map(([folder, why]) => ({ path: `${folder}/`, why })),
    files: string[] = [];
  let bytes = 0;
  for (const file of all) {
    if (above(file).some((folder) => folders.has(folder)) || folders.has(file.replace(/\/$/, ''))) continue;
    if (file.endsWith('/')) {
      left.push({ path: file, why: 'it is a git project of its own' });
      continue;
    }
    if (file === '.gitignore') continue; // it comes at the end
    const look = await fileToLeave(root, file);
    bytes += look.bytes;
    if (look.why) left.push({ path: file, why: look.why });
    else files.push(file);
  }
  const old = await readFile(path.join(root, '.gitignore'), 'utf8').catch(() => ''),
    common = new Set(left.map((entry) => path.posix.basename(entry.path)).filter((name) => Object.hasOwn(ALWAYS, name))),
    rules = new Set(left.map(({ path: place }) => (common.has(path.posix.basename(place)) ? `${path.posix.basename(place)}/` : asRule(place))));
  const gitignore = [...(old ? [old.replace(/\r?\n$/, '')] : []), ...rules].map((line) => `${line}\n`).join('');
  if (gitignore) files.push('.gitignore');
  return { files, bytes, left: left.sort((a, b) => (a.path < b.path ? -1 : 1)), gitignore };
}

/** Saves what the owner has seen. changed: the folder holds something else by now, so the owner has to look again. */
export async function saveFirst(root: string, scratch: string, branch: string, seen: First): Promise<'saved' | 'changed'> {
  const now = await firstVersion(root, scratch),
    what = ({ files, left, gitignore }: First): string => JSON.stringify([files, left, gitignore]);
  if (what(now) !== what(seen)) return 'changed';
  const run = (args: string[], input?: string) =>
    git(args, { cwd: root, owner: true, before: ['-c', 'core.longpaths=true', '-c', 'core.safecrlf=false'], input });
  if (!existsSync(path.join(root, '.git'))) await run(['init', '-q', '-b', branch]);
  if (seen.gitignore) await writeFile(path.join(root, '.gitignore'), seen.gitignore);
  await run(['read-tree', '--empty']);
  await run(['update-index', '--add', '-z', '--stdin'], seen.files.map((file) => `${file}\0`).join(''));
  const tree = (await run(['write-tree'])).out.toString().trim(),
    sha = (await run(['commit-tree', tree, '-m', 'First version'])).out.toString().trim();
  await run(['update-ref', `refs/heads/${branch}`, sha]); // only now there is a version, and no program of the owner had to run for it
  return 'saved';
}
