// Everything that runs on the main PC for one project, put together: the card rules, git, the checks, the merge line and the door for chats and owner.
import { existsSync } from 'node:fs';
import { open, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { waits as waitsOf } from '../shared/apps.ts';
import { Again } from '../shared/again.ts';
import { renamed } from '../shared/disk.ts';
import type { Program } from '../shared/launch.ts';
import { fold, foldedClash } from '../shared/paths.ts';
import { Place } from '../shared/place.ts';
import type { Programs } from '../shared/programs.ts';
import { makeState, projectId, saveChatKey } from '../shared/state.ts';
import { Vault } from '../shared/vault.ts';
import { habits, inWords } from '../shared/writes.ts';
import { askedFile } from './asked-file.ts';
import type { Db } from './db.ts';
import { Desk, type DeskParts, type Side } from './desk.ts';
import { Engine } from './engine.ts';
import { Errands } from './errands.ts';
import { HandIns } from './hand-ins.ts';
import { Codes, Keys } from './keys.ts';
import { Line } from './line.ts';
import { Live } from './live.ts';
import { orders } from './orders.ts';
import { Packages } from './packages-here.ts';
import { checkPlan } from './plan-check.ts';
import { ownerActions, type Actions } from './owner.ts';
import { ownPages, type Pages } from './pages.ts';
import { picture } from './picture.ts';
import { writePlanFile } from './plan-file.ts';
import { pathsOf } from './rules/cards.ts';
import { Runner } from './runner.ts';
import { Setup } from './setup.ts';
import { Server } from './server.ts';
import { Sight } from './sight.ts';
import { Speaker } from './speaker.ts';
import type { Parts } from './tester.ts';
import { MINUTE } from './times.ts';
import { Tryout } from './tryout.ts';
import { Watch } from './watch.ts';

export interface Settings {
  /** The project folder of the owner, and the branch that the crew works on. */
  root: string;
  branch: string;
  /** The state folder of this project. */
  state: string;
  port: number;
  /** Which program the short command starts. */
  program?: Program;
  /** For the tests: instead of real folders and notes. */
  side?: (vault: Vault, engine: Engine) => Side;
  waits?: DeskParts['waits'];
  /** Seconds. */
  now?: () => number;
  /** How long the merge line waits before it tries something again that git could not do. */
  pauseMs?: number;
  /** Opens an address in the browser of the owner. */
  open?: (address: string) => Promise<void>;
  /** What shows the owner the results. Without it nothing is opened. */
  programs?: Programs;
  /** Milliseconds. So long the address of a result may stay silent before the page says so. */
  answerMs?: number;
  /** The key of a page that is open already. */
  owner?: string;
  log?: (error: unknown) => void;
}

/** So many copies of the database stay. */
const COPIES = 3;

export class Coordinator {
  readonly project: string;
  readonly engine: Engine;
  readonly vault: Vault;
  readonly runner = new Runner();
  readonly line: Line;
  readonly hand: HandIns;
  readonly desk: Desk;
  readonly keys: Keys;
  readonly codes: Codes;
  readonly speaker: Speaker;
  readonly side: Side;
  readonly errands: Errands;
  readonly setup: Setup;
  readonly packages: Packages;
  readonly tryout: Tryout;
  /** What the buttons of the page do. */
  readonly actions: Actions;
  readonly #live: Live;
  readonly #settings: Settings;
  readonly #now: () => number;
  readonly #lining: Again;
  readonly #writing: Again;
  readonly #watching: Again;
  readonly #fitting: Again;
  #server: Server | null = null;
  #clock: NodeJS.Timeout | undefined;
  #stopping: Promise<void> | null = null;

  private constructor(settings: Settings, project: string, engine: Engine, vault: Vault, keys: Keys) {
    const { root, branch, now = () => Math.floor(Date.now() / 1000), waits = waitsOf, pauseMs } = settings;
    this.#settings = settings;
    this.#now = now;
    this.project = project;
    this.engine = engine;
    this.vault = vault;
    this.keys = keys;
    this.codes = new Codes(engine);
    const parts = { engine, vault, runner: this.runner, root, branch, now, ...(pauseMs === undefined ? {} : { pauseMs }) };
    this.line = new Line(parts);
    this.hand = new HandIns(parts);
    const sight = new Sight(vault, engine.db, root);
    const hands = orders({
      engine,
      now,
      keep: (card, round, sha) => vault.keep(card, round, sha),
      untouched: (card, round, main) => this.#untouched(card, round, main),
      started: async (card, round) => (await vault.started(card, round))?.start ?? vault.main(),
      start: (...handIn) => this.hand.start(...handIn),
      look: (...what) => this.hand.check(...what),
      file: async (card, round, asked) => askedFile(asked, { root, folder: `.cardcrew/work/${card}-${round}`, files: await sight.names() }),
      plan: (chat, text) => checkPlan({ engine, sight, notShown: (...plan) => this.hand.notShown(...plan) }, chat, text),
    });
    let known: Promise<string> | null = null;
    this.speaker = new Speaker({
      db: engine.db,
      vault,
      sight,
      root: root.replaceAll('\\', '/'),
      now,
      since: (chat) => this.hand.since(chat),
      writes: () => (known ??= habits().then((found) => inWords(found))),
    });
    this.desk = new Desk({ engine, orders: hands, now, waits, speak: (...what) => this.speaker.say(...what) });
    this.side = settings.side?.(vault, engine) ?? this.#place(settings);
    this.errands = new Errands({
      ...{ db: engine.db, runner: this.runner, side: this.side, root },
      bringsPackages: (sha) => this.hand.bringsPackages(sha),
      waits: (app) => waits(app, false),
    });
    const log = settings.log ?? console.error;
    this.setup = new Setup(this.parts, () => this.#changed(), log);
    const shown = (): void => this.#live.changed(),
      { programs, answerMs } = settings;
    this.packages = new Packages({ ...parts, line: this.line, changed: shown });
    this.tryout = new Tryout({
      ...{ ...parts, line: this.line, hand: this.hand, packages: this.packages, changed: shown },
      ...(programs ? { programs } : {}),
      ...(answerMs === undefined ? {} : { answerMs }),
    });
    this.#fitting = new Again(() => this.packages.look().catch(log));
    this.#live = new Live(() =>
      picture({
        engine,
        now: now(),
        project: { id: project, name: path.basename(root), root: root.replaceAll('\\', '/'), branch },
        stopped: this.line.stopped,
        folder: this.line.folder,
        setup: this.setup.shown,
        tryout: this.tryout,
        packages: this.packages.shown,
      }),
    );
    this.#lining = new Again(async () => {
      while (await this.line.tick());
    });
    this.#writing = new Again(() => writePlanFile(engine.db, root), 1000);
    const watch = new Watch({ engine, vault, side: this.side, now, log });
    this.actions = ownerActions({
      engine,
      vault,
      state: settings.state,
      line: this.line,
      hand: this.hand,
      codes: this.codes,
      setup: this.setup,
      tryout: this.tryout,
      packages: this.packages,
      root: path.resolve(root),
      now,
      save: async (card, round) => (this.side.saved ? watch.save(card, round) : { saved: null }),
      changed: () => this.#changed(),
    });
    this.#watching = new Again(async () => {
      try {
        await this.side.layOut?.();
        await watch.look();
      } catch (error) {
        log(error); // the next minute tries again
      }
    });
  }

  /** It fails if it runs already for this project, or if another program has the port. Then nothing is left behind. */
  static async start(settings: Settings): Promise<Coordinator> {
    const { root, branch, state, port } = settings;
    const project = await projectId(root);
    await makeState(state);
    const file = path.join(state, 'crew.db'),
      known = existsSync(file),
      engine = new Engine(file); // from here on nobody else can work with it
    let site: Coordinator | null = null;
    try {
      if (known) await copyAside(engine.db, path.join(state, 'copies'));
      const vault = await Vault.open(path.join(state, 'vault.git'), root);
      if (!(await vault.main())) await vault.importProject(root, branch);
      site = new Coordinator(settings, project, engine, vault, await Keys.open(state, engine.db, settings.owner));
      if (engine.db.number('one_at_a_time')) site.runner.atOnce = 1;
      engine.restarted(site.#now());
      const ready = Promise.withResolvers<void>(),
        pages = await ownPages();
      ready.promise.catch(() => {});
      site.#server = await Server.open(site.#door(ready.promise, pages), port);
      await (site.side.open?.({ project, state, port: site.port }) ?? Promise.resolve()).then(ready.resolve, (error: unknown) => {
        ready.reject(error);
        throw error;
      });
    } catch (error) {
      if (site) await site.stop();
      else engine.close();
      throw error;
    }
    site.#begin();
    return site;
  }
  /** Whatever tests a commit needs these. */
  get parts(): Parts {
    const { engine, vault, runner } = this,
      { root, branch } = this.#settings;
    return { engine, vault, runner, root, branch, now: this.#now };
  }
  /** Opens the owner's page. Its address signs it in, once. */
  async showPage(): Promise<void> {
    await this.#settings.open?.(`http://127.0.0.1:${this.port}/#${this.keys.ticket()}`);
  }
  get port(): number {
    return this.#server!.port;
  }

  #begin(): void {
    this.engine.changed = () => this.#changed();
    this.hand.resume();
    this.#clock = setInterval(() => void this.minute(), MINUTE * 1000);
    this.#changed();
  }
  /** Whoever waits looks again, checks that nobody needs any more stop, the merge line has something to do, and the page and the plan file show it. */
  #changed(): void {
    this.desk.wake();
    this.hand.look();
    this.#live.changed();
    this.#lining.ask();
    this.#writing.ask();
    this.#fitting.ask();
  }
  /** Some things only need time. Comes when everything has been looked after. */
  minute(): Promise<void> {
    this.engine.tick(this.#now());
    return this.#watching.ask();
  }

  /** The chats ask again when it is back. */
  stop(): Promise<void> {
    return (this.#stopping ??= this.#end());
  }
  async #end(): Promise<void> {
    this.engine.changed = () => {};
    clearInterval(this.#clock);
    this.desk.end();
    this.#live.end();
    // A command may be waiting for something that the runner does, so both end together.
    await Promise.all([this.#server?.close(), this.runner.end(), this.tryout.end()]);
    await this.packages.end();
    await Promise.all([
      this.#lining.end(),
      this.#writing.end(),
      this.#watching.end(),
      this.hand.idle(),
      this.setup.end(),
      this.#fitting.end(),
      this.side.idle?.(),
    ]);
    this.engine.close();
  }

  #place({ root, branch, state, program }: Settings): Place {
    const crew = new URL(`../cli/chat${path.extname(import.meta.url)}`, import.meta.url);
    return new Place({
      root,
      branch,
      vault: this.vault,
      store: path.join(state, 'jobs.json'),
      program: program ?? { node: process.execPath, tool: fileURLToPath(crew) },
      setup: (dir, sha) => this.hand.prepare(dir, sha),
    });
  }

  // ---- the door ----

  /** ready: the folders of the chats are there. A command that comes earlier waits for that. */
  #door(ready: Promise<void>, pages: Pages): Parameters<typeof Server.open>[0] {
    const { project, keys, desk, side, speaker } = this,
      { state, log = console.error } = this.#settings;
    return {
      project,
      keys,
      desk,
      side: { before: (...what) => ready.then(() => side.before(...what)), after: (...what) => ready.then(() => side.after(...what)) },
      help: (chat) => speaker.help(chat),
      run: (...what) => ready.then(() => this.errands.run(...what)),
      live: this.#live,
      log,
      join: async (code, mark) => {
        const joined = this.engine.join(code, '', mark, this.#now());
        if (!joined.ok) return { ...joined, text: 'That code is not valid. Ask your user for a new line.' };
        const { key, ...chat } = joined;
        await saveChatKey(state, joined.id, key);
        return { ...chat, text: speaker.joined(chat.id, chat.app) };
      },
      owner: this.actions,
      pages,
      show: () => this.showPage(),
    };
  }

  /** Has nothing that the card needs changed between the start of its chat and this `main`? */
  async #untouched(card: string, round: number, main: string): Promise<boolean> {
    const start = await this.vault.started(card, round);
    if (!start || !main) return false;
    const { change, rely } = pathsOf(this.engine.db, card),
      changed = await this.vault.changes(start.main, main);
    return !changed.some((file) => [...change, ...rely].some((path) => foldedClash(path, fold(file.path))));
  }
}

/** The database as it was at the last starts. */
async function copyAside(db: Db, dir: string): Promise<void> {
  await makeState(dir);
  const copy = path.join(dir, `${new Date().toISOString().replaceAll(':', '-')}.db`),
    draft = `${copy}.new`;
  db.copyTo(draft);
  const handle = await open(draft, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
  await renamed(draft, copy);
  const all = (await readdir(dir)).sort();
  await Promise.all(all.filter((name) => !name.endsWith('.db')).map((name) => rm(path.join(dir, name), { force: true })));
  for (const name of all.filter((name) => name.endsWith('.db')).slice(0, -COPIES)) await rm(path.join(dir, name), { force: true });
}
