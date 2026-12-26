// What the owner reads before a plan is approved.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { planPage } from '../src/coordinator/plan-page.ts';
import { need } from './look.ts';
import { card, join, none, states, TRY, type Loose } from './plans.ts';
import { feature, joined, planned, World } from './world.ts';

/** A planner that gets the job there is, and sends this. */
function send(w: World, plan: Parameters<World['e']['sendPlan']>[1], now = 2): number {
  if (!w.e.db.has("select 1 from chats where id = 'P'")) w.chat('P', 'planner');
  equal(w.e.next('P', now).kind, 'plan');
  const sent = w.e.sendPlan('P', plan, now);
  ok(sent.ok, JSON.stringify(sent));
  return w.e.db.one<{ id: number }>('select max(id) as id from plans')!.id;
}

test('the files that most cards want come first, with their length and what the planner says about them', () => {
  const w = new World([]);
  w.e.request('A converter', true, 1);
  const cards = Array.from({ length: 12 }, (_, n) =>
    card(`C${n + 1}`, n < 4 ? ['src/app.js', `src/part${n}.js`] : [`src/other${n}.js`], {
      feature: 'app',
      after: n && n < 4 ? [`C${n}`] : [],
      title: `Card ${n + 1}`,
    }),
  );
  const plan: Loose = {
    features: [{ id: 'app', title: 'The app', finish: 'C12', try: TRY }],
    cards: cards.map((one, n) => (n === 11 ? { ...one, after: cards.slice(0, 11).map(({ id }) => id), proof: { run: 'p', expect: 'q' } } : one)),
    shared: [{ file: 'src/app.js', why: 'Every part has its line there.' }],
    later: ['Weights'],
  };
  const whole = join(none, plan, states({}), { first: true, commands: { setup: '', check: 'c', start: '' } }, ['src/app.js'], { 'src/app.js': 812 });
  deepEqual(whole.problems, []);
  const page = planPage(w.e.db, send(w, whole))!;
  deepEqual(page.wanted[0], { file: 'src/app.js', cards: ['C1', 'C2', 'C3', 'C4'], lines: 812, answer: 'Every part has its line there.' });
  ok(page.wanted.length <= 5);
  equal(page.cards.length, 12);
  deepEqual([page.cards[1]!.title, page.cards[1]!.feature, page.cards[1]!.after], ['Card 2', 'The app', ['C1']]);
  equal(page.together, 8, 'one of the four, and the seven others');
  deepEqual([page.about.title, page.about.text], ['Prototype', 'A converter']);
  deepEqual(page.features, [{ title: 'The app', say: TRY.say, steps: TRY.steps, again: false }]);
  deepEqual([page.later, page.gone], [['Weights'], []]);
  deepEqual(page.commands, whole.commands);
});

test('a stage names what comes off the list, and what became of the ideas', () => {
  const w = new World([]);
  const goal = w.e.request('A converter', true, 1);
  send(w, joined([planned('C1', ['a.js'], { feature: 'f' })], { features: [feature('f', 'C1')], later: ['CSV export', 'Weights', 'Colours'] }));
  ok(w.e.approvePlan(3).ok);
  w.e.db.run("update cards set state = 'done'");
  w.e.idea('Dark mode', 4);
  w.e.idea('Sounds', 4);
  ok(w.e.nextStage(goal, 'Bigger buttons, please.', 5).ok);
  const id = send(
    w,
    {
      ...joined([planned('C2', ['b.js', 'package.json'], { feature: 'f', why: 'It is all one table.' })], {
        features: [feature('f', 'C2')],
        later: ['Colours'],
        owner: ['Get a key.'],
        guarded: ['C2'],
        proposes: { start: 'node b.js' },
        ideas: [
          { id: 1, answer: 'included', cards: ['C2'], why: '' },
          { id: 2, answer: 'no', cards: [], why: 'Nobody hears it.' },
        ],
      }),
      warnings: ['C2 is large.'],
      approvals: ['package.json (C2)'],
      changes: ['f'],
    },
    6,
  );
  const page = planPage(w.e.db, id)!;
  deepEqual([page.about.title, page.about.text], ['Stage 2: CSV export', 'Bigger buttons, please.']);
  deepEqual([page.later, page.gone], [['Colours'], ['Weights']]);
  equal(page.features[0]!.again, true);
  deepEqual(page.ideas, [
    { text: 'Dark mode', answer: 'included', cards: ['C2'], why: '' },
    { text: 'Sounds', answer: 'no', cards: [], why: 'Nobody hears it.' },
  ]);
  deepEqual([page.owner, page.warnings, page.approvals, page.changes], [['Get a key.'], ['C2 is large.'], ['package.json (C2)'], ['f']]);
  deepEqual(page.proposes, [{ name: 'start', old: '', new: 'node b.js' }]);
  equal(page.cards[0]!.why, 'It is all one table.');
  ok(w.e.approvePlan(7).ok);
  deepEqual(need(w, 8, 'commands').wants, [{ name: 'start', old: '', new: 'node b.js' }]);
  equal(planPage(w.e.db, id), null, 'it was answered');
  equal(planPage(w.e.db, 99), null);
});

test('a repair says what it repairs, and which cards end', () => {
  const w = new World([]);
  w.e.request('A converter', true, 1);
  send(w, joined([planned('C1', ['a.js'], { feature: 'f' }), planned('C3', ['c.js'], { title: 'Old one' })], { features: [feature('f', 'C1')] }));
  ok(w.e.approvePlan(3).ok);
  w.e.db.run("update cards set state = 'done' where id = 'C1'");
  w.e.db.run("update features set state = 'try'");
  ok(w.e.feature('f', false, 'What I did: I typed 5.', 4).ok);
  const page = planPage(w.e.db, send(w, joined([planned('C2', ['a.js'], { feature: 'f' })], { features: [feature('f', 'C2')], drop: ['C3'] }), 5))!;
  match(page.about.title, /^Repair: f$/);
  match(page.about.text, /I typed 5/);
  equal(page.about.by, '');
  deepEqual(page.drop, [{ id: 'C3', title: 'Old one' }]);
  equal(page.later, null);

  w.chat('B', 'crew');
  w.e.db.run("update chats set name = 'birch-1234' where id = 'B'");
  w.e.db.run("update requests set by = 'B' where kind = 'feature'");
  equal(planPage(w.e.db, page.plan)!.about.by, 'birch', 'a chat has found this one');

  w.e.answerPlan('No.', 6);
  w.e.report('It is slow.', [], '', 6);
  w.e.db.run("update requests set state = 'dropped' where kind = 'feature'");
  equal(planPage(w.e.db, send(w, joined([planned('C4', ['d.js'])]), 7))!.about.title, 'Repair of what you reported');
  w.e.answerPlan('No.', 8);
  w.e.mainBroken('red', 8);
  equal(planPage(w.e.db, send(w, joined([planned('C5', ['d.js'])]), 9))!.about.title, 'Repair of the project itself');
});
