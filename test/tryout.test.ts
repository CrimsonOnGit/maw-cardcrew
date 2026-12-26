// Opening, running and stopping what was built. The programs of the owner's PC are replaced by a recorder.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { mkdir, readFile, symlink } from 'node:fs/promises';
import { connect } from 'node:net';
import path from 'node:path';
import { describe, test } from 'node:test';
import type { Coordinator } from '../src/coordinator/coordinator.ts';
import type { ShownFeature } from '../src/coordinator/picture.ts';
import { ask } from './ask.ts';
import { CHECK, FILES } from './crew.ts';
import { freePort } from './ports.ts';
import { put, windows } from './repo.ts';
import { Site } from './site.ts';

/** A program that answers at this port as soon as the file `go` is there. It writes down its number. */
const APP = `const fs = require('fs'), port = Number(process.argv[2]);
fs.writeFileSync('app.pid', process.pid + '.');
console.log('one moment', process.env.CI ?? 'no CI');
const look = () => fs.existsSync('go')
  ? require('http').createServer((_, answer) => answer.end('hello')).listen(port, '127.0.0.1', () => console.log('it runs'))
  : setTimeout(look, 20);
look();\n`;
/** Starts the program above and waits, as npm does it. */
const STARTER = `require('child_process').spawn(process.execPath, ['app.js', process.argv[2]], { stdio: 'inherit' }); setInterval(() => {}, 1000);\n`;
const PROJECT = {
  ...FILES,
  'site.html': '<h1>Hello</h1>\n',
  'app.js': APP,
  'starter.js': STARTER,
  'make.js': `require('fs').writeFileSync('made.html', 'made'); console.log('made it');\n`,
  'wrong.js': `console.log('before'); console.error('\\u001b[31mit is broken\\u001b[0m'); process.exit(3);\n`,
  'many.js': `for (let n = 1; n <= 500; n++) console.log('line ' + n + '.');\n`,
};

class Bench {
  readonly site: Site;
  /** What the programs of the PC were asked to do. */
  readonly did: string[][] = [];
  constructor(site: Site) {
    this.site = site;
  }
  get c(): Coordinator {
    return this.site.c;
  }
  get root(): string {
    return this.site.p.root;
  }
  feature(id: string, open: string, run: string, state = 'try'): void {
    this.c.engine.db.run(
      `insert into features(id, title, finish_card, try_say, try_steps, try_cmd, try_open, state, round) values(?, ?, 'C1', 'Have a look.', '["Look."]', ?, ?, ?, 1)`,
      id,
      `The ${id}`,
      run,
      open,
      state,
    );
  }
  async press(name: string, feature: string, more: object = {}): Promise<any> {
    const said = await ask(this.c.port, `/o/${name}`, { key: this.c.keys.owner, body: { feature, ...more } });
    equal(said.status, 200, JSON.stringify(said.body));
    return said.body;
  }
  async picture(): Promise<any> {
    return (await ask(this.c.port, '/o/picture', { key: this.c.keys.owner })).body;
  }
  async shown(id: string): Promise<ShownFeature> {
    return (await this.picture()).features.find((feature: ShownFeature) => feature.id === id);
  }
  /** Until the page shows this state. */
  async until(id: string, ...states: string[]): Promise<NonNullable<ShownFeature['now']>> {
    for (let n = 0; ; n++) {
      const { now } = await this.shown(id);
      if (now && states.includes(now.state)) return now;
      if (n > 1000) throw new Error(`${id} is ${JSON.stringify(now)}`);
      await new Promise((go) => setTimeout(go, 20));
    }
  }
  async number(file: string): Promise<number> {
    let text = '';
    while (!text.endsWith('.')) {
      text = await readFile(path.join(this.root, file), 'utf8').catch(() => '');
      await new Promise((go) => setTimeout(go, 20));
    }
    return Number(text.slice(0, -1));
  }
  /** A new version of the project that does not reach the folder of the owner, who has changed a file there. */
  async behind(files: Record<string, string>): Promise<void> {
    await put(this.root, { 'cli.js': '// my own change\n' });
    await this.land(files);
  }
  async land(files: Record<string, string>): Promise<void> {
    const { vault, engine } = this.c,
      main = await vault.main(),
      sha = await this.site.commit(files);
    equal(await vault.move(main, sha), 'moved');
    engine.noteMain(sha, this.site.now);
    // The merge line may have looked between these two. Then it takes this for the work of somebody else, and stops.
    await this.c.line.tick();
    this.c.line.go();
  }
}
const withBench =
  (work: (b: Bench) => Promise<void>, more: { files?: Record<string, string>; answerMs?: number } = {}) =>
  async (): Promise<void> => {
    const site = await Site.make({ ...PROJECT, ...more.files }),
      b = new Bench(site);
    try {
      await site.start({
        answerMs: more.answerMs ?? 60_000,
        programs: {
          open: async (what) => void b.did.push(['open', what]),
          show: async (folder, file) => void b.did.push(['show', folder, ...(file ? [file] : [])]),
          window: async (command, dir) => void b.did.push(['window', command, dir]),
        },
      });
      await site.until(() => !!site.c.engine.db.text('main'));
      await work(b);
    } finally {
      await site.end();
    }
  };
const answers = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const line = connect(port, '127.0.0.1', () => (line.destroy(), done(true))).on('error', () => done(false));
  });
const runs = (id: number): boolean => {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
};

describe('trying what was built', { concurrency: 4 }, () => {
  test(
    'a file is opened from the folder of the owner',
    withBench(async (b) => {
      b.feature('page', 'site.html', '');
      deepEqual((await b.shown('page')).try, { say: 'Have a look.', steps: ['Look.'], open: 'site.html', run: '', place: path.join(b.root, 'site.html') });
      deepEqual(await b.press('try/open', 'page'), { ok: true });
      const now = await b.until('page', 'opened');
      deepEqual([now.copy, now.old, now.text], [false, false, '']);
      deepEqual(b.did, [['open', path.join(b.root, 'site.html')]]);
      equal((await b.shown('page')).state, 'try', 'this is no answer');
    }),
  );

  test(
    'nothing is opened that is not built, or that the feature does not have',
    withBench(async (b) => {
      b.feature('later', 'site.html', '', 'building');
      b.feature('plain', '', '');
      for (const [name, feature] of [
        ['try/open', 'later'],
        ['try/open', 'plain'],
        ['try/run', 'plain'],
        ['try/open', 'nobody'],
        ['try/stop', 'plain'],
      ] as const)
        equal((await b.press(name, feature)).code, 'NOT_OPEN', `${name} ${feature}`);
      deepEqual(b.did, []);
    }),
  );

  test(
    'a command that makes the file runs first, and has to end well',
    withBench(async (b) => {
      b.feature('made', 'made.html', 'node make.js');
      b.feature('wrong', 'site.html', 'node wrong.js');
      await b.press('try/open', 'made');
      await b.until('made', 'opened');
      deepEqual(b.did, [['open', path.join(b.root, 'made.html')]]);
      await b.press('try/open', 'wrong');
      const now = await b.until('wrong', 'failed');
      match(now.text, /ended with an error/);
      equal(now.output, 'before\nit is broken');
      equal(b.did.length, 1);
    }),
  );

  test(
    'a web app is opened as soon as it answers, and stops with everything it has started',
    withBench(async (b) => {
      const port = await freePort(),
        address = `http://127.0.0.1:${port}/start`;
      b.feature('app', address, `node starter.js ${port}`);
      await b.press('try/open', 'app');
      match((await b.until('app', 'starting')).text, /^$/);
      const id = await b.number('app.pid');
      deepEqual(b.did, []);
      await put(b.root, { go: '' });
      const now = await b.until('app', 'running');
      match(now.output, /one moment no CI/);
      deepEqual(b.did, [['open', address]]);

      await b.press('try/open', 'app');
      deepEqual(b.did, [
        ['open', address],
        ['open', address],
      ]);
      ok(runs(id), 'it still runs, and only its page was opened again');

      equal((await b.press('feature', 'app', { round: 1, works: true })).ok, true);
      ok(await answers(port), 'an answer does not stop it');
      deepEqual(await b.press('try/stop', 'app'), { ok: true });
      equal((await b.shown('app')).now, null);
      deepEqual([await answers(port), runs(id)], [false, false]);
    }),
  );

  test(
    'what still runs ends with the crew',
    withBench(async (b) => {
      const port = await freePort();
      b.feature('app', '', `node starter.js ${port}`);
      await put(b.root, { go: '' });
      await b.press('try/run', 'app');
      const id = await b.number('app.pid');
      await b.c.stop();
      deepEqual([await answers(port), runs(id)], [false, false]);
    }),
  );

  test(
    'a program that never answers shows what it has printed, and is still opened if it answers late',
    withBench(
      async (b) => {
        const port = await freePort();
        b.feature('app', `http://localhost:${port}/`, `node app.js ${port}`);
        await b.press('try/open', 'app');
        const now = await b.until('app', 'silent');
        match(now.text, new RegExp(`Nothing answers at localhost:${port}`));
        await b.number('app.pid');
        deepEqual(b.did, []);
        await put(b.root, { go: '' });
        await b.until('app', 'running');
        equal(b.did.length, 1);
      },
      { answerMs: 50 },
    ),
  );

  test(
    'a program that ends before it answers, and an address that is taken',
    withBench(async (b) => {
      const port = await freePort();
      b.feature('wrong', `http://127.0.0.1:${port}/`, 'node wrong.js');
      await b.press('try/open', 'wrong');
      const now = await b.until('wrong', 'failed');
      match(now.text, /ended before/);
      match(now.output, /it is broken/);

      b.feature('app', `http://127.0.0.1:${port}/`, `node app.js ${port}`);
      await put(b.root, { go: '' });
      await b.press('try/open', 'app');
      await b.until('app', 'running');
      await b.press('try/open', 'wrong');
      equal((await b.until('wrong', 'failed')).text, `“The app” still runs at 127.0.0.1:${port}. Stop it first.`);

      const other = await freePort(),
        server = (await import('node:http')).createServer().listen(other, '127.0.0.1');
      try {
        b.feature('third', `http://127.0.0.1:${other}/`, 'node make.js');
        await b.press('try/open', 'third');
        const taken = await b.until('third', 'failed');
        equal(taken.text, `Something else already runs at 127.0.0.1:${other}. Stop it first.`);
        equal(taken.output, '', 'it was not even started');
      } finally {
        server.close();
      }
    }),
  );

  test(
    'the output of a command comes to the page, its last 200 lines, or it runs in a window of its own',
    withBench(async (b) => {
      b.feature('many', '', 'node many.js');
      await b.press('try/run', 'many');
      const { output, text } = await b.until('many', 'ended'),
        lines = output.split('\n');
      deepEqual([lines.length, lines[0], lines.at(-1), text], [200, 'line 301.', 'line 500.', '']);
      await b.press('try/run', 'many', { window: true });
      await b.until('many', 'opened');
      deepEqual(b.did, [['window', 'node many.js', b.root]]);
    }),
  );

  test(
    'started again, the first one ends',
    withBench(async (b) => {
      const port = await freePort();
      b.feature('app', '', `node app.js ${port}`);
      await b.press('try/run', 'app');
      const first = await b.number('app.pid');
      await put(b.root, { 'app.pid': '' });
      await b.press('try/run', 'app');
      const second = await b.number('app.pid');
      ok(first !== second);
      deepEqual([runs(first), runs(second)], [false, true]);
    }),
  );

  test(
    'a folder that is behind is left alone: a copy of the newest version is opened, and the page says so',
    withBench(async (b) => {
      b.feature('page', 'site.html', '');
      b.feature('app', '', 'node make.js');
      await b.behind({ 'site.html': 'new', 'lib/new.js': '' });
      await b.press('try/open', 'page');
      const now = await b.until('page', 'opened');
      equal(now.copy, true);
      const file = b.did[0]![1]!;
      ok(file.startsWith(path.join(b.root, '.cardcrew', 'try')), file);
      equal(await readFile(file, 'utf8'), 'new');
      equal(await readFile(path.join(b.root, 'site.html'), 'utf8'), PROJECT['site.html']);
      equal(await readFile(path.join(b.root, 'cli.js'), 'utf8'), '// my own change\n');
      await b.press('try/run', 'app');
      equal((await b.until('app', 'ended')).copy, true);
      equal(await readFile(path.join(path.dirname(file), 'made.html'), 'utf8'), 'made');
    }),
  );

  test(
    'a copy gets its packages if the folders need them',
    withBench(async (b) => {
      const { engine } = b.c;
      engine.useCommands({ setup: `node -e "require('fs').writeFileSync('packages.txt', '')"`, check: '', start: '' }, b.site.now);
      engine.noteProject(true, false, b.site.now, true);
      b.feature('app', '', `node -e "console.log(require('fs').existsSync('packages.txt'))"`);
      await b.behind({ 'site.html': 'new' });
      await b.press('try/run', 'app');
      equal((await b.until('app', 'ended')).output, 'true');
    }),
  );

  test(
    'the page says when a newer version has come while something runs',
    withBench(async (b) => {
      b.feature('app', '', `node app.js ${await freePort()}`);
      await b.press('try/run', 'app');
      equal((await b.until('app', 'running')).old, false);
      await b.land({ 'site.html': 'newer' });
      equal((await b.until('app', 'running')).old, true);
    }),
  );

  test(
    'a file that leads out of the project, has become another kind, or is gone is not opened',
    withBench(async (b) => {
      const outside = path.join(b.site.p.base, 'outside');
      await mkdir(outside);
      await put(outside, { 'x.html': '' });
      await symlink(outside, path.join(b.root, 'out'), windows ? 'junction' : 'dir');
      await mkdir(path.join(b.root, 'folder.html'));
      b.feature('out', 'out/x.html', '');
      b.feature('folder', 'folder.html', '');
      b.feature('gone', 'gone.html', '');
      b.feature('program', 'app.js', '');
      for (const [id, why] of [
        ['out', /leads out of your project/],
        ['folder', /not a file that is only shown/],
        ['gone', /is not there/],
        ['program', /not a file that is only shown/],
      ] as const) {
        await b.press('try/open', id);
        match((await b.until(id, 'failed')).text, why);
      }
      deepEqual(b.did, []);
      await b.press('try/folder', 'out');
      await b.press('try/folder', 'gone');
      deepEqual(b.did, [
        ['show', b.root],
        ['show', b.root],
      ]);
    }),
  );

  test(
    'the folder is shown with the file marked',
    withBench(async (b) => {
      b.feature('page', 'lib/words.js', '', 'works');
      b.feature('app', `http://127.0.0.1:3000/`, 'node app.js 3000');
      await b.press('try/folder', 'page');
      await b.press('try/folder', 'app');
      deepEqual(b.did, [
        ['show', b.root, path.join(b.root, 'lib', 'words.js')],
        ['show', b.root],
      ]);
      equal((await b.shown('app')).try.place, b.root);
    }),
  );

  test(
    'new packages are installed in the folder of the owner first',
    withBench(async (b) => {
      const { engine } = b.c;
      engine.useCommands(
        { setup: `node -e "console.log('installing'); require('fs').writeFileSync('installed.txt', '')"`, check: CHECK, start: '' },
        b.site.now,
      );
      b.feature('app', '', `node -e "console.log(require('fs').existsSync('installed.txt'))"`);
      equal((await b.picture()).packages.state, 'fine');
      await b.land({ 'package.json': '{"name":"x","dependencies":{"left-pad":"1.0.0"}}' });
      await b.press('try/run', 'app');
      const now = await b.until('app', 'failed');
      deepEqual([now.packages, now.output], [true, '']);
      match(now.text, /new packages/);
      const { packages, needs } = await b.picture();
      equal(packages.state, 'missing');
      ok(needs.some(({ kind }: { kind: string }) => kind === 'packages'));
      deepEqual(await b.press('folder/setup', ''), { ok: true });
      await b.site.until(() => b.c.packages.shown.state === 'fine');
      equal(
        (await b.picture()).needs.some(({ kind }: { kind: string }) => kind === 'packages'),
        false,
      );
      await b.press('try/run', 'app');
      equal((await b.until('app', 'ended')).output, 'true');
      equal((await b.press('folder/setup', '')).code, 'NOT_OPEN');
    }),
  );

  test(
    'after an installation it shows whether new folders find the packages there, before a chat runs into it',
    withBench(async (b) => {
      const { engine } = b.c;
      const setup = `node -e "require('fs').writeFileSync('installed.txt', '')"`,
        check = `node -e "require('fs').readFileSync('installed.txt')"`;
      engine.useCommands({ setup, check, start: '' }, b.site.now);
      await b.land({ 'package.json': '{"name":"x","dependencies":{"left-pad":"1.0.0"}}' });
      await b.site.until(() => b.c.packages.shown.state === 'missing');
      equal(engine.db.number('setup_always'), 0);
      deepEqual(await b.press('folder/setup', ''), { ok: true });
      await b.site.until(() => !!engine.db.number('setup_always'));
      equal(engine.db.number('broken'), 0);
    }),
  );
  test(
    'packages that cannot be installed: the page shows why',
    withBench(async (b) => {
      b.c.engine.useCommands({ setup: 'node wrong.js', check: '', start: '' }, b.site.now);
      await b.land({ 'package.json': '{"name":"x","dependencies":{"left-pad":"1.0.0"}}' });
      await b.site.until(() => b.c.packages.shown.state === 'missing');
      await b.press('folder/setup', '');
      await b.site.until(() => b.c.packages.shown.state === 'failed');
      match(b.c.packages.shown.output, /it is broken/);
      deepEqual(await b.press('folder/setup', ''), { ok: true }, 'it can be tried again');
    }),
  );

  test(
    'what the finish card leaves for a later stage stands beside the feature, and so does what was reported',
    withBench(async (b) => {
      b.feature('app', '', '');
      const { db } = b.c.engine;
      db.run("update features set said = 'What I did: I typed 5.'");
      db.run("insert into tries(card, try, chat, sha, note, at) values('C1', 1, 'A', '', 'All wired.\nNOT YET: the volumes, stage 2 uses them', 5)");
      db.run(
        "insert into reviews(card, try, chat, sha, verdict, text, at) values('C1', 1, 'B', '', 'approve', 'Line 4: fine\nNOT YET: the volumes, stage 2 uses them', 6)",
      );
      const shown = await b.shown('app');
      deepEqual(shown.notYet, ['the volumes, stage 2 uses them']);
      equal(shown.said, 'What I did: I typed 5.');
    }),
  );
});
