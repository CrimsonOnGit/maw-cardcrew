// What chats try out themselves: one command in the folder of their job. It runs like a check does, whatever programs the app of the chat brings along.
import { pythonPath } from '../shared/apart.ts';
import type { Db } from './db.ts';
import type { Side } from './desk.ts';
import type { ChatRow, CardRow } from './rows.ts';
import { anyPort } from './port.ts';
import type { Runner, State } from './runner.ts';
import { others } from './texts/common.ts';
import { notBeforeTheClick, ran, tooBusy, withoutJob } from './texts/errands.ts';
import { heldBy } from './told/scene.ts';

export interface ErrandParts {
  db: Db;
  runner: Runner;
  side: Side;
  root: string;
  /** Does this commit bring packages that the owner has not allowed? */
  bringsPackages: (sha: string) => Promise<boolean>;
  /** For so many seconds an app lets a command go on. */
  waits: (app: string) => number;
}

export class Errands {
  readonly #parts: ErrandParts;
  #count = 0;
  constructor(parts: ErrandParts) {
    this.#parts = parts;
  }

  /** The answer is what the chat reads. null: nobody hears it any more. */
  async run(chat: string, command: string, gone: AbortSignal): Promise<string | null> {
    const { db, runner, side, root, waits } = this.#parts,
      held = heldBy(db, chat),
      dir = held && (await side.folderOf?.(held));
    if (!held || !dir) return withoutJob(chat);
    if (held.kind === 'work' && !(await this.#allowed(chat, held.what))) return notBeforeTheClick;
    const port = await anyPort();
    if (gone.aborted) return null;
    const id = `errand ${++this.#count} of ${chat}`,
      seconds = waits(db.one<ChatRow>('select * from chats where id = ?', chat)!.app);
    // The time in which it waits for its turn counts too, because the app of the chat counts it.
    let last: State | undefined;
    const end = (): void => {
      last = runner.state(id);
      void runner.stop(id);
    };
    const timer = setTimeout(end, seconds * 1000);
    gone.addEventListener('abort', end);
    try {
      runner.run({ id, cmd: command, dir, limitMs: seconds * 1000, places: pythonPath(dir), set: { PORT: String(port) } });
      const state = (await runner.over(id)) ?? last;
      await runner.stop(id);
      if (gone.aborted || !state) return null;
      if (state.state === 'waiting') return tooBusy(seconds);
      const stopped = state.state === 'running' || state.state === 'timeout';
      const words = others(db.list('select id from chats'), root);
      return ran(
        {
          folder: held.kind === 'plan' ? 'the project' : folderIn(root, dir),
          code: state.code ?? null,
          output: state.output,
          ...(stopped ? { stopped: seconds } : {}),
        },
        words,
      );
    } finally {
      clearTimeout(timer);
      gone.removeEventListener('abort', end);
    }
  }

  async #allowed(chat: string, card: string): Promise<boolean> {
    const { db, side, bringsPackages } = this.#parts;
    if (db.one<CardRow>('select * from cards where id = ?', card)?.guarded) return false;
    const { sha } = await side.before('check', chat);
    return !sha || !(await bringsPackages(sha));
  }
}

const folderIn = (root: string, dir: string): string => dir.slice(root.length + 1).replaceAll('\\', '/');
