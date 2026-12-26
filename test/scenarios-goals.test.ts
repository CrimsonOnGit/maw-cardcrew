// What the owner wants: goals and their stages, reports and ideas.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { code, feature, fresh, note, planned, type World } from './world.ts';

/** Finishes everything that is open, as the crew would. A chat that may do it tries the features. */
async function finish(w: World, now: number): Promise<void> {
  for (let n = 0; n < 60; n++) {
    let moved = false;
    for (const chat of ['A', 'B', 'C']) {
      const job = w.e.next(chat, now);
      if (job.kind === 'work') w.handIn(chat, job.card, job.try, w.repo.commit(), now);
      if (job.kind === 'review') w.e.judge(chat, job.card, job.try, job.sha, 'approve', '', now);
      if (job.kind === 'test') w.e.tried(chat, job.feature, job.try, true, 'fine', now);
      moved ||= ['work', 'review', 'test'].includes(job.kind);
      await w.land(now);
    }
    if (!moved) return;
  }
}
const stageOf = (w: World): string => `request:${w.requests('stage').at(-1)!.id}`;

test('the prototype is finished, tried and repaired before the next stage is offered', async () => {
  const w = fresh('A', 'B', 'C');
  const goal = w.e.request('An expense tracker', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a1.ts'], { feature: 'entry' }), planned('a2', ['a2.ts'], { feature: 'entry', after: ['a1'] })], 2, {
    features: [feature('entry', 'a2')],
    later: ['Weekly statistics', 'Sharing', 'Themes'],
  });
  equal(w.row('a1').of_goal, goal);
  const offered = (now: number): string => `${w.e.asks(now).prototypes.join()}/${w.e.asks(now).stages.join()}`;
  equal(offered(3), '/');
  await w.build('a1', 4);
  equal(offered(5), '/');
  await w.build('a2', 6);
  equal(offered(7), '/', 'a chat tries it first');
  await finish(w, 8);
  deepEqual(w.e.asks(9).features, ['entry']);
  equal(offered(9), `${goal}/`);
  w.e.feature('entry', false, 'It forgets everything.', 10);
  equal(offered(11), '/');
  w.plan(`request:${w.requests('feature')[0]!.id}`, [planned('f1', ['a1.ts'], { feature: 'entry' })], 12, {
    features: [feature('entry', 'f1')],
    later: ['ignored'],
  });
  equal(w.later(goal), 'Weekly statistics, Sharing, Themes', 'a repair leaves the list alone');
  await finish(w, 13);
  equal(offered(14), `${goal}/`);
  w.e.feature('entry', true, '', 15);
  equal(offered(16), `/${goal}`);

  ok(w.e.nextStage(goal, '', 17).ok);
  equal(offered(18), '/');
  equal(code(w.e.nextStage(goal, '', 18)), 'NOT_OPEN');
  w.plan(
    stageOf(w),
    [1, 2, 3, 4].map((n) => planned(`b${n}`, [`b${n}.ts`])),
    19,
  );
  equal(w.later(goal), 'Sharing, Themes', 'without a word about it, the line that was planned goes');
  equal(offered(20), '/', 'more cards than chats are left');
  await w.build('b1', 22);
  equal(offered(23), `/${goal}`, 'so that nobody has to wait, the next one is offered before the last card lands');
});

test('the owner may go on without trying the prototype', () => {
  const w = fresh('A', 'B');
  const goal = w.e.request('A tracker', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'])], 2, { later: ['Sharing'] });
  deepEqual(w.e.asks(3).stages, []);
  ok(w.e.nextStage(goal, 'Sharing first', 4).ok);
  equal(w.requests('stage')[0]!.text, 'Sharing first');
  equal(w.requests('stage')[0]!.number, 2);
});

test('an owner who wants no prototype is not asked to try one', async () => {
  const w = fresh('A', 'B');
  const goal = w.e.request('A tracker', false, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts']), planned('a2', ['b.ts']), planned('a3', ['c.ts'])], 2, { later: ['Sharing'] });
  deepEqual(w.e.asks(3).stages, []);
  await w.build('a1', 4);
  deepEqual(w.e.asks(5).stages, [goal]);
  deepEqual(w.e.asks(5).prototypes, []);
});

test('an empty list ends the goal', () => {
  const w = fresh('A', 'B');
  const goal = w.e.request('A tracker', false, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'])], 2, { later: ['Statistics', 'Sharing'] });
  w.e.nextStage(goal, '', 3);
  w.plan(stageOf(w), [planned('b1', ['b.ts'])], 4, { later: [] });
  equal(w.later(goal), '');
  deepEqual(w.e.asks(5).stages, []);
});

test('other work does not hold up a prototype, and while the owner tries it nobody is told that all is finished', async () => {
  const w = fresh('A', 'B', 'C');
  const goal = w.e.request('A tracker', true, 1),
    other = w.e.request('A game', false, 1);
  w.plan(`request:${goal}`, [planned('p1', ['p.ts'], { feature: 'entry' })], 2, { features: [feature('entry', 'p1')], later: ['Statistics', 'Sharing'] });
  await w.build('p1', 3);
  w.plan(`request:${other}`, [planned('q1', ['q1.ts']), planned('q2', ['q2.ts'], { after: ['q1'] })], 4);
  const job = w.e.next('C', 5);
  equal(job.kind, 'test');
  w.e.tried('C', 'entry', 1, true, 'fine', 6);
  deepEqual(w.e.asks(7).prototypes, [goal]);
  await finish(w, 8);
  const answer = w.e.next('A', 9);
  equal(answer.kind === 'wait' && answer.why, 'trying');
  w.e.feature('entry', true, '', 10);
  deepEqual(w.e.asks(11).stages, [goal]);

  ok(w.e.dropLater(goal, 0, 12).ok);
  equal(w.later(goal), 'Sharing');
  equal(code(w.e.dropLater(goal, 5, 13)), 'NOT_OPEN');
  ok(w.e.dropLater(goal, null, 14).ok, 'That is enough');
  deepEqual(w.e.asks(15).stages, []);
  equal(w.e.next('C', 16).kind, 'done');
});

test('the planner first gets what does not work, then new requests, then the next stage', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  const goal = w.e.request('A tracker', false, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'])], 2, { later: ['Sharing'] });
  w.e.nextStage(goal, '', 3);
  w.e.request('A game', false, 4);
  w.e.report('The window is empty.', [], '', 5);
  const order: string[] = [];
  for (let now = 10; now < 40; now += 10) {
    const job = w.e.next('P', now);
    const about = job.kind === 'plan' ? job.about : '';
    order.push(w.requests().find(({ id }) => about === `request:${id}`)!.kind);
    w.e.db.run("delete from jobs where chat = 'P'");
    w.plan(about, [planned(`n${now}`, [`${now}.ts`])], now + 1);
  }
  deepEqual(order, ['report', 'goal', 'stage']);
});

test('while main is broken no stage is offered, and nobody hears that all is finished', async () => {
  const w = fresh('A', 'B');
  const goal = w.e.request('A tracker', false, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'])], 2, { later: ['Sharing'] });
  await w.build('a1', 3);
  w.e.mainBroken('red', 4);
  deepEqual(w.e.asks(5).stages, []);
  w.e.dropLater(goal, null, 6);
  equal(w.e.next('A', 7).kind, 'wait');
  w.e.mainFine(8);
  equal(w.e.next('A', 9).kind, 'done');
});

test('if the owner drops the repair of a feature, the feature is to be tried again', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  await w.build('a1', 2);
  w.e.feature('entry', false, 'It is empty.', 3);
  ok(w.e.dropRequest(w.requests()[0]!.id, 4).ok);
  equal(w.feature('entry').state, 'try');
  deepEqual(w.e.asks(5).features, ['entry']);
});

test('the same request sent twice counts once', () => {
  const w = fresh('A');
  equal(w.e.request('A tracker', true, 1), w.e.request('A tracker', true, 5));
});

test('a request that nobody plans yet can be dropped', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  const goal = w.e.request('A tracker', true, 1);
  w.e.next('P', 2);
  equal(code(w.e.dropRequest(goal, 3)), 'NOT_OPEN');
  w.e.giveBack('P', `request:${goal}`, 0, 'What for?', null, 4);
  deepEqual(w.e.asks(5).planJob, `request:${goal}`);
  ok(w.e.dropRequest(goal, 6).ok);
  equal(w.e.asks(7).planJob, null);
});

// ---- reports ----

test('a problem can be reported at any time, without knowing which feature it is', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  ok(w.e.report('The sound stops after a minute.', ['1.png'], '', 1).ok);
  equal(note(w.e.report('The sound stops after a minute.', [], '', 2)), 'repeat');
  const [request, ...others] = w.requests();
  equal(others.length, 0);
  equal(request!.kind, 'report');
  deepEqual(JSON.parse(request!.pictures), ['1.png']);
  w.e.next('P', 3);
  equal(w.e.planJob('P')!.must.report, true);
});

test('a report that names a feature is the same as "Doesn\'t work"', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  equal(code(w.e.report('It is slow.', [], 'entry', 2)), 'NOT_OPEN', 'it is not even built');
  await w.build('a1', 3);
  ok(w.e.report('It is slow.', ['2.png'], 'entry', 4).ok);
  equal(w.feature('entry').state, 'broken');
  equal(w.requests('feature')[0]!.pictures, '["2.png"]');
});

test('a feature that works can still be reported later, also after everything is finished', async () => {
  const w = fresh('A', 'B', 'C');
  w.chat('P', 'planner');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  await w.build('a1', 2);
  w.e.feature('entry', true, '', 3);
  for (const chat of ['A', 'B', 'C', 'P']) equal(w.e.next(chat, 4).kind, 'done');
  w.e.feature('entry', false, 'Now it is empty.', 5);
  equal(w.e.asks(6).wake.join(), 'P', 'the planner is woken');
  equal(w.e.next('P', 7).kind, 'plan');
  equal(w.e.asks(8).wake.length, 0);
});

// ---- ideas ----

test('ideas disturb nobody, the next plan answers them, and what it does not take stays open', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  equal(note(w.e.idea('Dark colours', 1)), '');
  equal(note(w.e.idea('Dark colours', 2)), 'repeat');
  w.e.idea('Sounds', 3);
  w.e.idea('A login', 4);
  equal(code(w.e.idea('x'.repeat(501), 5)), 'TOO_MANY');
  equal(w.e.next('P', 6).kind, 'wait', 'an idea alone is no job');
  equal(w.e.asks(7).ideas, 3, 'but the page may say that they are open');
  const goal = w.e.request('A tracker', true, 8);
  w.e.next('P', 9);
  deepEqual(w.e.planJob('P')!.must.ideas, [1, 2, 3]);
  w.e.idea('Too late for this plan', 10);
  deepEqual(w.e.planJob('P')!.must.ideas, [1, 2, 3]);
  w.e.db.run("delete from jobs where chat = 'P'");
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'])], 11, {
    ideas: [
      { id: 1, answer: 'included', cards: ['a1'], why: '' },
      { id: 2, answer: 'later', cards: [], why: 'after the prototype' },
      { id: 3, answer: 'no', cards: [], why: 'there is no server' },
    ],
  });
  const states = (): string[] => w.e.db.list('select state from ideas order by id');
  deepEqual(states(), ['included', 'open', 'no', 'open']);
  ok(w.e.openIdea(3, 12).ok);
  ok(w.e.dropIdea(4, 13).ok);
  deepEqual(states(), ['included', 'open', 'open', 'crossed out']);
  equal(code(w.e.dropIdea(4, 14)), 'NOT_OPEN');
});

test('a planner that repairs something is not shown the ideas', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.e.idea('Dark colours', 1);
  w.e.report('The window is empty.', [], '', 2);
  w.e.next('P', 3);
  equal(w.e.db.one<{ ideas: string }>('select ideas from jobs')!.ideas, '[]');
  equal(w.e.planJob('P')!.must.ideas, undefined);
});

test('the owner need not wait for the next plan: chosen ideas become one request', () => {
  const w = fresh('A');
  w.e.idea('Dark colours', 1);
  w.e.idea('Sounds', 2);
  ok(w.e.planIdeas([1, 2], 3).ok);
  const [request] = w.requests('goal');
  equal(request!.text, 'Dark colours\nSounds');
  equal(request!.prototype, 0);
  equal(code(w.e.planIdeas([1], 4)), 'NOT_OPEN');
});
