// Who may do what. The owner has a key that is made anew at every start, each chat has one of its own, and a short code lets new chats in.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { makeState, proofKey, saveProofKey } from '../shared/state.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import type { ChatRow } from './rows.ts';
import { hash } from './rules/chats.ts';
import { HOUR, TIMES } from './times.ts';

const seconds = (): number => Math.floor(Date.now() / 1000);
const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

export class Keys {
  readonly owner: string;
  /** For the proof that it is MAW Cardcrew that answers. */
  readonly proof: Buffer;
  readonly #db: Pick<Db, 'all' | 'one'>;
  readonly #tickets = new Map<string, number>();

  private constructor(db: Pick<Db, 'all' | 'one'>, proof: Buffer, owner: string) {
    this.#db = db;
    this.owner = owner;
    this.proof = proof;
  }
  /** owner: the key of a page that is open already. */
  static async open(state: string, db: Pick<Db, 'all' | 'one'>, owner = randomBytes(32).toString('base64url')): Promise<Keys> {
    await makeState(state);
    let key = await proofKey(state);
    if (!key) await saveProofKey(state, (key = randomBytes(32)));
    return new Keys(db, key, owner);
  }

  /** For the address of the page. The browser writes that into its history, so it never holds the key itself. Good once. */
  ticket(now = seconds()): string {
    const ticket = randomBytes(32).toString('base64url');
    this.#tickets.set(hash(ticket), now + TIMES.ticket);
    return ticket;
  }
  trade(ticket: string, now = seconds()): boolean {
    const until = this.#tickets.get(hash(ticket));
    this.#tickets.delete(hash(ticket));
    return until !== undefined && now <= until;
  }

  isOwner(key: string): boolean {
    return timingSafeEqual(digest(key), digest(this.owner));
  }
  /** Whose key it is. A chat that was removed is found too, so that it can be told. */
  chat(key: string): ChatRow | null {
    const given = Buffer.from(hash(key));
    const known = this.#db
      .all<{ id: string; key_hash: string }>("select id, key_hash from chats where key_hash <> ''")
      .find(({ key_hash }) => timingSafeEqual(Buffer.from(key_hash), given));
    return known ? this.#db.one<ChatRow>('select * from chats where id = ?', known.id)! : null;
  }
}

export interface JoinLine {
  code: string;
  role: 'crew' | 'planner';
  app: string;
  /** Seconds. */
  until: number;
}

/** The lines of "Add a chat". The database holds only their hashes, so after a new start there are new ones; the old ones stay good until their end. */
export class Codes {
  readonly #engine: Engine;
  readonly #lines = new Map<string, JoinLine>();

  constructor(engine: Engine) {
    this.#engine = engine;
  }
  /** The same line as long as it is good for another hour. fresh: "New line". */
  line(role: JoinLine['role'], app: string, now: number, fresh = false): JoinLine {
    const what = `${role} ${app}`,
      old = this.#lines.get(what);
    if (old && !fresh && old.until - now >= HOUR) return old;
    const line = { code: this.#engine.newCode(role, app, now), role, app, until: now + TIMES.joinCode };
    this.#lines.set(what, line);
    return line;
  }
}
