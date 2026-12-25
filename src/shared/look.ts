// What a commit holds: for the plan check, the plan page and the review.
import { parts } from './git.ts';
import { isExempt, SIZE } from './shape.ts';
import type { Vault } from './vault.ts';

export interface Measured {
  files: string[];
  /** The length of every text file. */
  lines: Record<string, number>;
  /** The first 5 lines of every long one. */
  heads: Record<string, string>;
  /** Long files that .gitattributes calls generated. */
  generated: string[];
}

/** All files of a commit, with the name under which git knows their content. */
export async function files(vault: Vault, sha: string): Promise<Map<string, string>> {
  return new Map(
    parts((await vault.run(['ls-tree', '-r', '-z', sha])).out).map((entry) => {
      const tab = entry.indexOf('\t');
      return [entry.slice(tab + 1), entry.slice(0, tab).split(' ')[2]!];
    }),
  );
}

export interface Commit {
  sha: string;
  author: string;
  title: string;
  files: string[];
}
/** What is part of one version and not of an older one, the newest first, at most 50. */
export async function commits(vault: Vault, older: string, newer: string): Promise<Commit[]> {
  const how = ['--first-parent', '-m', '--name-only', '--no-renames', '--max-count=50', '-z', '--format=%x01%H%x02%an%x02%s%x02'];
  const { out } = await vault.run(['log', ...how, newer, `^${older}`]);
  return out
    .toString()
    .split('\u0001')
    .slice(1)
    .map((entry) => {
      const [sha = '', author = '', title = '', names = ''] = entry.split('\u0002');
      return {
        sha,
        author,
        title,
        files: names
          .split('\0')
          .map((name) => name.replace(/^\n/, ''))
          .filter(Boolean),
      };
    });
}

/** Measures all files with a few calls, however many there are. */
export async function measure(vault: Vault, sha: string): Promise<Measured> {
  const empty = (await vault.run(['hash-object', '-t', 'tree', '--stdin'], { input: '' })).out.toString().trim();
  const [blobs, stat] = await Promise.all([files(vault, sha), vault.run(['diff-tree', '-r', '--numstat', '--no-renames', '-z', empty, sha])]);
  const lines = parts(stat.out).flatMap((entry): [string, number][] => {
    const [added, , ...name] = entry.split('\t');
    return added === '-' ? [] : [[name.join('\t'), Number(added)]]; // a file that is no text has no length
  });
  const long = lines.filter(([file, length]) => length > SIZE.longFile && !isExempt(file, '')).map(([file]) => file),
    texts = await vault.blobs(long.map((file) => blobs.get(file)!));
  return {
    files: [...blobs.keys()],
    lines: Object.fromEntries(lines),
    heads: Object.fromEntries(long.map((file, n) => [file, texts[n]!.toString().split(/\r?\n/, 5).join('\n')])),
    generated: long.length ? await namedAsGenerated(vault, sha, long) : [],
  };
}

async function namedAsGenerated(vault: Vault, sha: string, files: string[]): Promise<string[]> {
  const out = await vault.withIndex(async (env) => {
    await vault.run(['read-tree', sha], { env });
    return (await vault.run(['check-attr', '--cached', '-z', '--stdin', 'linguist-generated'], { env, input: files.join('\0') + '\0' })).out;
  });
  const said = out.toString().split('\0');
  return files.filter((_, n) => ['set', 'true'].includes(said[n * 3 + 2] ?? ''));
}

export interface Change {
  /** mode is 000000 for a file that is gone. */
  files: { path: string; mode: string; size: number }[];
  diff: string;
}

/** What a card changes, for the review. In the text a moved file is one that has moved, or its lines would fill the review twice. */
export async function change(vault: Vault, main: string, sha: string): Promise<Change> {
  const [changed, { out }] = await Promise.all([
    vault.changes(main, sha),
    vault.run(['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--find-renames', main, sha]),
  ]);
  const sizes = await sizesOf(
    vault,
    changed.filter(({ mode }) => mode.startsWith('1') && mode !== '160000').map(({ blob }) => blob),
  );
  return { files: changed.map(({ path, mode, blob }) => ({ path, mode, size: sizes.get(blob) ?? 0 })), diff: out.toString() };
}

export async function sizesOf(vault: Vault, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { out } = await vault.run(['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: ids.join('\n') + '\n' });
  return new Map(
    out
      .toString()
      .trim()
      .split('\n')
      .map((entry) => entry.split(' '))
      .map(([id, size]) => [id!, Number(size)]),
  );
}
