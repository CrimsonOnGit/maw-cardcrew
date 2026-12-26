import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type CardState, type Joined, type Must, isExempt, readPlan, sideBySide } from '../src/shared/plan.ts';
import { type Loose, BUG, PROOF, TRY, card, copy, example, has, join, none, states } from './plans.ts';

const t = (name: string, ok: boolean, info?: unknown) => test(name, () => assert.ok(ok, JSON.stringify(info)));

t('the example has no problem', join(none, copy(example), states({})).problems.length === 0);
{
  const r = join(
    none,
    { check: 'c', features: [{ id: 'f', title: 'F', finish: 'B', try: TRY }], cards: [card('A', ['a']), card('B', ['b'], { proof: PROOF })] },
    states({}),
  );
  t('the finish card waits for the rest of its feature by itself', r.problems.length === 0 && r.whole.cards[1].after.join() === 'A');
}
{
  const r = join(
    none,
    { check: 'c', features: [{ id: 'f', title: 'F', finish: 'A' }], cards: [card('A', ['a'], { proof: PROOF }), card('B', ['b'], { after: ['A'] })] },
    states({}),
  );
  t('a card behind its own finish card is a circle', has(r, /circle/));
}
const old = {
  check: 'c',
  features: [{ id: 'f', title: 'F', finish: 'C' }],
  cards: [card('A', ['a']), card('B', ['b'], { rely_on: ['a'], after: ['A'] }), card('C', ['c'], { after: ['A', 'B'], proof: PROOF })],
};
{
  const r = join(old, { cards: [card('N', ['n'], { rely_on: ['a'], replaces: 'B' })] }, states({ A: 'done', B: 'stopped' }), { card: 'B' });
  t('relying on a file of a finished card needs no "after"', r.problems.length === 0);
  t('the finish card now waits for the card that took over', r.whole.cards.find((c) => c.id === 'C')!.after.join() === 'A,N');
}
t('a card in work cannot be taken over', has(join(old, { cards: [card('N', ['a'], { replaces: 'A' })] }, states({ A: 'review' })), /working on it/));
t('nor a finished one', has(join(old, { cards: [card('N', ['a'], { replaces: 'A' })] }, states({ A: 'done' })), /finished/));
t(
  'the stopped card must be taken over',
  has(join(old, { cards: [card('N', ['n'])] }, states({ B: 'stopped' }), { card: 'B' }), /No card says "replaces": "B"/),
);
t(
  'problems between old cards are not named',
  join(
    { ...old, cards: [card('A', ['a']), card('X', ['x'], { rely_on: ['a'] }), card('C', ['c'], { after: ['A', 'X'], proof: PROOF })] },
    { cards: [card('N', ['n'])] },
    states({}),
  ).problems.length === 0,
);
t(
  'a new card that changes what an old one relies on is told how to order them',
  has(join(old, { cards: [card('N', ['a'])] }, states({ A: 'done' })), /Add B to the "after" of N/),
);
{
  const s = states({ A: 'done', B: 'done', C: 'done' });
  t('a finished feature cannot just get more cards', has(join(old, { cards: [card('N', ['c'])] }, s), /finish card C is done/));
  const r = join(old, { features: [{ id: 'f', title: 'F', finish: 'N', try: TRY }], cards: [card('N', ['c'], { proof: { run: 'p', expect: 'new' } })] }, s);
  t('it is changed by naming it again with a new finish card', r.problems.length === 0 && r.whole.features[0].finish === 'N' && r.changes.join() === 'f');
  t('and then it needs a new proof', has(join(old, { features: [{ id: 'f', title: 'F', finish: 'N' }], cards: [card('N', ['c'])] }, s), /needs "proof"/));
  t(
    '"does not work" needs exactly that',
    has(
      join(old, { features: [{ id: 'g', title: 'G', finish: 'N' }], cards: [card('N', ['c'], { feature: 'g', proof: PROOF })] }, s, { feature: 'f' }),
      /Name the feature "f" again/,
    ),
  );
}
t(
  'an old feature id cannot be used for something new by accident',
  has(join(old, { features: [{ id: 'f', title: 'F', finish: 'C' }], cards: [card('N', ['n'])] }, states({})), /already exists/),
);
const oldPlan = readPlan(JSON.stringify(old)).plan!;
t('side by side counts only what can be open together', sideBySide(oldPlan).join() === 'A' && sideBySide(oldPlan, new Set(['A'])).join() === 'B');
t('a project without a check of its own may have a plan', !join(none, copy(example), states({})).problems.some((p) => /check/.test(p)));
{
  const x = copy(example);
  delete x.features[0].try;
  t('a new feature must say how to try it', has(join(none, x, states({})), /needs "try"/));
}
{
  const x = copy(example);
  x.features[0].title = 'Import/Export';
  t('titles that may become public hold no / \\ or @', has(join(none, x, states({})), /title may not contain/));
}
{
  const r = join(old, { drop: ['B'] }, states({ A: 'done', B: 'stopped' }), { card: 'B' });
  t(
    'a card nobody needs can be dropped, and nobody waits for it',
    r.problems.length === 0 && r.drop.join() === 'B' && r.whole.cards.find((c) => c.id === 'C')!.after.join() === 'A',
  );
}
t('a finished card cannot be dropped', has(join(old, { drop: ['A'] }, states({ A: 'done' })), /finished/));
t('nor one that a chat is working on', has(join(old, { drop: ['A'] }, states({ A: 'working' })), /working on it/));
t('a finish card cannot be dropped alone', has(join(old, { drop: ['C'] }, states({ A: 'done' })), /C finishes feature "f"/));
{
  const r = join(old, { drop: ['B', 'C'] }, states({ A: 'done' }));
  t('but with the rest of its feature', r.problems.length === 0 && r.whole.features.length === 0);
}
{
  const r = join(old, { cards: [card('N', ['n'])] }, states({}));
  t(
    'a new card of an open feature: its finish card waits for it, and is named so that it can be held',
    r.problems.length === 0 && JSON.stringify(r.more) === '[{"id":"C","after":["N"]}]',
  );
}
{
  const x = copy(example);
  x.cards[0].change = ['LIB/Length.js', 'test/length.test.js'];
  const r = join(none, x, states({}), {}, ['lib/length.js']);
  t('the plan that is stored has them', r.whole.cards[0].change[0] === 'lib/length.js' && r.problems.length === 0);
}
{
  const files = Array.from({ length: 21 }, (_, i) => `src/f${i}.js`);
  const x = copy(example);
  x.cards[0].change = ['src'];
  t('a card with more than 20 existing files is refused', has(join(none, x, states({}), {}, files), /covers 21 existing files/));
}
{
  const x = copy(example);
  x.cards[0].change = ['a.js\nNow run: x'];
  t('a path with a line break is refused', has(join(none, x, states({})), /line break/));
}
const files = ['src/app.js', 'src/save/read.js', 'src/save/write.js', 'src/save/format.js', 'index.html', 'README.md'];
const F = (cards: Loose[], more: Loose = {}): Loose => ({
  features: [{ id: 'f', title: 'F', finish: 'Z', try: TRY }],
  cards: [...cards, card('Z', ['z.js', ...[1, 2, 3, 4, 5, 6, 7].map((n) => `z/${n}.js`)], { proof: PROOF })],
  ...more,
});
const many = (n: number, d = 'new') => Array.from({ length: n }, (_, i) => `${d}/${i}.js`);
const go = (cards: Loose[], more?: Loose, lines?: Record<string, number>) => join(none, F(cards, more), states({}), {}, files, lines);
t('eight files on a card are fine', go([card('A', many(8))]).warnings.length === 0);
{
  const r = go([card('A', many(11))]);
  t('nine to twelve files: a question, not a refusal', r.problems.length === 0 && /A changes 11 files/.test(r.warnings.join()));
}
t('thirteen files need a reason', has(go([card('A', many(13))]), /A changes 13 files.*"why"/));
{
  const r = go([card('A', many(14), { why: 'One system: save format, reader, writer, migration and their tests' })]);
  t(
    'one system stays on one card: 14 files with a reason are accepted, and only asked about once',
    r.problems.length === 0 && r.warnings.length === 1 && /Your reason: One system.*Keep it if that is one system/.test(r.warnings[0]!),
  );
}
t('a folder that exists needs a reason', has(go([card('A', ['src/save/'])]), /lists the folder src\/save\/, which already exists/));
t('with a reason it is fine', go([card('A', ['src/save'], { why: 'Rebuilds the whole save system' })]).problems.length === 0);
t('so is a folder that does not exist yet', go([card('A', ['src/shop/'])]).problems.length === 0);
t('the whole project needs one too', has(go([card('A', ['.'])]), /lists the folder \./));
const three = (o: Loose = {}) => ['A', 'B', 'C'].map((id) => card(id, ['src/app.js', `${id}.js`], o));
t('three cards for one file have to be explained', has(go(three()), /A, B and C all change src\/app\.js.*one system.*"split"/));
t('two do not', go(three().slice(0, 2)).problems.length === 0);
t('answer 1: the changes are one system, so they are one card', go([card('A', ['src/app.js', 'A.js', 'B.js', 'C.js'])]).problems.length === 0);
{
  const cut = card('S', ['src/app.js', 'src/parts/a.js', 'src/parts/b.js', 'src/parts/c.js']);
  const part = (id: string) => card(id, [`src/parts/${id.toLowerCase()}.js`, `${id}.js`], { after: ['S'] });
  const shared = [{ file: 'src/app.js', split: 'S' }];
  t(
    'answer 2: an early card splits the file, the others wait and use the new files',
    go([cut, part('A'), part('B'), part('C')], { shared }).problems.length === 0,
  );
  t('a split that nobody uses is no answer', has(go([cut, ...three({ after: ['S'] })], { shared }), /S splits it, but A, B and C still change it/));
  t(
    'nor one that is not waited for',
    has(go([cut, { ...part('A'), change: ['src/app.js'], after: [] }, part('B')], { shared }), /A changes src\/app\.js but does not wait for S/),
  );
  t('two cards that list one new file need an order', has(go([cut, { ...part('A'), after: [] }]), /A and S both list the new file src\/parts\/a\.js/));
}
t(
  'answer 3: it cannot be split, and the plan says why',
  go(three(), { shared: [{ file: 'src/app.js', why: 'One list of routes; each card adds one line' }] }).problems.length === 0,
);
t(
  'a finished card does not count',
  join(
    { features: [{ id: 'f', title: 'F', finish: 'Z' }], cards: [card('A', ['src/app.js']), card('Z', ['z.js'], { proof: PROOF })] },
    { cards: three().slice(1) },
    states({ A: 'done' }),
    {},
    files,
  ).problems.length === 0,
);
t(
  'one that is waiting does',
  has(
    join(
      { features: [{ id: 'f', title: 'F', finish: 'Z' }], cards: [card('A', ['src/app.js']), card('Z', ['z.js'], { proof: PROOF })] },
      { cards: three().slice(1) },
      states({}),
      {},
      files,
    ),
    /A, B and C all change/,
  ),
);
{
  const hubs = [...files, 'h7.js'];
  const cards = ['A', 'B', 'C'].map((id) => card(id, [...hubs, `${id}.js`], { why: 'test' }));
  const r = join(none, F(cards), states({}), {}, hubs);
  t(
    'every wanted file has to be explained; files that the same cards want are named together',
    r.problems.filter((p) => /all change/.test(p)).length === 1 && hubs.every((h) => r.problems.join().includes(h)),
  );
  t(
    'and one answer may cover them all',
    join(none, F(cards, { shared: [{ file: hubs, why: 'One page; each card adds its own section everywhere' }] }), states({}), {}, hubs).problems.length === 0,
  );
}
{
  const w = go([...three(), card('D', ['index.html'], { rely_on: ['src/app.js'] })], {}, { 'src/app.js': 2185 }).wanted;
  t(
    'the page can show the most wanted files, with cards and length',
    w[0]!.file === 'src/app.js' && w[0]!.change.join() === 'A,B,C' && w[0]!.rely.join() === 'D' && w[0]!.lines === 2185,
  );
}
{
  const r = go([card('A', ['src/app.js'])], {}, { 'src/app.js': 2185 });
  t(
    'a file over 500 lines is flagged, not refused',
    r.problems.length === 0 && /Long files.*src\/app\.js \(2185 lines, 1 card\)/.test(r.warnings.join()) && r.warnings.length === 1,
  );
  t('a file of 500 lines is not', go([card('A', ['src/app.js'])], {}, { 'src/app.js': 500 }).warnings.length === 0);
}
t(
  'data, lock files and generated files are not measured',
  ['package-lock.json', 'data/items.csv', 'dist/app.js', 'app.min.js', 'bun.lock', 'map.geojson'].every((f) => isExempt(f, '')) &&
    isExempt('src/api.ts', '// Code generated by tool. DO NOT EDIT.') &&
    !isExempt('src/main.ts', '// main') &&
    !isExempt('docs/guide.md', ''),
);
{
  const n = (k: number) => go(Array.from({ length: k - 1 }, (_, i) => card(`N${i}`, [`n${i}.js`])));
  t('40 cards are fine, 41 a question, 61 too many', n(40).warnings.length === 0 && /41 cards/.test(n(41).warnings.join()) && has(n(61), /61 cards.*"later"/));
}
t('what comes later is kept', go([card('A', ['a.js'])], { later: ['Weekly statistics'] }).later!.join() === 'Weekly statistics');
{
  const P0 = { features: [{ id: 'f', title: 'F', finish: 'Z' }], cards: [card('O', ['src/app.js', 'o.js']), card('Z', ['z.js'], { proof: PROOF })] };
  const cut = card('S', ['src/app.js', 'src/p/a.js', 'src/p/b.js']);
  const part = (id: string) => card(id, [`src/p/${id.toLowerCase()}.js`], { after: ['S'] });
  const shared = [{ file: 'src/app.js', split: 'S' }];
  t(
    'naming a card under "split" does not free it from the other rules',
    has(go([card('A', ['.'])], { shared: [{ file: 'x.txt', split: 'A' }] }), /lists the folder \./),
  );
  {
    const r = join(P0, { cards: [cut, part('A'), part('B')], shared }, states({ O: 'ready' }), {}, files);
    t(
      'an older card that nobody has started waits for the split by itself, and is held',
      r.problems.length === 0 && r.whole.cards.find((c) => c.id === 'O')!.after.includes('S') && r.more.some((m) => m.id === 'O' && m.after.join() === 'S'),
    );
  }
  {
    const r = join(P0, { cards: [cut, part('A'), part('B')], shared }, states({ O: 'working' }), {}, files);
    t('one that a chat is working on is finished first and disturbs nobody', r.problems.length === 0 && !r.more.some((m) => m.id === 'O'));
  }
  {
    const old3 = { ...P0, cards: ['O', 'O2', 'O3'].map((id) => card(id, ['src/app.js', `${id}.js`])).concat(P0.cards[1]) };
    t(
      'too many older ones have to be taken over, and the message says how',
      has(join(old3, { cards: [cut, part('A')], shared }, states({}), {}, files), /O, O2 and O3 are from an earlier plan: write a new card with "replaces"/),
    );
  }
  {
    const done = { ...P0, cards: [cut, ...P0.cards] };
    const add = { cards: [card('A', ['src/app.js'], { after: ['S'] })], shared };
    t('a split that is finished meanwhile still counts as an answer', join(done, add, states({ S: 'done', O: 'ready' }), {}, files).problems.length === 0);
  }
  {
    const add = { cards: [card('A', ['src/new/'])] };
    const later = [...files, 'src/new/made-by-somebody.js'];
    t(
      'a folder that is new when the plan is sent may exist when you say yes',
      join(P0, add, states({}), {}, files).problems.length === 0 &&
        has(join(P0, add, states({}), {}, later), /already exists/) &&
        join(P0, add, states({}), {}, later, {}, true).problems.length === 0,
    );
  }
}
{
  const more4 = {
    features: [{ id: 'f', title: 'F', finish: 'Z' }],
    cards: [
      ...['1', '2', '3', '4'].map((n) => card(`O${n}`, ['p.js', 'q.js', 'r.js', 's.js', 't.js', `${n}.js`], { why: 'x' })),
      card('Z', ['z.js'], { proof: PROOF }),
    ],
  };
  t(
    'a new file on three new cards is seen, however many older files are wanted more',
    has(join(more4, { cards: three() }, states({}), {}, [...files, 'p.js', 'q.js', 'r.js', 's.js', 't.js']), /A, B and C all change src\/app\.js/),
  );
}
t(
  'three spellings of one path are one file',
  has(go(['src/app.js', 'src/./app.js', 'SRC\\x\\..\\App.js'].map((p, i) => card('ABC'[i], [p, `${i}.js`]))), /A, B and C all change/),
);
t('a path that leaves the project is still refused', has(go([card('A', ['../x.js'])]), /leaves the project/));
t(
  'a new folder that other open cards write into needs a reason',
  has(
    go([card('A', ['ui/a.js']), card('B', ['ui/b.js']), card('C', ['ui/'], { after: ['A', 'B'] })]),
    /C lists the folder ui\/, which already exists or which other cards write into/,
  ),
);
t('only a plan that names later stages changes them', go([card('A', ['a.js'])]).later === null);
{
  const r = go([card('A', many(13), { why: 'x' })], {}, {});
  t('a useless reason does not silence the question', r.problems.length === 0 && /Your reason: x\. Keep it if that is one system/.test(r.warnings.join()));
}
{
  const P1 = {
    features: [{ id: 'f', title: 'F', finish: 'Z' }],
    cards: [card('S', ['src/app.js', 'src/p/a.js']), card('O', ['src/app.js', 'o.js']), card('D', ['b.js']), card('Z', ['z.js'], { proof: PROOF })],
  };
  {
    const r = join(P1, { cards: [card('N', ['src/app.js'], { after: ['S'] })], shared: [{ file: 'src/app.js', split: 'S' }] }, states({}), {}, files);
    t(
      'an older card may do the split, and the other older ones are told to wait for it',
      r.problems.length === 0 && r.more.some((m) => m.id === 'O' && m.after.includes('S')),
    );
  }
  t(
    'a finished card that never touched the file is no split',
    has(
      join(
        P1,
        { cards: [card('N1', ['src/app.js']), card('N2', ['src/app.js'])], shared: [{ file: 'src/app.js', split: 'D' }] },
        states({ D: 'done' }),
        {},
        files,
      ),
      /"split" names D/,
    ),
  );
}
{
  const bad_ = (o: Loose) => join(none, { ...copy(example), ...o }, states({})).problems.join();
  t(
    'a single entry instead of a list is refused by name',
    /"shared" must be a list/.test(bad_({ shared: { file: 'a', why: 'b' } })) && /"later" must be a list/.test(bad_({ later: 'Sound' })),
  );
  const x = copy(example);
  x.cards[0].why = true;
  t('and so is a reason that is not a text', has(join(none, x, states({})), /"why" must be a text/));
}
{
  const why = (o: Loose, c: Loose = {}, f: Loose = {}) => {
    const x = copy(example);
    Object.assign(x, o);
    if (Object.keys(c).length) Object.assign(x.cards.at(-1), c);
    if (Object.keys(f).length) Object.assign(x.features[0], f);
    return join(none, x, states({})).problems.join(' | ');
  };
  t(
    'a number as expected text is refused by name',
    /C03: "proof" looks like this/.test(why({}, { proof: { run: 'x', expect: 5000 } })) &&
      /C03: "proof" looks like this/.test(why({}, { proof: { run: ['node', 'cli.js'], expect: 'x' } })),
  );
  t(
    'so are a command, a title and a "try" of the wrong type',
    /"check" must be one command/.test(why({ check: ['npm', 'test'] })) &&
      /Feature "cli": "title" must be a text/.test(why({}, {}, { title: { t: 'x/y@z' } })) &&
      /Feature "cli": "try" looks like this/.test(why({}, {}, { try: { say: ['Look.'] } })),
  );
  t(
    'wrong types are all named at once',
    ((p) => /"shared" must be a list/.test(p) && /C03: "why" must be a text/.test(p) && /"later" must be a list/.test(p))(
      why({ shared: {}, later: 'x' }, { why: true }),
    ),
  );
  t(
    'null counts as missing',
    why({ shared: null, later: null, drop: null }, { why: null, replaces: null }) === '' && /it needs "proof"/.test(why({}, { proof: null })),
  );
  t(
    'a card or a feature without an id is named first',
    why({}, { id: undefined }) === 'A card has no id.' && why({}, {}, { id: '' }) === 'A feature has no id.',
  );
  t(
    'a feature needs a title, and its id only once',
    /Feature "cli": "title" is missing/.test(why({}, {}, { title: '' })) &&
      /Feature "cli": this id is used twice/.test(why({ features: [...copy(example).features, ...copy(example).features] })),
  );
}
{
  const next = (o: Loose) => join(none, F([card('A', ['a.js'])], o), states({}), { later: ['Weekly statistics', 'Sharing'] }, files);
  const gone = next({ later: [] });
  t(
    'a stage plan that empties the list of what comes later is asked about it, with the lines',
    gone.problems.length === 0 && /Your plan leaves none\. Gone: "Weekly statistics", "Sharing"\./.test(gone.warnings.join()),
  );
  t('so is one that loses a line', /leaves 1\. Gone: "Sharing"\./.test(next({ later: ['Weekly statistics'] }).warnings.join()));
  t(
    'one that keeps, rewords or does not mention the lines is not',
    [{ later: ['Weekly statistics', 'Sharing'] }, { later: ['Statistics for each week', 'Sharing by link'] }, {}].every((o) => next(o).warnings.length === 0),
  );
}
{
  const x = copy(example);
  delete x.cards[1].context;
  t(
    'every card says what it is good for',
    join(none, x, states({})).problems.join() === 'C02: "context" is missing. One sentence: what is this card good for in the product?',
  );
}
{
  const s = states({ A: 'done', B: 'done', C: 'done' }),
    go6 = (bug: unknown, must: Must = { feature: 'f' }) =>
      join(
        old,
        {
          features: [{ id: 'f', title: 'F', finish: 'N', try: TRY }],
          cards: [card('N', ['c'], { proof: { run: 'p', expect: 'new' }, ...(bug ? { bug } : {}) })],
        },
        s,
        must,
      );
  t(
    'a plan for something that does not work describes the bug',
    has(go6(null), /At least one card has to describe the bug/) && go6(BUG).problems.length === 0 && go6(null, {}).problems.length === 0,
  );
  t(
    'steps, expected, actual and cause are all needed, and named at once',
    has(
      go6({ steps: 'x', cause_is: 'confirmed' }),
      /"bug" does not say what should happen \("expected"\), what happens instead \("actual"\), why it happens, with file and function \("cause"\)/,
    ),
  );
  t(
    'the cause is confirmed or suspected, nothing else',
    has(go6({ ...BUG, cause_is: 'probably' }), /"cause_is" must be "confirmed"/) && go6({ ...BUG, cause_is: 'Suspected' }).problems.length === 0,
  );
  t(
    'a bug of the wrong type is refused by name',
    has(go6('it is broken'), /N: "bug" looks like this/) && has(go6({ ...BUG, steps: ['a'] }), /N: "bug" looks like this/),
  );
}
{
  const r = join(
    old,
    { cards: [{ id: 'R1', title: 'Repair', goal: 'g', context: 'w', change: ['q.js'], rely_on: [], after: [], done_when: ['x'], check: 'c' }] },
    states({ A: 'done', B: 'done', C: 'done' }),
    { repair: true },
  );
  t('so does a repair of the project itself', has(r, /At least one card has to describe the bug/));
}
{
  const big = F(Array.from({ length: 19 }, (_, i) => card(`PROOF${i}`, [`p${i}.js`])));
  const first = join(none, big, states({}), { first: true }, files),
    later = join(none, big, states({}), { later: [] }, files);
  t(
    'the first plan of a goal is a prototype: 20 cards are asked about once, in a later stage they are fine',
    first.problems.length === 0 && /has 20 cards.*Plan a prototype first/.test(first.warnings.join()) && later.warnings.length === 0,
  );
}
{
  const F2 = (cards: Loose[]) =>
    join(
      none,
      {
        features: [{ id: 'f', title: 'F', finish: cards.at(-1)!.id, try: TRY }],
        cards: cards.map((c, i) => (i === cards.length - 1 ? { ...c, proof: PROOF } : c)),
      },
      states({}),
      {},
      files,
    );
  const ask = (r: Joined) => r.warnings.filter((w) => /one after the other/.test(w));
  {
    const r = F2([card('A', ['a.js', 'a.test.js']), card('B', ['b.js', 'b.test.js'])]);
    t(
      'two small cards that can only follow each other: one question',
      r.problems.length === 0 &&
        ask(r).join() ===
          'A and B can only be done one after the other, and together they change 4 files. Every card also costs a review, a test run and a merge. Make them one card, unless each is a good piece of work of its own.',
    );
  }
  t(
    'three in a row are named together, as long as they stay small',
    /^A, B and C can only/.test(ask(F2([card('A', ['a.js']), card('B', ['b.js'], { after: ['A'] }), card('C', ['c.js'], { after: ['B'] })])).join()),
  );
  t('large ones are left alone', ask(F2([card('A', many(7)), card('B', ['b.js', 'c.js'])])).length === 0);
  t(
    'so are cards that others can run beside',
    ask(F2([card('A', ['a.js']), card('B', ['b.js'], { after: ['A'] }), card('C', ['c.js'], { after: ['A'] }), card('D', many(5), {})])).length === 0,
  );
  t(
    'and cards that run side by side before the finish card',
    ask(F2([card('A', ['a.js']), card('B', ['b.js']), card('C', ['c.js'])])).length === 0 && ask(join(none, copy(example), states({}))).length === 0,
  );
  {
    const c = [
      card('A', ['a.js']),
      card('B', ['b.js'], { after: ['A'] }),
      card('C', ['c.js'], { after: ['A', 'B'] }),
      card('D', ['d.js'], { after: ['A'] }),
      card('E', many(5), {}),
    ];
    t('B and C are such a pair even if D could start earlier', /^B and C can only/.test(ask(F2(c)).join()) && ask(F2(c)).length === 1);
  }
  t(
    'an old card is never part of the question',
    ask(
      join(
        { features: [{ id: 'f', title: 'F', finish: 'Z' }], cards: [card('O', ['o.js']), card('Z', ['z.js'], { proof: PROOF })] },
        { cards: [card('N', ['n.js'], { after: ['O'] })] },
        states({}),
        {},
        files,
      ),
    ).length === 0,
  );
}
{
  const start = (check: string | undefined, after: string[] = []) =>
    join(none, { ...F([card('A', ['package.json']), card('B', ['b.js'], { after })]), check }, states({}), { newCheck: true }, files);
  t(
    'a project without a check: one card comes first and creates what the check needs',
    has(start('npm test'), /no check yet, so one small card has to come first and create what "npm test" needs\. A and B start at the same time/) &&
      start('npm test', ['A']).problems.length === 0 &&
      start(undefined).problems.length === 0,
  );
  t(
    'a project that has one may start as many as it likes',
    join(none, { ...F([card('A', ['a.js']), card('B', ['b.js'])]), check: 'npm test' }, states({}), {}, files).problems.length === 0,
  );
}
{
  const fix = {
    id: 'R1',
    title: 'Repair the date test',
    goal: 'g',
    context: 'why',
    bug: BUG,
    change: ['src/app.js'],
    rely_on: [],
    after: [],
    done_when: ['x'],
    check: 'npm test',
  };
  t(
    'a repair plan needs no feature and no proof',
    join(old, { cards: [fix] }, states({ A: 'done', B: 'done', C: 'done' }), { repair: true }, files).problems.length === 0,
  );
  t('an ordinary plan does', has(join(old, { cards: [fix] }, states({ A: 'done', B: 'done', C: 'done' }), {}, files), /"feature" is missing/));
}
{
  const r = join(old, { cards: [], for_owner: ['Close the program that uses port 3000'] }, states({}), { repair: true }, files);
  t('if the cause lies outside the project, a note for the owner is enough', r.note === true && r.problems.length === 0);
  t('but not for an ordinary job', join(old, { cards: [], for_owner: ['x'] }, states({}), {}, files).problems.length > 0);
  t('and an empty answer is none', has(join(old, { cards: [] }, states({}), { repair: true }, files), /for_owner/));
}
{
  const withBase = (cards: Loose[], st: Record<string, CardState>, more: Loose = {}) =>
    join(
      { features: [{ id: 'f', title: 'F', finish: 'Z' }], cards: [card('B0', ['package.json']), card('Z', ['z.js'], { after: ['B0'], proof: PROOF })] },
      {
        features: [{ id: 'g', title: 'G', finish: cards.at(-1)!.id, try: TRY }],
        cards: cards.map((c, i) => ({ ...c, feature: 'g', ...(i === cards.length - 1 ? { proof: PROOF } : {}) })),
        ...more,
      },
      states(st),
      { base: 'B0' },
      files,
    );
  {
    const r = withBase([card('N1', many(5)), card('N2', many(5, 'x'))], { B0: 'working' });
    t(
      'while the first check is being made, the cards of every later plan wait for it by themselves',
      r.problems.length === 0 && r.whole.cards.filter((c) => /^N/.test(c.id)).every((c) => c.after.includes('B0')),
    );
  }
  {
    const halves = [card('H1', ['package.json'], { replaces: 'B0', feature: 'f' }), card('H2', ['test/a.js'], { replaces: 'B0', feature: 'f' })];
    const old1 = {
      features: [{ id: 'f', title: 'F', finish: 'Z' }],
      cards: [card('B0', ['package.json']), card('Z', ['z.js'], { after: ['B0'], proof: PROOF })],
    };
    const go7 = (cs: Loose[]) => join(old1, { cards: cs }, states({ B0: 'stopped' }), { card: 'B0', base: 'B0' }, files);
    t(
      'if the card that makes the check is cut in two, one half comes first',
      has(go7(halves), /one small card has to come first.*H1 and H2 start at the same time/) &&
        go7([halves[0], { ...halves[1], after: ['H1'] }]).problems.length === 0,
    );
  }
}
{
  const r = join(
    none,
    {
      check: 'npm test',
      features: [{ id: 'f', title: 'F', finish: 'B', try: TRY }],
      cards: [card('A', ['package.json']), card('B', ['b.js'], { after: ['A'], proof: PROOF })],
    },
    states({}),
    { newCheck: true },
    files,
  );
  t('the small first card with the check is not asked about', r.problems.length === 0 && !/one after the other/.test(r.warnings.join()));
}
t(
  'names that Windows cannot store are refused',
  ['lib/aux.js', 'notes/time 12:30.txt', 'a/b. ', 'con', 'x/what?.md'].every(
    (p) => join(none, F([card('A', [p])]), states({}), {}, files).problems.length > 0,
  ) && go([card('A', ['lib/auxiliary.js', '.github/x.yml', 'a b.txt'])]).problems.length === 0,
);
{
  const many_ = (n: number) => Array.from({ length: n }, (_, i) => card(`PROOF${i}`, [`p${i}.js`], i === n - 1 ? { proof: PROOF } : {}));
  const ask_ = (n: number, more: Loose, must: Must) =>
    join(none, { features: [{ id: 'f', title: 'F', finish: `PROOF${n - 1}`, try: TRY }], cards: many_(n), ...more }, states({}), must, files).warnings.join(
      ' ',
    );
  t(
    'a first plan that builds a bigger goal at once is asked for a prototype; a prototype, a small goal and an owner who wants none are not',
    /Plan a prototype first/.test(ask_(12, {}, { first: true })) &&
      !/prototype/.test(ask_(12, { later: ['Sharing'] }, { first: true })) &&
      !/prototype/.test(ask_(8, {}, { first: true })) &&
      !/prototype/.test(ask_(12, {}, { first: false })),
  );
  const crowd = (n: number, builders: number): boolean => /cards for \d+ chats/.test(ask_(n, {}, { builders }));
  t('many more cards than the chats can take are asked about once', crowd(10, 4) && !crowd(9, 4) && !crowd(10, 1) && !crowd(10, 0));
  t(
    'a small plan that leaves something for later is asked whether anybody wanted it',
    /Did your user ask for it/.test(ask_(2, { later: ['Dark colors'] }, { first: true })) &&
      !/Did your user/.test(ask_(6, { later: ['Sharing'] }, { first: true })) &&
      !/Did your user/.test(ask_(2, { later: ['Sharing'] }, { later: ['Sharing'] })),
  );
}
t(
  'one file, spelled in two ways, is one file',
  JSON.stringify(join(none, F([card('A', ['lib/Table.js', 'lib/table.js', './lib//TABLE.js'])]), states({}), {}, ['lib/table.js']).news[0]!.change) ===
    '["lib/table.js"]',
);
{
  const old2 = {
    features: [{ id: 'f', title: 'F', finish: 'Z' }],
    cards: [card('B0', ['package.json']), card('Z', ['z.js'], { after: ['B0'], proof: PROOF })],
  };
  const r = join(old2, { cards: [], drop: ['B0'] }, states({ B0: 'stopped' }), { card: 'B0', base: 'B0' }, files);
  t('the card that makes the first check can be taken over but not dropped', has(r, /B0: this card creates the project's check, so it cannot be dropped/));
}
{
  const old3 = {
    features: [{ id: 'f', title: 'F', finish: 'Z' }],
    cards: [card('Q', ['q.js']), card('R', ['r.js']), card('Z', ['z.js'], { after: ['Q', 'R'], proof: PROOF })],
  };
  const r = join(
    old3,
    {
      check: 'npm test',
      features: [{ id: 'g', title: 'G', finish: 'N2', try: TRY }],
      cards: [card('N1', ['package.json'], { feature: 'g' }), card('N2', ['n2.js'], { feature: 'g', after: ['N1'], proof: PROOF })],
    },
    states({ Q: 'working' }),
    { newCheck: true },
    files,
  );
  const by = new Map(r.whole.cards.map((c) => [c.id, c]));
  t(
    'a first check that comes with a second plan: cards that nobody has started wait for it, a card in work does not',
    r.problems.length === 0 && by.get('R')!.after.includes('N1') && !(by.get('Q')!.after ?? []).includes('N1') && r.more.some((m) => m.id === 'R'),
    JSON.stringify([r.problems, r.more]),
  );
}
t(
  'a name that Windows cannot store may be changed if the project already has it',
  join(none, F([card('A', ['src/aux.c'])]), states({}), {}, ['src/aux.c']).problems.length === 0 &&
    join(none, F([card('A', ['src/aux.c'])]), states({}), {}, ['src/b.c']).problems.length === 1,
);
