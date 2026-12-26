// Once a minute MAW Cardcrew looks after the chats: whoever still works keeps the job, and the work of a silent one is saved.
import { equal, match, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { CHECK, wrong } from './crew.ts';
import { soon } from './desk.ts';
import { FakeChat } from './fake-chat.ts';
import { Site } from './site.ts';

/** Minutes go by. Each time this is done before. */
type Minutes = (count: number, before?: () => Promise<void>) => Promise<void>;
const whole = (work: (site: Site, minutes: Minutes) => Promise<void>) => async (): Promise<void> => {
  const site = await Site.make();
  let ahead = 0;
  try {
    await site.startWhole({ waits: () => 1, now: () => Date.now() / 1000 + ahead });
    site.use(CHECK);
    await work(site, async (count, before) => {
      for (let n = 0; n < count; n++) {
        await before?.();
        ahead += 60;
        site.c.minute();
        await soon(100);
      }
    });
  } finally {
    await site.end();
  }
};

describe('once a minute', { concurrency: 3, timeout: 180_000 }, () => {
  test(
    'the work of a silent chat is saved, and the next chat goes on from it',
    whole(async (site, minutes) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = path.join(site.p.root, '.cardcrew/work/C1-1');
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong }, dir);
      const old = new Date(Date.now() - 3_600_000);
      await utimes(path.join(dir, 'feat/a.js'), old, old);
      await minutes(22);
      await site.until(() => site.state_('C1') === 'ready');
      ok(site.c.engine.db.list("select resume_sha from cards where id = 'C1'")[0]);
      const birch = await FakeChat.join(site);
      await FakeChat.join(site, { role: 'planner' }); // somebody has to be left who can review it
      match(await birch.say('next'), /\nIt already contains the work of an earlier try\. Go on from there\.\n/);
      match(await maple.say('submit'), /^C1 went back to the others\. Your work is saved, and the next chat can use it\.\n/);
    }),
  );
  test(
    'a chat whose files change keeps its card',
    whole(async (site, minutes) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = path.join(site.p.root, '.cardcrew/work/C1-1');
      await maple.say('next');
      let n = 0;
      await minutes(25, () => maple.write({ 'feat/a.js': `${wrong}// ${++n}\n` }, dir));
      equal(site.state_('C1'), 'working');
    }),
  );
  test(
    'what is missing beside the project is put back',
    whole(async (site, minutes) => {
      const command = path.join(site.p.root, '.cardcrew', 'crew');
      ok(existsSync(command));
      await rm(command);
      await minutes(1);
      await site.until(() => existsSync(command), 5);
    }),
  );
});
