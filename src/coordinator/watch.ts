// Once a minute: which chats on this PC still work, and which have fallen silent. Their work is saved before their job goes back.
import type { Vault } from '../shared/vault.ts';
import type { Side } from './desk.ts';
import type { Engine } from './engine.ts';
import { UNKNOWN, type Behind } from './rows.ts';
import { HOUR, TIMES } from './times.ts';

interface Parts {
  engine: Engine;
  vault: Vault;
  side: Side;
  /** Seconds. */
  now: () => number;
  log: (error: unknown) => void;
}
/** saved: null if nothing was changed, UNKNOWN if the files cannot be read. */
export interface Work {
  saved: string | null;
  behind?: Behind;
}

/** Only for chats on this PC. Another PC reports for its own. */
export class Watch {
  readonly #parts: Parts;
  /** Tries whose files cannot be read, and since when. */
  readonly #unread = new Map<string, number>();
  /** Folders with something in them that cannot be saved. They stay. */
  readonly #stays = new Set<string>();

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  async look(): Promise<void> {
    const { engine, side, now } = this.#parts;
    if (!side.ages || !side.saved) return;
    this.#signs();
    const here = (chat: string): boolean => engine.db.has("select 1 from chats where id = ? and pc = ''", chat);
    for (const { chat, kind, card, about, try: round } of engine.overdue(now()).filter((job) => here(job.chat)))
      await this.#alone(async () => {
        const work = kind === 'work' ? await this.save(card, round) : { saved: null };
        if (!work) return;
        this.#signs(chat); // it may have written something at the last moment
        engine.reclaim(chat, card || about, round, work.saved, now(), work.behind);
      });
    for (const { card, try: round, chat } of engine.inTheWay())
      if (!chat || here(chat))
        await this.#alone(async () => {
          const work = chat ? await this.save(card, round) : { saved: null };
          if (work) engine.clearWay(card, round, work.saved === UNKNOWN ? null : work.saved, now(), work.behind);
        });
    await this.#clearUp();
  }

  #signs(only?: string): void {
    const { engine, side, now } = this.#parts;
    for (const { chat, what, try: round, age } of side.ages!(only)) engine.sign(chat, what, round, age, now());
  }
  /** Trouble with one job does not keep the others. */
  async #alone(work: () => Promise<void>): Promise<void> {
    await work().catch(this.#parts.log);
  }

  /** null: the files cannot be read right now, so the card waits. After a while it goes on without them. */
  async save(card: string, round: number): Promise<Work | null> {
    const { vault, side, now, log } = this.#parts,
      key = `${card}/${round}`;
    try {
      const found = await side.saved!(card, round);
      if (found?.sha) await vault.keep(card, round, found.sha);
      this.#unread.delete(key);
      return { saved: found?.sha ?? null, behind: found?.behind };
    } catch (error) {
      const since = this.#unread.get(key);
      if (since === undefined) log(error);
      this.#unread.set(key, since ?? now());
      if (since === undefined || now() - since < TIMES.unread) return null;
      this.#unread.delete(key);
      return { saved: UNKNOWN, behind: { files: [], unread: true } };
    }
  }

  /** Folders that nobody needs any more, and in which nothing has changed for an hour. */
  async #clearUp(): Promise<void> {
    const { engine, vault, side, now, log } = this.#parts;
    for (const folder of side.folders?.() ?? []) {
      const { kind, what, try: round, chat } = folder,
        key = `${kind} ${what}/${round}`;
      if (this.#stays.has(key) || !this.#isOver(kind, what, round) || side.quiet!(folder) < HOUR) continue;
      try {
        if (kind === 'work') {
          const work = await side.saved!(what, round);
          if (work?.sha) {
            await vault.keep(what, round, work.sha);
            engine.saveLate(chat, what, round, work.sha, now());
          }
          if (work?.skipped.length) {
            this.#stays.add(key);
            continue;
          }
        }
        if (side.quiet!(folder) >= HOUR) await side.clear!(folder);
      } catch (error) {
        this.#stays.add(key); // until the next start
        log(error);
      }
    }
  }
  /** The folder of a card stays for an hour after its end. A review or a try holds no work, so its folder only waits until nobody has the job. */
  #isOver(kind: string, what: string, round: number): boolean {
    const { db } = this.#parts.engine;
    if (kind !== 'work') return !db.has('select 1 from jobs where kind = ? and try = ? and ? in (card, about)', kind, round, what);
    return (
      db.has("select 1 from cards where id = ? and state in ('done', 'replaced')", what) &&
      !db.has("select 1 from events where type = 'card.done' and card = ? and at > ?", what, this.#parts.now() - HOUR)
    );
  }
}
