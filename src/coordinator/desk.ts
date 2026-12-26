// Carries out the commands of chats. Each answer has a number, and the last one is kept until the chat has read it.
import { setImmediate as breath } from 'node:timers/promises';
import type { Trouble } from '../shared/hand-in.ts';
import type { Given, JobKind, Prepared } from '../shared/open.ts';
import type { Age, Folder, Saved } from '../shared/place.ts';
import { Turns } from '../shared/turns.ts';
import type { Engine } from './engine.ts';
import type { Answer, ChatRow, Result, Told } from './rows.ts';

export type { Given } from '../shared/open.ts';

export interface Side {
  before(command: string, chat: string): Promise<Given>;
  /** Prepares folders and notes for the job, before the chat reads the answer. */
  after(chat: string, reply: Reply): Promise<void>;
  /** Before the first command. The port is known only now. */
  open?(where: { project: string; state: string; port: number }): Promise<void>;
  /** Puts back what is missing in .cardcrew/. */
  layOut?(): Promise<void>;
  /** How long ago its chats gave their last sign of work, or only this one. */
  ages?(chat?: string): Age[];
  /** The work that lies in the folder of a card, as a commit. */
  saved?(card: string, round: number): Promise<Saved | null>;
  /** The folder of a job that a chat has. A planner looks at the project itself. null: it is not there. */
  folderOf?(job: Omit<Folder, 'chat'>): Promise<string | null>;
  /** The folders of all jobs, for how many seconds nothing has changed in one, and one is deleted. */
  folders?(): Folder[];
  quiet?(folder: Folder): number;
  clear?(folder: Folder): Promise<void>;
  /** Comes when nothing is under way any more. */
  idle?(): Promise<void>;
}

/** Why a command was not carried out, before the rules were even asked. */
export type Slip =
  'NOTHING' | 'UNTRIED' | 'TROUBLE' | 'UNREADABLE' | 'NO_COMMAND' | 'NO_REASON' | 'NO_PROBLEM' | 'EMPTY' | 'EVIDENCE' | 'TOUCHED' | 'WARNINGS' | 'PROBLEMS';

/** What the answer says besides. It is kept with the answer, because that may have to be given again. */
export interface More {
  kind?: JobKind;
  /** For "need": the card. */
  card?: string;
  left?: string[];
  ignored?: string[];
  inRoot?: string[];
  trouble?: Trouble[];
  /** What git said. */
  words?: string;
  touched?: string[];
  /** Lines without evidence. */
  missing?: number[];
  /** Problems or questions of a plan. */
  problems?: string[];
  /** How many cards a plan has, and how many of them can run side by side. */
  cards?: number;
  side?: number;
  /** Chats found faults in this feature again and again, so the owner decides. */
  toOwner?: boolean;
}
/** What became of a command. about: the card, the feature or the file. */
export interface Said {
  command: string;
  about: string;
  try?: number;
  result: Result | { ok: false; code: Slip };
  more?: More;
}
export interface Reply extends Prepared {
  no: number;
  /** The last answer did not arrive, so it comes again. */
  again?: true;
  /** The command that was not carried out because of that. */
  notCarriedOut?: string;
  said?: Said;
  /** What became of earlier hand-ins. */
  told: Told[];
  /** Not there if the answer is only about the command. */
  job?: Answer;
}

/** First everything that takes time, then one step that counts together with its answer or not at all. */
export type Order = (chat: string, given: Given) => Promise<() => Omit<Said, 'command'>>;
export interface Orders {
  /** Their answer holds no job, because the chat goes on with the one it has. */
  stay: Record<string, Order>;
  /** Their answer holds the next job. */
  goOn: Record<string, Order>;
}

export interface DeskParts {
  engine: Engine;
  orders: Orders;
  /** Seconds. */
  now: () => number;
  /** How many seconds a chat of this app may wait. cut: its app has ended the last wait. */
  waits: (app: string, cut: boolean) => number;
  /** Makes the text that the chat reads, and says what has to lie ready for it. */
  speak?: (chat: string, reply: Reply) => Promise<Prepared>;
}

/** The last answer of a chat, as the database keeps it. */
interface Kept {
  no: number;
  command: string;
  said?: Said;
  told: Told[];
  holdsJob: boolean;
}
interface Ask {
  chat: string;
  command: string;
  no: number;
  /** What the answer has to say besides the job. */
  kept: Pick<Kept, 'command' | 'said' | 'told'>;
  extra: Pick<Reply, 'again' | 'notCarriedOut'>;
}

export class Desk {
  readonly #parts: DeskParts;
  readonly #turns = new Turns();
  readonly #over = new AbortController();
  /** Chats whose app has ended their last wait. */
  readonly #cut = new Set<string>();
  /** Who waits for a change. */
  readonly #waiting = new Set<() => void>();
  #queue: Promise<unknown> = Promise.resolve();

  constructor(parts: DeskParts) {
    this.#parts = parts;
  }

  knows(command: string): boolean {
    return command === 'next' || this.#stays(command) || Object.hasOwn(this.#parts.orders.goOn, command);
  }
  /** Its answer holds no job. */
  #stays(command: string): boolean {
    return Object.hasOwn(this.#parts.orders.stay, command);
  }

  /** seen: the number of the last answer that the chat has read. signal: it does not wait for the answer any more. null: nobody hears the answer. */
  carryOut(command: string, chat: string, seen: number, side: Side, signal: AbortSignal): Promise<Reply | null> {
    const gone = AbortSignal.any([signal, this.#over.signal]);
    return this.#turns.take(chat, async (hurry) => {
      if (gone.aborted) return null;
      const reply = await this.#answer(command, chat, seen, side, gone, hurry);
      if (!reply) return null;
      Object.assign(reply, await this.#parts.speak?.(chat, reply));
      await side.after(chat, reply);
      return reply;
    });
  }

  async #answer(command: string, id: string, seen: number, side: Side, gone: AbortSignal, hurry: AbortSignal): Promise<Reply | null> {
    if (!this.knows(command)) throw new Error(`unknown command ${command}`);
    const { stay, goOn } = this.#parts.orders,
      stays = this.#stays(command);
    const last = this.#last(id);
    if (this.#chat(id).removed) return { no: last.no, told: [], job: { kind: 'removed' } };

    const no = Math.max(last.no, seen) + 1;
    if (last.no > seen && !(command === 'next' && last.holdsJob && !last.said && !last.told.length)) {
      const extra: Ask['extra'] = { again: true, ...(command !== last.command && command !== 'next' ? { notCarriedOut: command } : {}) };
      if (last.holdsJob) return this.#nextJob({ chat: id, command, no, kept: last, extra }, gone, hurry);
      return { no: last.no, ...extra, said: last.said, told: last.told };
    }

    const kept: Ask['kept'] = { command, told: [] };
    if (command !== 'next') {
      const step = await (stays ? stay : goOn)[command]!(id, await side.before(command, id));
      if (gone.aborted) return null;
      kept.said = this.#parts.engine.db.tx(() => {
        const said = { command, ...step() };
        this.#keep(id, { no, command, said, told: [], holdsJob: !stays });
        return said;
      });
      if (stays) return { no, said: kept.said, told: [] };
    }
    return this.#nextJob({ chat: id, command, no, kept, extra: {} }, gone, hurry);
  }

  // ---- the next job ----

  /** Asked for the next job, a chat waits until there is one. After another command it waits only for its own check. */
  async #nextJob(ask: Ask, gone: AbortSignal, hurry: AbortSignal): Promise<Reply | null> {
    const enough = AbortSignal.any([gone, hurry]);
    let end: number | null = null; // it is not waiting yet
    for (;;) {
      await this.#turn();
      if (enough.aborted && end !== null) this.#cut.add(ask.chat);
      if (gone.aborted) return null;
      const reply = this.#look(ask, hurry.aborted || (end !== null && performance.now() >= end));
      if (reply) return reply;
      end ??= performance.now() + this.#parts.waits(this.#chat(ask.chat).app, this.#cut.delete(ask.chat)) * 1000;
      await this.#change(end - performance.now(), enough);
    }
  }

  /** The job and the answer that holds it are written down together. null: there is reason to wait. */
  #look({ chat, command, no, kept, extra }: Ask, last: boolean): Reply | null {
    const { engine, now } = this.#parts;
    return engine.db.tx(() => {
      const { told: news, ...job } = engine.next(chat, now()),
        waits = job.kind === 'checking' || job.kind === 'wait';
      if (!news.length && !last && (job.kind === 'checking' || (job.kind === 'wait' && command === 'next'))) return null;
      const told = [...kept.told, ...news];
      // An answer that says only "wait" may get lost.
      if (waits && !kept.said && !told.length) return { no: this.#last(chat).no, told, job };
      this.#keep(chat, { ...kept, no, told, holdsJob: true });
      return { no, ...extra, ...(kept.said ? { said: kept.said } : {}), told, job };
    });
  }

  // ---- waiting ----

  /** Something has changed, or time has passed, so everybody who waits looks again. */
  wake(): void {
    for (const go of [...this.#waiting]) go();
  }
  /** Nobody is kept waiting any more. */
  end(): void {
    this.#over.abort();
  }
  /** At most so many milliseconds. */
  #change(ms: number, enough: AbortSignal): Promise<void> {
    return new Promise((done) => {
      const go = (): void => {
        clearTimeout(timer);
        this.#waiting.delete(go);
        enough.removeEventListener('abort', go);
        done();
      };
      const timer = setTimeout(go, Math.max(0, ms));
      this.#waiting.add(go);
      enough.addEventListener('abort', go);
    });
  }
  /** One look after the other, and between two of them everything else has its turn. */
  #turn(): Promise<unknown> {
    return (this.#queue = this.#queue.then(() => breath()));
  }

  // ---- the last answer ----

  #chat(id: string): ChatRow {
    const chat = this.#parts.engine.db.one<ChatRow>('select * from chats where id = ?', id);
    if (!chat) throw new Error(`unknown chat ${id}`);
    return chat;
  }
  #last(chat: string): Kept {
    const row = this.#parts.engine.db.one<{ no: number; command: string; ended: string; holds_job: number }>('select * from answers where chat = ?', chat);
    if (!row) return { no: 0, command: '', told: [], holdsJob: true };
    return { no: row.no, command: row.command, holdsJob: !!row.holds_job, ...(JSON.parse(row.ended) as Pick<Kept, 'said' | 'told'>) };
  }
  #keep(chat: string, { no, command, said, told, holdsJob }: Kept): void {
    this.#parts.engine.db.run('insert or replace into answers values(?, ?, ?, ?, ?)', chat, no, command, JSON.stringify({ said, told }), holdsJob ? 1 : 0);
  }
}
