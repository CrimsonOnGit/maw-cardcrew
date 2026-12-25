// Many cards that were all fine alone. Some of them do not go together, and `main` still works after every single one.
import { equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { withCrew } from './crew.ts';

const HELPERS = 6,
  CARDS = 36;
const files = {
  'check.js': `const fs = require('fs');
let n = 0;
for (const file of fs.existsSync('feat') ? fs.readdirSync('feat') : []) { require('./feat/' + file).run(); n++; }
console.log('ok', n);\n`,
  ...Object.fromEntries(Array.from({ length: HELPERS }, (_, h) => [`lib/h${h}.js`, `exports.fmt${h} = (n) => 'v' + n;\n`])),
};
/** One in nine gives a helper a new name, the others use the helpers. No two of them change the same lines. */
const change = (i: number): Record<string, string> => {
  const h = i % HELPERS;
  if (i % 9 === 4) return { [`lib/h${h}.js`]: `exports.format${h} = (n) => 'v' + n;\n` };
  return {
    [`feat/f${i}.js`]: `const { fmt${h} } = require('../lib/h${h}.js');\nexports.run = () => { if (fmt${h}(${i}) !== 'v${i}') throw new Error('f${i}'); };\n`,
  };
};

test(
  '36 cards: 30 land, 6 go back, and main always works',
  { timeout: 120_000 },
  withCrew(
    async (crew) => {
      const cards = Array.from({ length: CARDS }, (_, i) => `c${i}`);
      for (let i = 0; i < CARDS; i += 6) await Promise.all(cards.slice(i, i + 6).map((id, n) => crew.approved(id, change(i + n), { ord: i + n })));
      const passed = new Set<string>(),
        move = crew.p.vault.move.bind(crew.p.vault);
      crew.p.vault.move = async (from, to) => {
        const row = crew.w.e.db.one<{ state: string }>('select state from line where candidate = ?', to);
        if (row?.state === 'green') passed.add(to);
        return move(from, to);
      };
      await crew.run();
      const states = cards.map((id) => crew.state(id));
      equal(states.filter((state) => state === 'done').length, 30);
      equal(states.filter((state) => state === 'ready').length, 6);
      const history = (await crew.p.ask('rev-list', '--first-parent', 'main')).split('\n').slice(0, -1);
      equal(history.length, 30);
      ok(
        history.every((sha) => passed.has(sha)),
        'every version that was ever main had passed',
      );
      for (const [n, id] of cards.entries())
        equal(await crew.p.vault.contains(await crew.main(), crew.w.row(id).sha ?? crew.w.row(id).resume_sha!), states[n] === 'done', id);
      ok(!crew.broken);
      equal(crew.line.folder?.state, 'updated');
    },
    { files },
  ),
);
