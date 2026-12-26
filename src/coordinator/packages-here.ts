// The packages in the folder of the owner. If a card has brought new ones, they have to be installed there too, or the project does not run there.
import { TIMES } from './times.ts';
import type { Line } from './line.ts';
import { markOf } from './packages.ts';
import { no, type Result } from './rows.ts';
import type { Parts } from './tester.ts';

export interface ShownPackages {
  state: 'fine' | 'missing' | 'installing' | 'failed';
  /** What the installation has printed, if it has failed. */
  output: string;
}
const JOB = 'packages';

export class Packages {
  readonly #parts: Parts & { line: Line; changed: () => void };
  #state: ShownPackages['state'] = 'fine';
  #output = '';
  /** The version for which this is known. */
  #seen = '';
  #over: Promise<void> = Promise.resolve();

  constructor(parts: Parts & { line: Line; changed: () => void }) {
    this.#parts = parts;
  }
  get shown(): ShownPackages {
    return { state: this.#state, output: this.#output };
  }

  /** Looks again if `main` has moved. */
  async look(): Promise<ShownPackages['state']> {
    const { engine, vault, changed } = this.#parts,
      main = engine.db.text('main'),
      installed = engine.db.text('installed');
    if (!main || !installed || main === this.#seen || this.#state === 'installing') return this.#state;
    const isMissing = !!engine.db.text('setup') && (await markOf(vault, main)) !== installed;
    if (this.#parts.engine.db.text('main') === main) this.#seen = main;
    if (isMissing === (this.#state !== 'fine')) return this.#state;
    this.#state = isMissing ? 'missing' : 'fine';
    this.#output = '';
    changed();
    return this.#state;
  }

  /** "Install the new packages". The rest comes with the picture. */
  async install(): Promise<Result> {
    const { engine, line } = this.#parts;
    await this.look();
    if (this.#state !== 'missing' && this.#state !== 'failed') return no('NOT_OPEN');
    if ((await line.updateFolder()).state === 'behind') return no('BEHIND');
    this.#to('installing');
    this.#over = this.#install(engine.db.text('main')).catch((error: Error) => this.#to('failed', error.message));
    return { ok: true };
  }
  /** The checks find the packages in this folder, so none of them runs meanwhile. */
  async #install(main: string): Promise<void> {
    const { engine, vault, runner, root, now } = this.#parts,
      mark = await markOf(vault, main);
    runner.run({
      id: JOB,
      cmd: engine.db.text('setup'),
      dir: root,
      limitMs: (engine.db.number('limit_check') || TIMES.check) * 1000,
      front: true,
      alone: true,
    });
    const ended = await runner.over(JOB);
    void runner.stop(JOB);
    if (!ended) return; // MAW Cardcrew ends
    if (ended.state === 'passed') {
      engine.noteInstalled(mark, now());
      engine.testMain(now()); // new folders rely on these from now on, so it has to show that they do
    }
    this.#seen = '';
    this.#to(ended.state === 'passed' ? 'fine' : 'failed', ended.state === 'passed' ? '' : ended.output);
  }
  #to(state: ShownPackages['state'], output = ''): void {
    this.#state = state;
    this.#output = output;
    this.#parts.changed();
  }
  /** The runner ends the installation. */
  end(): Promise<void> {
    return this.#over;
  }
}
