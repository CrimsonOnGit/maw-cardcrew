// Once a minute MAW Cardcrew looks after the chats: whoever still works keeps the job, and the work of a silent one is saved.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { rm, truncate, utimes } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { wrong } from './crew.ts';
import { FakeChat } from './fake-chat.ts';
import { folder, inTime, type Clock } from './minutes.ts';
import type { Site } from './site.ts';

/** An edit from a time before the chat fell silent. */
const old = async (file: string): Promise<void> => utimes(file, new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
/** How many minutes go by until the card is back. */
async function untilBack(site: Site, clock: Clock, card: string, before?: () => Promise<unknown>): Promise<number> {
  for (let n = 1; n <= 40; n++) {
    await clock.minutes(1, before);
    if (site.state_(card) === 'ready') return n;
  }
  return Infinity;
}
/** Something goes wrong with the files of this card, for as long as the answer is true. */
function unreadable(site: Site, card: string, still: () => boolean = () => true): void {
  const { side } = site.c,
    saved = side.saved!.bind(side);
  side.saved = async (id, round) => {
    if (id === card && still()) throw new Error('nobody can read this');
    return saved(id, round);
  };
}

describe('once a minute', { concurrency: 4, timeout: 180_000 }, () => {
  test(
    'the work of a silent chat is saved after 20 to 22 minutes, and the next chat goes on from it',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = folder(site, 'C1-1');
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong }, dir);
      await old(path.join(dir, 'feat/a.js'));
      const minutes = await untilBack(site, clock, 'C1');
      ok(minutes >= 20 && minutes <= 22, `${minutes} minutes`);
      ok(site.c.engine.db.list("select resume_sha from cards where id = 'C1'")[0]);
      const birch = await FakeChat.join(site);
      await FakeChat.join(site, { role: 'planner' }); // somebody has to be left who can review it
      const job = await birch.say('next');
      match(job, /\nIt already contains the work of an earlier try\. Go on from there\.\n/);
      ok(!job.includes('were not saved'), job);
      match(await maple.say('submit'), /^C1 went back to the others\. Your work is saved, and the next chat can use it\.\n/);
    }),
  );
  test(
    'a chat whose files change keeps its card, and after two hours the owner hears of it',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = folder(site, 'C1-1');
      await maple.say('next');
      let n = 0;
      const edit = (): Promise<void> => maple.write({ 'feat/a.js': `${wrong}// ${++n}\n` }, dir);
      await clock.minutes(119, edit);
      deepEqual([site.state_('C1'), site.c.engine.asks(clock.now()).slow], ['working', []]);
      await clock.minutes(3, edit);
      deepEqual([site.state_('C1'), site.c.engine.asks(clock.now()).slow], ['working', ['C1']]);
    }),
  );
  test(
    'a chat that only asks again and again loses its card after 20 to 22 minutes',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      match(await maple.say('next'), /^JOB for \S+: card C1,/);
      const minutes = await untilBack(site, clock, 'C1', () => maple.say('next'));
      ok(minutes >= 20 && minutes <= 22, `${minutes} minutes`);
    }),
  );
  test(
    'a planner that writes its file keeps its job, and one that is silent loses it',
    inTime(async (site, clock) => {
      const cedar = await FakeChat.join(site, { role: 'planner' }),
        has = (): boolean => site.c.engine.db.has("select 1 from jobs where kind = 'plan'");
      site.c.engine.request('A converter for lengths', false, clock.now());
      match(await cedar.say('next'), /^PLAN JOB/);
      let n = 0;
      await clock.minutes(45, () => cedar.write({ [`.cardcrew/notes/${cedar.short}-plan.json`]: `{ "cards": [] } ${' '.repeat(++n)}` }, site.p.root));
      ok(has());
      await old(path.join(site.p.root, `.cardcrew/notes/${cedar.short}-plan.json`));
      await clock.minutes(23);
      ok(!has());
    }),
  );
  test(
    'a PC that sleeps for eight hours takes nothing from anybody, even if an idle chat is the first to ask',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      await maple.say('next');
      await clock.minutes(10);
      clock.ahead += 8 * 3600;
      await birch.say('next');
      equal(site.state_('C1'), 'working');
      await clock.minutes(8);
      equal(site.state_('C1'), 'working');
      deepEqual(site.c.engine.asks(clock.now()).slow, []);
      const more = await untilBack(site, clock, 'C1');
      ok(more >= 2 && more <= 4, `${more} minutes`);
    }),
  );
  test(
    'a file that is written while the work is being saved stops the take-back',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site),
        dir = folder(site, 'C1-1'),
        { side } = site.c,
        saved = side.saved!.bind(side);
      await maple.say('next');
      let asked = 0;
      side.saved = async (...what) => {
        const work = await saved(...what);
        if (!asked++) await maple.write({ 'feat/a.js': wrong }, dir);
        return work;
      };
      await clock.minutes(25);
      deepEqual([asked, site.state_('C1')], [1, 'working']);
    }),
  );
  test(
    'what is missing beside the project is put back',
    inTime(async (site, clock) => {
      const command = path.join(site.p.root, '.cardcrew', 'crew');
      ok(existsSync(command));
      await rm(command);
      await clock.minutes(1);
      ok(existsSync(command));
    }),
  );
});

describe('work that cannot be saved as a whole', { concurrency: 4, timeout: 180_000 }, () => {
  const behind = (site: Site): unknown[] =>
    site.c.engine.db
      .all<{ card: string; try: number; files: string; unread: number }>('select card, try, files, unread from behind order by card')
      .map(({ card, try: round, files, unread }) => [card, round, JSON.parse(files), unread]);

  test(
    'files that are not on the card or too large are named on it, and the next chat hears where they lie',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js', 'big/']);
      const maple = await FakeChat.join(site),
        dir = folder(site, 'C1-1');
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong, 'helper.js': '//\n', 'big/film.bin': '' }, dir);
      await truncate(path.join(dir, 'big/film.bin'), 51 * 1024 * 1024);
      for (const file of ['feat/a.js', 'big/film.bin']) await old(path.join(dir, file));
      await untilBack(site, clock, 'C1');
      deepEqual(behind(site), [['C1', 1, ['big/film.bin', 'helper.js'], 0]]);
      const birch = await FakeChat.join(site);
      await FakeChat.join(site, { role: 'planner' });
      match(
        await birch.say('next'),
        /\nThese files of an earlier try were not saved, because they are not on the card or cannot be part of the project: big\/film\.bin, helper\.js\. They still lie in \.cardcrew\/work\/C1-1\. Take over by hand what you need\.\n/,
      );
    }),
  );
  test(
    'a chat that gives its card back leaves such files too',
    inTime(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await FakeChat.join(site); // somebody else could do it
      await maple.say('next');
      await maple.write({ 'helper.js': '//\n' }, folder(site, 'C1-1'));
      await maple.note('I do not know how');
      await maple.say('giveback');
      equal(site.state_('C1'), 'ready');
      deepEqual(behind(site), [['C1', 1, ['helper.js'], 0]]);
    }),
  );
  test(
    'trouble with one card does not keep the cards of other silent chats',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      site.card('C2', ['feat/b.js']);
      const chats = [await FakeChat.join(site), await FakeChat.join(site), await FakeChat.join(site)];
      await chats[0]!.say('next');
      await chats[1]!.say('next');
      deepEqual([site.state_('C1'), site.state_('C2')], ['working', 'working']);
      let broken = true;
      unreadable(site, 'C1', () => broken);
      await clock.minutes(23);
      deepEqual([site.state_('C1'), site.state_('C2')], ['working', 'ready']);
      equal(site.errors.length, 1, 'once is enough');
      broken = false;
      await clock.minutes(1);
      equal(site.state_('C1'), 'ready');
      deepEqual(behind(site), []);
      site.errors.length = 0;
    }),
  );
  test(
    'a card that gives way to a repair leaves its work and names the rest',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      await maple.write({ 'feat/a.js': wrong, 'helper.js': '//\n' }, folder(site, 'C1-1'));
      site.card('R1', ['feat/a.js'], undefined, { repair: 1 });
      await clock.minutes(1);
      equal(site.state_('C1'), 'ready');
      ok(site.c.engine.db.list("select resume_sha from cards where id = 'C1'")[0]);
      deepEqual(behind(site), [['C1', 1, ['helper.js'], 0]]);
    }),
  );
  test(
    'files that nobody can read for ten minutes stay where they are, and the card goes on',
    inTime(async (site, clock) => {
      site.card('C1', ['feat/a.js']);
      const maple = await FakeChat.join(site);
      await maple.say('next');
      unreadable(site, 'C1');
      const minutes = await untilBack(site, clock, 'C1');
      ok(minutes >= 30 && minutes <= 33, `${minutes} minutes`);
      deepEqual(behind(site), [['C1', 1, [], 1]]);
      ok(site.c.engine.db.has("select 1 from touched where card = 'C1' and chat = ?", maple.me), 'it may have changed something');
      equal(site.c.engine.db.count('select lost_jobs from chats where id = ?', maple.me), 0);
      const birch = await FakeChat.join(site);
      await FakeChat.join(site, { role: 'planner' });
      match(await birch.say('next'), /\nThe files of an earlier try could not be read\. Whatever it changed still lies in \.cardcrew\/work\/C1-1\.\n/);
      site.errors.length = 0;
    }),
  );
});
