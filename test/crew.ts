// A crew with a real project, real git and real checks. For the tests of the merge line and of hand-ins.
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { HandIns } from '../src/coordinator/hand-ins.ts';
import { Line } from '../src/coordinator/line.ts';
import { addCard, lock, type NewCard } from '../src/coordinator/rules/cards.ts';
import { Runner } from '../src/coordinator/runner.ts';
import { Vault } from '../src/shared/vault.ts';
import type { Commands } from '../src/shared/plan-types.ts';
import { Project, put } from './repo.ts';
import { feature, planned, World } from './world.ts';

/** The check of the test project calls every file in feat/. */
export const FILES = {
  '.gitignore': 'node_modules/\nprivate.txt\n.cardcrew/\n',
  'check.js': `const fs = require('fs');
let n = 0;
for (const file of fs.existsSync('feat') ? fs.readdirSync('feat') : []) { require('./feat/' + file).run(); n++; }
console.log('ok', n);\n`,
  'cli.js': `console.log(require('./lib/words.js').hello('Zoë'));\n`,
  'lib/words.js': `exports.hello = (name) => 'Hello ' + name;\n`,
};
export const CHECK = 'node check.js';
/** A file for feat/ that passes, or not. */
export const fine = 'exports.run = () => {};\n';
export const wrong = `exports.run = () => { throw new Error('this does not work'); };\n`;

interface Wanted {
  files?: Record<string, string>;
  check?: string;
}

export class Crew {
  readonly p: Project;
  w!: World;
  line!: Line;
  hand!: HandIns;
  runner!: Runner;
  now = 1000;
  /** Every command that was started, and whether the last one goes before the others. */
  ran: string[] = [];
  overtakes = false;

  private constructor(p: Project) {
    this.p = p;
  }
  static async make({ files = FILES, check = CHECK }: Wanted = {}): Promise<Crew> {
    const crew = new Crew(await Project.make({ files }));
    await crew.start(['A', 'B', 'C']);
    crew.w.e.useCommands({ setup: '', check, start: '' }, crew.now);
    return crew;
  }
  async start(chats: string[] = []): Promise<void> {
    this.w = new World(chats, path.join(this.p.base, 'crew.db'));
    this.runner = new Runner();
    const run = this.runner.run.bind(this.runner);
    this.runner.run = (job) => {
      this.ran.push(job.cmd);
      this.overtakes = !!job.front;
      run(job);
    };
    const parts = { engine: this.w.e, vault: this.p.vault, runner: this.runner, root: this.p.root, branch: 'main', now: () => this.now, pauseMs: 20 };
    this.line = new Line(parts);
    this.hand = new HandIns(parts);
  }
  /** As after a crash: everything is new, except what is on the disk. */
  async restart(): Promise<void> {
    await this.stop();
    this.p.vault = await Vault.open(this.p.vaultDir, this.p.root);
    await this.start();
  }
  async stop(): Promise<void> {
    await this.runner.end();
    await this.hand.idle();
    this.w.e.close();
  }
  async end(): Promise<void> {
    await this.stop();
    await this.p.end();
  }

  /** An approved card that waits in the line. */
  async approved(id: string, files: Record<string, string | null>, more: Partial<NewCard> = {}, parent?: string): Promise<string> {
    const { db } = this.w.e,
      sha = await this.p.commit(files, parent),
      ord = db.count('select count(*) from cards');
    const card = {
      id,
      ord,
      title: `Card ${id}`,
      state: 'merging',
      try: 1,
      sha,
      worker: 'A',
      approver: 'B',
      change: Object.keys(files),
      rely_on: [],
      after: [],
    } as const;
    addCard(db, { ...card, ...more } as NewCard);
    lock(db, id);
    db.run("insert into line(card, try, sha, state) values(?, 1, ?, 'waiting')", id, sha);
    return sha;
  }
  /** A feature that is finished: its proof counts from now on. */
  finished(id: string, run: string, expect: string): void {
    const finish = `${id}1`;
    this.w.plan('', [planned(finish, [`feat/${id}.js`], { proof: { run, expect } })], this.now, { features: [feature(id, finish)] });
    this.w.e.db.run("update cards set state = 'done' where id = ?", finish);
    this.w.e.db.run("update features set state = 'try' where id = ?", id);
  }
  /** The merge line works until there is nothing left to do. */
  async run(): Promise<void> {
    for (let steps = 0; await this.line.tick(); steps++) if (steps > 400) throw new Error('the line never comes to rest');
  }
  use(commands: Partial<Commands>): void {
    this.w.e.useCommands({ setup: '', check: CHECK, start: '', ...commands }, this.now);
  }

  state(...ids: string[]): string {
    return ids.map((id) => this.w.row(id).state).join(' ');
  }
  /** What the merge line said about the card last. */
  output(id: string): string {
    return this.w.e.db.one<{ output: string }>('select output from line where card = ? order by id desc limit 1', id)!.output;
  }
  get broken(): boolean {
    return !!this.w.e.db.number('broken');
  }
  main(): Promise<string> {
    return this.p.vault.main();
  }
  /** Is there such a file on `main`? */
  async has(file: string): Promise<boolean> {
    return (await this.p.filesIn(await this.main())).includes(file);
  }
  inRoot(file: string): boolean {
    return existsSync(path.join(this.p.root, file));
  }
  /** What lies in the folders in which checks run. */
  async left(place = 'line'): Promise<string[]> {
    return readdir(path.join(this.p.root, '.cardcrew', place)).catch(() => []);
  }
  write(files: Record<string, string>): Promise<void> {
    return put(this.p.root, files);
  }
  /** A place outside the project, for use in commands. */
  outside(name: string): string {
    return path.join(this.p.base, name).replaceAll('\\', '/');
  }
}

export const withCrew =
  (work: (crew: Crew) => Promise<void>, wanted?: Wanted): (() => Promise<void>) =>
  async () => {
    const crew = await Crew.make(wanted);
    try {
      await work(crew);
    } finally {
      await crew.end();
    }
  };
