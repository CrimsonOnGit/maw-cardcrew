import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Runner, type Job, type Options } from '../src/coordinator/runner.ts';
import { freePort } from './ports.ts';
import { put, windows } from './repo.ts';

const LONG = 60_000,
  ENDLESS = 'node -e "setInterval(() => {}, 1000)"';

class Bench {
  readonly dir: string;
  readonly runner: Runner;
  constructor(dir: string, options: Options) {
    this.dir = dir;
    this.runner = new Runner(options);
  }
  run(id: string, cmd: string, more: Partial<Job> = {}): void {
    this.runner.run({ id, cmd, dir: this.dir, limitMs: LONG, ...more });
  }
  is(id: string): string | undefined {
    return this.runner.state(id)?.state;
  }
  async until(id: string, ...states: string[]): Promise<void> {
    await until(() => states.includes(this.is(id) ?? 'gone'), `${id} is ${this.is(id)}`);
  }
  /** Waits until a check is over, and returns how. */
  async over(id: string): Promise<{ state: string; output: string; seconds: number }> {
    await this.until(id, 'passed', 'failed', 'timeout');
    return this.runner.state(id)!;
  }
  /** Runs this in a coordinator of its own. */
  other(code: string, env = process.env): ChildProcess {
    const start = `import { existsSync } from 'node:fs'; import { setTimeout as sleep } from 'node:timers/promises';
      const load = (file) => import(${JSON.stringify(`${pathToFileURL(process.cwd()).href}/`)} + file), { Runner } = await load('src/coordinator/runner.ts');\n`;
    return spawn(process.execPath, ['--input-type=module', '-e', start + code], { cwd: this.dir, env, stdio: ['ignore', 'pipe', 'inherit'] });
  }
  pid(file: string): Promise<number> {
    return pidIn(path.join(this.dir, file));
  }
}
async function textOf(child: ChildProcess): Promise<string> {
  let text = '';
  child.stdout!.on('data', (part) => (text += part));
  await once(child, 'close');
  return text;
}
async function until(what: () => boolean, message = 'it never came to that'): Promise<void> {
  for (const end = performance.now() + 20_000; !what(); await sleep(10)) if (performance.now() > end) throw new Error(message);
}
async function pidIn(file: string): Promise<number> {
  let text = '';
  for (const end = performance.now() + 20_000; !text.endsWith('.'); await sleep(10)) {
    if (performance.now() > end) throw new Error(`${file} was never written`);
    text = await readFile(file, 'utf8').catch(() => '');
  }
  return parseInt(text);
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
const withBench =
  (work: (bench: Bench) => Promise<void>, options: Options = {}): (() => Promise<void>) =>
  async () => {
    const dir = path.join(await mkdtemp(path.join(tmpdir(), 'crew é ')), "Zoë's 100% test");
    await mkdir(dir);
    // A program that writes its number into a file and never ends, and one that starts it and may leave.
    await put(dir, {
      'stay.cjs': "require('fs').writeFileSync(process.argv[2], process.pid + '.'); setInterval(() => {}, 1000);",
      'start.cjs': `const child = require('child_process').spawn('node stay.cjs ' + process.argv[2], { shell: true, stdio: process.argv[4] ?? 'ignore' });
        const wait = setInterval(() => { if (!require('fs').existsSync(process.argv[2])) return; if (process.argv[3] === 'leave') process.exit(); clearInterval(wait); setInterval(() => {}, 1000); }, 20);`,
      'serve.cjs':
        "require('net').createServer().on('error', (e) => { console.log(e.code); process.exit(1); }).listen(+process.argv[2], '127.0.0.1', () => setTimeout(() => process.exit(), 700));",
    });
    const bench = new Bench(dir, options);
    try {
      await work(bench);
    } finally {
      await bench.runner.end();
      await rm(path.dirname(dir), { recursive: true, force: true, maxRetries: 20 });
    }
  };

describe('one check', { concurrency: 4, timeout: 40_000 }, () => {
  test(
    'once everything has ended, nothing new begins',
    withBench(async (b) => {
      await b.runner.end();
      b.run('late', 'echo x > made.txt');
      equal(await b.runner.over('late'), null);
      equal(b.is('late'), undefined);
      ok(!existsSync(path.join(b.dir, 'made.txt')));
    }),
  );
  test(
    'it passes or fails, and its output is kept as it came',
    withBench(async (b) => {
      b.run('good', `echo "Zoë's"; node -e 'console.error("2: \\\\ $HOME *")'; echo three`);
      b.run('bad', 'echo no; exit 3');
      b.run('typo', 'nosuchprogram --x');
      b.run('two lines', 'false\necho second\n');
      const good = await b.over('good');
      deepEqual([good.state, good.output], ['passed', "Zoë's\n2: \\ $HOME *\nthree\n"]);
      const bad = await b.over('bad');
      deepEqual([bad.state, bad.output], ['failed', 'no\n']);
      const typo = await b.over('typo');
      equal(typo.state, 'failed');
      match(typo.output, /nosuchprogram.*not found/);
      equal((await b.over('two lines')).output, 'second\n');
      b.run('slow', 'sleep 0.8');
      ok((await b.over('slow')).seconds >= 1);
      equal(b.is('nobody knows it'), undefined);
    }),
  );
  test(
    'it runs in its folder, with the tools that every project may use',
    withBench(async (b) => {
      b.run('a', "ls | grep stay | sed 's/stay/found/' && git --version && node -p 'process.cwd()'");
      const { state, output } = await b.over('a');
      equal(state, 'passed', output);
      match(output, /^found\.cjs\ngit version .*\n.*Zoë's 100% test\n$/);
    }),
  );
  test(
    'ls, grep and the like are there, even if only git itself can be found on this PC',
    { skip: !windows && 'only on Windows' },
    withBench(async (b) => {
      const other = b.other(
        `const runner = new Runner();
        runner.run({ id: 'a', cmd: 'ls | grep stay', dir: process.cwd(), limitMs: 60000 });
        console.log(JSON.stringify([await runner.over('a')]));`,
        {
          ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$/i.test(name))),
          PATH: path.join(process.env.ProgramFiles!, 'Git', 'cmd'),
        },
      );
      const [only] = JSON.parse(await textOf(other)) as { state: string; output: string }[];
      deepEqual([only?.state, only?.output], ['passed', 'stay.cjs\n']);
    }),
  );
  test(
    'nobody types anything into it',
    withBench(async (b) => {
      b.run('a', 'read answer || echo nobody; cat; echo end');
      equal((await b.over('a')).output, 'nobody\nend\n');
    }),
  );
  test(
    'it sees only the variables that every program needs, and those that the owner has added',
    withBench(
      async (b) => {
        process.env.SECRET = 'do not tell';
        process.env.DATABASE = 'sqlite';
        b.run('a', "node -p 'JSON.stringify(process.env)'");
        const { output } = await b.over('a'),
          seen = JSON.parse(output) as Record<string, string>;
        ok(!output.includes('do not tell'));
        deepEqual([seen.CI, seen.DATABASE, seen.SECRET, seen.NOT_SET], ['1', 'sqlite', undefined, undefined]);
        const names = Object.keys(seen).map((name) => name.toLowerCase());
        for (const name of ['SystemRoot', 'LOCALAPPDATA', 'TEMP', 'ProgramData', 'PATHEXT'])
          if (process.env[name]) ok(names.includes(name.toLowerCase()), name);
        ok(seen.PATH && (seen.HOME ?? seen.USERPROFILE));
      },
      { variables: ['DATABASE', 'NOT_SET'] },
    ),
  );
  test(
    'places of its own come before those that the owner has set',
    withBench(
      async (b) => {
        process.env.PLACES = 'mine';
        const print = "node -p 'JSON.stringify([process.env.PLACES, process.env.OTHERS])'";
        b.run('a', print, { places: { PLACES: 'first', OTHERS: 'alone' } });
        b.run('b', print);
        deepEqual(JSON.parse((await b.over('a')).output), [`first${path.delimiter}mine`, 'alone']);
        deepEqual(JSON.parse((await b.over('b')).output), ['mine', null]);
      },
      { variables: ['PLACES'] },
    ),
  );
  test(
    'the end of a very long output is kept, and nobody else has to wait meanwhile',
    withBench(async (b) => {
      let longest = 0,
        last = performance.now();
      const clock = setInterval(() => {
        longest = Math.max(longest, performance.now() - last);
        last = performance.now();
      }, 5);
      b.run('a', `node -e 'const text = "€".repeat(66); for (let n = 0; n < 400000; n++) require("fs").writeSync(1, text)'; echo the end`);
      const { state, output } = await b.over('a');
      clearInterval(clock);
      equal(state, 'passed');
      ok(output.endsWith('€the end\n') && output.length > 80_000 && output.length < 100_000, `${output.length} characters`);
      ok(!output.includes('\ufffd'));
      ok(longest < 500, `everything stood still for ${longest | 0} ms`);
    }),
  );
  test(
    'the last words of a check that ends at once are not lost',
    withBench(async (b) => {
      await put(b.dir, { long: `${'x'.repeat(50_000)}\n` });
      const ids = Array.from({ length: 24 }, (_, n) => `${n}`);
      for (const id of ids) b.run(id, 'cat long');
      for (const id of ids) equal((await b.over(id)).output.length, 50_001);
    }),
  );
  test(
    'a folder that is not there is a failure with a reason',
    withBench(async (b) => {
      b.run('a', 'echo x', { dir: path.join(b.dir, 'gone') });
      const { state, output } = await b.over('a');
      equal(state, 'failed');
      match(output, /gone/);
    }),
  );
});

describe('nothing is left running', { concurrency: 4, timeout: 40_000 }, () => {
  test(
    'a check that never ends is gone after the limit, with everything it has started',
    withBench(async (b) => {
      b.run('a', 'echo begun; node start.cjs child stay', { limitMs: 2500 });
      const child = await b.pid('child');
      ok(alive(child));
      const { state, output, seconds } = await b.over('a');
      deepEqual([state, output], ['timeout', 'begun\n']);
      ok(seconds >= 2 && seconds < 5, `${seconds} s`);
      ok(!alive(child));
    }),
  );
  test(
    'a program that a finished check has left behind is ended too, whether it holds the output or not',
    withBench(async (b) => {
      for (const output of ['ignore', 'inherit']) {
        b.run(output, `node start.cjs ${output} leave ${output}; echo done`);
        const child = await b.pid(output),
          result = await b.over(output);
        deepEqual([result.state, result.output], ['passed', 'done\n']);
        ok(!alive(child), output);
      }
    }),
  );
  test(
    'a check that nobody waits for any more is gone within a second and reports nothing',
    withBench(async (b) => {
      b.run('a', 'node start.cjs child stay');
      const child = await b.pid('child'),
        start = performance.now(),
        over = b.runner.over('a'),
        stopped = b.runner.stop('a');
      equal(b.is('a'), undefined);
      equal(await over, null);
      await stopped;
      ok(!alive(child));
      ok(performance.now() - start < 1000, `it took ${(performance.now() - start) | 0} ms`);
      await sleep(100);
      equal(b.is('a'), undefined);
      await b.runner.stop('never there');
    }),
  );
  test(
    'one that has not started yet, or is just starting, can be stopped as well',
    withBench(
      async (b) => {
        b.run('first', 'echo x > first; sleep 5');
        b.run('second', 'node stay.cjs second');
        await b.runner.stop('second');
        await b.runner.stop('first');
        b.run('third', 'echo x');
        equal((await b.over('third')).state, 'passed');
        await sleep(300);
        ok(!existsSync(path.join(b.dir, 'second')));
        ok(!existsSync(path.join(b.dir, 'first')));
      },
      { atOnce: 1 },
    ),
  );
  test(
    'when the coordinator itself is killed, its checks end as well',
    { skip: !windows && 'Linux has no such safety net' },
    withBench(async (b) => {
      const other = b.other("new Runner().run({ id: 'a', cmd: 'node start.cjs child stay', dir: process.cwd(), limitMs: 60000 });"),
        child = await b.pid('child');
      other.kill('SIGKILL');
      await once(other, 'exit');
      await until(() => !alive(child), 'the check goes on');
    }),
  );
  test(
    'when the coordinator ends in the usual way, its checks end as well',
    withBench(async (b) => {
      const other = b.other(`new Runner().run({ id: 'a', cmd: 'node start.cjs child stay', dir: process.cwd(), limitMs: 60000 });
          setInterval(() => existsSync('child') && process.exit(), 20);`),
        child = await b.pid('child');
      if (other.exitCode === null) await once(other, 'exit');
      await until(() => !alive(child), 'the check goes on');
    }),
  );
  test(
    'if somebody ends the program that holds the checks, a check has failed and not passed, and the next one runs',
    { skip: !windows && 'only on Windows' },
    withBench(async (b) => {
      const other = b.other(`const runner = new Runner(), { keeperId } = await load('src/shared/keeper.ts');
        runner.run({ id: 'a', cmd: 'node start.cjs child stay', dir: process.cwd(), limitMs: 60000 });
        while (!existsSync('child')) await sleep(20);
        process.kill(keeperId());
        const first = await runner.over('a');
        runner.run({ id: 'b', cmd: 'node start.cjs later leave; echo fine', dir: process.cwd(), limitMs: 60000 });
        console.log(JSON.stringify([first, await runner.over('b')]));`);
      const [first, next] = JSON.parse(await textOf(other)) as { state: string; output: string }[];
      equal(first?.state, 'failed');
      match(first.output, /ended from outside/);
      deepEqual([next?.state, next?.output], ['passed', 'fine\n']);
      ok(!alive(await b.pid('later')));
    }),
  );
  test(
    'on a PC that does not allow such a program, checks run and end all the same',
    { skip: !windows && 'only on Windows' },
    withBench(async (b) => {
      const other = b.other(`const real = process.env.SystemRoot, runner = new Runner();
        process.env.SystemRoot = 'C:/nowhere';
        runner.run({ id: 'a', cmd: 'echo fine', dir: process.cwd(), limitMs: 60000 });
        const first = await runner.over('a');
        process.env.SystemRoot = real;
        runner.run({ id: 'b', cmd: 'node start.cjs child stay', dir: process.cwd(), limitMs: 1500 });
        console.log(JSON.stringify([first, await runner.over('b'), (await load('src/shared/keeper.ts')).keeperId() ?? 'none']));`);
      const [first, next, id] = JSON.parse(await textOf(other)) as [Record<string, string>, Record<string, string>, string];
      deepEqual([first.state, first.output, next.state], ['passed', 'fine\n', 'timeout']);
      equal(id, 'none', 'it is not tried again for every check');
      ok(!alive(await b.pid('child')));
    }),
  );
  test(
    'a check is ended there too if the programs of Windows are not on the path',
    { skip: !windows && 'only on Windows' },
    withBench(async (b) => {
      const other = b.other(
        `const real = process.env.SystemRoot, runner = new Runner();
        process.env.SystemRoot = 'C:/nowhere';
        runner.run({ id: 'a', cmd: 'echo fine', dir: process.cwd(), limitMs: 60000 });
        await runner.over('a');
        process.env.SystemRoot = real;
        runner.run({ id: 'b', cmd: 'node stay.cjs child', dir: process.cwd(), limitMs: 1500 });
        console.log(JSON.stringify(await runner.over('b')));`,
        {
          SystemRoot: process.env.SystemRoot,
          TEMP: process.env.TEMP,
          PATH: [path.join(process.env.ProgramFiles!, 'Git', 'cmd'), path.dirname(process.execPath)].join(';'),
        },
      );
      const late = setTimeout(() => other.kill(), 15_000);
      equal((JSON.parse(await textOf(other)) as { state: string }).state, 'timeout');
      clearTimeout(late);
      ok(!alive(await b.pid('child')));
    }),
  );
  test(
    'the program that holds the checks answers even if nothing else goes on, and nobody waits for it once it has ended',
    { skip: !windows && 'only on Windows' },
    withBench(async (b) => {
      const other = b.other(`const { hold, keeperId } = await load('src/shared/keeper.ts'), { spawn } = await import('node:child_process');
        const start = () => { const child = spawn(process.execPath, ['stay.cjs', 'x'], { stdio: 'ignore' }); child.unref(); return child.pid; };
        const first = await hold(start()), second = await hold(start()), answers = [await first()];
        process.kill(keeperId());
        await sleep(500);
        console.log(JSON.stringify([...answers, await second()]));`);
      equal(await textOf(other), '[true,false]\n');
    }),
  );
  test(
    'if a check cannot even be prepared, it has failed with a reason, and the coordinator goes on',
    withBench(async (b) => {
      const nothing = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^path$/i.test(name))),
        other = b.other(
          `const runner = new Runner();
        runner.run({ id: 'a', cmd: 'echo x', dir: process.cwd(), limitMs: 60000 });
        console.log(JSON.stringify([await runner.over('a')]));`,
          { ...nothing, PATH: path.join(b.dir, 'nothing') },
        );
      const [only] = JSON.parse(await textOf(other)) as { state: string; output: string }[];
      equal(only?.state, 'failed');
      match(only.output, /ENOENT|not found/);
    }),
  );
});

describe('many checks', { concurrency: 4, timeout: 40_000 }, () => {
  test(
    'with a limit of 2 a third one waits, and the merge line overtakes',
    withBench(
      async (b) => {
        b.run('one', ENDLESS);
        b.run('two', ENDLESS);
        b.run('three', 'echo 3 >> order');
        b.run('four', 'echo 4 >> order');
        b.run('line', 'echo line >> order', { front: true });
        b.run('line 2', 'echo line 2 >> order', { front: true });
        await b.until('one', 'running');
        await b.until('two', 'running');
        await sleep(300);
        deepEqual(
          ['three', 'four', 'line', 'line 2'].map((id) => b.is(id)),
          ['waiting', 'waiting', 'waiting', 'waiting'],
        );
        await b.runner.stop('one');
        await b.over('four');
        equal(await readFile(path.join(b.dir, 'order'), 'utf8'), 'line\nline 2\n3\n4\n');
        equal(b.is('two'), 'running');
        b.run('five', ENDLESS);
        b.run('six', 'echo x');
        await b.until('five', 'running');
        equal(b.is('six'), 'waiting');
        b.runner.atOnce = 3;
        await b.over('six');
      },
      { atOnce: 2 },
    ),
  );
  test(
    'a job that must be alone waits until nothing runs, and nothing begins beside it',
    withBench(
      async (b) => {
        b.run('one', ENDLESS);
        await b.until('one', 'running');
        b.run('alone', ENDLESS, { alone: true, front: true });
        b.run('two', 'echo x', { front: true });
        await sleep(200);
        deepEqual([b.is('alone'), b.is('two')], ['waiting', 'waiting']);
        await b.runner.stop('one');
        await b.until('alone', 'running');
        await sleep(200);
        equal(b.is('two'), 'waiting');
        await b.runner.stop('alone');
        equal((await b.over('two')).state, 'passed');
      },
      { atOnce: 3 },
    ),
  );
  test('half of the processor cores are used, but at least one', () => {
    equal(new Runner().atOnce, Math.max(1, Math.floor(availableParallelism() / 2)));
    equal(new Runner({ atOnce: 0 }).atOnce, 1);
  });
  test(
    'the time limit starts when the check does, not while it waits',
    withBench(
      async (b) => {
        b.run('one', 'sleep 2');
        b.run('two', 'echo x', { limitMs: 1500 });
        await b.until('one', 'running');
        await sleep(1600);
        ok(b.is('one') !== 'running' || (b.is('two') === 'waiting' && b.runner.state('two')!.seconds >= 2));
        ok((await b.over('one')).seconds >= 2);
        equal((await b.over('two')).state, 'passed');
      },
      { atOnce: 1 },
    ),
  );
  test('time in which the PC has slept does not count', async () => {
    let slept = 0;
    await withBench(
      async (b) => {
        b.run('a', 'node -e "setTimeout(() => {}, 1800)"', { limitMs: 30_000 });
        await b.until('a', 'running');
        slept = 8 * 60 * 60_000;
        const { state, seconds } = await b.over('a');
        equal(state, 'passed');
        ok(seconds < 30, `${seconds} s`);
      },
      { now: () => performance.now() + slept },
    )();
  });
  test(
    'the same check started again replaces the old one',
    withBench(async (b) => {
      b.run('a', 'node stay.cjs child');
      const child = await b.pid('child');
      b.run('a', 'echo new');
      const { state, output } = await b.over('a');
      deepEqual([state, output], ['passed', 'new\n']);
      await until(() => !alive(child));
    }),
  );
  test(
    'two checks that need the same port are found out, and then run one after the other',
    withBench(
      async (b) => {
        const port = await freePort(),
          other = path.join(path.dirname(b.dir), 'other');
        // Whoever gets the port keeps it until the other one has met it, however late that one starts.
        const meet = `const net = require('net'), port = +process.argv[2];
          net.createServer(() => process.exit()).on('error', () => net.connect(port, '127.0.0.1', () => process.exit(1))).listen(port, '127.0.0.1');`;
        for (const dir of [b.dir, other]) await put(dir, { 'meet.cjs': meet });
        equal(await b.runner.sideBySide('echo fine', [b.dir, other], LONG), true);
        equal(b.runner.atOnce, 4);
        equal(await b.runner.sideBySide(`node meet.cjs ${port}`, [b.dir, other], LONG), false);
        equal(b.runner.atOnce, 1);
        equal(b.runner.state('side by side 0'), undefined);
        equal(await b.runner.sideBySide('echo x > ran', [b.dir, other], LONG), true);
        ok(!existsSync(path.join(b.dir, 'ran')), 'with one at a time there is nothing to find out');
        for (const id of ['1', '2', '3']) b.run(id, `node serve.cjs ${port}`);
        for (const id of ['1', '2', '3']) equal((await b.over(id)).state, 'passed');
      },
      { atOnce: 4 },
    ),
  );
});
