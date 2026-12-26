// The checks of what chats hand in. They go on in the background, and new packages wait for the owner.
import path from 'node:path';
import { deleted, emptied } from '../shared/disk.ts';
import { isReviewOnly } from '../shared/lint.ts';
import type { Joined } from '../shared/plan-types.ts';
import { notShown } from '../shared/texts.ts';
import type { CardRow, Result } from './engine.ts';
import { packagesAdded, type Package } from './packages.ts';
import { no } from './rows.ts';
import { Tester, type Parts, type Tested } from './tester.ts';

/** Nothing of such a card runs before the owner has seen it. */
const NOT_BEFORE_THE_CLICK = 'The check cannot run yet: the card brings new packages or a protected file, so your user looks at it first. Hand it in as it is.';

export class HandIns {
  readonly #parts: Parts;
  readonly #tester: Tester;
  /** For each card the check that is under way. waits: does somebody still wait for it? */
  readonly #open = new Map<string, { stop: AbortController; waits: () => boolean; over: Promise<void> }>();
  /** When a check began that a chat waits for. If it asks again meanwhile, the first time counts. */
  readonly #since = new Map<string, number>();

  constructor(parts: Parts) {
    this.#parts = parts;
    this.#tester = new Tester(parts);
  }

  /** The answer says whether the hand-in counts. How its check ends, the chat hears with its next question. note: what the next chats should know. */
  start(chat: string, card: string, round: number, sha: string, untouched: boolean, note = ''): Result {
    const { engine, now } = this.#parts,
      started = engine.startCheck(chat, card, round, sha, untouched, now());
    if (!started.ok || started.note === 'repeat') return started;
    if (started.note !== 'replaced') this.#since.set(chat, now());
    const waits = (): boolean =>
      engine.db.has("select 1 from jobs where chat = ? and card = ? and try = ? and kind = 'work' and checking = 1 and sha = ?", chat, card, round, sha);
    this.#work(
      card,
      waits,
      async (signal) => {
        if (started.note === 'ask' || (await this.#toAllow(sha)).length) return void engine.needsClick(chat, card, round, sha, note, now());
        const tested = await this.#test(card, round, sha, signal);
        if (tested?.passed) engine.checkPassed(chat, card, round, sha, note, now());
        else if (tested) engine.checkFailed(chat, card, round, sha, tested.output, now());
      },
      () => engine.checkLost(chat, card, round, sha, now()),
    );
    return started;
  }

  /** The check of the card on the files as they are now. Nothing is handed in. */
  check(chat: string, card: string, round: number, sha: string): Result {
    const { engine, now } = this.#parts,
      started = engine.startLook(chat, card, round, sha, now());
    if (!started.ok) return started;
    if (started.note !== 'replaced') this.#since.set(chat, now());
    const waits = (): boolean =>
      engine.db.has("select 1 from jobs where chat = ? and card = ? and try = ? and kind = 'work' and checking = 2 and sha = ?", chat, card, round, sha);
    this.#work(
      card,
      waits,
      async (signal) => {
        const allowed = !this.#card(card)!.guarded && !(await this.#toAllow(sha)).length,
          tested = allowed ? await this.#test(card, round, sha, signal, 'check') : { passed: false, output: NOT_BEFORE_THE_CLICK };
        if (tested) engine.endLook(chat, card, round, sha, tested.passed ? null : tested.output, now() - this.#since.get(chat)!, now());
      },
      () => engine.checkLost(chat, card, round, sha, now()),
    );
    return started;
  }

  /** What the card brings that the owner has not allowed yet. */
  async newPackages(card: string): Promise<Package[]> {
    const sha = this.#card(card)?.sha;
    return sha ? this.#toAllow(sha) : [];
  }
  async bringsPackages(sha: string): Promise<boolean> {
    return (await this.#toAllow(sha)).length > 0;
  }
  /** "Allow". */
  async allow(id: string): Promise<Result> {
    const { engine, now } = this.#parts,
      seen = this.#card(id);
    if (seen?.click !== 1) return no('NOT_OPEN');
    const packages = await this.newPackages(id);
    if (this.#card(id)?.sha !== seen.sha) return no('NOT_OPEN');
    const result = engine.allow(id, packages, now());
    if (result.ok) this.#allowed(id);
    return result;
  }
  /** "Send back". */
  async refuse(id: string, text: string): Promise<Result> {
    if (!this.#card(id)?.click) return no('NOT_OPEN');
    this.#open.get(id)?.stop.abort();
    return this.#parts.engine.clicked(id, 'refused', text, this.#parts.now());
  }
  /** After a restart: what the owner has allowed is checked again. */
  resume(): void {
    for (const id of this.#parts.engine.db.list('select id from cards where click = 2')) this.#allowed(id);
  }
  #allowed(id: string): void {
    const { engine, now } = this.#parts,
      { sha, try: round } = this.#card(id)!;
    const waits = (): boolean => this.#card(id)?.sha === sha && this.#card(id)?.click === 2; // it may have been taken back meanwhile
    this.#work(
      id,
      waits,
      async (signal) => {
        const tested = await this.#test(id, round, sha!, signal);
        if (tested && waits()) engine.clicked(id, tested.passed ? 'passed' : 'failed', tested.output, now());
      },
      () => waits() && engine.askAgain(id, now()),
    );
  }

  /** Since when the check of this chat goes on. */
  since(chat: string): number | undefined {
    return this.#since.get(chat);
  }
  /** Installs packages in the folder of a chat, if it would not find them there. Never any that the owner has not allowed. */
  async prepare(dir: string, sha: string): Promise<void> {
    await this.#tester.copyInto(dir);
    if (!(await this.#toAllow(sha)).length) await this.#tester.setUp(dir, sha);
  }

  /** Something has changed. A check stops if its card has left the chat meanwhile, so that it does not take the place of another one. */
  look(): void {
    for (const { stop, waits } of this.#open.values()) if (!waits()) stop.abort();
  }
  /** Comes when no check is under way any more. */
  async idle(): Promise<void> {
    while (this.#open.size) await Promise.all([...this.#open.values()].map(({ over }) => over));
  }

  // ---- proofs of a plan ----

  /** Does the proof show that something does not work? It must not pass on today's `main`. */
  async proofFailsToday({ run, expect }: { run: string; expect: string }): Promise<boolean> {
    const { vault, root } = this.#parts,
      place = path.join(root, '.cardcrew', 'proof');
    try {
      const proof = { card: '', title: '', run, expect };
      const tested = await this.#tester.test({ id: 'proof of a plan', dir: await emptied(place), sha: await vault.main(), checks: [], proofs: [proof] });
      return !tested?.passed;
    } finally {
      await emptied(place);
    }
  }
  /** What is wrong with the proofs of a plan that repairs something. */
  async notShown(chat: string, { whole, news }: Joined): Promise<string[]> {
    const must = this.#parts.engine.planJob(chat)?.must,
      problems: string[] = [];
    if (!must?.feature && !must?.report) return [];
    for (const { id, finish } of whole.features) {
      const card = news.find((entry) => entry.id === finish);
      if (!card?.proof || (must.feature && must.feature !== id)) continue;
      if (!(await this.proofFailsToday(card.proof))) problems.push(notShown(card.id, card.proof.run, card.proof.expect));
    }
    return problems;
  }

  // ---- inside ----

  #card(id: string): CardRow | undefined {
    return this.#parts.engine.db.one<CardRow>('select * from cards where id = ?', id);
  }
  async #toAllow(sha: string): Promise<Package[]> {
    const { engine, vault } = this.#parts;
    return (await packagesAdded(vault, sha)).filter(
      ({ file, entry }) => !engine.db.has('select 1 from allowed_packages where file = ? and entry = ?', file, entry),
    );
  }
  /** The reviewer uses the same folder, so it stays if the check of a hand-in passes. */
  async #test(card: string, round: number, sha: string, signal: AbortSignal, what: 'review' | 'check' = 'review'): Promise<Tested | null> {
    const check = this.#card(card)!.check_cmd,
      dir = path.join(this.#parts.root, '.cardcrew', 'work', `${card}-${round}-${what}`);
    let tested: Tested | null = null;
    try {
      const checks = check && !isReviewOnly(check) ? [check] : [];
      return (tested = await this.#tester.test({ id: `${card} ${round}`, dir, sha, checks, proofs: [], signal }));
    } finally {
      if (!tested?.passed || what === 'check') await deleted(dir).catch(() => {});
    }
  }
  /** One after the other for each card: a newer hand-in ends the older one and waits until its folder is free. */
  #work(card: string, waits: () => boolean, work: (signal: AbortSignal) => Promise<void>, lost: () => unknown): void {
    const before = this.#open.get(card),
      stop = new AbortController();
    before?.stop.abort();
    const over = (async () => {
      await before?.over;
      if (!stop.signal.aborted) await work(stop.signal);
    })()
      .catch(lost)
      .then(() => {
        if (this.#open.get(card)?.stop === stop) this.#open.delete(card);
      });
    this.#open.set(card, { stop, waits, over });
  }
}
