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
import type { Coordinator } from '../src/coordinator/coordinator.ts';
import { projectId, stateRoot } from '../src/shared/state.ts';
import { CHECK, FILES } from './crew.ts';
import { git, put, read, windows } from './repo.ts';

const execute = promisify(execFile);

class Desk {
  readonly base: string;
  readonly root: string;
  readonly home: string;
  said = '';
  questions: string[] = [];
  /** The addresses that were opened in the browser. */
  opened: string[] = [];
  site: Coordinator | null = null;
  constructor(base: string) {
    this.base = base;
    this.root = path.join(base, "Zoë's own project");
    this.home = path.join(base, 'the hôme');
  }
  /** answers: what the owner types, one after the other. After the last one nobody is there. */
  async up(args: string[] = [], ...answers: string[]): Promise<number> {
    this.said = '';
    this.questions = [];
    const code = await up({
      root: this.root,
      home: this.home,
      args,
      github: async () => false,
      open: async (address) => void this.opened.push(address),
      say: (text) => void (this.said += `${text}\n`),
      ask: async (question) => (this.questions.push(question), answers.shift() ?? null),
      started: (site) => (this.site = site),
    });
    return code;
  }
  async stop(): Promise<void> {
    await this.site?.stop();
    this.site = null;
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
    'a project with a check: one question, then the crew runs, and git sees nothing of it',
    withDesk(async (desk) => {
      await desk.project();
      equal(await desk.up([], ''), 0);
      equal(desk.questions.length, 1);
      match(desk.said, /Check: +npm test/);
      match(desk.said, /check passes/i);
      match(desk.said, /Keep this window open\. Run the same command again to come back\./);
      equal(desk.command('check'), 'npm test');
      equal(desk.opened.length, 1);
      match(desk.opened[0]!, new RegExp(`^http://127\\.0\\.0\\.1:${desk.site!.port}/#[\\w-]+$`));
      ok(!desk.opened[0]!.includes(desk.site!.keys.owner), 'the browser writes addresses into its history');
      const page = await fetch(desk.opened[0]!);
      match(await page.text(), /<title>/);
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
      deepEqual(desk.questions, []);

      // After a stop it goes on at the same port, without a question.
      const { port } = site!;
      await desk.stop();
      equal(await desk.up(), 0);
      deepEqual([desk.site!.port, desk.questions], [port, []]);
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
    'a plain folder: the first version is shown, and nothing is saved without a yes',
    withDesk(async (desk) => {
      await put(desk.root, { 'a.txt': 'a\n', '.env': 'x\n', 'node_modules/x/a.js': '1\n', 'my.pem': 'x\n' });
      for (const answers of [[], ['no']]) {
        equal(await desk.up([], ...answers), 1);
        match(desk.said, /\.env[^]*my\.pem[^]*node_modules\//);
        deepEqual((await readdir(desk.root)).toSorted(), ['.env', 'a.txt', 'my.pem', 'node_modules']);
      }
      equal(await desk.up([], 'y', ''), 0);
      equal(await git(desk.root, 'ls-files'), '.gitignore\na.txt');
      match(desk.said, /no check/i);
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
    'the owner changes the commands',
    withDesk(async (desk) => {
      await desk.project();
      equal(await desk.up([], 'change', '', CHECK, '-'), 0);
      deepEqual(
        ['setup', 'check', 'start'].map((name) => desk.command(name)),
        ['', CHECK, ''],
      );
      await desk.stop();
      equal(await desk.up(['--yes', '--check', `${CHECK} again`, '--start', 'node cli.js']), 0);
      deepEqual([desk.command('check'), desk.command('start')], [`${CHECK} again`, 'node cli.js']);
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
      equal(await desk.up(['--check', check], '', 'yes'), 0);
      match(desk.questions[1]!, /private\.txt/);
      match(desk.said, /Every chat and its AI provider can read/);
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
