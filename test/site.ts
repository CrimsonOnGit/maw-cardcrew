// A whole running project for the tests: the coordinator with its door, real git and real checks, and chats that talk to it over HTTP.
import { deepEqual } from 'node:assert/strict';
import path from 'node:path';
import { Coordinator, type Settings } from '../src/coordinator/coordinator.ts';
import { TRIED } from '../src/shared/texts.ts';
import type { Given } from '../src/coordinator/desk.ts';
import { addCard, type NewCard } from '../src/coordinator/rules/cards.ts';
import { chatKey } from '../src/shared/state.ts';
import { ask, type Said } from './ask.ts';
import { CHECK, FILES } from './crew.ts';
import { soon } from './desk.ts';
import { Project } from './repo.ts';

export class Site {
  readonly p: Project;
  readonly state: string;
  readonly errors: unknown[] = [];
  /** What the folder of a chat holds. */
  readonly given = new Map<string, Given>();
  c!: Coordinator;
  now = 1000;

  private constructor(p: Project) {
    this.p = p;
    this.state = path.join(p.base, 'state');
  }
  static async make(files: Record<string, string> = FILES, large = false): Promise<Site> {
    return new Site(await Project.make({ files, large }));
  }
  /** With real folders and notes, for chats that run the real command. */
  startWhole(more: Partial<Settings> = {}): Promise<void> {
    return this.start({ side: undefined, now: undefined, ...more });
  }
  async start(more: Partial<Settings> = {}): Promise<void> {
    this.c = await Coordinator.start({
      root: this.p.root,
      branch: 'main',
      state: this.state,
      port: 0,
      side: () => ({ before: async (_command, chat) => this.given.get(chat) ?? {}, after: async () => {} }),
      waits: () => 0.05,
      now: () => this.now,
      pauseMs: 20,
      log: (error) => this.errors.push(error),
      ...more,
    });
    this.p.vault = this.c.vault;
  }
  /** The line for a new chat. */
  code(role: 'crew' | 'planner' = 'crew', app = 'test'): string {
    return this.c.codes.line(role, app, Math.floor(Date.now() / 1000)).code;
  }
  async end(): Promise<void> {
    await this.c?.stop();
    await this.p.end();
    deepEqual(this.errors, []);
  }
  /** A commit in the vault that MAW Cardcrew works with. */
  commit(files: Record<string, string>, start?: string): Promise<string> {
    const at = new Project(this.p.base, this.p.root, path.join(this.state, 'vault.git'));
    at.vault = this.c.vault;
    return at.commit(files, start);
  }
  card(id: string, change: string[], check = CHECK, more: Partial<NewCard> = {}): void {
    const { db } = this.c.engine;
    addCard(db, { id, title: `Card ${id}`, ord: db.count('select count(*) from cards'), check_cmd: check, change, rely_on: [], after: [], ...more });
  }
  use(check: string): void {
    this.c.engine.useCommands({ setup: '', check, start: '' }, this.now);
  }
  async join(role: 'crew' | 'planner' = 'crew'): Promise<Chat> {
    const line = await ask(this.c.port, '/o/code', { key: this.c.keys.owner, body: { role, app: 'test' } });
    const { body } = await ask(this.c.port, '/v1/join', { body: { project: this.c.project, code: line.body.code } });
    return new Chat(this, body.id, (await chatKey(this.state, body.id))!);
  }
  /** Until it is so, at most some seconds. */
  async until(what: () => boolean, seconds = 20): Promise<void> {
    for (let n = 0; !what(); n++) {
      if (n > seconds * 50) throw new Error(`still not so: ${what}`);
      await soon(20);
    }
  }
  state_(card: string): string {
    return this.c.engine.db.one<{ state: string }>('select state from cards where id = ?', card)!.state;
  }
}
export class Chat {
  readonly #site: Site;
  readonly id: string;
  readonly key: string;
  seen = 0;
  constructor(site: Site, id: string, key: string) {
    this.#site = site;
    this.id = id;
    this.key = key;
  }
  async say(command: string, given: Given = {}): Promise<any> {
    this.#site.given.set(this.id, { text: `${TRIED}I ran it and saw it work`, ...given });
    const said: Said = await ask(this.#site.c.port, `/v1/${command}`, { key: this.key, body: { project: this.#site.c.project, seen: this.seen } });
    if (said.status !== 200) throw new Error(`${said.status} ${JSON.stringify(said.body)}`);
    this.seen = said.body.no;
    return said.body;
  }
  /** Changes files and hands them in, as often as it takes to hear how the check went. */
  async submit(job: { card: string; try: number }, files: Record<string, string>): Promise<any> {
    const site = this.#site,
      { start } = await site.c.vault.startCommit(job.card, job.try),
      sha = await site.commit(files, start);
    let answer = await this.say('submit', { job: { kind: 'work', what: job.card, try: job.try }, sha });
    while (answer.job.kind === 'checking') answer = await this.say('next');
    return answer;
  }
}
export const withSite =
  (work: (site: Site) => Promise<void>, settings?: Partial<Settings>): (() => Promise<void>) =>
  async () => {
    const site = await Site.make();
    try {
      await site.start(settings);
      await work(site);
    } finally {
      await site.end();
    }
  };
