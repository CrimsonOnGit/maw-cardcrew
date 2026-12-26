// Modules: the parts of a project, as each plan names them.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { look } from './look.ts';
import { card, has, join, PROOF, TRY } from './plans.ts';
import { feature, fresh, planned } from './world.ts';

/** A plan of so many cards, the last one finishes the feature. */
const plan = (modules: (string | undefined)[], more: object = {}): object => ({
  features: [{ id: 'f', title: 'F', finish: `C${modules.length}`, try: TRY }],
  cards: modules.map((module, n) => card(`C${n + 1}`, [`f${n}.js`], { module, ...(n === modules.length - 1 ? { proof: PROOF } : {}) })),
  ...more,
});
const without = (id: string) => (join({ features: [], cards: [] }, plan(['Battle', 'Shop'])).news.find((one) => one.id === id) ?? {}) as { module?: string };

test('a card carries its module, and a wrong type is named', () => {
  equal(without('C1').module, 'Battle');
  ok(has(join({ features: [], cards: [] }, plan([7 as unknown as string])), /C1: "module" must be a text\./));
});

test('a known module keeps its spelling, and a card that takes over keeps the module of the old one', () => {
  const old = { features: [], cards: [card('C0', ['x.js'], { module: 'Battle', feature: 'g' })] },
    joined = join(old, {
      ...plan([' battle  ', undefined]),
      cards: [card('C1', ['a.js'], { module: ' battle ' }), card('C2', ['x.js'], { module: undefined, replaces: 'C0', proof: PROOF })],
    });
  deepEqual(
    joined.news.map(({ module }) => module),
    ['Battle', 'Battle'],
  );
});

test('a plan for a goal says for each card which module it belongs to, but not a small one, and not a repair', () => {
  const none = { features: [], cards: [] },
    six = [undefined, 'A', 'A', 'B', 'B', undefined],
    missing = /^C1, C6: "module" is missing\./;
  ok(has(join(none, plan(six), undefined, { first: true }), missing));
  ok(has(join(none, plan(six), undefined, { later: [] }), missing));
  ok(!has(join(none, plan(six.slice(1)), undefined, { first: true }), /"module" is missing/));
  ok(!has(join(none, plan(six), undefined, { report: true }), /"module" is missing/));
});

test('few modules with short names', () => {
  const none = { features: [], cards: [] };
  ok(has(join(none, plan(['A', 'B', 'C', 'D', 'E', 'F', 'G'])), /7 new modules/));
  ok(!has(join(none, plan(['A', 'B', 'C', 'D', 'E', 'F', 'a'])), /new modules/));
  const known = { features: [], cards: [card('C0', ['x.js'], { module: 'G', feature: 'g' })] };
  ok(!has(join(known, plan(['A', 'B', 'C', 'D', 'E', 'F', 'G'])), /new modules/));
  ok(has(join(none, plan(['Everything that moves on the field'])), /C1: "module" is too long/));
});

test('the page shows every module with a colour that stays, whatever a later plan brings', () => {
  const w = fresh('A');
  w.plan('', [planned('c1', ['a.ts'], { module: 'Groundwork' }), planned('c2', ['b.ts'], { module: 'Battle' })], 1);
  w.plan('', [planned('c3', ['a.ts'], { module: 'Sound', replaces: 'c1' }), planned('c4', ['d.ts'], { module: 'Battle' })], 2);
  const { modules, cards } = look(w, 3);
  deepEqual(modules, ['Groundwork', 'Battle', 'Sound']);
  deepEqual(
    cards.map(({ id, module }) => `${id} ${module}`),
    ['c3 Sound', 'c2 Battle', 'c4 Battle'],
  );
});

test('a card without a module stands with its feature, and a repair of the project with the repairs', () => {
  const w = fresh('A');
  w.plan('', [planned('c1', ['a.ts'], { feature: 'entry' }), planned('c2', ['b.ts'])], 1, { features: [{ ...feature('entry', 'c1'), title: 'Type numbers' }] });
  w.card('c3', ['c.ts'], { repair: 1 });
  deepEqual(
    look(w, 2).cards.map(({ module }) => module),
    ['Type numbers', '', 'Repairs'],
  );
});

test('the planner hears the names that exist', async () => {
  const { planText } = await import('../src/coordinator/texts/plans.ts'),
    { planned: _, ...scene } = {
      planned,
      project: 'C:/x',
      check: 'c',
      writes: 'w',
      away: false,
      again: false,
      answer: '',
      ideas: [],
      finished: [],
      open: [],
      long: [],
      ids: ['C1'],
      elsewhere: [],
      builders: 0,
    },
    text = (modules: string[]): string =>
      planText('cedar-1234', { kind: 'goal', goal: 'g', prototype: true, pictures: [] }, { ...scene, modules }, (one) => one);
  match(text(['Battle', 'Shop']), /\nModules so far: Battle, Shop\. Use these names again where they fit\./);
  ok(!text([]).includes('Modules so far'));
  match(text([]), /"module" names the part of the project/);
});
