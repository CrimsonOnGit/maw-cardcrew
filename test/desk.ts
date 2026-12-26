// A desk with chats in front of it, without git and without a network. For the tests.
import { setTimeout as sleep } from 'node:timers/promises';
import { Desk, type Given, type Reply, type Side } from '../src/coordinator/desk.ts';
import { NEXT, TRIED } from '../src/shared/texts.ts';
import { orders } from '../src/coordinator/orders.ts';
import type { Joined } from '../src/shared/plan-types.ts';
import { nothing } from './plans.ts';
import { World } from './world.ts';

/** A note file that is good for everything: evidence for each line, a problem, and a reason. */
export const NOTE = `${Array.from({ length: 9 }, (_, n) => `Line ${n + 1}: I ran it and saw what it says.`).join('\n')}\n${TRIED}I opened it and it shows 5 m\n${NEXT}\nProblems I found: it prints a stack trace`;

/** What the PC of a chat remembers: the job in front of it, and the number of the last answer that it has read. */
export class Chat {
  seen = 0;
  job: Given['job'];
  text = NOTE;
  /** What else its PC knows. */
  more: Given = {};
  sha: string | null = null;
  path = '';
  readonly id: string;
  readonly #desk: DeskWorld;
  constructor(desk: DeskWorld, id: string) {
    this.#desk = desk;
    this.id = id;
  }
  /** lost: the answer does not arrive. */
  async say(command: string, { lost = false, signal = new AbortController().signal, side = {} as Partial<Side> } = {}): Promise<Reply | null> {
    const own: Side = {
      before: async () => ({ job: this.job, text: this.text, sha: this.sha, path: this.path, ...this.more }),
      after: async (_chat, reply) => {
        const job = reply.job;
        if (job?.kind === 'work') this.job = { kind: 'work', what: job.card, try: job.try };
        else if (job?.kind === 'review') this.job = { kind: 'review', what: job.card, try: job.try, sha: job.sha };
        else if (job?.kind === 'test') this.job = { kind: 'test', what: job.feature, try: job.try };
        else if (job?.kind === 'plan') this.job = { kind: 'plan', what: job.about, try: 0 };
      },
    };
    const reply = await this.#desk.desk.carryOut(command, this.id, this.seen, { ...own, ...side }, signal);
    if (reply && !lost) this.seen = reply.no;
    return reply;
  }
  async submit(sha: string, more = {}): Promise<Reply | null> {
    this.sha = sha;
    return this.say('submit', more);
  }
}

export class DeskWorld {
  readonly w: World;
  desk!: Desk;
  now = 1000;
  /** How long `next` waits, in seconds, and what it was asked. */
  waits = 0.05;
  readonly asked: string[] = [];
  /** Commits that got a name in the vault. */
  readonly kept: string[] = [];
  /** What chats wrote for the next ones. */
  readonly noted: string[] = [];
  /** A check ends by itself at once, or the test ends it. */
  checks: 'pass' | 'fail' | 'run' = 'pass';
  /** What a plan file says. */
  plan: Joined = nothing;

  constructor(...chats: string[]) {
    this.w = new World([]);
    for (const id of chats) this.w.chat(id, 'crew', this.now);
    this.open();
  }
  /** Also as after a crash: nothing is left but the database. */
  open(): void {
    const { e } = this.w,
      now = (): number => this.now;
    const all = orders({
      engine: e,
      now,
      keep: async (_card, _round, sha) => void this.kept.push(sha),
      untouched: async () => true,
      file: async (_card, _round, asked) => asked,
      look: (chat, card, round, sha) => {
        const started = e.startLook(chat, card, round, sha, this.now);
        if (started.ok) setTimeout(() => e.endLook(chat, card, round, sha, this.checks === 'pass' ? null : 'it broke', 0, this.now), 10);
        return started;
      },
      plan: async (_chat, text) => (text === 'bad' ? { problems: ['It is bad.'] } : { joined: this.plan }),
      started: async () => 'start',
      start: (chat, card, round, sha, untouched, text) => {
        this.noted.push(text);
        const started = e.startCheck(chat, card, round, sha, untouched, this.now);
        if (started.ok && started.note !== 'repeat' && this.checks !== 'run') setTimeout(() => this.end(chat, card, round, sha, this.checks === 'pass'), 10);
        return started;
      },
    });
    const waits = (app: string, cut: boolean): number => (this.asked.push(`${app}${cut ? ' cut' : ''}`), this.waits);
    this.desk = new Desk({ engine: e, orders: all, now, waits });
    e.changed = () => this.desk.wake();
  }
  end(chat: string, card: string, round: number, sha: string, passed: boolean): void {
    if (passed) this.w.e.checkPassed(chat, card, round, sha, '', this.now);
    else this.w.e.checkFailed(chat, card, round, sha, 'it broke', this.now);
  }
  chat(id: string): Chat {
    return new Chat(this, id);
  }
  /** What the database says that the chat has. */
  has(id: string): string {
    const job = this.w.e.db.one<{ kind: string; card: string }>('select kind, card from jobs where chat = ?', id);
    return job ? `${job.kind} ${job.card}` : '';
  }
}
export const soon = (ms = 20): Promise<void> => sleep(ms);
/** in C1: 1, then review C2 */
export function brief(reply: Reply | null): string {
  if (!reply) return 'nothing';
  const { again, notCarriedOut, said, told, job } = reply;
  return [
    again && 'again',
    notCarriedOut && `not ${notCarriedOut}`,
    said && [said.command, said.about, said.result.ok ? '' : said.result.code].filter(Boolean).join(' '),
    ...told.map(({ what, card }) => `${what} ${card}`),
    job && [job.kind, 'card' in job ? job.card : 'why' in job ? job.why : 'feature' in job ? job.feature : 'about' in job ? job.about : ''].join(' ').trim(),
  ]
    .filter(Boolean)
    .join(', ');
}
