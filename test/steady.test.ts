// Windows only: one small program of Git Bash is always there, because all others can fail for good if nobody is.
import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { Steady } from '../src/shared/steady.ts';
import { windows } from './repo.ts';

const alive = (id: number): boolean => {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
};
async function until(what: () => boolean, message: string): Promise<void> {
  for (const end = performance.now() + 20_000; !what(); await sleep(10)) if (performance.now() > end) throw new Error(message);
}
/** A program of its own that uses it, says its number, and goes on with this. */
async function other(more: string): Promise<{ child: ChildProcess; id: number }> {
  const load = (file: string): string => `await import(${JSON.stringify(pathToFileURL(path.resolve('src/shared', file)).href)})`,
    code = `const { steady, steadyId } = ${load('steady.ts')}, { startCommand, environment } = ${load('command.ts')};\n${more}`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }),
    [line] = (await once(createInterface(child.stdout!), 'line')) as [string];
  return { child, id: Number(line) };
}
const SAY = 'await steady(); console.log(steadyId());';

describe('the program that is always there', { concurrency: 4, timeout: 90_000, skip: !windows && 'only on Windows' }, () => {
  test('it is one for all, and does not keep MAW Cardcrew from ending', async () => {
    const { child, id } = await other(
        'const all = await Promise.all([steady(), steady()]), id = steadyId(); await steady(); console.log(all.every(Boolean) && id === steadyId() ? id : 0);',
      ),
      ended = child.exitCode ?? (await once(child, 'exit'))[0];
    ok(id > 0);
    equal(ended, 0);
    await until(() => !alive(id), 'it is still there');
  });
  test('it ends when MAW Cardcrew crashes', async () => {
    const { child, id } = await other(`${SAY} setInterval(() => {}, 1000);`);
    ok(alive(id));
    child.kill('SIGKILL');
    await until(() => !alive(id), 'it is still there');
  });
  test('every command of the project finds it there', async () => {
    const { child, id } = await other(
      `await startCommand('exit 0', process.cwd(), environment()).ended; console.log(steadyId()); setInterval(() => {}, 1000);`,
    );
    ok(alive(id));
    child.kill();
  });
  test('if somebody ends it, the next one takes its place', async () => {
    const one = Steady.ofGit();
    try {
      equal(await one.ready(), true);
      const first = one.id!;
      process.kill(first);
      await until(() => one.id !== undefined && one.id !== first, 'nobody came');
      equal(await one.ready(), true);
      notEqual(one.id, first);
      ok(alive(one.id!));
    } finally {
      await one.end();
    }
    equal(one.id, undefined);
  });
  test('one that fails or hangs is no reason to wait for ever, and is not started again and again', async () => {
    let started = 0;
    const program = (code: string) => async (): Promise<[string, string[]]> => (started++, [process.execPath, ['-e', code]]);
    const broken = new Steady(program('process.exit(1)')),
      silent = new Steady(program('setInterval(() => {}, 1000)'), 500);
    deepEqual(await Promise.all([broken.ready(), silent.ready()]), [false, false]);
    await sleep(500);
    equal(started, 2);
    deepEqual([broken.id, silent.id], [undefined, undefined]);
    // It answers and ends: another one comes, but not one after the other without a pause.
    started = 0;
    const brief = new Steady(program("process.stdin.once('data', (all) => process.stdout.write(all, () => process.exit()))"));
    equal(await brief.ready(), true);
    await sleep(800);
    equal(started, 1);
    await until(() => started === 2, 'nobody came');
    await brief.end();
    const missing = new Steady(() => Promise.reject(new Error('there is no Git')));
    equal(await missing.ready(), false);
  });
});

test('on other systems nothing is needed', { skip: windows && 'not on Windows' }, async () => {
  const { steady, steadyId } = await import('../src/shared/steady.ts');
  equal(await steady(), true);
  equal(steadyId(), undefined);
});
