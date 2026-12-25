// The picture for the owner's page: the whole of it after every change, but not more often than an eye needs it.
import type { Writable } from 'node:stream';

interface Follower {
  /** It has not read the last picture yet. */
  busy: boolean;
  /** It has missed one meanwhile. */
  behind: boolean;
}

export class Live {
  readonly #draw: () => object;
  readonly #gap: number;
  readonly #beat: number;
  readonly #followers = new Map<Writable, Follower>();
  #seq = 0;
  #sent = -Infinity;
  #changed = false;
  #timer: NodeJS.Timeout | undefined;

  /** gapMs: at least so long between two pictures. beatMs: without a change one comes after this time, so that the page knows that somebody is there. */
  constructor(draw: () => object, { gapMs = 500, beatMs = 5000 } = {}) {
    this.#draw = draw;
    this.#gap = gapMs;
    this.#beat = beatMs;
  }

  /** As it is now. */
  picture(): string {
    return JSON.stringify({ seq: ++this.#seq, at: new Date().toISOString(), ...this.#draw() });
  }
  /** One picture in each line, the first one at once. */
  follow(page: Writable): void {
    const follower: Follower = { busy: false, behind: false };
    this.#followers.set(page, follower);
    page.on('error', () => {});
    page.on('close', () => {
      this.#followers.delete(page);
      this.#plan();
    });
    page.on('drain', () => {
      follower.busy = false;
      if (follower.behind) this.#write(page, follower, this.picture());
    });
    this.#write(page, follower, this.picture());
    this.#sent = performance.now();
    this.#plan();
  }
  changed(): void {
    this.#changed = true;
    this.#plan();
  }
  end(): void {
    clearTimeout(this.#timer);
    for (const page of this.#followers.keys()) page.end();
    this.#followers.clear();
  }

  #plan(): void {
    clearTimeout(this.#timer);
    if (!this.#followers.size) return;
    const wait = this.#sent + (this.#changed ? this.#gap : this.#beat) - performance.now();
    this.#timer = setTimeout(() => this.#send(), Math.max(0, wait));
  }
  #send(): void {
    this.#changed = false;
    this.#sent = performance.now();
    const picture = this.picture();
    for (const [page, follower] of this.#followers) {
      if (follower.busy) follower.behind = true;
      else this.#write(page, follower, picture);
    }
    this.#plan();
  }
  #write(page: Writable, follower: Follower, picture: string): void {
    follower.behind = false;
    follower.busy = !page.write(`${picture}\n`);
  }
}
