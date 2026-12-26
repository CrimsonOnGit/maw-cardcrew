// The merge line at work: it builds, tests and lands one card after the other, and keeps the owner's folder up to date.
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { emptied } from '../shared/disk.ts';
import { updateFolder, type Folder } from '../shared/folder.ts';
import { mergeMessage, type Commit } from '../shared/vault.ts';
import type { CardRow, LineRow, Needed, Repo, Result } from './engine.ts';
import { no } from './rows.ts';
import { Tester, type Parts, type Tested } from './tester.ts';
import { TIMES } from './times.ts';

/** Why nothing lands until the owner has decided. */
export type Stopped =
  | { why: 'git'; text: string }
  /** Somebody else has moved `main`. lost: something that had landed is no longer part of it, so it can only be put back. */
  | { why: 'moved'; main: string; lost: boolean; commits: Commit[] };

export class Line {
  stopped: Stopped | null = null;
  /** How the owner's folder stands since the last landing. */
  folder: Folder | null = null;
  readonly #parts: Parts;
  readonly #tester: Tester;
  readonly #repo: Repo;
  #step: Promise<boolean> | null = null;
  #updating: Promise<unknown> = Promise.resolve();
  #begun = false;
  /** Failures in a row. */
  #failures = 0;
  /** When `main` was tested last. */
  #tested = -Infinity;
  /** Proofs were in each other's way, for example because they need the same port. */
  #inTurn = false;

  constructor(parts: Parts) {
    this.#parts = parts;
    this.#tester = new Tester(parts);
    const { vault } = parts;
    this.#repo = {
      main: () => vault.main(),
      contains: (tip, sha) => vault.contains(tip, sha),
      move: (expected, to) => vault.move(expected, to),
      merge: async (tip, sha, card) => {
        const merged = await vault.merge(tip, sha, this.#message(card));
        return 'sha' in merged ? merged.sha : null;
      },
    };
  }

  /** One step. true: there is more to do right away. A crash between two steps, or in the middle of one, loses nothing. */
  tick(): Promise<boolean> {
    return (this.#step ??= this.#work().finally(() => (this.#step = null)));
  }

  async #work(): Promise<boolean> {
    if (this.stopped) return false;
    try {
      const more = await this.#next();
      this.#failures = 0;
      return more;
    } catch (error) {
      if (++this.#failures < 2) {
        await sleep(this.#parts.pauseMs ?? 10_000);
        return true;
      }
      this.#stop({ why: 'git', text: (error as Error).message });
      return false;
    }
  }

  async #next(): Promise<boolean> {
    const { engine, vault, now } = this.#parts,
      { db } = engine;
    if (!this.#begun) {
      if (!db.text('main')) engine.noteMain(await vault.main(), now());
      await this.#tester.begin();
      await this.updateFolder();
      this.#begun = true;
    }
    const finished = await engine.lineFinish(this.#repo, now());
    if (typeof finished === 'object') throw new Error(finished.failed);
    if (finished === 'landed') await this.updateFolder();
    if (finished !== 'nothing') return true;

    const main = await vault.main();
    if (main !== db.text('main')) {
      this.#stop(await this.#moved(main));
      return false;
    }
    if (db.number('test_main')) return this.#testMain();
    const built = engine.lineUntested();
    if (built) return this.#test(built);
    if ((await engine.lineBuild(this.#repo, 1, now())).length || engine.lineWaits()) return true;
    if (db.number('broken') && now() - this.#tested >= TIMES.testAgain) return this.#testMain();
    return false;
  }

  // ---- testing ----

  async #test(row: LineRow): Promise<boolean> {
    const { engine, now } = this.#parts,
      needed = engine.needed(row.card),
      always = engine.db.number('setup_always');
    const result = await this.#twice(row.candidate!, needed);
    if (!result) return false;
    // Before a card is blamed, `main` has to show that it passes without it.
    if (!result.passed && !engine.db.number('broken')) {
      const main = await this.#mainAlone();
      if (!main) return false;
      if (!main.passed) this.#broken(main.output);
      // Broken, or `main` needed packages of its own: then the card gets them too, and another test.
      if (!main.passed || engine.db.number('setup_always') !== always) return true;
    }
    engine.lineResult([row.id], result.passed, result.output, now(), result.check);
    return true;
  }
  async #mainAlone(): Promise<Tested | null> {
    const { engine, vault } = this.#parts,
      main = await vault.main(),
      needed = engine.needed('');
    const tested = await (engine.db.number('broken') ? this.#run(main, needed, true) : this.#twice(main, needed));
    return tested && !tested.passed && (await this.#withItsOwn(main, needed)) ? { ...tested, passed: true } : tested;
  }
  /** A project that names its packages by their path does not find those in the owner's folder. If it passes with its own, every new folder gets them. */
  async #withItsOwn(sha: string, needed: Needed): Promise<boolean> {
    const { engine, now } = this.#parts;
    if (!engine.db.text('setup') || engine.db.number('setup_always')) return false;
    const passes = !!(await this.#run(sha, needed, true, true))?.passed;
    if (passes) engine.setUpAlways(now());
    return passes;
  }
  /** One failure alone does not count. In the second try the proofs do not run side by side. */
  async #twice(sha: string, needed: Needed): Promise<Tested | null> {
    const first = await this.#run(sha, needed, this.#inTurn);
    if (!first || first.passed) return first;
    const second = await this.#run(sha, needed, true);
    if (second?.passed && needed.proofs.length > 1) this.#inTurn = true;
    return second;
  }
  async #testMain(): Promise<boolean> {
    const { engine, now } = this.#parts,
      asked = engine.db.number('test_main'),
      result = await this.#mainAlone();
    if (!result) return false;
    const askedAgain = engine.db.number('test_main') !== asked; // it may be about something that this test has not seen
    if (!result.passed) this.#broken(result.output);
    else {
      engine.mainFine(now());
      await this.updateFolder();
    }
    if (askedAgain) engine.testMain(now());
    return true;
  }
  #broken(output: string): void {
    this.#tested = this.#parts.now();
    this.#parts.engine.mainBroken(output, this.#tested);
  }

  /** In a new folder inside the project, so that the packages that are installed there are found. */
  async #run(sha: string, needed: Needed, inTurn: boolean, setUp = false): Promise<Tested | null> {
    if (!needed.checks.some(Boolean) && !needed.proofs.length) return { passed: true, check: '', output: '' };
    const place = path.join(this.#parts.root, '.cardcrew', 'line');
    try {
      return await this.#tester.test({ ...needed, id: 'line', dir: await emptied(place), sha, front: true, inTurn, setUp });
    } finally {
      await emptied(place);
    }
  }
  #message(id: string): string {
    const { db } = this.#parts.engine,
      card = db.one<CardRow>('select * from cards where id = ?', id)!,
      name = (chat: string | null): string => db.one<{ name: string }>('select name from chats where id = ?', chat ?? '')?.name ?? '';
    return mergeMessage({ id, title: card.title, maker: name(card.worker), reviewer: name(card.approver) });
  }

  // ---- the owner's folder ----

  /** Also for "Try again". */
  updateFolder(): Promise<Folder> {
    const { engine, vault, root, branch } = this.#parts;
    const update = this.#updating.then(async () => (this.folder = await updateFolder(vault, root, branch, engine.db.text('main'))));
    this.#updating = update.catch(() => {});
    return update;
  }

  // ---- when the line has stopped ----

  #stop(stopped: Stopped): void {
    this.stopped = stopped;
    this.#failures = 0;
    this.#parts.engine.lineStopped(stopped.why === 'git' ? stopped.text : 'somebody else has moved main', this.#parts.now());
  }
  async #moved(main: string): Promise<Stopped> {
    const { engine, vault } = this.#parts,
      known = engine.db.text('main');
    return { why: 'moved', main, lost: !(await vault.contains(main, known)), commits: main ? await vault.commits(known, main) : [] };
  }
  /** "Try again". */
  go(): void {
    this.stopped = null;
  }
  /** "Take them over": the unknown commits stay, and `main` is tested first. */
  adopt(): Promise<Result> {
    return this.#decide(async (seen) => {
      if (seen.lost) return no('NOT_OPEN');
      this.#parts.engine.adoptMain(seen.main, this.#parts.now());
      this.go();
      return { ok: true };
    });
  }
  /** "Put main back": the unknown commits get a name of their own. */
  restore(): Promise<Result> {
    return this.#decide(async (seen) => {
      const moved = await this.#parts.vault.putBack(seen.main, this.#parts.engine.db.text('main'));
      if (moved !== 'moved') return no('STALE');
      this.go();
      return { ok: true };
    });
  }
  /** Only what the owner has seen counts. If `main` has moved once more, the list is made anew. */
  async #decide(work: (seen: Stopped & { why: 'moved' }) => Promise<Result>): Promise<Result> {
    const seen = this.stopped;
    if (seen?.why !== 'moved') return no('NOT_OPEN');
    const main = await this.#parts.vault.main();
    if (main === seen.main) return work(seen);
    this.stopped = await this.#moved(main);
    return no('STALE');
  }
}
