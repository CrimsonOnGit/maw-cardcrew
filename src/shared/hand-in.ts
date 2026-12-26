// Handing in: takes the files on the card out of a chat's folder and nothing else, and names whatever must not get into the project.
import type { Stats } from 'node:fs';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { copiedInto, isClosedOff } from './apart.ts';
import { looksLikeKey } from './clean.ts';
import { GitFailed, parts } from './git.ts';
import { sizesOf } from './look.ts';
import { badPath, covers, fold, foldedClash, unstorable } from './paths.ts';
import type { Changed, Vault } from './vault.ts';

export interface HandIn {
  /** The commit that the folder was made from, and the `main` below it. They differ if the card started with saved work. */
  start: string;
  main: string;
  files: string[];
  message: string;
  /** When the card was dealt, in seconds. So the same files always give the same commit. */
  when: number;
  /** Names that the owner protects. */
  protected?: string[];
  /** Lines that only look like a key, as the owner says. */
  lines?: string[];
}

export type Why = 'no folder' | 'nothing' | 'link' | 'project' | 'name' | 'case' | 'size' | 'key' | 'not on the card' | 'missing' | 'other start';
/** twin: the name that differs only in upper and lower case. */
export interface Trouble {
  why: Why;
  path?: string;
  line?: number;
  twin?: string;
}
export interface Taken {
  /** The work as a commit. It is good for saving even if there is trouble; what caused the trouble is then missing from it, except keys. '' if nothing can be used. */
  sha: string;
  /** What the chat has changed on the card. */
  files: string[];
  /** Other changed files. They stay behind. */
  left: string[];
  /** In a listed folder, but git ignores them. They stay behind too. */
  ignored: string[];
  /** Files on the card that are missing from the commit, because of the trouble with them. */
  skipped: string[];
  /** Empty: it can be handed in. */
  trouble: Trouble[];
}

export const MOST_BYTES = 50 * 1024 * 1024;
/** The crew's own files in a chat's folder: its notes and the two launchers. No chat hands them in. */
const isOurs = (file: string): boolean => /^(\.cardcrew\/|crew$|crew\.cmd$)/i.test(file);
/** What lies in its folder without being its work: these files, the package.json that closes the folder off, what the owner let in, and installed packages, unless the card names them. */
async function notItsWork(dir: string, card: HandIn): Promise<(file: string) => boolean> {
  const closed = await isClosedOff(dir),
    listed = card.files.map((file) => file.replace(/^(\.[\\/])+/, '')),
    copied = (await copiedInto(dir)).filter((file) => !listed.includes(file)),
    installed = (file: string): boolean => /^node_modules(\/|$)/i.test(file),
    named = listed.some(installed);
  return (file) =>
    isOurs(file) ||
    copied.some((name) => name === file || (file.endsWith('/') && name.startsWith(file))) ||
    (closed && file === 'package.json') ||
    (!named && installed(file));
}
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const isOn = (card: HandIn, file: string): boolean => covers(card.files, file.replace(CONTROL, '_'), card.protected);
const isBadName = (file: string): boolean => badPath(file) !== null || file.includes('\\') || unstorable(file);

const TRIES = 4;

/** Takes the files on the card. Git gives up if a file vanishes while it is being read, so it gets more than one try. */
export async function take(vault: Vault, dir: string, card: HandIn): Promise<Taken> {
  if (!(await look(dir))?.isDirectory()) return { sha: card.start, files: [], left: [], ignored: [], skipped: [], trouble: [{ why: 'no folder' }] };
  for (let tries = 1; ; tries++)
    try {
      return await takeOnce(vault, dir, card);
    } catch (error) {
      if (!(error instanceof GitFailed) || tries === TRIES) throw error;
      await sleep(100 * tries);
    }
}

function takeOnce(vault: Vault, dir: string, card: HandIn): Promise<Taken> {
  return vault.compare(dir, card.start, async (run) => {
    const ours = await notItsWork(dir, card),
      list = async (...args: string[]): Promise<string[]> => parts((await run([...args, '-z'])).out),
      ofTheChat = async (...args: string[]): Promise<string[]> => (await list(...args)).filter((file) => !ours(file));
    const [changed, fresh, hidden] = await Promise.all([
      list('diff-files', '--name-only'),
      ofTheChat('ls-files', '--others', '--exclude-standard'),
      ofTheChat('ls-files', '--others', '--ignored', '--exclude-standard', '--directory'),
    ]);
    const seen = [...new Set([...changed, ...fresh])], // first what may be gone, then what may take its place
      byName = await listedAndIgnored(dir, card, seen, ours, () => list('ls-files', '--cached')),
      left = seen.filter((file) => !isOn(card, file)),
      { good, trouble } = await lookAt(dir, [...seen.filter((file) => isOn(card, file)), ...byName], new Set(changed), left);

    let sha = card.start;
    if (good.length) {
      // A file that has vanished meanwhile counts as deleted.
      await run(['update-index', '--add', '--remove', '-z', '--stdin'], { input: good.join('\0') + '\0' });
      sha = await vault.commit((await run(['write-tree'])).out.toString().trim(), [card.start], card.message, card.when);
    }
    const files = (await vault.changes(card.start, sha)).map((file) => file.path);
    if (!files.length) sha = card.start;
    const found = await examine(vault, card, sha);
    return {
      sha,
      files,
      left,
      ignored: (await ignoredOnCard(dir, card, hidden)).filter((file) => !files.includes(file)),
      skipped: trouble.map((entry) => entry.path!),
      trouble: trouble.length ? [...trouble, ...found.filter(({ why }) => why !== 'nothing')] : found,
    };
  });
}

/** Files that the card names one by one, although git ignores them. */
async function listedAndIgnored(dir: string, card: HandIn, seen: string[], ours: (file: string) => boolean, known: () => Promise<string[]>): Promise<string[]> {
  const already = new Set(seen.map((file) => fold(file.replace(CONTROL, '_'))));
  const candidates: string[] = [];
  for (const file of card.files) {
    const name = file.replaceAll('\\', '/').replace(/^(\.\/)+/, '');
    if (/^\.?$|\/$/.test(name) || already.has(fold(name)) || ours(name)) continue;
    const there = await look(path.join(dir, name));
    if (there && !there.isDirectory()) candidates.push(name);
  }
  if (!candidates.length) return [];
  const tracked = new Set((await known()).map((file) => fold(file.replace(CONTROL, '_'))));
  return candidates.filter((file) => !tracked.has(fold(file)));
}

/** What git ignores inside the listed folders. An ignored folder is one name, whatever it holds. */
async function ignoredOnCard(dir: string, card: HandIn, hidden: string[]): Promise<string[]> {
  const found = new Set<string>();
  for (const listed of hidden.length ? card.files : []) {
    if (!(await look(path.join(dir, listed)))?.isDirectory()) continue;
    const folder = fold(listed);
    for (const file of hidden) {
      const name = fold(file.replace(CONTROL, '_'));
      if (foldedClash(folder, name)) found.add(name.length >= folder.length ? file : `${listed.replace(/[\\/]+$/, '')}/`);
    }
  }
  return [...found];
}

const look = (file: string): Promise<Stats | null> => lstat(file).catch(() => null);

/** a/b/c.js: a, a/b */
function above(file: string): string[] {
  const names = file.split('/');
  return names.slice(1).map((_, n) => names.slice(0, n + 1).join('/'));
}

/**
 * Sorts out what must not even be read: links, which can lead out of the project, git projects of their own, strange names and very large files.
 * A new file cannot take the place of one that is not on the card (`left`).
 */
async function lookAt(dir: string, files: string[], tracked: Set<string>, left: string[]): Promise<{ good: string[]; trouble: Trouble[] }> {
  const trouble = new Map<string, Trouble>(),
    folders = new Map<string, boolean>(),
    sizes = new Map<string, number>(),
    stays = new Set(left),
    staysIn = new Map([...stays].flatMap((file) => above(file).map((folder) => [folder, file])));
  const inTheWay = (file: string): string | undefined => staysIn.get(file) ?? above(file).find((folder) => stays.has(folder));
  const isLink = async (folder: string): Promise<boolean> => {
    if (!folders.has(folder)) folders.set(folder, !!(await look(path.join(dir, folder)))?.isSymbolicLink());
    return folders.get(folder)!;
  };
  for (const file of files) {
    if (file.endsWith('/')) {
      trouble.set(file, { why: 'project', path: file.slice(0, -1) });
      continue;
    }
    let link = '';
    for (const folder of above(file)) if (!link && (await isLink(folder))) link = folder;
    const there = await look(path.join(dir, file));
    if (!link && there?.isSymbolicLink()) link = file;
    const other = inTheWay(file);
    if (link) trouble.set(link, { why: 'link', path: link });
    else if (other) trouble.set(other, { why: 'not on the card', path: other });
    else if (!tracked.has(file) && isBadName(file)) trouble.set(file, { why: 'name', path: file });
    else sizes.set(file, there?.isFile() ? there.size : 0);
  }
  let total = sizes.values().reduce((sum, size) => sum + size, 0);
  for (const [file, size] of [...sizes].sort((a, b) => b[1] - a[1])) {
    if (total <= MOST_BYTES) break;
    total -= size;
    sizes.delete(file);
    trouble.set(file, { why: 'size', path: file });
  }
  return { good: [...sizes.keys()], trouble: [...trouble.values()] };
}

// ---- what is in the commit ----

/** Looks at everything that the card would change on `main`, saved work included. */
async function examine(vault: Vault, card: HandIn, sha: string): Promise<Trouble[]> {
  const changed = await vault.changes(card.main, sha);
  if (!changed.length) return [{ why: 'nothing' }];
  const trouble: Trouble[] = [],
    files: Changed[] = [],
    gone: Changed[] = [];
  for (const file of changed) {
    if (file.mode === '000000') gone.push(file);
    else if (file.mode === '120000') trouble.push({ why: 'link', path: file.path });
    else if (file.mode === '160000') trouble.push({ why: 'project', path: file.path });
    else if (file.isNew && isBadName(file.path)) trouble.push({ why: 'name', path: file.path });
    else files.push(file);
  }
  if (files.some(({ isNew }) => isNew)) trouble.push(...(await twins(vault, sha, files)));
  const large = await tooLarge(vault, files);
  return [...trouble, ...large, ...(large.length ? [] : await keys(vault, files, gone, card.lines ?? []))];
}

/** New names that only upper and lower case set apart from another file or folder. On Windows both would be the same. */
async function twins(vault: Vault, sha: string, files: Changed[]): Promise<Trouble[]> {
  const spellings = new Map<string, Set<string>>(),
    all = parts((await vault.run(['ls-tree', '-r', '--name-only', '-z', sha])).out);
  const upTo = (file: string): string[] => [...above(file), file];
  const same = (name: string): string => name.normalize('NFC').toLowerCase();
  for (const name of new Set(all.flatMap(upTo))) spellings.set(same(name), (spellings.get(same(name)) ?? new Set()).add(name));
  return files
    .filter(({ isNew }) => isNew)
    .flatMap((file) => {
      const twin = upTo(file.path).flatMap((name) => [...spellings.get(same(name))!].filter((other) => other !== name))[0];
      return twin === undefined ? [] : [{ why: 'case' as const, path: file.path, twin }];
    });
}

async function tooLarge(vault: Vault, files: Changed[]): Promise<Trouble[]> {
  const sizes = await sizesOf(
      vault,
      files.map(({ blob }) => blob),
    ),
    bySize = files.toSorted((a, b) => sizes.get(b.blob)! - sizes.get(a.blob)!);
  let total = files.reduce((sum, { blob }) => sum + sizes.get(blob)!, 0);
  const large: Trouble[] = [];
  for (const file of bySize) {
    if (total <= MOST_BYTES) break;
    total -= sizes.get(file.blob)!;
    large.push({ why: 'size', path: file.path });
  }
  return large;
}

/** The lines of a file. None if it is no text. */
export function textOf(bytes: Buffer): string[] {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le').split(/\r?\n/); // as older versions of PowerShell write it
  return bytes.subarray(0, 8000).includes(0) ? [] : bytes.toString().split(/\r?\n/);
}

/** New lines that look like a key. What the file already held on `main` does not count, nor what a file held that is gone now: it may have moved. */
async function keys(vault: Vault, files: Changed[], gone: Changed[], allowed: string[]): Promise<Trouble[]> {
  const fine = new Set(allowed.map((line) => line.trim())),
    texts = await vault.blobs(files.map(({ blob }) => blob)),
    found: Trouble[] = [];
  for (const [n, file] of files.entries()) {
    const hits = textOf(texts[n]!).flatMap((line, at) => (looksLikeKey(line) && !fine.has(line.trim()) ? [{ line, at }] : []));
    if (!hits.length) continue;
    const earlier = [...gone, file].map((other) => other.before).filter(Boolean),
      before = new Set((await vault.blobs(earlier)).flatMap(textOf));
    found.push(...hits.filter(({ line }) => !before.has(line)).map(({ at }) => ({ why: 'key' as const, path: file.path, line: at + 1 })));
  }
  return found;
}

// ---- from the other PC ----

/** A commit that came from the other PC. Only its files count: every path is looked at again, and the commit is written anew. */
export async function accept(vault: Vault, sha: string, card: HandIn): Promise<Taken> {
  const refused = (trouble: Trouble[]): Taken => ({ sha: '', files: [], left: [], ignored: [], skipped: [], trouble });
  if (!(await vault.has(sha))) return refused([{ why: 'missing' }]);
  if (sha !== card.start) {
    const parents = (await vault.run(['rev-list', '--parents', '-n', '1', sha])).out.toString().trim().split(' ').slice(1);
    if (parents.join() !== card.start) return refused([{ why: 'other start' }]);
  }
  const files = (await vault.changes(card.start, sha)).map((file) => file.path),
    strange = files.filter((file) => !isOn(card, file)).map((file) => ({ why: 'not on the card' as const, path: file })),
    trouble = [...strange, ...(await examine(vault, card, sha))];
  if (trouble.some(({ why }) => why !== 'key' && why !== 'nothing')) return refused(trouble);
  const own = files.length ? await vault.commit(await vault.treeOf(sha), [card.start], card.message, card.when) : card.start;
  return { sha: own, files, left: [], ignored: [], skipped: [], trouble };
}
