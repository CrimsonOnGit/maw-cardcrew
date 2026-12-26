import { setTimeout as sleep } from 'node:timers/promises';

/** Work that is done whenever somebody asks for it, one time after the other. Asked in the middle of it, it is done once more afterwards. */
export class Again {
  readonly #work: () => Promise<unknown>;
  readonly #gap: number;
  #running: Promise<void> | null = null;
  #asked = false;
  #over = false;
  #pause = new AbortController();

  /** gapMs: at least so long from the end of one time to the next. work must not fail. */
  constructor(work: () => Promise<unknown>, gapMs = 0) {
    this.#work = work;
    this.#gap = gapMs;
  }
  /** Comes when it is done. */
  ask(): Promise<void> {
    this.#asked = true;
    return (this.#running ??= this.#run().finally(() => (this.#running = null)));
  }
  /** Comes when nothing is done any more. */
  async end(): Promise<void> {
    this.#over = true;
    this.#pause.abort();
    await this.#running;
  }

  async #run(): Promise<void> {
    await Promise.resolve(); // whoever asks goes on first
    while (this.#asked && !this.#over) {
      this.#asked = false;
      await this.#work();
      if (this.#gap) await sleep(this.#gap, undefined, { signal: this.#pause.signal }).catch(() => {});
    }
  }
}
