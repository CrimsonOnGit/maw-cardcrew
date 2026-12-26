// Folders for tests lie inside the owner's project, so that the packages that are installed there are found. This keeps the rest of that project out.
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const CLOSED = JSON.stringify({ private: true, description: 'Not part of the project. It keeps npm from using the package.json further up.' }) + '\n';

/** npm looks further up until it finds a package.json. It must not run what the owner's says, and not install anything there. */
export async function closeOff(root: string, dir: string): Promise<void> {
  const own = path.join(dir, 'package.json');
  if (existsSync(own) || !['package.json', 'node_modules'].some((name) => existsSync(path.join(root, name)))) return;
  await writeFile(own, CLOSED);
}
/** Is the package.json of this folder still the one that closeOff has put there? */
export const isClosedOff = async (dir: string): Promise<boolean> => (await readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '')) === CLOSED;

/** Inside .git, so that nobody takes it for a file of the project. */
const READY = path.join('.git', 'crew-ready');
/** A folder in which a chat works is set up once: closed off, with its packages, and with links to its own ones. install: what has to happen in between. */
export async function setUp(root: string, dir: string, install: () => Promise<void>): Promise<void> {
  if (existsSync(path.join(dir, READY))) return;
  await closeOff(root, dir);
  await install();
  await linkOwn(root, dir);
  await noteReady(dir);
}
export const noteReady = (dir: string): Promise<void> => writeFile(path.join(dir, READY), '');

/** Inside .git too. */
const COPIED = path.join('.git', 'crew-copied');
/** Puts files of the owner that git ignores into a new folder. What is not there any more is left out. */
export async function copyInto(root: string, dir: string, names: string[]): Promise<void> {
  if (!names.length) return;
  for (const name of names)
    if (existsSync(path.join(root, name)) && !existsSync(path.join(dir, name))) await cp(path.join(root, name), path.join(dir, name), { recursive: true });
  await writeFile(path.join(dir, COPIED), JSON.stringify(names));
}
/** What copyInto has put there. */
export const copiedInto = (dir: string): Promise<string[]> =>
  readFile(path.join(dir, COPIED), 'utf8').then(
    (text) => JSON.parse(text) as string[],
    () => [],
  );

interface Link {
  /** The name of the package. */
  name: string;
  /** Where the package lies in the project. */
  place: string;
}
/** The packages that the project holds itself. They are installed as links, and those in the owner's folder lead to the owner's files. */
async function ownPackages(root: string): Promise<Link[]> {
  const modules = path.join(root, 'node_modules'),
    project = await realpath(root),
    found: Link[] = [];
  const look = async (folder: string): Promise<void> => {
    for (const entry of await readdir(path.join(modules, folder), { withFileTypes: true }).catch(() => [])) {
      const name = folder + entry.name;
      if (entry.isDirectory() && !folder && name.startsWith('@')) await look(`${name}/`);
      if (!entry.isSymbolicLink()) continue;
      const target = await realpath(path.join(modules, name)).catch(() => null);
      if (target === null) continue;
      const place = path.relative(project, target),
        parts = place.split(path.sep);
      if (!path.isAbsolute(place) && parts[0] !== '..' && !parts.includes('node_modules')) found.push({ name, place });
    }
  };
  await look('');
  return found;
}

/** Links the project's own packages to the files in this folder, and the installed ones to the project. What an installation has put there already stays. */
export async function linkOwn(root: string, dir: string): Promise<void> {
  const modules = path.join(dir, 'node_modules');
  for (const { name, place } of await ownPackages(root)) {
    const link = path.join(modules, name),
      target = path.join(dir, place);
    if (existsSync(link)) continue;
    await mkdir(path.dirname(link), { recursive: true });
    if (existsSync(target)) {
      await symlink(target, link, 'junction');
      await copyCommands(root, dir, await commandsOf(name, target));
    } else {
      // It is gone. This ends the search, so that the one further up is not found, and the error says why.
      await mkdir(link);
      await writeFile(path.join(link, 'package.json'), JSON.stringify({ name, exports: './this-package-is-no-longer-part-of-the-project.js' }) + '\n');
    }
  }
  await linkInstalled(root, dir);
}

/** Node finds the packages of the project further up by itself. A program that opens one by its path, such as a server that gives it out to the browser, does not. */
async function linkInstalled(root: string, dir: string): Promise<void> {
  const modules = path.join(dir, 'node_modules');
  if (existsSync(path.join(modules, '.package-lock.json'))) return; // it has an installation of its own
  const wanted = await readFile(path.join(dir, 'package.json'), 'utf8').then(
    (text) => JSON.parse(text) as Record<string, object | undefined>,
    () => ({}) as Record<string, undefined>,
  );
  for (const name of ['dependencies', 'devDependencies', 'optionalDependencies'].flatMap((kind) => Object.keys(wanted[kind] ?? {}))) {
    const link = path.join(modules, name),
      target = path.join(root, 'node_modules', name);
    if (name.split('/').includes('..') || existsSync(link) || !existsSync(target)) continue;
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(target, link, 'junction');
  }
}

async function commandsOf(name: string, dir: string): Promise<string[]> {
  const { bin } = await readFile(path.join(dir, 'package.json'), 'utf8').then(
    (text) => JSON.parse(text) as { bin?: unknown },
    () => ({ bin: undefined }),
  );
  const names = typeof bin === 'string' ? [name.split('/').at(-1)!] : Object.keys(bin ?? {});
  return names.filter((command) => command && path.basename(command) === command);
}
/** npm finds commands in node_modules/.bin. These files name their package from where they lie, so a copy leads to the package beside it. */
async function copyCommands(root: string, dir: string, names: string[]): Promise<void> {
  const bin = path.join(dir, 'node_modules', '.bin');
  for (const file of names.flatMap((name) => [name, `${name}.cmd`, `${name}.ps1`])) {
    const from = path.join(root, 'node_modules', '.bin', file),
      to = path.join(bin, file);
    if (!existsSync(from)) continue;
    await mkdir(bin, { recursive: true });
    if ((await lstat(from)).isSymbolicLink()) {
      await rm(to, { force: true });
      await writeFile(to, starter(await readlink(from)), { mode: 0o755 });
    } else await cp(from, to);
  }
}
/**
 * Linux has links there. One to a file that may not be run is passed over, and the command further up is run instead, which is the owner's.
 * npm allows the file to be run, but git would take that for a change. So this starts it the way its first line asks for.
 */
const starter = (target: string): string => `#!/bin/sh
file=$(dirname "$0")/'${target.replaceAll("'", `'\\''`)}'
read -r first < "$file"
set -f
case $first in
  '#!'*) exec \${first#??} "$file" "$@" ;;
  *) exec sh "$file" "$@" ;;
esac
`;

/** A Python package that is installed with "pip install -e" leads to the owner's files too. What this variable names comes first. */
export function pythonPath(dir: string): Record<string, string> {
  if (!['pyproject.toml', 'setup.py', 'setup.cfg'].some((name) => existsSync(path.join(dir, name)))) return {};
  const src = path.join(dir, 'src');
  return { PYTHONPATH: existsSync(src) ? src : dir };
}
