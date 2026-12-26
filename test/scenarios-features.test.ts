// A chat tries every finished feature before the owner does. And what goes on while the owner is away.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../src/shared/plan-types.ts';
import { doneWhen } from '../src/coordinator/rules/done-when.ts';
import { M, cardIn, code, feature, fresh, heard, joined, note, planned, type PlanParts, type World } from './world.ts';

/** A crew and one built feature with one card, made by A and reviewed by B. */
async function built(...chats: string[]): Promise<World> {
  const w = fresh('A', 'B', ...chats);
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  await w.build('a1', 2);
  return w;
}
/** The planner repairs the feature, and the repair lands. */
async function repair(w: World, card: string, now: number, author = 'A', reviewer = 'B'): Promise<void> {
  const about = `request:${w.requests('feature').at(-1)!.id}`;
  ok(w.plan(about, [planned(card, ['a.ts'], { feature: 'entry' })], now, { features: [feature('entry', card)] }).ok);
  await w.build(card, now, author, reviewer);
}

test('a chat that built nothing of it tries a finished feature; only then the owner is asked', async () => {
  const w = await built('C');
  equal(w.feature('entry').state, 'test');
  deepEqual(w.e.asks(3).features, []);
  equal(w.e.next('A', 3).kind, 'wait', 'it made the finish card');
  const job = w.e.next('C', 3);
  ok(job.kind === 'test');
  equal(job.feature, 'entry');
  equal(job.sha, w.repo.head, 'it tries what is on main');
  deepEqual(w.e.next('C', 4), job);
  ok(w.e.tried('C', 'entry', job.try, true, 'All three steps work.', 5).ok);
  equal(w.feature('entry').state, 'try', 'only the owner can say that it works');
  equal(w.feature('entry').tried_by, 'C');
  equal(w.feature('entry').tried_text, 'All three steps work.');
  deepEqual(w.e.asks(6).features, ['entry']);
  w.e.feature('entry', true, '', 7);
  equal(w.feature('entry').state, 'works');
});

test('the reviewer may try it too, but not the chat that made the finish card', async () => {
  const w = await built();
  equal(w.e.next('A', 3).kind, 'wait');
  equal(w.e.next('B', 3).kind, 'test');
});

test('a chat that built another part of it only tries it if nobody else can', async () => {
  const make = async (...chats: string[]): Promise<World> => {
    const w = fresh('A', 'B', ...chats);
    w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' }), planned('a2', ['b.ts'], { feature: 'entry', after: ['a1'] })], 1, {
      features: [feature('entry', 'a2')],
    });
    await w.build('a1', 2, 'A', 'B');
    await w.build('a2', 3, 'B', 'A');
    return w;
  };
  const alone = await make();
  equal(alone.e.next('B', 4).kind, 'wait');
  equal(alone.e.next('A', 4).kind, 'test');
  const more = await make('C');
  equal(more.e.next('A', 4).kind, 'wait');
  equal(more.e.next('C', 4).kind, 'test');
});

test('if no chat may try it, the owner gets it at once and reads that nobody has', async () => {
  const w = fresh('A');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  w.e.next('A', 2);
  w.handIn('A', 'a1', 1, w.repo.commit(), 3);
  w.e.ownerJudge('a1', 'approve', '', 4);
  await w.land(5);
  equal(w.feature('entry').state, 'try');
  equal(w.feature('entry').tried_by, '');
});

test('reviews come before trying, and trying before new cards', async () => {
  const w = await built('C', 'D');
  w.card('c1', ['x.ts']);
  w.card('c2', ['y.ts']);
  equal(cardIn(w.e.next('A', 3)), 'c1');
  w.handIn('A', 'c1', 1, 's', 3);
  equal(w.e.next('C', 4).kind, 'review');
  equal(w.e.next('D', 4).kind, 'test');
});

test('nobody tries anything while main is broken', async () => {
  const w = await built('C');
  w.e.mainBroken('red', 3);
  equal(w.e.next('C', 4).kind, 'wait');
  w.e.mainFine(5);
  equal(w.e.next('C', 6).kind, 'test');
});

test('a fault that a chat finds goes to the planner, and after the repair the feature is tried again', async () => {
  const w = await built('C');
  w.e.next('C', 3);
  w.e.tried('C', 'entry', 1, false, 'Step 2: the list stays empty.', 4);
  equal(w.feature('entry').state, 'broken');
  deepEqual(w.e.asks(5).features, []);
  const [request] = w.requests('feature');
  equal(request!.by, 'C');
  equal(request!.text, 'Step 2: the list stays empty.');
  equal(w.e.asks(5).planJob, `request:${request!.id}`);
  await repair(w, 'a2', 6);
  equal(w.feature('entry').state, 'test');
  equal(w.feature('entry').round, 2);
  equal(w.e.next('C', 7).kind, 'test');
});

test('a feature that was rebuilt while its repair was still to be planned gets one repair, not two', async () => {
  const w = await built('C');
  w.e.next('C', 3);
  w.e.tried('C', 'entry', 1, false, 'The list stays empty.', 4);
  w.plan('', [planned('a2', ['a.ts'], { feature: 'entry' })], 5, { features: [feature('entry', 'a2')] });
  await w.build('a2', 6);
  w.e.feature('entry', false, 'Now the title is wrong too.', 7);
  const [request, ...others] = w.requests('feature');
  equal(others.length, 0);
  equal(request!.text, 'The list stays empty.\n\nNow the title is wrong too.');
});

test('the third fault in a row goes to the owner and not to the planner once more', async () => {
  const w = await built('C');
  for (const [round, card] of [
    [1, 'a2'],
    [2, 'a3'],
    [3, ''],
  ] as const) {
    w.e.next('C', round * 10);
    w.e.tried('C', 'entry', round, false, `fault ${round}`, round * 10 + 1);
    if (card) await repair(w, card, round * 10 + 2);
  }
  equal(w.feature('entry').state, 'try');
  equal(w.requests('feature').length, 2);
  w.e.feature('entry', false, 'Yes, the list is empty.', 40);
  equal(w.feature('entry').faults, 0, 'the owner has looked, so the count starts again');
  equal(w.feature('entry').state, 'broken');
});

test('a chat that gives the job back or falls silent is not asked again; after two of them the owner gets it', async () => {
  const w = await built('C', 'D', 'E');
  w.e.next('C', 3);
  w.e.giveBack('C', 'entry', 1, 'It needs a window.', null, 4);
  equal(w.feature('entry').state, 'test');
  equal(w.e.next('C', 5).kind, 'wait');
  equal(w.e.next('D', 5).kind, 'test');
  w.pass(60, 22 * M);
  equal(w.feature('entry').state, 'try');
  equal(w.feature('entry').tried_by, '');
  equal(code(w.e.tried('D', 'entry', 1, true, 'fine', 23 * M)), 'STALE');
});

test('the owner is faster than the chat: the owner counts, and the chat hears it once', async () => {
  const w = await built('C');
  w.e.next('C', 3);
  ok(w.e.feature('entry', true, '', 4).ok);
  equal(code(w.e.tried('C', 'entry', 1, false, 'broken', 5)), 'STALE');
  equal(w.feature('entry').state, 'works');
  equal(heard(w.e.next('C', 6)), 'answered entry 1');
  equal(heard(w.e.next('C', 7)), '');
});

test('a plan that changes a feature ends the job of the chat that is trying it', async () => {
  const w = await built('C');
  w.e.next('C', 3);
  w.plan('', [planned('a2', ['a.ts'], { feature: 'entry' })], 4, { features: [feature('entry', 'a2')] });
  equal(w.feature('entry').state, 'building');
  equal(heard(w.e.next('C', 5)), 'answered entry 1');
});

test('all is finished only when every feature works', async () => {
  const w = await built('C');
  w.e.next('C', 3);
  w.e.tried('C', 'entry', 1, true, 'fine', 4);
  const answer = w.e.next('A', 5);
  equal(answer.kind === 'wait' && answer.why, 'trying');
  w.e.feature('entry', true, '', 6);
  equal(w.e.next('A', 7).kind, 'done');
});

// ---- "Keep going without me" ----

/** A planner that answers its job with these cards. */
function plans(w: World, now: number, news: Card[], parts: PlanParts = {}): string {
  const job = w.e.next('P', now);
  equal(job.kind, 'plan', JSON.stringify(job));
  const result = w.e.sendPlan('P', joined(news, parts), now);
  return code(result) || note(result) || 'waits';
}

test('while the owner is away a plan counts as it arrives, also one that was already waiting', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.e.request('A tracker', false, 1);
  equal(plans(w, 2, [planned('a1', ['a.ts'])]), 'waits');
  equal(w.e.next('A', 3).kind, 'wait');
  ok(w.e.keepGoing(true, 4).ok);
  equal(cardIn(w.e.next('A', 5)), 'a1');
  w.e.request('A game', false, 6);
  equal(plans(w, 7, [planned('b1', ['b.ts'])]), 'counts');
  equal(cardIn(w.e.next('B', 8)), 'b1');
  ok(w.e.keepGoing(false, 9).ok);
  w.e.request('A clock', false, 10);
  equal(plans(w, 11, [planned('c1', ['c.ts'])]), 'waits', 'back to "Ask me each time"');
});

/** The crew does everything it can do without the owner. */
async function work(w: World, now: number, plan: (about: string, now: number) => void, chats = ['P', 'A', 'B', 'C']): Promise<number> {
  for (let quiet = 0; quiet < 3; now += 30) {
    let moved = false;
    w.e.tick(now);
    for (const chat of chats) {
      const job = w.e.next(chat, now);
      if (job.kind === 'plan') plan(job.about, now);
      if (job.kind === 'work') w.handIn(chat, job.card, job.try, w.repo.commit(), now);
      if (job.kind === 'review') w.e.judge(chat, job.card, job.try, job.sha, 'approve', '', now);
      if (job.kind === 'test') w.e.tried(chat, job.feature, job.try, true, 'fine', now);
      moved ||= ['plan', 'work', 'review', 'test'].includes(job.kind);
      await w.land(now);
    }
    quiet = moved ? 0 : quiet + 1;
  }
  return now;
}

test('it builds stage after stage until the list is empty, and what the owner should try is collected', async () => {
  const w = fresh('A', 'B', 'C');
  w.chat('P', 'planner');
  const goal = w.e.request('A tracker', true, 1);
  w.e.idea('Dark colours', 1);
  w.e.keepGoing(true, 1);
  let n = 0;
  const stages = [['Statistics', 'Sharing'], ['Sharing'], []];
  await work(w, 60, (_, now) => {
    const id = `s${n}`;
    const answer = w.e.sendPlan('P', joined([planned(id, [`${id}.ts`], { feature: id })], { features: [feature(id, id)], later: stages[n]! }), now);
    equal(note(answer), 'counts');
    n++;
  });
  equal(n, 3);
  equal(w.later(goal), '');
  deepEqual(w.e.asks(9000).features, ['s0', 's1', 's2']);
  equal(w.e.db.one<{ state: string }>('select state from ideas')!.state, 'open', 'an idea stays an idea');
  equal(w.requests('goal').length, 1, 'no wish was added');
  const answer = w.e.next('A', 9001);
  equal(answer.kind === 'wait' && answer.why, 'trying');
});

test('with "Ask me each time" the same crew waits for the owner after the prototype', async () => {
  const w = fresh('A', 'B', 'C');
  w.chat('P', 'planner');
  const goal = w.e.request('A tracker', true, 1);
  const end = await work(w, 60, (_, now) => {
    w.e.sendPlan('P', joined([planned('s0', ['s.ts'], { feature: 's0' })], { features: [feature('s0', 's0')], later: ['Statistics'] }), now);
    w.e.approvePlan(now);
  });
  deepEqual(w.e.asks(end).prototypes, [goal]);
  equal(w.requests('stage').length, 0);
  w.e.keepGoing(true, end + 1);
  equal(w.requests('stage').length, 1, 'the switch starts the next stage at once');
});

test('new commands, and a stage that does not make the list shorter, wait for the owner even then', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.e.keepGoing(true, 1);
  const goal = w.e.request('A tracker', false, 2);
  equal(plans(w, 3, [planned('a1', ['a.ts'])], { proposes: { check: 'node --test' }, later: ['Statistics', 'Sharing'] }), 'waits');
  w.e.tick(4);
  equal(w.e.asks(5).plan, 1);
  w.e.approvePlan(6);
  w.e.acceptCommands(1, true, 7);
  equal(w.requests('stage').length, 1, 'fewer cards than chats are left, so the next stage is planned');
  equal(plans(w, 9, [planned('b1', ['b.ts'])], { later: ['Sharing', 'One more thing'] }), 'waits');
  equal(w.e.asks(10).plan, 2);
  w.e.answerPlan('Leave that out.', 11);
  equal(plans(w, 12, [planned('b1', ['b.ts'])], { later: ['Sharing'] }), 'counts');
  equal(w.later(goal), 'Sharing');
});

test('a card with a protected file is built but not run, reviewed or landed before the owner has seen it', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.e.keepGoing(true, 1);
  w.e.request('A tracker', false, 2);
  equal(plans(w, 3, [planned('a1', ['package.json'])], { guarded: ['a1'] }), 'counts');
  w.e.next('A', 4);
  equal(note(w.e.startCheck('A', 'a1', 1, 's', true, 5)), 'ask');
  w.e.checkPassed('A', 'a1', 1, 's', '', 6); // even if the coordinator had run it
  equal(w.row('a1').click, 1);
  equal(heard(w.e.next('A', 7)), 'click a1 1');
  equal(w.e.next('B', 7).kind, 'wait');
  equal(code(w.e.ownerJudge('a1', 'approve', '', 8)), 'NOT_OPEN');
  deepEqual(w.e.asks(9).clicks, ['a1']);
  w.e.clicked('a1', 'passed', '', 10);
  equal(w.e.next('B', 11).kind, 'review');
});

test('if the owner approved the plan, a protected file needs no second look', () => {
  const w = fresh('A', 'B');
  w.plan('', [planned('a1', ['package.json'])], 3, { guarded: ['a1'] });
  w.e.next('A', 4);
  equal(note(w.e.startCheck('A', 'a1', 1, 's', true, 5)), '');
  w.e.checkPassed('A', 'a1', 1, 's', '', 6);
  equal(w.e.next('B', 7).kind, 'review');
});

test('a card that was cut anew twice and stops again waits for the owner, and the rest goes on', () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.card('c2', ['b.ts']);
  w.e.keepGoing(true, 1);
  const stop = (card: string): void => void w.e.db.run("update cards set state = 'stopped' where id = ?", card);
  stop('c1');
  equal(plans(w, 10, [planned('n1', ['a.ts'], { replaces: 'c1' })]), 'counts');
  stop('n1');
  equal(plans(w, 20, [planned('n2', ['a.ts'], { replaces: 'n1' })]), 'counts');
  stop('n2');
  equal(w.e.next('P', 30).kind, 'wait');
  deepEqual(w.e.asks(31).stuck, ['n2']);
  equal(cardIn(w.e.next('A', 32)), 'c2');
  equal(code(w.e.cutAgain('c2', 33)), 'NOT_OPEN');
  ok(w.e.cutAgain('n2', 33).ok);
  equal(w.e.next('P', 34).kind, 'plan');
});

test('with "Ask me each time" the planner gets such a card without being asked to', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.card('c1', ['a.ts']);
  w.e.db.run("update cards set state = 'stopped', recut = 2 where id = 'c1'");
  equal(w.e.next('P', 1).kind, 'plan');
});

test('no stage is built on a prototype in which chats found faults three times', async () => {
  const w = fresh('A', 'B', 'C');
  const goal = w.e.request('A tracker', true, 1);
  w.e.keepGoing(true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry' })], 2, { features: [feature('entry', 'a1')], later: ['Statistics'] });
  await w.build('a1', 3);
  w.e.db.run("update features set faults = 2 where id = 'entry'");
  w.e.next('C', 4);
  w.e.tried('C', 'entry', 1, false, 'still empty', 5);
  equal(w.requests('stage').length, 0);
  deepEqual(w.e.asks(6).prototypes, [goal]);
  w.e.feature('entry', true, 'It is fine for me.', 7);
  equal(w.requests('stage').length, 1);
});

test('cards that wait for the owner, and those behind them, do not keep the next stage from being planned', () => {
  const w = fresh('A', 'B');
  const goal = w.e.request('A tracker', false, 1);
  w.e.keepGoing(true, 1);
  const news = [
    planned('a1', ['package.json', 'a.ts']),
    planned('a2', ['b.ts'], { after: ['a1'] }),
    planned('a3', ['c.ts'], { after: ['a2'] }),
    planned('a4', ['a.ts']),
  ];
  w.plan(`request:${goal}`, news, 2, { guarded: ['a1'], later: ['Statistics'] });
  w.e.tick(3);
  equal(w.requests('stage').length, 0, 'four cards for two chats are enough work');
  w.e.next('A', 4);
  w.e.startCheck('A', 'a1', 1, 's', true, 5);
  w.e.needsClick('A', 'a1', 1, 's', '', 6);
  w.e.tick(7);
  equal(w.requests('stage').length, 1);
});

test('while the crew is paused, nothing counts by itself', () => {
  const w = fresh('A');
  w.chat('P', 'planner');
  w.e.request('A tracker', false, 1);
  plans(w, 2, [planned('a1', ['a.ts'])]);
  w.e.pause(true, 3);
  w.e.keepGoing(true, 4);
  equal(w.e.asks(5).plan, 1);
  w.e.pause(false, 6);
  equal(w.e.asks(7).plan, null);
});

test('who reviews the last card of a feature goes through its steps, so no second chat has to', async () => {
  const w = fresh('A', 'B', 'C'),
    steps = ['Open the list.', 'Add a line.'],
    entry = feature('entry', 'a2');
  w.plan(
    '',
    [
      planned('a1', ['a.ts'], { feature: 'entry', done_when: ['x'] }),
      planned('a2', ['b.ts'], { feature: 'entry', after: ['a1'], done_when: ['y'], proof: { run: 'p', expect: 'q' } }),
    ],
    1,
    {
      features: [{ ...entry, try: { ...entry.try, steps } }],
    },
  );
  deepEqual(doneWhen(w.e.db, 'a1'), ['x']);
  await w.build('a1', 2);
  const lines = doneWhen(w.e.db, 'a2');
  deepEqual(lines.slice(-2), ['As your user does it, in the running product: Open the list.', 'As your user does it, in the running product: Add a line.']);
  const work = w.e.next('A', 3);
  ok(work.kind === 'work');
  w.handIn('A', 'a2', 1, w.repo.commit(), 3);
  const job = w.e.next('B', 4);
  ok(job.kind === 'review');
  const note = lines.map((_, n) => `Line ${n + 1}, what I ran and what I saw: ${n < lines.length - 2 ? 'I ran it, fine' : `did step ${n}, saw it`}`).join('\n');
  w.e.judge('B', 'a2', job.try, job.sha, 'approve', note, 5);
  await w.land(6);
  equal(w.feature('entry').state, 'try', 'it goes to the owner at once');
  equal(w.feature('entry').tried_by, 'B');
  equal(w.feature('entry').tried_text, `Step 1: did step ${lines.length - 2}, saw it\nStep 2: did step ${lines.length - 1}, saw it`);
  const answer = w.e.next('C', 7);
  equal(answer.kind === 'wait' && answer.why, 'trying');
});

test('a step that the reviewer could not do is left to another chat', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')] });
  w.e.next('A', 2);
  w.handIn('A', 'a1', 1, w.repo.commit(), 2);
  const job = w.e.next('B', 3);
  ok(job.kind === 'review');
  const note = doneWhen(w.e.db, 'a1').map((_, n) => `Line ${n + 1}, what I ran and what I saw: NOT TRIED: I have no window`);
  w.e.judge('B', 'a1', job.try, job.sha, 'approve', note.join('\n'), 4);
  await w.land(5);
  equal(w.feature('entry').state, 'test');
  equal(w.e.next('C', 6).kind, 'test');
});
