// What happens while a check runs, or while a hand-in is on its way through git.
import { equal } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { lock } from '../src/coordinator/rules/cards.ts';
import { CHECK, fine } from './crew.ts';
import { withSite, type Chat, type Site } from './site.ts';
import { M } from './world.ts';

const C1 = { kind: 'work', what: 'C1', try: 1 } as const;

describe('a late hand-in', { concurrency: 2, timeout: 60_000 }, () => {
  /** The chat has lost its card, because it was silent. While its hand-in gets a name in the vault, another card lands that changes this file. */
  const whileLanding = async (site: Site, file: string): Promise<any> => {
    const { engine, vault } = site.c;
    site.use(CHECK);
    site.card('C1', ['feat/a.js'], CHECK, { rely_on: ['cli.js'] });
    const maple = await site.join();
    await maple.say('next');
    const { start } = await vault.startCommit('C1', 1);
    for (let n = 0; n < 21; n++) engine.tick((site.now += M));
    equal(engine.reclaim(maple.id, 'C1', 1, null, site.now).ok, true);

    const other = await site.commit({ [file]: "console.log('something else');\n" }),
      keep = vault.keep.bind(vault);
    vault.keep = async (...what) => {
      site.card('C2', [file], CHECK, { state: 'merging', try: 1, sha: other, worker: 'X', approver: 'Y' });
      lock(engine.db, 'C2');
      engine.db.run("insert into line(card, try, sha, state) values('C2', 1, ?, 'waiting')", other);
      engine.changed();
      await site.until(() => site.state_('C2') === 'done');
      return keep(...what);
    };
    const { said } = await maple.say('submit', { job: C1, sha: await site.commit({ 'feat/a.js': fine }, start) });
    return said.result;
  };
  test(
    'does not count if a file that it relies on changes at that moment',
    withSite(async (site) => equal((await whileLanding(site, 'cli.js')).code, 'STALE')),
  );
  test(
    'is kept then, and the next chat goes on from it',
    withSite(async (site) => {
      await whileLanding(site, 'cli.js');
      const { db } = site.c.engine;
      equal(db.list("select resume_sha from cards where id = 'C1'")[0], db.list("select sha from saved where card = 'C1'").at(-1));
    }),
  );
});

describe('a check stops when its chat no longer has the card', { concurrency: 4, timeout: 60_000 }, () => {
  const ways: Record<string, (site: Site, maple: Chat, sha: string) => unknown> = {
    'because it gives the card back': (_site, maple, sha) => maple.say('giveback', { job: C1, sha, text: 'It is too hard.' }),
    'because the owner takes the card back': ({ c, now }) => c.engine.takeBack('C1', null, now),
    'because the owner removes the chat': ({ c, now }, maple) => c.engine.removeChat(maple.id, null, now),
    'because a repair of main needs the file': (site) => {
      site.c.engine.mainBroken('red', site.now);
      site.card('R1', ['feat/a.js'], CHECK, { repair: 1 });
      site.c.engine.clearWay('C1', 1, null, site.now);
    },
  };
  for (const [why, leaves] of Object.entries(ways))
    test(
      why,
      withSite(async (site) => {
        const { runner, vault } = site.c,
          folder = path.join(site.p.root, '.cardcrew', 'work', 'C1-1-review');
        site.card('C1', ['feat/a.js'], 'sleep 30');
        const maple = await site.join();
        await maple.say('next');
        const { start } = await vault.startCommit('C1', 1),
          sha = await site.commit({ 'feat/a.js': fine }, start);
        await maple.say('submit', { job: C1, sha });
        await site.until(() => runner.state('C1 1')?.state === 'running');
        await leaves(site, maple, sha);
        await site.until(() => !runner.state('C1 1') && !existsSync(folder), 5);
        equal(site.c.engine.db.count("select count(*) from saved where card = 'C1' and sha = ?", sha), 1, 'its work is on record');
      }),
    );
});
