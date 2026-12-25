// The vault: a git repository beside the project that holds `main`, the work of every card, and nothing that a chat could reach.
import { existsSync } from 'node:fs';
import { appendFile, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeOnce, removeLocks } from './disk.ts';
import { git, GitFailed, options, parts, settingsFrom, settingsHere, settingsIn, type How, type Said, type Settings } from './git.ts';
import { accept, take, type HandIn, type Taken } from './hand-in.ts';
import { change, commits, measure, type Change, type Commit, type Measured } from './look.ts';
import { findStart, started, type Saved, type Start } from './start.ts';
import { short } from './texts.ts';

export type { Change, Commit, HandIn, Measured, Saved, Start, Taken };

/** One changed file. mode and blob are those after the change, 000000 if the file is gone. before: what it held, '' if that was no file. */
export interface Changed {
  path: string;
  mode: string;
  blob: string;
  before: string;
  isNew: boolean;
}
export type Run = (args: string[], how?: How) => Promise<Said>;

const MAIN = 'refs/heads/main',
  OWNER = 'refs/owner/main',
  SETTINGS = path.join('.git', 'crew-settings');
const line = async (said: Promise<Said>): Promise<string> => (await said).out.toString().trim();

export class Vault {
  readonly dir: string;
  readonly #settings: Settings;
  /** The kind of names that the project's commits have. */
  readonly format: string;
  readonly #busy = new Map<string, Promise<unknown>>();
  #count = 0;

  private constructor(dir: string, settings: Settings, format: string) {
    this.dir = dir;
    this.#settings = settings;
    this.format = format;
  }

  /** root: the project folder on this PC. Its settings count for all files that go in and out. */
  static async open(dir: string, root: string): Promise<Vault> {
    return Vault.#make(dir, await settingsIn(root), await line(git(['rev-parse', '--show-object-format'], { cwd: root, owner: true })));
  }
  /** For a PC that does not have the project. format: as the vault on the main PC says. */
  static async openAway(dir: string, format: string): Promise<Vault> {
    return Vault.#make(dir, await settingsHere(`${dir}.probe`), format);
  }
  static async #make(dir: string, settings: Settings, format: string): Promise<Vault> {
    if (existsSync(dir)) await removeLocks(dir);
    else
      await makeOnce(dir, async (draft) => {
        await git(['init', '-q', '--bare', '--template=', '-b', 'main', `--object-format=${format}`, draft], { before: ['-c', 'core.fsync=all'] });
      });
    return new Vault(dir, settings, format);
  }

  /** Git in the vault. Whatever it writes is on the disk when the call ends. */
  run(args: string[], how: How = {}): Promise<Said> {
    const before = ['--git-dir', this.dir, ...options(this.#settings, { 'core.fsync': 'all' }), ...(how.before ?? [])];
    return git(args, { cwd: this.dir, ...how, before });
  }

  // ---- main ----

  /** '' as long as there is none. */
  main(): Promise<string> {
    return line(this.run(['rev-parse', '--verify', '-q', MAIN], { fine: [1] }));
  }

  /** Fetches the owner's branch and returns its newest commit. The first time it becomes `main`. */
  async importProject(root: string, branch: string): Promise<string> {
    const how = ['-q', '--no-tags', '--no-recurse-submodules', '--update-shallow'];
    await this.run(['fetch', ...how, root, `+refs/heads/${branch}:${OWNER}`], { owner: true });
    const newest = await line(this.run(['rev-parse', OWNER]));
    if (!(await this.main())) await this.run(['update-ref', MAIN, newest, '0'.repeat(newest.length)]);
    return newest;
  }

  async contains(tip: string, sha: string): Promise<boolean> {
    if (!(await this.has(sha)) || !(await this.has(tip))) return false;
    return (await this.run(['merge-base', '--is-ancestor', sha, tip], { fine: [1] })).code === 0;
  }
  async has(sha: string): Promise<boolean> {
    return isSha(sha) && (await this.run(['cat-file', '-e', `${sha}^{commit}`], { fine: [1, 128] })).code === 0;
  }

  /** Puts a card on top of a commit. `main` does not move yet. conflict: the files that do not fit. */
  async merge(base: string, sha: string, message: string): Promise<{ sha: string } | { conflict: string[] }> {
    const merged = await this.mergeTree(base, sha);
    return 'conflict' in merged ? merged : { sha: await this.commit(merged.tree, [base, sha], message) };
  }

  /** Moves `main`, but only if it still stands where the caller saw it. */
  async move(expected: string, to: string): Promise<'moved' | 'main changed' | { failed: string }> {
    try {
      await this.run(['update-ref', MAIN, to, expected]);
      return 'moved';
    } catch (error) {
      if ((await this.main()) !== expected) return 'main changed';
      return { failed: (error as Error).message };
    }
  }

  /** `main` goes back to where it was. What it held instead gets a name of its own. */
  async putBack(from: string, to: string): Promise<'moved' | 'main changed' | { failed: string }> {
    if (from) await this.run(['update-ref', `refs/crew/put-aside/${from}`, from]);
    return this.move(from, to);
  }

  // ---- where a card starts ----

  /** Asked again for the same try, it gives the same answer, whatever has happened to `main` meanwhile. */
  startCommit(card: string, round: number, saved?: Saved): Promise<Start> {
    return this.#once(`${card}/${round}`, () => findStart(this, card, round, saved));
  }
  started(card: string, round: number): Promise<Start | null> {
    return started(this, card, round);
  }

  /** The commit gets a name, so that git never deletes it. */
  async keep(card: string, round: number, sha: string): Promise<void> {
    await this.run(['update-ref', `refs/crew/${card}/${round}/${sha}`, sha]);
  }

  // ---- folders ----

  /** Lays out a commit as a small git project of its own, without history, remote or any trace of the vault. A folder that is there is never touched. */
  folder(dir: string, sha: string): Promise<'made' | 'left alone'> {
    return this.#makeOnce(dir, async (draft) => {
      const inIt: How = { cwd: draft, before: options(this.#settings, { 'checkout.workers': '0' }) };
      await git(['init', '-q', '--template=', '-b', 'main', `--object-format=${this.format}`], inIt);
      // The chat's own git has to see the same changes as the hand-in.
      const same = Object.entries({ ...this.#settings, longpaths: 'true' }).map(([name, value]) => `\t${name} = ${value}\n`);
      await appendFile(path.join(draft, '.git', 'config'), `[core]\n${same.join('')}`);
      await writeFile(path.join(draft, SETTINGS), JSON.stringify(this.#settings));
      await git(['fetch', '-q', '--depth', '1', '--no-tags', '--no-write-fetch-head', this.dir, sha], inIt);
      await git(['checkout', '-q', '--detach', sha], inIt);
    });
  }

  /** Lays the files that a commit changes into a plain folder. For saved work that did not fit. */
  putAside(dir: string, sha: string): Promise<'made' | 'left alone'> {
    return this.#makeOnce(dir, async (draft) => {
      const files = (await this.changes(`${sha}^`, sha)).filter(({ mode }) => mode !== '000000').map((file) => file.path);
      await this.withIndex(async (env) => {
        await this.run(['read-tree', sha], { env });
        await this.run(['checkout-index', '-f', '-z', '--stdin'], { env, before: inFolder(draft), input: files.map((file) => `${file}\0`).join('') });
      });
    });
  }

  #makeOnce(dir: string, make: (draft: string) => Promise<void>): Promise<'made' | 'left alone'> {
    return this.#once(dir, () => makeOnce(dir, make));
  }
  /** A chat may ask again while the first answer is still being worked on. Then both get the same one. */
  #once<T>(what: string, work: () => Promise<T>): Promise<T> {
    const running = this.#busy.get(what) ?? work().finally(() => this.#busy.delete(what));
    this.#busy.set(what, running);
    return running as Promise<T>;
  }

  /**
   * Compares a folder with a commit. Git folder and index belong to the vault, so nothing that a chat has set in its folder counts,
   * and none of the programs named there runs.
   */
  async compare<T>(dir: string, sha: string, work: (run: Run) => Promise<T>): Promise<T> {
    const settings = await readFile(path.join(dir, SETTINGS), 'utf8').then(
      (text) => settingsFrom(asObject(text), this.#settings),
      () => this.#settings,
    );
    return this.withIndex(async (env) => {
      const before = [...inFolder(dir), ...options(settings)];
      const run: Run = (args, how) => this.run(args, { ...how, before, env });
      await run(['read-tree', sha]);
      await run(['update-index', '-q', '--refresh'], { fine: [1] }); // 1 says only that something has changed
      return work(run);
    });
  }

  /** Files of the project that differ in a review folder. What the tests left behind does not count. */
  reviewerChanged(dir: string, sha: string): Promise<string[]> {
    return this.compare(dir, sha, async (run) => parts((await run(['diff-files', '--name-only', '-z'])).out));
  }

  // ---- handing in ----

  take(dir: string, card: HandIn): Promise<Taken> {
    return take(this, dir, card);
  }
  accept(sha: string, card: HandIn): Promise<Taken> {
    return accept(this, sha, card);
  }

  // ---- what a commit holds ----

  measure(sha: string): Promise<Measured> {
    return measure(this, sha);
  }
  change(main: string, sha: string): Promise<Change> {
    return change(this, main, sha);
  }

  /** What differs between two commits. A moved file counts as one that is gone and one that is new. */
  async changes(from: string, to: string): Promise<Changed[]> {
    const list = parts((await this.run(['diff-tree', '-r', '--raw', '--no-renames', '--no-abbrev', '-z', from, to])).out),
      changed: Changed[] = [];
    for (let n = 0; n + 1 < list.length; n += 2) {
      const [was, mode, before, blob, kind] = list[n]!.split(' ') as [string, string, string, string, string];
      changed.push({ path: list[n + 1]!, mode, blob, before: was.startsWith(':1') && was !== ':160000' ? before : '', isNew: kind === 'A' });
    }
    return changed;
  }
  commits(older: string, newer: string): Promise<Commit[]> {
    return commits(this, older, newer);
  }
  /** The commit from which both have grown. */
  forkOf(a: string, b: string): Promise<string> {
    return line(this.run(['merge-base', a, b]));
  }
  treeOf(sha: string): Promise<string> {
    return line(this.run(['rev-parse', `${sha}^{tree}`]));
  }

  /** Reads many files with one call. */
  async blobs(ids: string[]): Promise<Buffer[]> {
    if (!ids.length) return [];
    const { out } = await this.run(['cat-file', '--batch'], { input: ids.join('\n') + '\n' }),
      found: Buffer[] = [];
    for (let at = 0; at < out.length;) {
      const end = out.indexOf(10, at),
        size = Number(out.toString('latin1', at, end).split(' ')[2]);
      if (Number.isNaN(size)) throw new GitFailed(`git cat-file: ${out.toString('utf8', at, end)}`);
      found.push(out.subarray(end + 1, end + 1 + size));
      at = end + size + 2;
    }
    return found;
  }

  // ---- making commits ----

  /** when: seconds. The same files with the same time always give the same commit. */
  commit(tree: string, parents: string[], message: string, when?: number): Promise<string> {
    const date: Record<string, string> = when === undefined ? {} : { GIT_AUTHOR_DATE: `@${when} +0000`, GIT_COMMITTER_DATE: `@${when} +0000` };
    return line(this.run(['commit-tree', tree, ...parents.flatMap((sha) => ['-p', sha]), '-F', '-'], { input: message.replaceAll('\0', ''), env: date }));
  }
  /** Puts two commits together without a folder. */
  async mergeTree(ours: string, theirs: string): Promise<{ tree: string } | { conflict: string[] }> {
    const { code, out, error } = await this.run(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', ours, theirs], {
      before: ['-c', 'merge.renames=false'],
      fine: [1],
    });
    const [tree, ...files] = parts(out);
    if (!tree) throw new GitFailed(`git merge-tree: ${error}`); // a commit that is not there ends with the same code as a clash
    return code === 0 ? { tree } : { conflict: files };
  }
  /** Work with an index of its own that is gone afterwards. */
  async withIndex<T>(work: (env: { GIT_INDEX_FILE: string }) => Promise<T>): Promise<T> {
    const index = path.join(this.dir, `index-${process.pid}-${++this.#count}`);
    try {
      return await work({ GIT_INDEX_FILE: index });
    } finally {
      await rm(index, { force: true });
      await rm(`${index}.lock`, { force: true });
    }
  }

  // ---- for the second PC ----

  /** Everything that a commit needs and that the other PC does not have yet. */
  async pack(want: string, have: string[]): Promise<Buffer> {
    const input = [want, ...have.map((sha) => `^${sha}`)].join('\n') + '\n';
    return (await this.run(['pack-objects', '--revs', '--stdout', '--thin', '-q'], { input })).out;
  }
  /** Only what the main PC sends is trusted. An old project may hold commits that a strict look would refuse. */
  async unpack(bytes: Buffer, from: 'trusted' | 'anyone' = 'anyone'): Promise<void> {
    await this.run(['index-pack', '--stdin', '--fix-thin', ...(from === 'trusted' ? [] : ['--strict'])], { input: bytes });
  }
}

const isSha = (text: string): boolean => /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(text);
function asObject(text: string): Record<string, unknown> {
  try {
    return Object(JSON.parse(text)) as Record<string, unknown>;
  } catch {
    return {};
  }
}
const inFolder = (dir: string): string[] => ['--work-tree', dir];

/** The text of a merge. It may become public, so it holds short names only and calls no stranger and no issue by accident. */
export function mergeMessage({ id, title, maker, reviewer }: { id: string; title: string; maker: string; reviewer: string }): string {
  const plain = title
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/([@#])(?=\S)/g, '$1 ')
    .trim();
  const people = [maker && `Made-by: ${short(maker)}`, reviewer && `Reviewed-by: ${short(reviewer)}`].filter(Boolean);
  return [`${id}: ${plain}`, '', `Card: ${id}`, ...people].join('\n');
}
