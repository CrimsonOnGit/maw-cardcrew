// A whole project on paper: the sample plan, from the request to the last "Works", with one card that cannot be done.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { joinPlan, readPlan } from '../src/shared/plan.ts';
import { card, projectOf, PROOF, TRY, type Loose } from './plans.ts';
import { fresh, note, type World } from './world.ts';

const planIn = (file: string) => readPlan(readFileSync(new URL(`../samples/converter/${file}`, import.meta.url), 'utf8')).plan!;
/** The stage after the prototype: the small web page. */
const page: Loose = {
  features: [{ id: 'page', title: 'Web page', finish: 'C20', try: TRY }],
  cards: [card('C20', ['page/index.html'], { feature: 'page', proof: PROOF })],
  later: [],
};
const project = projectOf(['package.json', 'cli.js', 'README.md']);

/** Three chats and a planner work until nobody has anything to do. Returns how many plans waited for the owner. */
async function crew(w: World): Promise<{ now: number; asked: number }> {
  let asked = 0,
    now = 60;
  for (let quiet = 0; quiet < 3; now += 30) {
    let moved = false;
    for (const chat of ['P', 'A', 'B', 'C']) {
      const job = w.e.next(chat, now);
      moved ||= !['wait', 'park', 'done'].includes(job.kind);
      if (job.kind === 'plan') {
        const { old, state, must, about } = w.e.planJob('P')!;
        const sheet = about.startsWith('card:') ? planIn('replan.json') : must.later ? readPlan(JSON.stringify(page)).plan! : planIn('plan.json');
        const plan = joinPlan(old, sheet, state, must, project);
        deepEqual(plan.problems, []);
        const sent = w.e.sendPlan('P', plan, now);
        ok(sent.ok, JSON.stringify(sent));
        if (note(sent) !== 'counts') {
          asked++;
          ok(w.e.approvePlan(now).ok);
        }
      }
      if (job.kind === 'work' && job.card === 'C10') w.e.giveBack(chat, 'C10', job.try, 'It cannot be done.', null, now);
      else if (job.kind === 'work') w.handIn(chat, job.card, job.try, w.repo.commit(), now);
      if (job.kind === 'review') w.e.judge(chat, job.card, job.try, job.sha, 'approve', '', now);
      if (job.kind === 'test') w.e.tried(chat, job.feature, job.try, true, 'All steps work.', now);
      await w.land(now);
    }
    quiet = moved ? 0 : quiet + 1;
  }
  return { now, asked };
}

for (const alone of [false, true])
  test(`the converter is built ${alone ? 'without the owner' : 'with an owner who answers'}`, async () => {
    const w = fresh('A', 'B', 'C');
    w.chat('P', 'planner');
    w.e.useCommands({ setup: '', check: 'node --test', start: '' }, 0);
    w.e.request('A converter for lengths, weights and temperatures', true, 1);
    if (alone) w.e.keepGoing(true, 1);
    const goal = w.requests('goal')[0]!.id,
      { now, asked } = await crew(w);
    equal(asked, alone ? 0 : 2);
    equal(w.row('C10').state, 'replaced');
    equal(w.e.db.count("select count(*) from cards where state = 'done'"), alone ? 13 : 12);
    const features = w.e.asks(now).features;
    equal(features.length, w.e.db.count('select count(*) from features'));
    for (const chat of ['A', 'B', 'C']) equal(w.e.next(chat, now).kind, 'wait');
    for (const id of features) w.e.feature(id, true, '', now);
    deepEqual(w.e.asks(now).stages, alone ? [] : [goal]);
    if (!alone) w.e.dropLater(goal, null, now);
    for (const chat of ['A', 'B', 'C']) equal(w.e.next(chat, now).kind, 'done');
  });
