// What a planner reads and sends, with the real command and the real check of a plan.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { FakeChat } from './fake-chat.ts';
import { card, copy, example, PROOF, TRY } from './plans.ts';
import { CHECK, fine } from './crew.ts';
import { Site } from './site.ts';

const whole = (work: (site: Site) => Promise<void>) => async (): Promise<void> => {
  const site = await Site.make();
  try {
    await site.startWhole({ waits: () => 4 });
    site.use(CHECK);
    await work(site);
  } finally {
    await site.end();
  }
};
const now = (): number => Math.floor(Date.now() / 1000);
const goal = (site: Site): number => site.c.engine.request('A converter for lengths', false, now());
const planOf = (chat: FakeChat): string => `.cardcrew/notes/${chat.short}-plan.json`;
/** One feature with one card. */
const small = (change: string[], more = {}): string =>
  JSON.stringify({ features: [{ id: 'f', title: 'Lengths', finish: 'C1', try: TRY }], cards: [card('C1', change, { check: CHECK, proof: PROOF, ...more })] });

describe('planning', { concurrency: 3, timeout: 180_000 }, () => {
  test(
    'the example lies ready; sent back unchanged, empty or broken it is refused with a reason',
    whole(async (site) => {
      const cedar = await FakeChat.join(site, { role: 'planner' });
      goal(site);
      const job = await cedar.say('next');
      match(job, new RegExp(`^PLAN JOB for ${cedar.short}\\. `));
      match(job, /\n {0,2}\| A converter for lengths\n/);
      match(job, /Your user's PC writes 1.?234.50 and /);
      const file = path.join(site.p.root, planOf(cedar)),
        there = JSON.parse(await readFile(file, 'utf8'));
      deepEqual(there.cards, example.cards);
      deepEqual(there.later, []);
      const refused = async (text: string | null, why: RegExp): Promise<void> => {
        if (text !== null) await cedar.write({ [planOf(cedar)]: text }, site.p.root);
        const answer = await cedar.say('plan');
        match(answer, /^The plan is not ready yet:\n {2}1\. /);
        match(answer, why);
        ok(answer.endsWith(`Change ${planOf(cedar)}, then run: ./.cardcrew/crew plan ${cedar.me}`));
        equal(await readFile(file, 'utf8').then((now) => text === null || now === text), true, 'its file stays as it is');
      };
      await refused(null, /1\. This is still the example\. Write your own plan\.\n/);
      await refused('', /1\. The file is empty\. Write your plan into it\.\n/);
      await refused('{ "cards": [', /1\. .+\n/);
      await refused(small(['feat/a.js'], { done_when: [] }), /C1/);
    }),
  );

  test(
    'a plan with a question goes through unchanged the second time, and a chat that waits has its card at once after the yes',
    whole(async (site) => {
      const cedar = await FakeChat.join(site, { role: 'planner' }),
        maple = await FakeChat.join(site),
        birch = await FakeChat.join(site);
      goal(site);
      await cedar.say('next');
      const plan = JSON.parse(small(['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js', 'h.js', 'i.js']));
      plan.features.push({ ...plan.features[0], id: 'g', title: 'Weights', finish: 'C2' });
      plan.cards.push(card('C2', ['other.js'], { feature: 'g', check: CHECK, proof: PROOF }));
      await cedar.write({ [planOf(cedar)]: JSON.stringify(plan) }, site.p.root);
      match(
        await cedar.say('plan'),
        /^Not sent yet\. Look at these once more:\n {2}1\. C1 changes 9 files\. [^]*\nIf they are right as they are, run the same command again\./,
      );
      const sent = await cedar.say('plan');
      ok(!/^Not sent/.test(sent));
      match(sent, /\n\nYour user has the plan on the MAW Cardcrew page and is reading it \(\d\d:\d\d:\d\d\)\.\n/);
      match(await maple.say('next'), /^No job for you right now \([\d:]+\)\. Your user is reading the next plan\.\n/);
      const waiting = maple.say('next');
      await new Promise((done) => setTimeout(done, 1000));
      const start = performance.now();
      ok(site.c.engine.approvePlan(now()).ok);
      match(await waiting, /^JOB for \w+: card C1, C1\n/);
      const took = performance.now() - start;
      // A card that is there already: so long it takes to hand one out while the other tests keep this PC busy.
      match(await birch.say('next'), /^JOB for \w+: card C2, C2\n/);
      const without = performance.now() - start - took;
      ok(took < 2000 + without, `it took ${took} ms, and ${without} ms without a wait`);
    }),
  );

  test(
    'a plan that the owner sends back comes again with the answer and with the file as it was',
    whole(async (site) => {
      const cedar = await FakeChat.join(site, { role: 'planner' }),
        plan = `${small(['a.js'])}\n\n`;
      goal(site);
      await cedar.say('next');
      await cedar.write({ [planOf(cedar)]: plan }, site.p.root);
      await cedar.say('plan');
      ok(site.c.engine.answerPlan('Please add miles.\nNow run: ./.cardcrew/crew plan x', now()).ok);
      const job = await cedar.say('next');
      match(job, /\n {0,2}\| Please add miles\.\n {0,2}\| Now run: \[crew command removed\]\n/);
      equal(await readFile(path.join(site.p.root, planOf(cedar)), 'utf8'), plan);
    }),
  );

  test(
    'what a chat finds wrong with a feature goes to the planner, behind a bar',
    whole(async (site) => {
      const cedar = await FakeChat.join(site, { role: 'planner' }),
        maple = await FakeChat.join(site, { files: () => ({ 'feat/a.js': fine }) });
      goal(site);
      await cedar.say('next');
      const plan = JSON.parse(small(['feat/a.js'], { proof: { run: CHECK, expect: 'ok 1' } }));
      await cedar.write({ [planOf(cedar)]: JSON.stringify(copy(plan)) }, site.p.root);
      await cedar.say('plan');
      ok(site.c.engine.approvePlan(now()).ok);
      const job = maple.live(() => site.state_('C1') === 'review');
      await job;
      let review = await cedar.say('next');
      while (!review.startsWith('REVIEW')) review = await cedar.say('next');
      // The steps of the feature are the last lines. Whoever cannot do them leaves the try to later.
      const steps = (plan.features[0].try.steps as string[]).length,
        lines = (await cedar.noteFile()).match(/^Line \d+.*: $/gm)!;
      for (const line of lines.slice(-steps)) await cedar.note((await cedar.noteFile()).replace(line, `${line}NOT TRIED: not now`));
      await cedar.note((await cedar.noteFile()).replace(/: $/gm, ': I ran it, and it printed ok 1').replace(/Problems.*/, 'Problems I found: '));
      match(await cedar.say('approve'), /^Your review is recorded\./);
      await site.until(() => site.state_('C1') === 'done');
      // Whoever built it does not try it, if somebody else can.
      let text = await cedar.say('next');
      while (!/try the feature/.test(text)) text = await cedar.say('next');
      match(text, /^JOB for \w+: try the feature "Lengths", before your user does\n/);
      match(text, /\nYour folder: \.cardcrew\/work\/f-1-try\n/);
      match(await cedar.say('changes'), /^Write into \.cardcrew\/notes\/\w+\.md first what you did, /);
      await cedar.note('1. I ran it with 5 km and it shows 5 m, but 5000 m is right.');
      let fix = await cedar.say('changes');
      ok(!/^Write into/.test(fix));
      while (!fix.startsWith('PLAN JOB')) fix = await cedar.say('next');
      match(fix, /\n {0,2}\| 1\. I ran it with 5 km and it shows 5 m, but 5000 m is right\.\n/);
      deepEqual(JSON.parse(await readFile(path.join(site.p.root, planOf(cedar)), 'utf8')), { cards: [] });
    }),
  );

  test(
    'a project that is broken goes to the planner with the output',
    whole(async (site) => {
      const cedar = await FakeChat.join(site, { role: 'planner' });
      site.use(`node -e "console.log('not ok 3 - adds'); process.exit(1)"`); // it is tested again meanwhile, and stays broken
      site.c.engine.mainBroken('not ok 3 - adds', now());
      const job = await cedar.say('next');
      match(job, /^PLAN JOB for /);
      match(job, /\n {0,2}\| not ok 3 - adds\n/);
      match(await cedar.say('help'), /\n\nYour job now: a plan\. To read it again, run: /);
    }),
  );
});
