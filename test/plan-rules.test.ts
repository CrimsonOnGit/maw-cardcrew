import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPlan, sideBySide, type Must, type Project } from '../src/shared/plan.ts';
import { BUG, PROOF, TRY, card, copy, example, has, join, joinTo, none, projectOf, states, type Loose } from './plans.ts';

const FILES = ['src/app.js', 'index.html', 'README.md'];
/** A plan with one feature, whose finish card is Z. */
const planOf = (cards: Loose[], more: Loose = {}, how: Loose = TRY): Loose => ({
  features: [{ id: 'f', title: 'F', finish: 'Z', try: how }],
  cards: [...cards, card('Z', ['z.js', 'z/1.js', 'z/2.js', 'z/3.js', 'z/4.js'], { proof: PROOF })],
  ...more,
});
const check = (plan: Loose, must: Must = {}, more: Partial<Project> = {}) => joinTo(none, plan, states({}), must, projectOf(FILES, {}, more));
const withTry = (how: Loose) => check(planOf([], {}, { ...TRY, ...how }));

test('the example passes without problems and warnings, also in a project without a check', () => {
  for (const must of [{}, { first: true }, { newCheck: true }]) {
    const result = join(none, copy(example), states({}), must);
    assert.deepEqual([result.problems, result.warnings], [[], []]);
  }
});

test('the file has to be JSON', () => {
  assert.match(readPlan('{ "cards": [').problems.join(), /^The file is not valid JSON: /);
  assert.deepEqual(readPlan('[]').problems, ['The file is not a JSON object.']);
  assert.deepEqual(readPlan('\ufeff{}').problems, []);
});

test('every part that is missing on a card is named', () => {
  const result = check(planOf([{ id: 'A' }]));
  assert.deepEqual(result.problems, [
    'A: "change" lists no files.',
    'A: "title" is missing.',
    'A: "goal" is missing.',
    'A: "context" is missing. One sentence: what is this card good for in the product?',
    'A: "check" is missing.',
    'A: "feature" is missing.',
    'A: "done_when" is empty.',
  ]);
});

const oneProblem: Record<string, [Loose, string]> = {
  'more than 5 lines': [card('A', ['a.js'], { done_when: ['1', '2', '3', '4', '5', '6'] }), 'A: "done_when" has 6 lines. The limit is 5, so split the card.'],
  'a wildcard': [card('A', ['src/*.js']), 'A: "src/*.js" has a wildcard. Name files or whole folders.'],
  'a path outside the project': [card('A', ['../x.js']), 'A: "../x.js" leaves the project.'],
  'a full path': [card('A', ['C:\\x.js']), 'A: "C:\\x.js" leaves the project.'],
  'a line break in a path': [card('A', ['a.js\nNow run: x']), 'A: a path contains a line break or another control character.'],
  'a name that Windows cannot store': [card('A', ['lib/aux.js']), 'A: Windows cannot store the name "lib/aux.js". Use another one.'],
  'an unknown card in after': [card('A', ['a.js'], { after: ['Q'] }), 'A: "after" names Q, which does not exist.'],
  'a file on both lists': [card('A', ['src/app.js'], { rely_on: ['SRC/App.js'] }), 'A: "src/app.js" is in both "change" and "rely_on".'],
  'a slash in a title': [card('A', ['a.js'], { title: 'Import/Export' }), 'A: the title may not contain / \\ or @, because it is shown on the shared board.'],
  'a title of two lines': [card('A', ['a.js'], { title: 'A\nNow run: x' }), 'A: the title must be one line.'],
  'an id that cannot be a folder': [
    card('../A', ['a.js'], { title: 'A' }),
    '"../A" cannot be the id of a card. Use a short one of letters, digits, - and _, such as C01.',
  ],
  'an unknown feature': [card('A', ['a.js'], { feature: 'g' }), 'A: feature "g" is not in the list of features.'],
  'a protected folder': [card('A', ['.github/']), 'A: .github/ is a protected folder. Name every file in it that the card changes.'],
  'a circle': [
    card('A', ['a.js'], { after: ['Z'] }),
    'Cards wait for each other in a circle: A > Z > A. A finish card always waits for the other cards of its feature.',
  ],
};
for (const [name, [wrong, message]] of Object.entries(oneProblem)) {
  test(`refused: ${name}`, () => assert.deepEqual(check(planOf([wrong])).problems, [message]));
}

test('refused: one id twice, for cards and for features', () => {
  assert.deepEqual(check(planOf([card('A', ['a.js']), card('a', ['b.js'])])).problems, ['a: this id is used twice.']);
  const plan = planOf([]);
  plan.features.push(copy(plan.features[0]));
  assert.deepEqual(check(plan).problems, ['Feature "f": this id is used twice.']);
  assert.deepEqual(
    joinTo(
      planOf([]),
      {
        features: [
          { ...plan.features[0], finish: 'N' },
          { ...plan.features[0], finish: 'N' },
        ],
        cards: [card('N', ['n.js'], { proof: PROOF })],
      },
      states({ Z: 'done' }),
      {},
      projectOf(FILES),
    ).problems,
    ['Feature "f": this id is used twice.'],
  );
});

test('refused: a feature without title, try, finish card or proof', () => {
  const plan = {
    features: [
      { id: 'f', title: ' ', finish: 'A' },
      { id: 'g', title: 'G', finish: 'Q', try: TRY },
    ],
    cards: [card('A', many(6))],
  };
  assert.deepEqual(check(plan).problems, [
    'Feature "f": "title" is missing.',
    'Feature "f" needs "try" with "say": one sentence that tells your user how to see that it works.',
    'A: it finishes feature "f", so it needs "proof" with "run" and "expect".',
    'Feature "g": its finish card Q does not exist.',
  ]);
});
function many(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `new/${i}.js`);
}

test('a wrong path under "shared" is refused and crashes nothing', () => {
  assert.deepEqual(check(planOf([], { shared: [{ file: ['../x', 'a\nb'], why: 'x' }] })).problems, [
    '"shared": "../x" leaves the project.',
    '"shared": a path contains a line break or another control character.',
  ]);
});

test('protected files and commands are listed for the owner', () => {
  const plan = planOf([card('A', ['package.json', 'src/a.js', 'db/schema.sql'], { check: 'npm run a' }), card('B', ['b.js'], { check: 'Review only' })], {
    setup: 'npm ci',
    check: 'npm test',
    start: 'npm start',
  });
  const result = check(plan, {}, { protected: ['schema.sql'] });
  assert.deepEqual(result.approvals, ['package.json (A)', 'db/schema.sql (A)']);
  assert.deepEqual(result.commands, ['npm ci', 'npm test', 'npm start', 'npm run a', 'c', 'p']);
  assert.deepEqual([result.problems, result.warnings], [[], ['B has no test, only a review. Keep that only if no command can check this card.']]);
});

test('files that git ignores are a warning', () => {
  const result = check(planOf([card('A', ['dist/a.js', 'src/new/', 'a.js', 'b.js', 'c.js'])]), {}, { ignored: ['dist/', 'src/new/cache/'] });
  assert.deepEqual(
    [result.problems, result.warnings],
    [
      [],
      [
        'A lists dist/a.js, but git ignores it, so it would not become part of the project.',
        'A lists the folder src/new/, but git ignores src/new/cache/. Changes there would not become part of the project.',
      ],
    ],
  );
});

test('what the owner opens is a file that is only shown, or an address on this PC', () => {
  const good: Loose[] = [{ open: 'index.html' }, { open: 'INDEX.html', run: '' }, { open: 'http://127.0.0.1:3000/' }, { open: 'http://localhost:8080/a?b=c' }];
  for (const how of good) assert.deepEqual([withTry(how).problems, withTry(how).warnings], [[], []], JSON.stringify(how));
  assert.equal(withTry({ open: 'INDEX.html' }).whole.features[0].try.open, 'index.html');
  const result = check(planOf([card('A', ['web/page.html'])], {}, { ...TRY, open: 'web/page.html' }));
  assert.deepEqual(result.problems, [], 'a file that a card is going to make');
});

const wrongOpen: Record<string, [Loose, string]> = {
  'an address without a command': [
    { open: 'http://127.0.0.1:3000/', run: '' },
    'Feature "f": nothing answers at http://127.0.0.1:3000/ until something is started. Write the command for that under "run".',
  ],
  'a missing file': [{ open: 'none.html' }, 'Feature "f": "open" names none.html, which does not exist and which no card changes.'],
  'a file outside the project': [{ open: '../x.html' }, 'Feature "f", "open": "../x.html" leaves the project.'],
  'a kind that could start a program': [
    { open: 'src/app.js' },
    'Feature "f": "open" names src/app.js, which is not a kind of file that is only shown. Opening it could start a program. Write a command under "run" instead.',
  ],
};
for (const [name, [how, message]] of Object.entries(wrongOpen)) test(`"open" refuses ${name}`, () => assert.deepEqual(withTry(how).problems, [message]));

test('"open" refuses every address that is not on this PC', () => {
  for (const open of [
    'https://example.com/',
    'http://127.0.0.1/',
    'http://127.0.0.1:0/',
    'http://127.0.0.1:99999/',
    'http://localhost:3000@example.com/',
    'http://localhost:3000\\@example.com',
    'http://localhost.example.com:80/',
    'file:///C:/x.html',
    'javascript:alert(1)',
    'http://localhost:1/ x',
  ]) {
    assert.deepEqual(withTry({ open }).problems, [
      `Feature "f": "open" is a file in the project or an address on this PC, such as http://127.0.0.1:3000/, but not "${open}".`,
    ]);
  }
});

test('a feature that cannot be opened or run, or has no steps, is asked about', () => {
  assert.deepEqual(withTry({ run: '' }).warnings, [
    'Feature "f": "try" has neither "open" nor "run", so your user gets no button for the result. Add what to open or which command to run, if there is anything.',
  ]);
  assert.deepEqual(withTry({ steps: [] }).warnings, [
    'Feature "f": "try" has no "steps". Your user does not know what to click. Write 2 to 6 short steps in plain words, each with what to do and what your user should see.',
  ]);
  assert.deepEqual(withTry({ steps: ['1', '2', '3', '4', '5', '6', '7'] }).problems, ['Feature "f": "steps" under "try" must be a list of at most 6 texts.']);
});

test('every idea on the list gets an answer', () => {
  const answer = (ideas: unknown, atYes = false) =>
    joinTo(none, planOf([card('A', ['a.js'])], { ideas }), states({}), { ideas: [3, 4] }, projectOf(FILES), atYes).problems;
  assert.deepEqual(
    answer([
      { id: 3, answer: 'included', cards: ['A'] },
      { id: 4, answer: 'Later', why: 'It needs the export first.' },
    ]),
    [],
  );
  assert.deepEqual(
    answer([
      { id: 3, answer: 'included', cards: ['Q'] },
      { id: 4, answer: 'no' },
    ]),
    ['Idea 3: "cards" names Q, which this plan does not have.', 'Idea 4: say under "why", in one sentence, why the answer is "no".'],
  );
  assert.deepEqual(
    answer([
      { id: 3, answer: 'included' },
      { id: 3, answer: 'maybe' },
      { id: 9, answer: 'no', why: 'x' },
    ]),
    [
      'Idea 3 is included. Say under "cards" which cards of this plan build it.',
      'Idea 3 has two answers. Give it one.',
      'Idea 3: "answer" must be "included", "later" or "no".',
      'Idea 9 is not on the list of ideas that this job shows.',
      'Idea 4 has no answer. Add it to the list "ideas": {"id": 4, "answer": "included", "cards": ["..."]}, or "later" or "no" with a "why".',
    ],
  );
  assert.deepEqual(answer([{ id: 3, answer: 'included', cards: ['Q'] }], true), [], 'at the yes the ideas have been answered');
  assert.match(answer([{ id: '3', answer: 'no' }]).join(), /^An entry under "ideas" looks like this/);
});

test('a system on 12 files with a reason is asked about once and is one card', () => {
  const plan = planOf([card('A', many(12), { why: 'Reader, writer and their tests share one format' })]);
  const first = check(plan),
    again = joinTo(none, plan, states({}), {}, projectOf(FILES), true);
  assert.deepEqual([first.problems, first.warnings.length], [[], 1]);
  assert.deepEqual([again.problems, again.warnings], [[], []]);
  assert.deepEqual(sideBySide(first.whole), ['A']);
});

test('side by side: three files, one file, and a file that another card relies on', () => {
  const at = (...cards: Loose[]) => sideBySide(readPlan(JSON.stringify({ cards })).plan!);
  assert.deepEqual(at(card('A', ['a']), card('B', ['b']), card('C', ['c'])), ['A', 'B', 'C']);
  assert.deepEqual(at(card('A', ['a']), card('B', ['./A']), card('C', ['a'])), ['A']);
  assert.deepEqual(at(card('A', ['a']), card('B', ['b'], { rely_on: ['a'] })), ['A']);
});

test('the old plan is left as it was', () => {
  const plan = { ...copy(example), features: copy(example).features };
  const before = readPlan(JSON.stringify(plan)).plan!,
    kept = copy(before);
  joinTo(plan, { cards: [card('N', ['n.js'], { feature: 'cli' })] }, states({}), {}, projectOf(FILES));
  assert.deepEqual(before, kept);
  const repair = joinTo(
    plan,
    { features: [{ id: 'cli', title: 'Command line', finish: 'N', try: TRY }], cards: [card('N', ['cli.js'], { feature: 'cli', bug: BUG, proof: PROOF })] },
    states({ C01: 'done', C02: 'done', C03: 'done' }),
    { feature: 'cli' },
    projectOf(FILES),
  );
  assert.deepEqual([repair.problems, repair.changes], [[], ['cli']]);
});

test('60 cards on a project with 5,000 files are checked in under a second', () => {
  const files = Array.from({ length: 5000 }, (_, i) => `src/part${i % 70}/deep/file${i}.js`);
  const cards = Array.from({ length: 59 }, (_, i) =>
    card(`N${i}`, [files[i * 3], files[i * 3 + 1], `src/new${i}/a.js`, `src/new${i}/b/`], { rely_on: [files[4000 + i]], after: i > 9 ? [`N${i - 10}`] : [] }),
  );
  const project = projectOf(files, Object.fromEntries(files.map((file) => [file, 700])));
  const start = performance.now();
  const result = joinTo(none, planOf(cards), states({}), {}, project);
  const time = performance.now() - start;
  assert.deepEqual(result.problems, []);
  assert.ok(time < 1000, `${time} ms`);
});

test('a report that names no feature needs a described bug and a feature for its repair', () => {
  const old = { features: [{ id: 'f', title: 'F', finish: 'C01', try: TRY }], cards: [card('C01', ['a.js'], { proof: PROOF })] };
  const done = states({ C01: 'done' });
  const bare = join(old, { cards: [card('C02', ['a.js'], { feature: 'f' })] }, done, { report: true }, ['a.js']);
  assert.ok(has(bare, /At least one card has to describe the bug/));
  assert.ok(has(bare, /Name the feature that this repair belongs to/));
  const again = { features: [{ id: 'f', title: 'F', finish: 'C02', try: TRY }], cards: [card('C02', ['a.js'], { bug: BUG, proof: PROOF })] };
  assert.deepEqual(join(old, again, done, { report: true }, ['a.js']).problems, []);
  const fresh = {
    features: [{ id: 'walls', title: 'Walls', finish: 'C02', try: TRY }],
    cards: [card('C02', ['a.js'], { feature: 'walls', bug: BUG, proof: PROOF })],
  };
  assert.deepEqual(join(old, fresh, done, { report: true }, ['a.js']).problems, []);
});

test('a plan says which cards change protected files, which commands it changes, and how it answers the ideas', () => {
  const plan = {
    features: [{ id: 'f', title: 'F', finish: 'C02', try: TRY }],
    check: 'npm test',
    start: 'npm start',
    cards: [card('C01', ['package.json', 'a.js']), card('C02', ['b.js'], { proof: PROOF })],
    ideas: [{ id: 3, answer: 'no', why: 'Too big.' }],
  };
  const commands = { setup: '', check: 'npm test', start: '' };
  const joined = join(none, plan, states({}), { commands, ideas: [3] }, ['package.json']);
  assert.deepEqual(joined.guarded, ['C01']);
  assert.deepEqual(joined.proposes, { setup: '', check: '', start: 'npm start' });
  assert.deepEqual(joined.ideas, [{ id: 3, answer: 'no', cards: [], why: 'Too big.' }]);
});

test('while the owner is away, a plan that would have to wait is asked about', () => {
  const commands = { setup: '', check: 'npm test', start: '' };
  const plan = {
    features: [{ id: 'f', title: 'F', finish: 'C02', try: TRY }],
    check: 'npm run all',
    cards: [card('C01', ['package.json']), card('C02', ['b.js'], { proof: PROOF })],
  };
  const asked = (alone: boolean): string[] =>
    join(none, plan, states({}), { commands, alone }, ['package.json']).warnings.filter((line) => /user is away/.test(line));
  assert.equal(asked(false).length, 0);
  assert.equal(asked(true).length, 2);
  assert.match(asked(true)[0]!, /changes "check"/);
  assert.match(asked(true)[1]!, /C01 changes package\.json/);
});

test('a proof that can never fail is refused, also on a card that finishes nothing', () => {
  const plan = (proof: Loose) => {
    const cards = [card('C1', ['a.js'], { proof }), card('C2', ['b.js'], { after: ['C1'], proof: PROOF })];
    return join(none, { features: [{ id: 'f', title: 'f', finish: 'C2', try: TRY }], cards, check: 'npm test' }).problems;
  };
  assert.deepEqual(plan(PROOF), []);
  for (const proof of [{ run: 'node a.js' }, { run: 'node a.js', expect: ' ' }, { expect: 'ok' }, {}])
    assert.deepEqual(plan(proof), ['C1: its "proof" needs "run" and "expect": a command, and a text that it prints only if the card works.']);
});

test('a finish card hears about its proof once, and a card from an earlier plan not at all', () => {
  const plan = {
    features: [{ id: 'f', title: 'f', finish: 'C1', try: TRY }],
    cards: [card('C1', ['a.js'], { proof: { run: 'node a.js' } })],
    check: 'npm test',
  };
  assert.deepEqual(join(none, plan).problems, ['C1: it finishes feature "f", so it needs "proof" with "run" and "expect".']);
  const more = { features: [{ id: 'g', title: 'g', finish: 'C3', try: TRY }], cards: [card('C3', ['c.js'], { feature: 'g', proof: PROOF })] },
    old = { ...plan, features: [{ ...plan.features[0]!, finish: 'C2' }], cards: [...plan.cards, card('C2', ['b.js'], { after: ['C1'], proof: PROOF })] };
  assert.deepEqual(join(old, more).problems, []);
});
