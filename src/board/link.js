// The line to MAW Cardcrew: signing in, the pictures as they come, and what the buttons send.

/**
 * @import { Picture } from '../coordinator/picture.ts'
 * @typedef {Picture & { seq: number, at: string }} Shown
 * @typedef {'live' | 'offline' | 'old' | 'nobody'} State old: this page belongs to an earlier start. nobody: it was never signed in.
 */

const KEY = 'key',
  /** A picture comes every five seconds, also if nothing has changed. After so long without one, nobody is there. */
  SILENCE = 8000,
  /** The first picture comes at once, unless something in the browser holds the line back. */
  FIRST = 2000,
  AGAIN = 1500;

/** The address signs the page in, once. The key stays in this tab only. */
async function keyOf() {
  const ticket = location.hash.slice(1);
  if (ticket) {
    history.replaceState(null, '', location.pathname);
    const answer = await fetch('/sign-in', { method: 'POST', body: JSON.stringify({ ticket }) }).catch(() => null);
    if (answer?.ok) sessionStorage.setItem(KEY, (await answer.json()).key);
  }
  return sessionStorage.getItem(KEY) ?? '';
}

export class Link {
  #key = '';
  /** A picture has come over the line. */
  #heard = false;
  /** Asks at once instead of after a while. */
  #hurry = () => {};
  /** @param {(picture: Shown) => void} drawn @param {(state: State) => void} state */
  constructor(drawn, state) {
    this.drawn = drawn;
    this.state = state;
  }

  async start() {
    this.#key = await keyOf();
    if (!this.#key) return this.state('nobody');
    for (;;) {
      let end = await this.#follow();
      // Some extensions collect an answer until it is complete, and the line never is. Then the page asks again and again.
      if (end !== 'old' && !this.#heard) end = await this.#ask();
      if (end === 'old') return this.state('old');
      this.state('offline');
      await new Promise((go) => setTimeout(go, AGAIN));
    }
  }

  /** Until nobody answers. */
  async #ask() {
    for (;;) {
      const answer = await fetch('/o/picture', { headers: this.#who(), signal: AbortSignal.timeout(SILENCE) }).catch(() => null);
      if (answer?.status === 401) return 'old';
      const picture = answer?.ok ? await answer.json().catch(() => null) : null;
      if (!picture) return 'over';
      try {
        this.state('live');
        this.drawn(picture);
      } catch (error) {
        console.error(error);
        return 'over';
      }
      await new Promise((go) => {
        this.#hurry = () => go(null);
        setTimeout(go, FIRST);
      });
    }
  }
  /** Until the line ends. */
  async #follow() {
    const stop = new AbortController();
    let timer = setTimeout(() => stop.abort(), this.#heard ? SILENCE : FIRST);
    try {
      const answer = await fetch('/o/live', { headers: this.#who(), signal: stop.signal });
      if (answer.status === 401) return 'old';
      if (!answer.ok || !answer.body) return 'over';
      const reader = answer.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = ''; ;) {
        const { value, done } = await reader.read();
        if (done) return 'over';
        const lines = (rest + value).split('\n');
        rest = lines.pop() ?? '';
        const last = lines.at(-1);
        if (last === undefined) continue;
        this.#heard = true;
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(), SILENCE);
        this.state('live');
        this.drawn(JSON.parse(last));
      }
    } catch {
      return 'over';
    } finally {
      clearTimeout(timer);
    }
  }

  /** What a button does. The answer says whether it was done, and if not, why. @param {string} name @param {object} [body] @returns {Promise<{ ok: boolean, text?: string } & Record<string, any>>} */
  async press(name, body = {}) {
    try {
      const answer = await fetch(`/o/${name}`, { method: 'POST', headers: this.#who(), body: JSON.stringify(body) }),
        said = await answer.json();
      this.#hurry();
      return answer.ok ? { ok: true, ...said } : { ok: false, text: 'That did not work. Please try again.' };
    } catch {
      return { ok: false, text: 'MAW Cardcrew does not answer. Is it still running?' };
    }
  }
  #who() {
    return { authorization: `Bearer ${this.#key}` };
  }
}
