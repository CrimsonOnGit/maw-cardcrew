// The start command: from a folder to a running crew, and nothing without a yes.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { up } from '../src/cli/up.ts';
import { Coordinator } from '../src/coordinator/coordinator.ts';
import { projectId, stateRoot } from '../src/shared/state.ts';
import { ask } from './ask.ts';
import { CHECK, FILES } from './crew.ts';
import { git, put, read, windows } from './repo.ts';

const execute = promisify(execFile);

interface Page {
  picture: () => Promise<any>;
  press: (name: string, body?: object) => Promise<any>;
}

class Desk {
  readonly base: string;
  readonly root: string;
  readonly home: string;
  said = '';
  /** The addresses that were opened in the browser. */
  opened: string[] = [];
  site: Coordinator | null = null;
  running: { stop: () => Promise<void> } | null = null;
  steady?: () => Promise<boolean>;
  constructor(base: string) {
    this.base = base;
    this.root = path.join(base, "Zoë's own project");
    this.home = path.join(base, 'the hôme');
  }
  async up(args: string[] = []): Promise<number> {
    this.said = '';
    return up({
      root: this.root,
      home: this.home,
      args,
      github: async () => false,
      ...(this.steady ? { steady: this.steady } : {}),
      open: async (address) => void this.opened.push(address),
      say: (text) => void (this.said += `${text}\n`),
      started: (running) => {
        this.running = running;
        if (running instanceof Coordinator) this.site = running;
      },
    });
  }
  /** What the page does with the last address that was opened: it signs in, and has its key from then on. */
  async signIn(): Promise<Page> {
    const { port, hash } = new URL(this.opened.at(-1)!),
      { body } = await ask(Number(port), '/sign-in', { body: { ticket: hash.slice(1) } });
    const key = body.key as string;
    return {
      picture: async () => (await ask(Number(port), '/o/picture', { key })).body,
      press: async (name, more = {}) => (await ask(Number(port), `/o/${name}`, { key, body: more })).body,
    };
  }
  async stop(): Promise<void> {
    await this.running?.stop();
    this.running = this.site = null;
  }
  /** A project that git knows. */
  async project(files: Record<string, string> = { ...FILES, 'package.json': JSON.stringify({ scripts: { test: CHECK } }) }): Promise<void> {
    await put(this.root, files);
    await git(this.root, 'init', '-q', '-b', 'main');
    await git(this.root, 'config', 'core.autocrlf', 'false');
    await git(this.root, 'add', '-A');
    await git(this.root, 'commit', '-qm', 'start');
  }
  command(name: string): string {
    return this.site!.engine.db.text(name);
  }
}
const withDesk = (work: (desk: Desk) => Promise<void>) => async (): Promise<void> => {
  const desk = new Desk(await mkdtemp(path.join(tmpdir(), 'crew é ')));
  await mkdir(desk.root);
  try {
    await work(desk);
  } finally {
    await desk.stop();
    await rm(desk.base, { recursive: true, force: true, maxRetries: 10 });
  }
};

describe('the start command', { concurrency: 4 }, () => {
  test(
    'a project with a check: the page asks for a yes to the commands, and git sees nothing of it',
    withDesk(async (desk) => {
      await desk.project();
      equal(await desk.up(), 0);
      match(desk.said, /in your browser/);
      match(desk.said, /Keep this window open\. Run the same command again to come back\./);
      equal(desk.opened.length, 1);
      match(desk.opened[0]!, new RegExp(`^http://127\\.0\\.0\\.1:${desk.site!.port}/#[\\w-]+$`));
      ok(!desk.opened[0]!.includes(desk.site!.keys.owner), 'the browser writes addresses into its history');
      const page = await fetch(desk.opened[0]!);
      match(await page.text(), /<title>/);
      const { picture, press } = await desk.signIn(),
        { setup } = await picture();
      deepEqual([setup.state, setup.commands], ['ask', { setup: '', check: 'npm test', start: '' }]);
      equal(desk.command('check'), '', 'not before the yes');
      await press('commands', setup.commands);
      await desk.site!.setup.over();
      equal((await picture()).setup.found.state, 'green');
      equal(desk.command('check'), 'npm test');
      equal(await git(desk.root, 'status', '--porcelain', '--untracked-files=all'), '');
      const { stdout } = await execute('sh', ['-c', './.cardcrew/crew help'], { cwd: desk.root });
      match(stdout, /The commands of the crew/);
      match(await read(desk.root, '.cardcrew/crew'), /runtime\/0\.1\.0\//);

      // A second one starts nothing new.
      const { site } = desk;
      equal(await desk.up(), 0);
      match(desk.said, /already runs/);
      equal(desk.site, site);
      equal(desk.opened.length, 2, 'its page comes back');
      ok(desk.opened[1] !== desk.opened[0]);

      // After a stop it goes on at the same port, without a question.
      const { port } = site!;
      await desk.stop();
      equal(await desk.up(), 0);
      equal(desk.site!.port, port);
      equal((await (await desk.signIn()).picture()).setup.state, 'ready');
    }),
  );

  test(
    'if another program has taken the port meanwhile, the crew moves and says so',
    withDesk(async (desk) => {
      await desk.project();
      await desk.up(['--yes']);
      const { port } = desk.site!;
      await desk.stop();
      const other = http.createServer((_, answer) => answer.end('hello'));
      await new Promise<void>((done) => other.listen(port, '127.0.0.1', done));
      try {
        equal(await desk.up(), 0);
        ok(desk.site!.port !== port);
        match(desk.said, new RegExp(`Another program uses port ${port}`));
        equal(JSON.parse(await read(desk.root, '.cardcrew/where.json')).port, desk.site!.port);
      } finally {
        other.close();
      }
    }),
  );

  test(
    'a plain folder: the page shows the first version, and nothing is saved without a yes',
    withDesk(async (desk) => {
      await put(desk.root, { 'a.txt': 'a\n', '.env': 'x\n', 'node_modules/x/a.js': '1\n', 'my.pem': 'x\n' });
      const listed = async (): Promise<string[]> => (await readdir(desk.root)).toSorted();
      let over = desk.up();
      while (!desk.opened.length) await new Promise((go) => setTimeout(go, 20));
      let page = await desk.signIn(),
        { first } = await page.picture();
      deepEqual([first.files, first.count], [['.gitignore', 'a.txt'], 2]);
      deepEqual(
        first.left.map(({ path }: { path: string }) => path),
        ['.env', 'my.pem', 'node_modules/'],
      );
      await desk.stop();
      equal(await over, 0);
      deepEqual(await listed(), ['.env', 'a.txt', 'my.pem', 'node_modules']);

      over = desk.up();
      while (desk.opened.length < 2) await new Promise((go) => setTimeout(go, 20));
      page = await desk.signIn();
      const said = desk.said;
      equal(await desk.up(), 0);
      match(desk.said, /already runs/, 'also while it waits for the first version');
      equal(desk.opened.length, 3);
      desk.said = said;
      await put(desk.root, { 'b.txt': 'b\n' });
      const answer = await page.press('first-version');
      deepEqual([answer.ok, answer.text], [false, 'The folder has changed in the meantime. Please look again.']);
      deepEqual((await page.picture()).first.files, ['.gitignore', 'a.txt', 'b.txt']);
      equal((await page.press('request', { text: 'too early' })).ok, undefined);
      await rm(path.join(desk.root, 'b.txt'));
      equal((await page.press('first-version/look')).ok, true);
      equal((await page.picture()).first.count, 2);
      equal((await page.press('first-version')).ok, true);
      equal(await over, 0);
      equal(await git(desk.root, 'ls-files'), '.gitignore\na.txt');
      const picture = await page.picture();
      deepEqual([picture.first, picture.setup.state], [null, 'ask'], 'the same page goes on, with the same key');
      equal(desk.opened.length, 3, 'no second page');
    }),
  );

  test(
    'without the page nobody can be asked, so it says what to add',
    withDesk(async (desk) => {
      await put(desk.root, { 'a.txt': 'a\n' });
      equal(await desk.up(['--no-page']), 1);
      match(desk.said, /--yes/);
      deepEqual(await readdir(desk.root), ['a.txt']);
      await git(desk.root, 'init', '-q', '-b', 'main');
      await git(desk.root, 'add', '-A');
      await git(desk.root, 'commit', '-qm', 'start');
      equal(await desk.up(['--no-page']), 1);
      match(desk.said, /--yes/);
      equal(await desk.up(['--no-page', '--yes']), 0);
      await desk.stop();
      equal(await desk.up(['--no-page']), 0, 'nothing is left to ask');
      deepEqual(desk.opened, []);
    }),
  );

  test(
    'an empty folder works too',
    withDesk(async (desk) => {
      equal(await desk.up(['--yes']), 0);
      equal(await git(desk.root, 'rev-list', '--count', 'HEAD'), '1');
      ok(await desk.site!.vault.main());
    }),
  );

  test(
    'the commands can be given at the start',
    withDesk(async (desk) => {
      await desk.project();
      equal(await desk.up(['--yes', '--check', `${CHECK} again`, '--start', 'node cli.js']), 0);
      match(desk.said, /Check: +node check\.js again/);
      match(desk.said, /check passes/i);
      deepEqual([desk.command('check'), desk.command('start')], [`${CHECK} again`, 'node cli.js']);
      await desk.stop();
      equal(await desk.up(['--check', CHECK]), 0);
      const { setup } = await (await desk.signIn()).picture();
      deepEqual([setup.state, setup.commands], ['ask', { setup: '', check: CHECK, start: 'node cli.js' }], 'without --yes the page asks');
      await desk.stop();
      equal(await desk.up(), 0);
      equal((await (await desk.signIn()).picture()).setup.commands.check, `${CHECK} again`, 'a question that nobody has answered is over');
      await desk.stop();
      equal(await desk.up(['--yes', '--no-check']), 0);
      equal(desk.command('check'), '');
      equal(await desk.up(['--wrong']), 1);
      match(desk.said, /--wrong/);
    }),
  );

  test(
    'a check that fails: the crew starts, and the planner gets the repair',
    withDesk(async (desk) => {
      await desk.project();
      equal(await desk.up(['--yes', '--check', 'echo so red; exit 1']), 0);
      match(desk.said, /check fails[^]*so red[^]*planner/i);
      equal(desk.site!.engine.db.number('broken'), 1);
    }),
  );

  test(
    'an ignored file that the check needs is named, and copied only after a yes',
    withDesk(async (desk) => {
      await desk.project();
      await put(desk.root, { 'private.txt': 'made up\n' });
      const check = `node -e "require('fs').readFileSync('private.txt')"`;
      equal(await desk.up(['--yes', '--check', check]), 0);
      match(desk.said, /private\.txt/);
      equal(desk.site!.engine.db.number('broken'), 1, 'a yes to everything is no yes to this');
      await desk.stop();
      equal(await desk.up(['--yes', '--copy', 'private.txt']), 0);
      equal(desk.site!.engine.db.number('broken'), 0);
    }),
  );

  test(
    'the crew stays on its branch',
    withDesk(async (desk) => {
      await desk.project();
      await desk.up(['--yes']);
      await desk.stop();
      await git(desk.root, 'switch', '-qc', 'idea');
      equal(await desk.up(), 0);
      match(desk.said, /works on the branch main.*idea/s);
      equal(desk.site!.parts.branch, 'main');
    }),
  );

  test(
    'if the programs that come with Git do not start, it says so and begins nothing',
    withDesk(async (desk) => {
      await desk.project();
      desk.steady = async () => false;
      equal(await desk.up(), 1);
      match(desk.said, /Git do not start[^]*Restart your PC/);
      deepEqual([desk.running, desk.opened, existsSync(desk.home)], [null, [], false]);
    }),
  );
  test(
    'a folder that cannot be used',
    withDesk(async (desk) => {
      desk.root === '' || (await rm(desk.root, { recursive: true }));
      equal(await desk.up(['--yes']), 1);
      match(desk.said, /no such folder/i);
      equal(existsSync(desk.home), false);
    }),
  );
});

test(
  'the real command sets up the sample project, with no git settings at all',
  withDesk(async (desk) => {
    await cp(path.join(import.meta.dirname, '..', 'samples', 'converter', 'start'), desk.root, { recursive: true });
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: path.join(desk.base, 'none'),
      GIT_CONFIG_NOSYSTEM: '1',
      LOCALAPPDATA: desk.home,
      HOME: windows ? process.env.HOME : desk.home,
    };
    const main = path.join(import.meta.dirname, '..', 'src', 'cli', 'main.ts');
    const child = spawn(process.execPath, [main, 'up', '--yes', '--no-page'], { cwd: desk.root, env, stdio: ['ignore', 'pipe', 'inherit'] }),
      over = new Promise((done) => child.once('close', done));
    try {
      let said = '';
      await new Promise<void>((done, fail) => {
        child.stdout.on('data', (part: Buffer) => /Keep this window open/.test((said += part)) && done());
        child.on('exit', () => fail(new Error(`it ended:\n${said}`)));
      });
      match(said, /Check: +npm test/);
      match(said, /check passes/i);
      const again = await execute(process.execPath, [main, 'up'], { cwd: desk.root, env });
      match(again.stdout, /already runs/);
      const state = path.join(stateRoot(process.platform, env, windows ? undefined : desk.home), await projectId(desk.root));
      equal(typeof JSON.parse(await readFile(path.join(state, 'start.json'), 'utf8')).port, 'number');
    } finally {
      child.kill();
      await over;
    }
  }),
);
