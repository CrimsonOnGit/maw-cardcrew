// Windows only: keeps one small program of Git Bash running for as long as MAW Cardcrew runs.
// All programs of Git Bash share a piece of memory, which the first one sets up and which goes away with the last one. If one is ended
// while it sets this up, or takes too long, every further one fails with "add_item (...) failed, errno 1" until none is left
// (git-for-windows/git, issue 6368). MAW Cardcrew starts and ends such programs all the time, and so do the chats.
// While one is always there, the memory is set up once and nobody can get in its way.
import { spawn, type ChildProcess } from 'node:child_process';
import type { Socket } from 'node:net';
import path from 'node:path';
import { shell } from './shell.ts';

/** Longer than the 15 seconds after which such a program gives up. */
const PATIENCE = 25_000;
/** One that ends again so soon is not replaced at once, or this would go on without a pause. */
const SOON = 1000;

/** The program has to repeat what it hears, and to end when nobody can say anything to it any more. So nothing is left behind, not even after a crash. */
type Program = () => Promise<[file: string, args: string[]]>;

export class Steady {
  readonly #program: Program;
  readonly #patienceMs: number;
  #child: ChildProcess | undefined;
  #ready: Promise<boolean> | undefined;
  #over = false;

  constructor(program: Program, patienceMs = PATIENCE) {
    this.#program = program;
    this.#patienceMs = patienceMs;
  }
  static ofGit(): Steady {
    return new Steady(async () => [path.join(path.dirname((await shell()).file), 'cat.exe'), []]);
  }

  /** Its number, for the tests. */
  get id(): number | undefined {
    return this.#child?.pid;
  }
  /** Starts it, unless it is there. false: it does not start, and the next question tries again. */
  ready(): Promise<boolean> {
    return (this.#ready ??= this.#start().then((works) => {
      if (!works) this.#ready = undefined;
      return works;
    }));
  }
  async end(): Promise<void> {
    this.#over = true;
    const child = this.#child;
    if (!child) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.ref();
    child.stdin!.end();
    await gone;
  }

  async #start(): Promise<boolean> {
    const program = await this.#program().catch(() => null);
    if (!program || this.#over) return false;
    const [file, args] = program,
      began = performance.now(),
      child = spawn(file, args, {
        cwd: process.env.SystemRoot ?? process.cwd(), // not the project, or nobody could rename its folder
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true, // and so Ctrl+C in the window of MAW Cardcrew does not reach it
      });
    this.#child = child;
    child.stdin.on('error', () => {}); // it has ended
    let works = false,
      patience: NodeJS.Timeout | undefined;
    works = await new Promise<boolean>((done) => {
      const gone = (): void => {
        if (this.#child === child) this.#child = undefined;
        done(false);
        if (!works || this.#over) return;
        this.#ready = undefined; // somebody has ended it, so another one takes its place
        setTimeout(() => this.#over || void this.ready(), performance.now() - began < SOON ? SOON : 0).unref();
      };
      child.once('error', gone).once('exit', gone);
      child.stdout.once('data', () => done(true));
      patience = setTimeout(() => child.kill(), this.#patienceMs);
      child.stdin.write('\n');
    });
    clearTimeout(patience);
    for (const part of [child, child.stdin as Socket, child.stdout as Socket]) part.unref();
    return works;
  }
}

const one = process.platform === 'win32' ? Steady.ofGit() : undefined;
/** Has to be there before any other program of Git Bash. false: such programs do not start on this PC right now. */
export const steady = (): Promise<boolean> => one?.ready() ?? Promise.resolve(true);
/** For the tests. */
export const steadyId = (): number | undefined => one?.id;
