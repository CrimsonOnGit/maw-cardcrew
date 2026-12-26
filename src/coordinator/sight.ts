// What the project looks like: its files and their lengths. Measured once for each version.
import { ignoredIn } from '../shared/folder.ts';
import type { Measured } from '../shared/look.ts';
import type { Project } from '../shared/plan-types.ts';
import { isExempt, SIZE } from '../shared/shape.ts';
import type { Vault } from '../shared/vault.ts';
import type { Db } from './db.ts';

/** So many versions are remembered. */
const VERSIONS = 6;

export class Sight {
  readonly #vault: Vault;
  readonly #db: Db;
  readonly #root: string;
  readonly #measured = new Map<string, Promise<Measured>>();

  constructor(vault: Vault, db: Db, root: string) {
    this.#vault = vault;
    this.#db = db;
    this.#root = root;
  }

  measured(sha: string): Promise<Measured> {
    const known = this.#measured.get(sha) ?? this.#vault.measure(sha);
    this.#measured.delete(sha);
    this.#measured.set(sha, known);
    known.catch(() => this.#measured.delete(sha));
    for (const old of [...this.#measured.keys()].slice(0, -VERSIONS)) this.#measured.delete(old);
    return known;
  }
  /** Files with so many lines that nobody should read all of them, with their length. */
  async long(sha: string): Promise<Map<string, number>> {
    const { lines, heads, generated } = await this.measured(sha),
      more = [...this.#db.names('exempt'), ...generated];
    return new Map(Object.entries(lines).filter(([file, length]) => length > SIZE.longFile && !isExempt(file, heads[file] ?? '', more)));
  }
  /** `main`, as the check of a plan needs it. */
  async project(): Promise<Project> {
    const [{ files, lines, heads, generated }, ignored] = await Promise.all([this.measured(await this.#vault.main()), ignoredIn(this.#root)]);
    return { files, ignored, lines, heads, protected: this.#db.names('protected'), exempt: [...this.#db.names('exempt'), ...generated] };
  }
  /** All names that are known: the files of the project, and those that cards will bring. */
  async names(): Promise<string[]> {
    return [...(await this.measured(await this.#vault.main())).files, ...this.#db.list('select path from card_files order by rowid')];
  }
}
