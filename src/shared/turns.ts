// Commands of one chat are carried out one after the other. Different chats do not wait for each other.

interface Turn {
  over: Promise<unknown>;
  hurry: AbortController;
}

export class Turns {
  readonly #last = new Map<string, Turn>();

  /** hurry: another command of the same chat is there, so waiting makes no sense any more. */
  take<T>(who: string, work: (hurry: AbortSignal) => Promise<T>): Promise<T> {
    const before = this.#last.get(who),
      hurry = new AbortController();
    before?.hurry.abort();
    const result = (async () => {
      await before?.over;
      return work(hurry.signal);
    })();
    const turn: Turn = { hurry, over: result.catch(() => {}).then(() => this.#last.get(who) === turn && this.#last.delete(who)) };
    this.#last.set(who, turn);
    return result;
  }
}
