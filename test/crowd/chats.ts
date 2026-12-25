// Many chats without a brain. They talk to a server that is killed again and again, some of their answers get lost, and they write down everything they were told.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Reply } from '../../src/coordinator/desk.ts';
import { chatKey } from '../../src/shared/state.ts';
import { ask, type Way } from '../ask.ts';

export interface Seen {
  /** card#try: the chats that got it as work. */
  dealt: Map<string, Set<string>>;
  /** chat card#try sha: the reviews that a chat has read. */
  shown: Set<string>;
  /** Milliseconds from a command to its answer, without those that waited for a job. */
  times: number[];
  repeated: number;
  retries: number;
}

export async function freePort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  return port;
}

/** The program that is killed. It prints one line with what the chats need when it is ready. */
export class Victim {
  readonly #args: string[];
  #child: ChildProcess | null = null;
  /** Nobody has killed it, and it has ended. */
  fell = false;
  #killing = false;
  about!: { project: string; code: string };
  constructor(program: string, ...args: string[]) {
    this.#args = [path.join(import.meta.dirname, program), ...args];
  }
  async start(): Promise<void> {
    const child = (this.#child = spawn(process.execPath, this.#args, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true }));
    this.#killing = false;
    child.once('exit', () => (this.fell ||= !this.#killing));
    const line = await Promise.race([once(createInterface(child.stdout!), 'line').then(([text]) => text as string), once(child, 'exit').then(() => '')]);
    if (!line) throw new Error('the server did not start');
    this.about = JSON.parse(line);
  }
  async kill(): Promise<void> {
    if (!this.#runs()) throw new Error(`the server has ended by itself: ${this.#child?.exitCode}`);
    await this.end();
  }
  /** Also if it does not run any more. */
  async end(): Promise<void> {
    if (!this.#runs()) return;
    this.#killing = true;
    this.#child!.kill('SIGKILL');
    await once(this.#child!, 'exit');
  }
  #runs(): boolean {
    return !!this.#child && this.#child.exitCode === null && !this.#child.signalCode;
  }
}

interface Crowd {
  victim: Victim;
  port: number;
  state: string;
  chats: number;
  kills: number;
  /** Milliseconds between two kills. */
  pause: [number, number];
  /** Are all cards finished? */
  left: () => Promise<number>;
  seconds: number;
}
const between = ([low, high]: [number, number]): number => low + Math.random() * (high - low);

export async function crowd({ victim, port, state, chats, kills, pause, left, seconds }: Crowd): Promise<Seen> {
  const seen: Seen = { dealt: new Map(), shown: new Set(), times: [], repeated: 0, retries: 0 },
    agent = new http.Agent({ keepAlive: true, maxSockets: 500 }),
    { project, code } = victim.about;
  let over = false;

  /** As the crew command does it: tried again until somebody answers. */
  const sure = async (url: string, way: Way): Promise<any> => {
    for (;;) {
      const answer = await ask(port, url, { ...way, agent }).catch(() => null);
      if (answer?.status === 200) return answer.body;
      if (answer) throw new Error(`${url}: ${answer.status} ${JSON.stringify(answer.body)}`);
      if (over) return null;
      seen.retries++;
      await sleep(between([20, 80]));
    }
  };
  const live = async (): Promise<void> => {
    const { id } = await sure('/v1/join', { body: { project, code } }),
      key = (await chatKey(state, id))!;
    let command = 'next',
      read = 0;
    while (!over) {
      const start = performance.now(),
        reply: Reply | null = await sure(`/v1/${command}`, { key, body: { project, seen: read } });
      if (!reply) return;
      const { job } = reply;
      if (job?.kind !== 'wait' && job?.kind !== 'checking') seen.times.push(performance.now() - start);
      if (reply.again) seen.repeated++;
      if (Math.random() < 0.1) continue; // the answer does not arrive, and the app sends the same command again
      read = reply.no;
      command = 'next';
      if (job?.kind === 'work') {
        const what = `${job.card}#${job.try}`;
        seen.dealt.set(what, (seen.dealt.get(what) ?? new Set()).add(id));
        await sleep(between([0, 30]));
        command = 'submit';
      } else if (job?.kind === 'review') {
        seen.shown.add(`${id} ${job.card}#${job.try} ${job.sha}`);
        // Every ninth card has to be done a second time.
        command = Number(job.card.slice(1)) % 9 === 0 && job.try === 1 ? 'changes' : 'approve';
      } else if (job && ['done', 'park'].includes(job.kind)) await sleep(200);
    }
  };
  const everybody = Promise.all(Array.from({ length: chats }, live));
  const killer = (async () => {
    for (let n = 0; n < kills && !over; n++) {
      await sleep(between(pause));
      if (over) return;
      await victim.kill();
      await victim.start();
    }
  })();
  const watcher = (async () => {
    for (let n = 0; n < seconds * 5; n++) {
      if (victim.fell) throw new Error('the server has ended by itself');
      if (!(await left())) return;
      await sleep(200);
    }
    throw new Error(`${await left()} cards are still open after ${seconds} seconds`);
  })();
  try {
    await Promise.race([watcher, everybody, killer.then(() => watcher)]);
    await killer; // so that the server is there
  } finally {
    over = true;
    await Promise.allSettled([everybody, killer]);
    agent.destroy();
  }
  return seen;
}
