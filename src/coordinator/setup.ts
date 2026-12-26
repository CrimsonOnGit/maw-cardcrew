// The commands of the project: they are proposed, the owner confirms them, and then the project is tested with them once. Until that is over nothing is planned.
import { UNFINISHED } from './rules/cards.ts';
import type { Commands } from '../shared/plan-types.ts';
import { guessCommands } from './guess.ts';
import type { Parts } from './tester.ts';
import { noteProject, tryProject, type Found } from './try-project.ts';

export interface SetUp {
  /** ask: the owner has to confirm them. missing: the check needs files that git ignores, and the owner says whether the chats get them. */
  state: 'ask' | 'testing' | 'missing' | 'ready';
  commands: Commands;
  /** What the owner has added: protected files, and files whose length does not count. */
  protected: string[];
  exempt: string[];
  /** What the last test has shown, if there was one since the start. */
  found: Pick<Found, 'state' | 'inTurn' | 'output' | 'missing' | 'unsaved'> | null;
  /** Why the test could not even be made. */
  trouble: string;
}
export interface Names {
  protected?: string[];
  exempt?: string[];
}
type Answer = { ok: true } | { ok: false; code: 'BUSY' | 'STALE' | 'NOT_OPEN' };

export class Setup {
  readonly #parts: Parts;
  readonly #changed: () => void;
  readonly #log: (error: unknown) => void;
  #state: SetUp['state'] = 'ready';
  #proposed: Commands | null = null;
  #found: Found | null = null;
  #trouble = '';
  #over: Promise<void> = Promise.resolve();
  #ended = false;

  constructor(parts: Parts, changed: () => void, log: (error: unknown) => void) {
    this.#parts = parts;
    this.#changed = changed;
    this.#log = log;
    this.#hold(false); // a question from before the last stop
  }

  get #stored(): Commands {
    const { db } = this.#parts.engine;
    return { setup: db.text('setup'), check: db.text('check'), start: db.text('start') };
  }
  get shown(): SetUp {
    const { db } = this.#parts.engine,
      found = this.#found;
    return {
      state: this.#state,
      commands: this.#proposed ?? this.#stored,
      protected: db.names('protected'),
      exempt: db.names('exempt'),
      found: found && { state: found.state, inTurn: found.inTurn, output: found.output, missing: found.missing, unsaved: found.unsaved },
      trouble: this.#trouble,
    };
  }
  /** Was the project tested with its commands, at any time? */
  get known(): boolean {
    return !!this.#parts.engine.db.number('tried');
  }

  /** What the project most likely needs. given: what the owner has typed at the start. */
  async proposal(given: Partial<Commands>): Promise<Commands> {
    const stored = this.#stored;
    return { ...(this.known || Object.values(stored).some(Boolean) ? stored : await guessCommands(this.#parts.root)), ...given };
  }
  async begin(given: Partial<Commands> = {}): Promise<void> {
    this.#proposed = await this.proposal(given);
    this.#hold(true);
    this.#to('ask');
  }

  /** The yes. The test goes on by itself; over() comes at its end. */
  use(commands: Commands, names: Names = {}): Answer {
    const { engine, runner, now } = this.#parts;
    if (this.#state === 'testing') return { ok: false, code: 'BUSY' };
    this.#proposed = null;
    engine.useCommands(commands, now());
    engine.nameFiles(names, now());
    if (engine.db.has(`select 1 from cards where own = 0 and ${UNFINISHED}`)) {
      // The first test would disturb the crew, and it would be disturbed. So the merge line tests the project, and every new folder gets the setup.
      engine.noteProject(!!commands.setup, runner.atOnce === 1, now(), true);
      engine.testMain(now());
      this.#found = null;
      this.#hold(false);
      this.#to('ready');
    } else this.#test();
    return { ok: true };
  }
  /** files: those of the missing ones that every folder gets. */
  copy(files: string[]): Answer {
    const { engine, now } = this.#parts,
      found = this.#found;
    if (this.#state !== 'missing' || !found) return { ok: false, code: 'NOT_OPEN' };
    if (files.some((file) => !found.missing.includes(file))) return { ok: false, code: 'STALE' };
    if (files.length) {
      engine.copyInto([...new Set([...engine.db.names('copies'), ...files])], now());
      this.#test();
    } else this.#done(found);
    return { ok: true };
  }

  over(): Promise<void> {
    return this.#over;
  }
  /** The runner ends what is under way. */
  end(): Promise<void> {
    this.#ended = true;
    return this.#over;
  }

  #hold(on: boolean): void {
    this.#parts.engine.holdPlans(on, this.#parts.now());
  }
  #to(state: SetUp['state']): void {
    this.#state = state;
    this.#changed();
  }
  #test(): void {
    this.#hold(true);
    this.#found = null;
    this.#trouble = '';
    this.#to('testing');
    this.#over = tryProject(this.#parts).then(
      (found) => {
        if (this.#ended) return;
        this.#found = found;
        if (found.missing.length) this.#to('missing');
        else this.#done(found);
      },
      (error: unknown) => {
        if (this.#ended) return;
        this.#log(error);
        this.#trouble = String((error as Error).message);
        this.#to('ask');
      },
    );
  }
  #done(found: Found): void {
    noteProject(this.#parts, found);
    this.#hold(false);
    this.#to('ready');
  }
}
