// Runs the project's checks: a few at once, the merge line first, each with a time limit, and nothing is left running.
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { environment, startCommand, type Command } from '../shared/command.ts';

export interface Job {
  id: string;
  cmd: string;
  dir: string;
  limitMs: number;
  /** The merge line does not queue behind the others. */
  front?: boolean;
  /** Nothing else runs beside it. */
  alone?: boolean;
  /** Variables that name places to look in. This one comes first. */
  places?: Record<string, string>;
  /** Other variables. */
  set?: Record<string, string>;
}
export interface State {
  state: 'waiting' | 'running' | 'passed' | 'failed' | 'timeout';
  /** How long it has waited, is running or took. */
  seconds: number;
  /** The end of what it has printed. */
  output: string;
  /** Once it is over. null: it did not end by itself. */
  code?: number | null;
}
export interface Options {
  /** Half of the processor cores, unless the checks of this project disturb each other. */
  atOnce?: number;
  /** Names of variables that the owner has allowed in checks. */
  variables?: string[];
  /** Milliseconds. For the tests. */
  now?: () => number;
}

interface Check {
  job: Job;
  state: State['state'];
  /** When it was last looked at. */
  at: number;
  ms: number;
  code?: number | null;
  command?: Command;
  timer?: NodeJS.Timeout;
  over: Promise<State | null>;
  finish: (state: State | null) => void;
}

const LOOK = 1000,
  /** A longer gap between two looks means that the PC has slept. */
  GAP = 5000;

export class Runner {
  readonly #checks = new Map<string, Check>();
  readonly #queue: Check[] = [];
  readonly #running = new Set<Check>();
  readonly #variables: string[];
  readonly #now: () => number;
  #atOnce = 1;
  #over = false;

  constructor({ atOnce = Math.floor(availableParallelism() / 2), variables = [], now = () => performance.now() }: Options = {}) {
    this.atOnce = atOnce;
    this.#variables = variables;
    this.#now = now;
  }
  get atOnce(): number {
    return this.#atOnce;
  }
  set atOnce(count: number) {
    this.#atOnce = Math.max(1, count);
    this.#next();
  }

  /** A check with the same id is stopped and forgotten first. */
  run(job: Job): void {
    void this.stop(job.id);
    if (this.#over) return;
    let finish: Check['finish'] = () => {};
    const over = new Promise<State | null>((done) => (finish = done)),
      check: Check = { job, state: 'waiting', at: this.#now(), ms: 0, over, finish };
    this.#checks.set(job.id, check);
    const behind = this.#queue.findIndex((other) => !other.job.front);
    if (job.front && behind >= 0) this.#queue.splice(behind, 0, check);
    else this.#queue.push(check);
    this.#next();
  }

  /** undefined: there is no such check, or it was stopped. */
  state(id: string): State | undefined {
    const check = this.#checks.get(id);
    return check && this.#stateOf(check);
  }
  /** Comes when the check is over. null: it was stopped. */
  over(id: string): Promise<State | null> {
    return this.#checks.get(id)?.over ?? Promise.resolve(null);
  }

  /** Ends a check that nobody waits for any more, or forgets one that is over. Its folder is free when the answer comes. */
  async stop(id: string): Promise<void> {
    const check = this.#checks.get(id);
    if (!check) return;
    this.#checks.delete(id);
    const place = this.#queue.indexOf(check);
    if (place >= 0) this.#queue.splice(place, 1);
    check.finish(null);
    await check.command?.end();
  }
  /** Ends everything, and nothing new begins. */
  async end(): Promise<void> {
    this.#over = true;
    await Promise.all([...this.#checks.keys()].map((id) => this.stop(id)));
  }

  /** Do two checks at the same time disturb each other, for example because both need the same port? Then only one runs at a time from now on. For the start, when the check has passed alone and nothing else is running. */
  async sideBySide(cmd: string, dirs: [string, string], limitMs: number, places: (dir: string) => Job['places'] = () => ({})): Promise<boolean> {
    if (this.atOnce < 2) return true;
    const ids = dirs.map((_, n) => `side by side ${n}`);
    for (const [n, id] of ids.entries()) this.run({ id, cmd, dir: dirs[n]!, limitMs, places: places(dirs[n]!) });
    const results = await Promise.all(ids.map((id) => this.over(id)));
    for (const id of ids) void this.stop(id);
    const fine = results.every((result) => result?.state === 'passed');
    if (!fine) this.atOnce = 1;
    return fine;
  }

  #stateOf(check: Check): State {
    const open = check.state === 'waiting' || check.state === 'running' ? this.#now() - check.at : 0;
    return {
      state: check.state,
      seconds: Math.round((check.ms + open) / 1000),
      output: check.command?.output() ?? '',
      ...(check.code === undefined ? {} : { code: check.code }),
    };
  }

  #next(): void {
    while (this.#running.size < this.#atOnce) {
      const [check] = this.#queue;
      if (!check || (check.job.alone && this.#running.size) || [...this.#running].some(({ job }) => job.alone)) return;
      this.#queue.shift();
      this.#running.add(check);
      void this.#work(check).finally(() => {
        this.#running.delete(check);
        this.#next();
      });
    }
  }

  async #work(check: Check): Promise<void> {
    const { job } = check;
    check.state = 'running';
    check.at = this.#now();
    const env = environment(this.#variables).then((all) => {
      const places = Object.entries(job.places ?? {}).map(([name, place]) => [name, [place, all[name]].filter(Boolean).join(path.delimiter)]);
      return { ...all, ...job.set, CI: '1', ...Object.fromEntries(places) } as Record<string, string>;
    });
    check.command = startCommand(job.cmd, job.dir, env);
    let late = false;
    const look = (): void => {
      this.#count(check);
      late = check.ms >= job.limitMs;
      if (late) void check.command!.end();
      else check.timer = setTimeout(look, Math.min(LOOK, job.limitMs - check.ms));
    };
    look();
    const { code } = await check.command.ended;
    clearTimeout(check.timer);
    this.#count(check);
    check.code = code;
    check.state = late ? 'timeout' : code === 0 ? 'passed' : 'failed';
    check.finish(this.#stateOf(check));
  }
  #count(check: Check): void {
    const now = this.#now();
    check.ms += Math.min(now - check.at, GAP);
    check.at = now;
  }
}
