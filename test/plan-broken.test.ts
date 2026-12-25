import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardState, Joined, Must } from '../src/shared/plan.ts';
import { card, copy, example, joinTo, none, projectOf, type Loose } from './plans.ts';

const COUNT = 20_000;

/** The same numbers in every run, so that a failure can be repeated. */
let seed = 7;
const random = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];

const ODD: unknown[] = [
  null,
  0,
  5000,
  -1,
  1.5,
  true,
  false,
  '',
  ' ',
  'C01',
  'C99',
  'src/app.js',
  '../x',
  'a\nb',
  [],
  {},
  [[]],
  [null],
  [5],
  ['a', 5],
  ['C02'],
  [{}],
  { a: 1 },
  [{ file: 'a.js' }],
  { file: 'a.js', why: 'x' },
  { say: 'x' },
  { say: ['x'] },
  { run: 'x', expect: 5 },
  { run: 'x', expect: 'y' },
  'x'.repeat(5000),
  ['__proto__'],
  '__proto__',
  'constructor',
  ['../x'],
  'http://localhost:1/',
  'C:x',
  '\ud800',
  [{ id: 1, answer: 'no' }],
];
const OLD = {
  features: [{ id: 'f', title: 'F', finish: 'Z' }],
  cards: [card('O', ['src/app.js']), card('Z', ['z.js'], { after: ['O'], proof: { run: 'a', expect: 'b' } })],
};
const JOBS: Must[] = [
  {},
  { card: 'O' },
  { feature: 'f' },
  { repair: true },
  { first: true },
  { later: ['a', 'b'] },
  { ideas: [1, 2] },
  { newCheck: true },
  { base: 'O' },
];
const STATES: CardState[] = ['ready', 'stopped', 'done', 'working'];
const PROJECT = projectOf(['src/app.js', 'cli.js', 'cli.html'], { 'src/app.js': 900 }, { ignored: ['dist/'] });

/** The way to every value in a plan. */
const spots = (value: unknown, way: string[] = []): string[][] =>
  value && typeof value === 'object' ? [way, ...Object.entries(value).flatMap(([key, x]) => spots(x, [...way, key]))] : [way];

function breakOne(plan: Loose): void {
  const way = pick(spots(plan));
  if (!way.length) return;
  const last = way.pop()!;
  const at: any = way.reduce<any>((value, key) => value[key], plan);
  if (random() >= 0.2) at[last] = copy(pick(ODD));
  else if (Array.isArray(at)) at.splice(Number(last), 1);
  else delete at[last];
}

function fullPlan(): Loose {
  const plan = copy(example);
  Object.assign(plan, {
    shared: random() < 0.5 ? [{ file: 'cli.js', why: 'x' }] : [],
    later: random() < 0.5 ? ['a'] : [],
    drop: random() < 0.3 ? ['O'] : [],
    setup: 'npm ci',
    check: 'npm test',
    start: 'npm start',
  });
  if (random() < 0.3)
    plan.ideas = [
      { id: 1, answer: 'included', cards: ['C01'] },
      { id: 2, answer: 'no', why: 'x' },
    ];
  if (random() < 0.3) plan.cards[0].replaces = 'O';
  if (random() < 0.3) plan.cards[0].why = 'x';
  if (random() < 0.3) plan.features[0].try.open = 'cli.html';
  if (random() < 0.6) plan.cards[1].bug = { steps: 'a', expected: 'b', actual: 'c', cause: 'd', cause_is: 'suspected', output: 'e' };
  return plan;
}

const areTexts = (...values: unknown[]): boolean => values.every((value) => typeof value === 'string');
const areLists = (...values: unknown[]): boolean => values.every((value) => Array.isArray(value) && areTexts(...value));

function rightTypes(result: Joined): boolean {
  const cards = result.news.every(
    (c) =>
      areTexts(c.id, c.title, c.goal, c.check, c.feature, c.why, c.context, c.replaces, ...Object.values(c.bug ?? {}), ...Object.values(c.proof ?? {})) &&
      areLists(c.change, c.rely_on, c.after, c.done_when) &&
      c.context.trim() !== '',
  );
  const features = result.whole.features.every(
    (f) => areTexts(f.id, f.title, f.finish, f.try.say, f.try.open, f.try.run) && areLists(f.try.steps) && f.title !== '' && f.id !== '',
  );
  return cards && features && areLists(result.later ?? [], result.owner, result.drop, result.approvals, result.commands);
}

test(`${COUNT} random broken plans: no crash, no strange answer, no wrong type`, () => {
  let fine = 0;
  for (let i = 0; i < COUNT; i++) {
    const plan = fullPlan();
    for (let k = 1 + Math.floor(random() * 4); k > 0; k--) breakOne(plan);
    const text = (): string => JSON.stringify(plan).slice(0, 700);
    const states = new Map<string, CardState>();
    const state = (id: string): CardState => states.get(id) ?? (states.set(id, pick(STATES)), states.get(id)!);
    let result: Joined;
    try {
      result = joinTo(random() < 0.5 ? OLD : none, plan, state, pick(JOBS), PROJECT, random() < 0.2);
    } catch (error) {
      throw new Error(`plan ${i} crashed: ${text()}`, { cause: error });
    }
    for (const said of [...result.problems, ...result.warnings]) assert.doesNotMatch(said, /undefined|\[object|NaN/, text());
    if (result.problems.length) continue;
    fine++;
    assert.ok(rightTypes(result), text());
  }
  assert.ok(fine > 50 && fine < COUNT / 2, `${fine} plans passed`);
});
