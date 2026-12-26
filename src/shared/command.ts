// Runs one command of the project: always in sh, only with the variables it needs, and never leaving anything behind.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { git } from './git.ts';
import { hold } from './keeper.ts';

const windows = process.platform === 'win32';

/** What programs need to find their way around. Nothing else that MAW Cardcrew knows gets into a command. */
const VARIABLES = 'PATH PATHEXT SystemRoot SystemDrive ComSpec ProgramFiles ProgramData TEMP TMP HOME USERPROFILE LOCALAPPDATA APPDATA LANG TZ'.split(' ');

/** more: names of further variables that the owner has allowed. */
export async function environment(more: string[] = []): Promise<Variables> {
  const seen = Object.fromEntries([...VARIABLES, ...more].flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])));
  const { folders } = await shell();
  return { ...seen, PATH: [...folders, process.env.PATH ?? ''].join(path.delimiter) };
}

interface Shell {
  file: string;
  /** Where ls, grep and the like are. */
  folders: string[];
}
let found: Promise<Shell> | undefined;
/** On Windows the sh that comes with Git, so that one command works on every PC. Not bin/sh.exe: that one is only a door to the real one. */
export function shell(): Promise<Shell> {
  if (!windows) return Promise.resolve({ file: 'sh', folders: [] });
  return (found ??= git(['--exec-path']).then(({ out }) => {
    const own = path.resolve(out.toString().trim(), '..', '..'),
      tools = path.resolve(own, '..', 'usr', 'bin'),
      file = path.join(tools, 'sh.exe');
    if (!existsSync(file)) throw new Error(`The sh.exe of Git for Windows was not found at ${file}.`);
    return { file, folders: [path.join(own, 'bin'), tools] };
  }));
}

export interface Command {
  /** The end of what it has printed so far. */
  output(): string;
  /** Ends it with everything it has started. */
  end(): Promise<Ending>;
  /** Comes when nothing of it is running any more. */
  ended: Promise<Ending>;
}
export interface Ending {
  /** null: it did not end by itself. */
  code: number | null;
}

/** The command comes through the input. So it starts only when it is held, no letter in it needs care, and it finds no input of its own. */
const GATE = 'exec 2>&1; command=$(cat); eval "$command"';
const KEPT = 256 * 1024;

type Variables = Record<string, string>;

/** heard: is called whenever it prints something. */
export function startCommand(text: string, dir: string, env: Promise<Variables>, heard?: () => void): Command {
  const tail = new Tail(heard),
    stop = new AbortController();
  const ended = run(text, dir, env, tail, stop.signal).catch((error: Error): Ending => {
    tail.add(Buffer.from(`${error.message}\n`));
    return { code: null };
  });
  return {
    output: () => tail.text(),
    end: () => {
      stop.abort();
      return ended;
    },
    ended,
  };
}

async function run(text: string, dir: string, variables: Promise<Variables>, tail: Tail, stop: AbortSignal): Promise<Ending> {
  const env = await variables,
    { file } = await shell();
  if (!existsSync(dir)) throw new Error(`The folder ${dir} is not there.`);
  const child = spawn(file, ['-c', GATE], { cwd: dir, env, detached: !windows, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  child.stdout.on('data', (part: Buffer) => tail.add(part));
  child.stdin.on('error', () => {}); // it has ended before it could begin
  const closed = new Promise<void>((done) => child.once('close', () => done())),
    exit = new Promise<number | null>((done, fail) => child.once('error', fail).once('exit', done));
  exit.catch(() => {}); // it is looked at below
  const id = child.pid;
  if (id === undefined) return { code: await exit };

  const endAll = windows ? ((await hold(id)) ?? (async () => child.exitCode !== null || taskkill(id))) : group(id);
  const stopped = new Promise<null>((done) => {
    if (stop.aborted) done(null);
    else stop.addEventListener('abort', () => done(null), { once: true });
  });
  if (!stop.aborted) child.stdin.end(text);
  const code = await Promise.race([exit, stopped]);
  const byUs = await endAll();
  if (!byUs) tail.add(Buffer.from('It was ended from outside.\n'));
  // The rest of the output is still on its way. If a program has got away all the same, nobody waits for it.
  await Promise.race([closed, sleep(2000, undefined, { ref: false })]);
  child.stdout.destroy();
  return { code: byUs && !stop.aborted ? code : null };
}

/** Linux: the groups that are running. They end with MAW Cardcrew. */
const groups = new Set<number>();
const kill = (id: number, signal: 'SIGKILL' | 0): boolean => {
  try {
    return process.kill(-id, signal);
  } catch {
    return false; // nobody is left in the group
  }
};
function group(id: number): () => Promise<boolean> {
  if (!groups.size) process.on('exit', endGroups);
  groups.add(id);
  return async () => {
    kill(id, 'SIGKILL');
    for (let n = 0; n < 200 && kill(id, 0); n++) await sleep(10);
    groups.delete(id);
    if (!groups.size) process.off('exit', endGroups);
    return true;
  };
}
function endGroups(): void {
  for (const id of groups) kill(id, 'SIGKILL');
}

/** If a command cannot be held. Finds only programs whose starter is still running. Not for a command that is over: Windows gives its number out again. */
function taskkill(id: number): Promise<boolean> {
  return new Promise((done) => {
    const child = spawn('taskkill', ['/T', '/F', '/PID', String(id)], { stdio: 'ignore', windowsHide: true });
    child.on('error', () => done(true)).on('close', () => done(true));
  });
}

/** Keeps the end of an output, however long it is. */
class Tail {
  #parts: Buffer[] = [];
  #size = 0;
  #cut = false;
  readonly #heard: () => void;
  constructor(heard: () => void = () => {}) {
    this.#heard = heard;
  }

  add(part: Buffer): void {
    this.#heard();
    this.#parts.push(part);
    this.#size += part.length;
    if (this.#size > 2 * KEPT) this.#shorten();
  }
  #shorten(): void {
    const all = Buffer.concat(this.#parts);
    this.#cut ||= all.length > KEPT;
    this.#parts = [all.subarray(-KEPT)];
    this.#size = this.#parts[0]!.length;
  }
  text(): string {
    this.#shorten();
    const all = this.#parts[0]!;
    let start = 0;
    while (this.#cut && start < 4 && (all[start]! & 0xc0) === 0x80) start++; // the rest of a letter that was cut
    return all.toString('utf8', start);
  }
}
