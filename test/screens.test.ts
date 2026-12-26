// What the owner's page can show beside the crew: ideas, one card in full, what happened without the owner, and pictures of a problem.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ask } from './ask.ts';
import { CHECK, fine } from './crew.ts';
import { look, need } from './look.ts';
import { withSite, type Site } from './site.ts';
import { shownIdeas } from '../src/coordinator/meanwhile.ts';
import { feature, fresh, planned, type World } from './world.ts';

/** C goes through the steps of the feature. */
function tries(w: World, round: number, works: boolean, text: string, now: number): void {
  const job = w.e.next('C', now);
  equal(job.kind, 'test');
  ok(w.e.tried('C', 'entry', round, works, text, now).ok);
}
const press = async (site: Site, name: string, body: object = {}): Promise<any> => {
  const said = await ask(site.c.port, `/o/${name}`, { key: site.c.keys.owner, body });
  equal(said.status, 200, `${name}: ${JSON.stringify(said.body)}`);
  return said.body;
};

test('what became of every idea', () => {
  const w = fresh('A');
  for (const text of ['Dark mode', 'Sounds', 'Printing', 'A tray icon']) w.e.idea(text, 1);
  const shown = (): string[] =>
    shownIdeas(w.e.db).map(({ id, state, answer, reason, cards, inPlan }) => [id, state, answer, reason, cards.join('+'), inPlan].join('/'));
  deepEqual(shown(), ['1/open////false', '2/open////false', '3/open////false', '4/open////false']);
  const answers = {
    ideas: [
      { id: 1, answer: 'included' as const, cards: ['c1'], why: '' },
      { id: 2, answer: 'later' as const, cards: [], why: 'It needs the export first.' },
      { id: 3, answer: 'no' as const, cards: [], why: 'Nobody prints.' },
    ],
  };
  w.send('', [planned('c1', ['a.ts'])], 2, answers);
  equal(shown()[0], '1/open////true', 'the plan that waits builds it');
  w.e.dropIdea(1, 3);
  equal(shown()[0], '1/crossed out////true');
  w.e.openIdea(1, 3);
  w.e.approvePlan(4);
  w.e.dropIdea(4, 5);
  deepEqual(shown(), [
    '1/included/included//c1/false',
    '2/open/later/It needs the export first.//false',
    '3/no/no/Nobody prints.//false',
    '4/crossed out////false',
  ]);
});

test('the next stage says what was built and what is still open, and the prototype what comes later', async () => {
  const w = fresh('A', 'B', 'C'),
    goal = w.e.request('A converter', true, 1);
  w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'a1')], later: ['Weights', 'Colours'] });
  await w.build('a1', 2);
  tries(w, 1, true, 'fine', 3);
  const first = need(w, 4, 'prototype');
  deepEqual([first.features, first.later], [['entry'], ['Weights', 'Colours']]);
  w.e.feature('entry', true, '', 5);
  const { stage, features, open, later } = need(w, 6, 'stage');
  deepEqual([stage, features, open, later], [1, ['entry'], [], ['Weights', 'Colours']]);
  w.e.nextStage(goal, '', 7);
  w.plan(`request:${w.requests('stage')[0]!.id}`, [planned('b1', ['b.ts']), planned('b2', ['c.ts'])], 8, { later: ['Colours'] });
  await w.build('b1', 9);
  const second = need(w, 10, 'stage');
  deepEqual([second.stage, second.open, second.later], [2, ['b2'], ['Colours']]);
});

test('commits that nobody knows are named', () => {
  const w = fresh('A'),
    commits = [{ sha: 'abc', author: 'Zoë', title: 'A change by hand', files: ['a.js'] }];
  const one = need(w, 1, 'line', { stopped: { why: 'moved', main: 'x', lost: true, commits } });
  deepEqual([one.lost, one.commits.length], [true, 1]);
});

describe('while the owner was away', () => {
  test('the list names what counted, landed, was repaired and was dropped, until it is closed', async () => {
    const w = fresh('A', 'B', 'C'),
      goal = w.e.request('A converter', true, 1);
    equal(look(w, 1).away, null);
    w.plan(`request:${goal}`, [planned('a1', ['a.ts'], { feature: 'entry', title: 'Entry' })], 1, {
      features: [feature('entry', 'a1')],
      later: ['Weights', 'Colours'],
    });
    w.e.keepGoing(true, 10);
    equal(look(w, 10).away, null, 'nothing has happened yet');
    await w.build('a1', 11);
    tries(w, 1, false, 'It shows 0.', 12);
    w.send(`request:${w.requests('feature')[0]!.id}`, [planned('f1', ['a.ts'], { feature: 'entry', title: 'Repair' })], 13, {
      features: [feature('entry', 'f1')],
    });
    await w.build('f1', 14);
    tries(w, 2, true, 'fine', 15);
    look(w, 16); // the next stage is asked for by itself
    w.send(`request:${w.requests('stage')[0]!.id}`, [planned('b1', ['b.ts'])], 17, { later: [] });
    const { plans, landed, faults, gone } = look(w, 18).away!;
    deepEqual(plans, ['Repair: entry', 'Stage 2: Weights']);
    deepEqual(
      landed.map(({ id, title }) => `${id} ${title}`),
      ['a1 Entry', 'f1 Repair'],
    );
    deepEqual(faults, [{ feature: 'entry', title: 'entry', by: 'C', repaired: true }]);
    deepEqual(gone, ['Colours']);
    w.e.keepGoing(false, 20);
    await w.build('b1', 21);
    deepEqual(
      look(w, 22).away!.landed.map(({ id }) => id),
      ['a1', 'f1'],
      'what came after it is not part of it',
    );
    w.e.seen(23);
    equal(look(w, 23).away, null);
    w.e.keepGoing(true, 24);
    equal(look(w, 25).away, null);
  });
  test('while the switch is still on, only what was seen goes from the list', async () => {
    const w = fresh('A', 'B');
    w.card('c1', ['a.ts']);
    w.card('c2', ['b.ts']);
    w.e.keepGoing(true, 1);
    await w.build('c1', 2);
    equal(look(w, 3).away!.landed.length, 1);
    w.e.seen(3);
    equal(look(w, 3).away, null);
    await w.build('c2', 4);
    deepEqual(
      look(w, 5).away!.landed.map(({ id }) => id),
      ['c2'],
    );
  });
});

describe('one card in full', { concurrency: 4 }, () => {
  test(
    'what it is for, what was tried, its change and what it brings',
    withSite(async (site) => {
      site.use(CHECK);
      site.card('C1', ['feat/a.js', 'package.json'], CHECK, {
        goal: 'Add two numbers.',
        context: 'The page needs it.',
        done_when: ['1 and 2 give 3.'],
        rely_on: ['lib/a.js'],
      });
      const plain = await press(site, 'card', { card: 'C1' });
      deepEqual(
        [plain.goal, plain.context, plain.lines, plain.change],
        ['Add two numbers.', 'The page needs it.', ['1 and 2 give 3.'], ['feat/a.js', 'package.json']],
      );
      deepEqual([plain.rely, plain.check, plain.tries, plain.diff, plain.packages, plain.saved], [['lib/a.js'], CHECK, [], '', [], false]);
      const maple = await site.join();
      await maple.submit((await maple.say('next')).job, { 'feat/a.js': fine, 'package.json': '{"dependencies":{"left-pad":"1.0.0"}}' });
      const full = await press(site, 'card', { card: 'C1' });
      deepEqual([full.try, full.packages, full.files], [1, ['left-pad 1.0.0'], ['feat/a.js', 'package.json']]);
      match(full.diff, /left-pad/);
      equal(full.by, maple.id.split('-')[0]);
      await press(site, 'refuse', { card: 'C1', try: 1, text: 'Please without it.' });
      const back = await press(site, 'card', { card: 'C1' });
      match(back.tries.map(({ who, text }: { who: string; text: string }) => `${who}: ${text}`).join('\n'), /you: sent it back: [^]*Please without it\./);
      deepEqual([back.saved, back.diff !== ''], [true, true], 'the work is kept and can be seen');
      deepEqual((await press(site, 'card', { card: 'C9' })).code, 'STALE');
    }),
  );
  test(
    'a finished card still shows its change',
    withSite(async (site) => {
      site.use(CHECK);
      site.card('C1', ['feat/a.js']);
      const maple = await site.join();
      await maple.submit((await maple.say('next')).job, { 'feat/a.js': fine });
      equal((await press(site, 'judge', { card: 'C1', try: 1, works: true })).ok, true);
      await site.until(() => site.state_('C1') === 'done');
      match((await press(site, 'card', { card: 'C1' })).diff, /feat\/a\.js/);
    }),
  );
});

describe('pictures of a problem', { concurrency: 4 }, () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
    words = { text: 'It is blue.' },
    data = (content: Buffer): string => content.toString('base64');
  const kept = async (site: Site): Promise<string[]> => readdir(path.join(site.state, 'pictures')).catch(() => []);
  test(
    'they are kept beside the store, and the planner hears their names',
    withSite(async (site) => {
      equal((await press(site, 'report', { ...words, pictures: [data(PNG), data(Buffer.from('GIF89a, and more'))] })).ok, true);
      const names = JSON.parse(site.c.engine.db.one<{ pictures: string }>('select pictures from requests')!.pictures) as string[];
      deepEqual(
        names.map((name) => path.extname(name)),
        ['.png', '.gif'],
      );
      deepEqual((await kept(site)).sort(), [...names].sort());
      deepEqual(await readFile(path.join(site.state, 'pictures', names[0]!)), PNG);
      const planner = await site.join('planner');
      match((await planner.say('next')).text, new RegExp(`\\.cardcrew/pictures/${names[0]}`));
      // They stay out of the project and out of what the page shows.
      const everywhere = await readdir(site.p.root, { recursive: true }),
        picture = JSON.stringify((await ask(site.c.port, '/o/picture', { key: site.c.keys.owner })).body);
      // Something new may come with pictures too.
      equal((await press(site, 'request', { text: 'Like this', pictures: [data(PNG)] })).ok, true);
      const [like] = JSON.parse(site.c.engine.db.one<{ pictures: string }>("select pictures from requests where kind = 'goal'")!.pictures) as string[];
      ok((await kept(site)).includes(like!));
      for (const name of names) ok(!everywhere.some((file) => file.endsWith(name)) && !picture.includes(name), name);
    }),
  );
  test(
    'what is no picture, too large or too much is refused with a reason, and nothing is kept',
    withSite(async (site) => {
      const refused = async (pictures: unknown): Promise<string> => {
        const said = await press(site, 'report', { ...words, pictures });
        ok(!said.ok);
        return said.text;
      };
      match(await refused([data(PNG), data(Buffer.from('<svg onload="x"/>'))]), /no picture/i);
      match(await refused([data(Buffer.concat([PNG, Buffer.alloc(5 << 20)]))]), /5 MB/);
      match(await refused([PNG, PNG, PNG, PNG].map(data)), /three/i);
      match(await refused(['not base64 at all %']), /no picture/i);
      deepEqual(await kept(site), []);
      equal(site.c.engine.db.count('select count(*) from requests'), 0);
    }),
  );
});
