// Everything together: a project, its chats over HTTP, real checks and real git, from the start to the stop.
import { deepEqual, equal, match, notEqual, ok, rejects } from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { Coordinator, type Settings } from '../src/coordinator/coordinator.ts';
import { Db } from '../src/coordinator/db.ts';
import type { Given } from '../src/coordinator/desk.ts';
import { addCard } from '../src/coordinator/rules/cards.ts';
import { chatKey, projectId } from '../src/shared/state.ts';
import { Vault } from '../src/shared/vault.ts';
import { whoIsThere } from '../src/shared/who.ts';
import { ask, type Said } from './ask.ts';
import { CHECK, FILES, fine, wrong } from './crew.ts';
import { soon } from './desk.ts';
import { Project } from './repo.ts';

class Site {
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
  card(id: string, change: string[], check = CHECK): void {
    const { db } = this.c.engine;
    addCard(db, { id, title: `Card ${id}`, ord: db.count('select count(*) from cards'), check_cmd: check, change, rely_on: [], after: [] });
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
class Chat {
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
    this.#site.given.set(this.id, given);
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
const withSite =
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

test(
  'from the first line for a chat to a card that lands, and on after a new start',
  withSite(async (site) => {
    const { project } = site.c;
    equal(project, await projectId(site.p.root));
    equal(await whoIsThere(site.c.port, project, site.c.keys.proof), 'here');
    site.use(CHECK);
    site.card('C1', ['feat/a.js']);
    const maple = await site.join(),
      birch = await site.join();
    const { job } = await maple.say('next');
    deepEqual([job.kind, job.card], ['work', 'C1']);
    const handedIn = await maple.submit(job, { 'feat/a.js': fine });
    deepEqual(
      handedIn.told.map((told: { what: string }) => told.what),
      ['in'],
    );
    const review = (await birch.say('next')).job;
    deepEqual([review.kind, review.card], ['review', 'C1']);
    const done = await birch.say('approve', { job: { kind: 'review', what: 'C1', try: review.try, sha: review.sha }, text: 'Line 1: I ran it.' });
    equal(done.said.result.ok, true);
    await site.until(() => site.state_('C1') === 'done');
    await site.until(() => existsSync(path.join(site.p.root, 'feat', 'a.js')));
    const plan = path.join(site.p.root, '.cardcrew', 'PLAN.md');
    await site.until(() => existsSync(plan));
    await soon(1500);
    match(await readFile(plan, 'utf8'), /C1/);
    match(await readFile(plan, 'utf8'), /landed|done/i);

    const old = site.c.keys.owner,
      { port } = site.c;
    await site.c.stop();
    await site.start({ port });
    equal(site.c.port, port);
    equal((await ask(port, '/o/picture', { key: old })).status, 401, 'the owner gets a new key');
    equal((await maple.say('next')).job.kind, 'done', 'the chats keep theirs');
    equal(site.state_('C1'), 'done');
  }),
);

test(
  'the key of a chat lies in the state folder and never goes over the wire',
  withSite(async (site) => {
    const code = site.c.codes.line('crew', 'test', site.now).code;
    const { body } = await ask(site.c.port, '/v1/join', { body: { project: site.c.project, code } });
    deepEqual(Object.keys(body).sort(), ['app', 'id', 'name', 'ok', 'role']);
    equal((await chatKey(site.state, body.id))!.length, 64);
    equal(existsSync(path.join(site.p.root, '.cardcrew', 'chats')), false, 'nothing of it is in the project');
  }),
);

test(
  'a failed check goes back to its chat, and the other chats go on meanwhile',
  withSite(async (site) => {
    site.use(CHECK);
    site.card('C1', ['feat/a.js']);
    site.card('C2', ['feat/b.js']);
    const maple = await site.join(),
      birch = await site.join();
    const { job } = await maple.say('next');
    const failing = maple.submit(job, { 'feat/a.js': wrong });
    equal((await birch.say('next')).job.card, 'C2');
    const answer = await failing;
    deepEqual([answer.told[0].what, answer.job.kind, answer.job.card], ['failed', 'work', 'C1']);
    match(answer.told[0].text, /this does not work/);
  }),
);

test(
  'one project has one MAW Cardcrew, and a second one harms nothing',
  withSite(async (site) => {
    const first = site.c;
    site.use(CHECK);
    site.card('C1', ['feat/a.js']);
    const maple = await site.join();
    equal((await maple.say('next')).job.card, 'C1');
    await rejects(site.start(), /already running/);
    equal(site.c, first);
    equal((await maple.say('next')).job.card, 'C1');
  }),
);

test('if the port belongs to another program, nothing is left behind', async () => {
  const site = await Site.make(),
    other = http.createServer();
  await new Promise<void>((done) => other.listen(0, '127.0.0.1', done));
  try {
    await rejects(site.start({ port: (other.address() as { port: number }).port }), /EADDRINUSE/);
    await site.start(); // the project is free
  } finally {
    other.close();
    await site.end();
  }
});

test(
  'at each start the database is copied aside, and the last three copies stay',
  withSite(async (site) => {
    const copies = path.join(site.state, 'copies');
    equal(existsSync(copies), false, 'there was nothing to copy yet');
    for (let n = 1; n <= 5; n++) {
      site.c.engine.db.set('round', n);
      await site.c.stop();
      await site.start();
    }
    const names = (await readdir(copies)).sort();
    equal(names.length, 3);
    const rounds = names.map((name) => {
      const copy = new Db(path.join(copies, name));
      const round = copy.number('round');
      copy.close();
      return round;
    });
    deepEqual(rounds, [3, 4, 5]);
  }),
);

test(
  'some things only need time: a chat that waited three hours is told to stop',
  withSite(
    async (site) => {
      const maple = await site.join(),
        answer = maple.say('next');
      for (let minutes = 0; minutes < 181; minutes++) {
        site.now += 60;
        site.c.minute();
        await soon(1);
      }
      equal((await answer).job.kind, 'park');
    },
    { waits: () => 30 },
  ),
);

test(
  'when nothing happens, nothing is done',
  withSite(async (site) => {
    site.use(CHECK);
    await site.join();
    await soon(1500);
    const { changed } = site.c.engine;
    let changes = 0;
    site.c.engine.changed = () => (changes++, changed());
    const size = (): number => statSync(path.join(site.state, 'crew.db-wal')).size,
      before = size();
    await soon(1500);
    equal(changes, 0);
    equal(size(), before, 'and nothing is written');
  }),
);

test(
  'a project whose own check failed is tested again after ten minutes',
  withSite(async (site) => {
    const flag = path.join(site.p.base, 'flag').replaceAll('\\', '/');
    site.use(`node -e "process.exit(require('fs').existsSync('${flag}') ? 0 : 1)"`);
    site.c.engine.testMain(site.now);
    await site.until(() => !!site.c.engine.db.number('broken'));
    await writeFile(flag, '');
    site.now += 60;
    site.c.minute();
    await soon(300);
    equal(site.c.engine.db.number('broken'), 1);
    site.now += 600;
    site.c.minute();
    await site.until(() => !site.c.engine.db.number('broken'));
  }),
);

test(
  'what the owner had allowed is checked after a new start',
  withSite(async (site) => {
    site.use(CHECK);
    site.card('C1', ['feat/a.js']);
    const sha = await site.commit({ 'feat/a.js': fine });
    site.c.engine.db.run("update cards set state = 'review', try = 1, sha = ?, click = 2, worker = 'A' where id = 'C1'", sha);
    await site.c.stop();
    await site.start();
    await site.until(() => site.c.engine.db.one<{ click: number }>('select click from cards')!.click === 0);
    equal(site.state_('C1'), 'review');
  }),
);

test(
  'after a stop in the middle of a check the chat hands in again',
  withSite(async (site) => {
    const slow = 'node -e "setTimeout(() => {}, 60000)"';
    site.use(slow);
    site.card('C1', ['feat/a.js'], slow);
    const maple = await site.join(),
      { job } = await maple.say('next');
    const sha = await site.commit({ 'feat/a.js': fine });
    equal((await maple.say('submit', { job: { kind: 'work', what: 'C1', try: job.try }, sha })).job.kind, 'checking');
    const start = performance.now();
    await site.c.stop();
    ok(performance.now() - start < 5000, 'a check that runs does not hold up the end');
    await site.start();
    const answer = await maple.say('next');
    deepEqual([answer.told[0].what, answer.job.kind], ['again', 'work']);
  }),
);

test(
  'a chat that was silent may hand in late, but not if something it needs has changed meanwhile',
  withSite(async (site) => {
    site.use('');
    const { engine, vault } = site.c;
    for (const [id, changed, late] of [
      ['C1', 'lib/words.js', 'in'],
      ['C2', 'feat/C2.js', 'STALE'],
      ['C3', 'cli.js', 'STALE'],
      ['C4', 'feat/deep/x.js', 'STALE'],
    ] as const) {
      const { db } = engine;
      addCard(db, { id, title: id, ord: 0, check_cmd: '', change: id === 'C4' ? ['feat/deep/'] : [`feat/${id}.js`], rely_on: ['cli.js'], after: [] });
      const maple = await site.join();
      equal((await maple.say('next')).job.card, id);
      const { start } = await vault.startCommit(id, 1);
      for (let minutes = 0; minutes < 21; minutes++) engine.tick((site.now += 60)); // nobody has seen a sign of work
      equal(engine.reclaim(maple.id, id, 1, null, site.now).ok, true);
      const main = await vault.main(),
        landed = await vault.merge(main, await site.commit({ [changed]: `// ${id}\n` }), id);
      if (!('sha' in landed)) throw new Error('it does not fit');
      equal(await vault.move(main, landed.sha), 'moved');
      engine.noteMain(landed.sha, site.now);
      const sha = await site.commit({ [id === 'C4' ? 'feat/deep/y.js' : `feat/${id}.js`]: fine }, start),
        first = await maple.say('submit', { job: { kind: 'work', what: id, try: 1 }, sha });
      let answer = first;
      while (answer.job.kind === 'checking') answer = await maple.say('next');
      equal(first.said.result.ok ? answer.told[0].what : first.said.result.code, late, id);
      db.run("update cards set state = 'done' where id = ?", id);
      db.run('delete from jobs');
      db.run('delete from locks');
      engine.removeChat(maple.id, null, site.now);
      ok((await vault.run(['for-each-ref', `refs/crew/${id}/1/${sha}`])).out.length, 'its work is kept in any case');
    }
  }),
);

test(
  'the owner sees a change on the page as soon as it is there',
  withSite(async (site) => {
    const key = site.c.keys.owner;
    const before = (await ask(site.c.port, '/o/picture', { key })).body;
    equal(before.project, site.c.project);
    site.c.engine.request('A game', true, site.now);
    const after = (await ask(site.c.port, '/o/picture', { key })).body;
    notEqual(after.seq, before.seq);
    equal(after.asks.planner, true, 'a planner is missing');
  }),
);

test('while five thousand files are imported and measured, another chat is answered within a second', async () => {
  const files = Object.fromEntries(Array.from({ length: 5000 }, (_, n) => [`src/part${n % 50}/file${n}.js`, `export const x${n} = ${n};\n`.repeat(40)])),
    site = await Site.make(files, true);
  try {
    await site.start();
    const maple = await site.join(),
      times: number[] = [];
    let over = false;
    const work = (async () => {
      for (const branch of ['main', 'main']) await site.c.vault.importProject(site.p.root, branch);
      const anew = await Vault.open(path.join(site.p.base, 'anew.git'), site.p.root);
      await anew.importProject(site.p.root, 'main');
      const measured = await anew.measure(await anew.main());
      over = true;
      return measured;
    })();
    while (!over) {
      const start = performance.now();
      await maple.say('need');
      times.push(performance.now() - start);
      await soon(10);
    }
    ok(await work);
    ok(times.length > 10, String(times.length));
    ok(Math.max(...times) < 1000, `the slowest took ${Math.max(...times)} ms`);
  } finally {
    await site.end();
  }
});

test('the state folder is made when it is not there, also for a project deep in odd folders', async () => {
  const site = await Site.make();
  try {
    await mkdir(path.join(site.p.base, 'x'));
    await site.start({ state: path.join(site.p.base, 'x', 'é ü', 'state') });
    ok(existsSync(path.join(site.p.base, 'x', 'é ü', 'state', 'crew.db')));
  } finally {
    await site.end();
  }
});
