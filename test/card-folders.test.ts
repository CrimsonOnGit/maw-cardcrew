// The folders of cards go when nobody needs them any more, and never before the work in them is safe.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { readdir, truncate } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fine } from './crew.ts';
import { FakeChat } from './fake-chat.ts';
import { folder, inTime, untouched } from './minutes.ts';
import { windows } from './repo.ts';
import type { Site } from './site.ts';

/** One chat builds C1, another one reviews it, and it lands. */
async function landed(site: Site): Promise<FakeChat> {
  site.card('C1', ['feat/a.js', 'big/']);
  const maple = await FakeChat.join(site, { files: () => ({ 'feat/a.js': fine }) }),
    birch = await FakeChat.join(site, { files: () => ({}) });
  const built = maple.live(() => site.state_('C1') === 'done');
  await site.until(() => site.state_('C1') !== 'ready');
  await Promise.all([built, birch.live(() => site.state_('C1') === 'done')]);
  return maple;
}
const saved = (site: Site): string[] => site.c.engine.db.list("select sha from saved where card = 'C1'");

describe('the folders of finished cards', { concurrency: 4, timeout: 180_000 }, () => {
  test(
    'they go one hour after the card is done, with everything beside them',
    inTime(async (site, clock) => {
      await landed(site);
      const names = async (): Promise<string[]> => (await readdir(path.join(site.p.root, '.cardcrew', 'work'))).sort();
      deepEqual(await names(), ['C1-1', 'C1-1-review']);
      await untouched(folder(site, 'C1-1'));
      await untouched(folder(site, 'C1-1-review'));
      await clock.minutes(57);
      ok(existsSync(folder(site, 'C1-1')), 'not yet');
      await clock.minutes(6);
      deepEqual(await names(), []);
      deepEqual(saved(site), [], 'it is part of the project, so there is nothing to save');
    }),
  );
  test(
    'work that is on no record yet is saved first',
    inTime(async (site, clock) => {
      const maple = await landed(site);
      await maple.write({ 'feat/a.js': `${fine}// better\n` }, folder(site, 'C1-1'));
      await untouched(folder(site, 'C1-1'));
      await clock.minutes(63);
      ok(!existsSync(folder(site, 'C1-1')));
      const [sha, ...more] = saved(site);
      deepEqual(more, []);
      equal((await site.c.vault.run(['cat-file', 'blob', `${sha}:feat/a.js`])).out.toString(), `${fine}// better\n`);
      const names = (await site.c.vault.run(['for-each-ref', '--format=%(refname)'])).out.toString();
      ok(names.includes(`refs/crew/C1/1/${sha}`), 'git may not delete it');
    }),
  );
  test(
    'a folder in which somebody still works stays, and so does one with a file that cannot be saved',
    inTime(async (site, clock) => {
      const maple = await landed(site),
        dir = folder(site, 'C1-1');
      await untouched(dir);
      await maple.write({ 'notes.txt': 'just now\n' }, dir);
      await clock.minutes(63);
      ok(existsSync(dir), 'it was changed a moment ago');
      await maple.write({ 'big/film.bin': '' }, dir);
      await truncate(path.join(dir, 'big/film.bin'), 51 * 1024 * 1024);
      await untouched(dir);
      await clock.minutes(3);
      ok(existsSync(path.join(dir, 'big/film.bin')));
    }),
  );
  test(
    'a folder that a program still uses stays whole, and goes once it is free',
    { skip: !windows && 'only Windows holds a folder like that' },
    inTime(async (site, clock) => {
      await landed(site);
      const dir = folder(site, 'C1-1'),
        program = spawn(process.execPath, ['-e', "process.stdin.resume(); console.log('ready')"], { cwd: dir, stdio: ['pipe', 'pipe', 'inherit'] });
      await once(program.stdout, 'data');
      await untouched(dir);
      await clock.minutes(63);
      ok(existsSync(path.join(dir, 'feat/a.js')));
      program.stdin.end();
      await once(program, 'exit');
      await clock.minutes(1);
      ok(!existsSync(dir));
      deepEqual(saved(site), []);
    }),
  );
  test(
    'an open card keeps the folders of all its tries',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      await untouched(folder(site, 'C1-1'));
      await clock.minutes(90);
      equal(site.state_('C1'), 'ready');
      ok(existsSync(folder(site, 'C1-1')));
    }),
  );
});
