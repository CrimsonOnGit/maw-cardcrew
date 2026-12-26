// Opens, runs and stops what was built, for the owner. What is opened or run comes from the plan that the owner has approved, never from the page.
import { existsSync } from 'node:fs';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { connect } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { stripVTControlCharacters } from 'node:util';
import { pythonPath, setUp } from '../shared/apart.ts';
import { environment, startCommand, type Command } from '../shared/command.ts';
import { deleted } from '../shared/disk.ts';
import { isShown, localAddress } from '../shared/lint.ts';
import type { Programs } from '../shared/programs.ts';
import type { HandIns } from './hand-ins.ts';
import type { Line } from './line.ts';
import type { Packages } from './packages-here.ts';
import { no, type FeatureRow, type Result } from './rows.ts';
import { featureOf } from './rules/features.ts';
import type { Parts } from './tester.ts';

/** What has become of the last click on "Open it" or "Run it". */
export interface Attempt {
  /** starting: nothing answers at its address yet. silent: nothing has answered for a long time. opened: another program shows it. */
  state: 'preparing' | 'starting' | 'silent' | 'running' | 'opened' | 'ended' | 'failed';
  /** What went wrong, or ''. */
  text: string;
  /** The last lines that it has printed. */
  output: string;
  /** The folder of the owner is behind, so this is a copy of the newest version. */
  copy: boolean;
  /** It still runs, and a newer version has landed meanwhile. */
  old: boolean;
  /** Packages have to be installed first. */
  packages: boolean;
}
interface One extends Omit<Attempt, 'output' | 'old'> {
  title: string;
  /** The version that is shown. */
  sha: string;
  /** Host and port. */
  at: string;
  dir: string;
  command: Command | null;
  gone: boolean;
}
export interface TryoutParts extends Parts {
  line: Line;
  hand: HandIns;
  packages: Packages;
  programs?: Programs;
  /** So long an address may stay silent before the page says so. */
  answerMs?: number;
  /** The page looks again. */
  changed: () => void;
}

/** What the page says instead of opening something. */
class Trouble extends Error {
  readonly packages: boolean;
  constructor(text: string, packages = false) {
    super(text);
    this.packages = packages;
  }
}

const BUILT = ['test', 'try', 'works', 'broken'],
  GOES_ON = ['preparing', 'starting', 'silent', 'running'],
  LINES = 200,
  LETTERS = 40_000;
const NOWHERE = 'This could not be opened on your PC. Use the path beside “Show in folder”.';

export class Tryout {
  readonly #parts: TryoutParts;
  /** By the feature. */
  readonly #all = new Map<string, One>();
  /** Everything that still goes on, also what was stopped a moment ago. */
  readonly #busy = new Set<Promise<void>>();
  #copying: Promise<unknown> = Promise.resolve();
  #over = false;

  constructor(parts: TryoutParts) {
    this.#parts = parts;
  }

  shown(feature: string): Attempt | null {
    const one = this.#all.get(feature);
    if (!one) return null;
    const { state, text, copy, packages, command, sha } = one,
      old = !!command && GOES_ON.includes(state) && sha !== this.#parts.engine.db.text('main');
    return { state, text, output: lastLines(command?.output() ?? ''), copy, old, packages };
  }
  /** Where the owner finds it: the file, or the folder of the project. */
  place({ try_open: open }: FeatureRow): string {
    const root = path.resolve(this.#parts.root);
    return open && !localAddress(open) ? path.join(root, open) : root;
  }

  /** "Open it". */
  async open(id: string): Promise<Result> {
    const feature = this.#built(id),
      open = feature?.try_open,
      running = this.#all.get(id);
    if (!open) return no('NOT_OPEN');
    const address = localAddress(open);
    if (address && running?.state === 'running' && !this.shown(id)!.old) {
      await this.#programs.open(open).catch(() => {});
      return { ok: true };
    }
    return this.#begin(feature, async (one) => {
      if (address) return this.#openAddress(one, feature);
      if (feature.try_cmd && !(await this.#run(one, feature))) return;
      if (one.gone) return;
      await this.#programs.open(await fileIn(one.dir, open)).catch(asTrouble);
      one.state = 'opened';
    });
  }
  /** "Run it". window: in a terminal window of its own, which nobody here looks after. */
  async run(id: string, window = false): Promise<Result> {
    const feature = this.#built(id);
    if (!feature?.try_cmd) return no('NOT_OPEN');
    return this.#begin(feature, async (one) => {
      if (!window) return void (await this.#run(one, feature));
      await this.#programs.window(feature.try_cmd, one.dir).catch(asTrouble);
      one.state = 'opened';
    });
  }
  /** Ends it with everything that it has started. */
  async stop(id: string): Promise<Result> {
    const one = this.#all.get(id);
    if (!one) return no('NOT_OPEN');
    this.#all.delete(id);
    await end(one);
    this.#parts.changed();
    return { ok: true };
  }
  /** "Show in folder". */
  async folder(id: string): Promise<Result> {
    const feature = this.#built(id);
    if (!feature) return no('NOT_OPEN');
    const root = path.resolve(this.#parts.root),
      place = this.place(feature),
      isThere = place !== root && !(await outside(root, place));
    await this.#programs.show(root, isThere ? place : undefined).catch(() => {});
    return { ok: true };
  }
  /** Nothing is left running. */
  async end(): Promise<void> {
    this.#over = true;
    await Promise.all([...this.#all.values()].map(end));
    await Promise.all(this.#busy);
  }

  // ---- inside ----

  get #programs(): Programs {
    const nobody = (): Promise<void> => Promise.reject(new Error('no programs'));
    return this.#parts.programs ?? { open: nobody, show: nobody, window: nobody };
  }
  #built(id: string): FeatureRow | undefined {
    const feature = featureOf(this.#parts.engine.db, id);
    return feature && BUILT.includes(feature.state) ? feature : undefined;
  }

  /** The page hears of everything that follows, so nobody waits for it here. */
  #begin(feature: FeatureRow, work: (one: One) => Promise<void>): Result {
    const { root, changed } = this.#parts,
      before = this.#all.get(feature.id),
      at = localAddress(feature.try_open);
    const one: One = {
      ...{ state: 'preparing', text: '', copy: false, packages: false, command: null, gone: this.#over },
      ...{ title: feature.title, sha: '', dir: path.resolve(root), at: at ? `${at.host}:${at.port}` : '' },
    };
    this.#all.set(feature.id, one);
    const going = (async () => {
      if (before) await end(before);
      if (one.gone) return;
      await this.#choose(one, !!feature.try_cmd);
      if (!one.gone) await work(one);
    })()
      .catch((error: Error) => Object.assign(one, { state: 'failed', text: error.message, packages: error instanceof Trouble && error.packages }))
      .then(() => {
        this.#busy.delete(going);
        changed();
      });
    this.#busy.add(going);
    changed();
    return { ok: true };
  }

  /** The folder of the owner, or a copy of the newest version if that folder is behind. */
  async #choose(one: One, runs: boolean): Promise<void> {
    const { engine, line, packages } = this.#parts,
      folder = await line.updateFolder();
    one.sha = engine.db.text('main');
    if (folder.state === 'behind') {
      one.copy = true;
      const copy = this.#copying.then(() => this.#copy(one.sha));
      this.#copying = copy.catch(() => {});
      one.dir = await copy;
    } else if (runs && (await packages.look()) !== 'fine') throw new Trouble('It needs new packages, and they are not installed in your folder yet.', true);
  }
  /** One for each version. What is not used any more is deleted. */
  async #copy(sha: string): Promise<string> {
    const { root, vault, hand } = this.#parts,
      place = path.join(path.resolve(root), '.cardcrew', 'try'),
      dir = path.join(place, sha.slice(0, 12)),
      used = new Set([dir, ...[...this.#all.values()].map((one) => one.dir)]);
    await mkdir(place, { recursive: true });
    const old = (await readdir(place, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => path.join(place, name));
    await Promise.all(old.filter((entry) => !used.has(entry)).map((entry) => deleted(entry).catch(() => {}))); // it may still be open somewhere
    await vault.folder(dir, sha);
    await setUp(path.resolve(root), dir, () => hand.prepare(dir, sha));
    return dir;
  }

  /** Runs the command to its end. true: it has ended well. */
  async #run(one: One, feature: FeatureRow): Promise<boolean> {
    const { code } = await this.#start(one, feature).ended;
    if (one.gone) return false;
    one.state = code === 0 ? 'ended' : 'failed';
    if (code !== 0) one.text = 'It ended with an error.';
    return code === 0;
  }
  #start(one: One, { try_cmd: command }: FeatureRow): Command {
    const { changed } = this.#parts,
      env = environment().then((all) => ({ ...all, ...pythonPath(one.dir) }));
    one.state = 'running';
    one.command = startCommand(command, one.dir, env, changed);
    changed();
    return one.command;
  }

  async #openAddress(one: One, feature: FeatureRow): Promise<void> {
    const { answerMs = 60_000, changed } = this.#parts,
      { host, port } = localAddress(feature.try_open)!;
    if (await answers(host, port)) {
      const mine = [...this.#all.values()].find((other) => other !== one && other.command && other.at === one.at && GOES_ON.includes(other.state));
      throw new Trouble(`${mine ? `“${mine.title}” still` : 'Something else already'} runs at ${one.at}. Stop it first.`);
    }
    if (one.gone) return;
    const command = this.#start(one, feature);
    one.state = 'starting';
    let ended = false;
    void command.ended.then(() => (ended = true));
    const late = setTimeout(() => {
      Object.assign(one, { state: 'silent', text: `Nothing answers at ${one.at} yet. This is what the program has printed:` });
      changed();
    }, answerMs);
    try {
      while (!ended && !one.gone && !(await answers(host, port))) await sleep(100);
    } finally {
      clearTimeout(late);
    }
    if (one.gone) return;
    if (ended) throw new Trouble(`It ended before anything answered at ${one.at}.`);
    Object.assign(one, { state: 'running', text: '' });
    await this.#programs.open(feature.try_open).catch(() => (one.text = `Your browser could not be opened. The address is ${feature.try_open}`));
    changed();
    const { code } = await command.ended;
    if (!one.gone) Object.assign(one, { state: code === 0 ? 'ended' : 'failed', text: code === 0 ? '' : 'It ended with an error.' });
  }
}

async function end(one: One): Promise<void> {
  one.gone = true;
  await one.command?.end();
}
function asTrouble(): never {
  throw new Trouble(NOWHERE);
}

/** Does this path lead out of the folder, over a link for example? Also if it is not there. */
async function outside(dir: string, file: string): Promise<boolean> {
  const real = await realpath(file).catch(() => null),
    rest = real && path.relative(await realpath(dir), real);
  return !rest || path.isAbsolute(rest) || rest.split(path.sep)[0] === '..';
}
/** The plan was checked long ago, so the file is looked at once more. */
async function fileIn(dir: string, open: string): Promise<string> {
  const file = path.join(dir, open);
  if (!existsSync(file)) throw new Trouble(`The file ${open} is not there.`);
  if (await outside(dir, file)) throw new Trouble(`${open} leads out of your project, so it is not opened.`);
  if (!isShown(await realpath(file)) || !(await stat(file)).isFile()) throw new Trouble(`${open} is not a file that is only shown, so it is not opened.`);
  return file;
}

function answers(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const line = connect({ host, port, timeout: 1000 }),
      say = (answer: boolean) => (): void => {
        line.destroy();
        done(answer);
      };
    line.on('connect', say(true)).on('error', say(false)).on('timeout', say(false));
  });
}

/** Without colours, and of a line that was written over only what is left. */
function lastLines(output: string): string {
  const lines = stripVTControlCharacters(output.replaceAll('\r\n', '\n')).trimEnd().split('\n').slice(-LINES);
  return lines
    .map((line) => line.slice(line.lastIndexOf('\r') + 1))
    .join('\n')
    .slice(-LETTERS);
}
