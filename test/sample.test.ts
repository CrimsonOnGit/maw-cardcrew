import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { joinPlan, readPlan, type Card, type Plan } from '../src/shared/plan.ts';
import { covers } from '../src/shared/paths.ts';
import { projectOf } from './plans.ts';

const sample = path.join(import.meta.dirname, '../samples/converter');
const planIn = (file: string): Plan => {
  const { plan, problems } = readPlan(readFileSync(path.join(sample, file), 'utf8'));
  assert.deepEqual(problems, []);
  return plan!;
};
const filesIn = (folder: string): string[] =>
  existsSync(folder)
    ? readdirSync(folder, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => path.relative(folder, path.join(f.parentPath, f.name)).replaceAll('\\', '/'))
    : [];
const project = projectOf(filesIn(path.join(sample, 'start')));
const first = joinPlan({ features: [], cards: [] }, planIn('plan.json'), () => 'ready', { first: true }, project);
const second = joinPlan(first.whole, planIn('replan.json'), (id) => (id === 'C10' ? 'stopped' : id === 'C11' ? 'ready' : 'done'), { card: 'C10' }, project);

const folder = mkdtempSync(path.join(tmpdir(), 'converter-'));
after(() => rmSync(folder, { recursive: true, force: true }));
/** Without the variables of the test that is running, so that the tests in the sample count for themselves. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('NODE_TEST')));
const run = (command: string) => {
  const [program, ...args] = command.split(' ');
  assert.equal(program, 'node', command);
  return spawnSync(process.execPath, args, { cwd: folder, encoding: 'utf8', env });
};

test('the plan has 12 cards and nothing to complain about, and neither has the one that comes after it', () => {
  assert.equal(first.news.length, 12);
  assert.deepEqual([first.problems, first.warnings, second.problems, second.warnings], [[], [], [], []]);
  assert.deepEqual(second.whole.cards.find((card) => card.id === 'C11')!.after, ['C09', 'C13']);
});

test('the prepared files are those of the cards; the card that cannot be done has only a reason', () => {
  for (const card of [...first.whole.cards, ...second.news]) {
    const files = filesIn(path.join(sample, 'files', card.id));
    if (card.id === 'C10') assert.deepEqual(files, ['giveback.md']);
    else assert.deepEqual(files.sort(), card.change.toSorted());
    if (card.id !== 'C10') assert.ok(files.every((file) => covers(card.change, file)));
  }
});

test('the cards can be built one after the other, and every feature shows its proof', () => {
  cpSync(path.join(sample, 'start'), folder, { recursive: true });
  const left = new Map<string, Card>(second.whole.cards.map((card) => [card.id, card]));
  while (left.size) {
    const card = [...left.values()].find((c) => !c.after.some((id) => left.has(id)));
    assert.ok(card, 'a card can start');
    if (card.proof) assert.notEqual(run(card.proof.run).status, 0, `${card.id}: the proof fails before the card is built`);
    cpSync(path.join(sample, 'files', card.id), folder, { recursive: true });
    const check = run(card.check);
    assert.equal(check.status, 0, `${card.id}: ${check.stdout}`);
    if (card.proof) assert.ok(run(card.proof.run).stdout.includes(card.proof.expect), card.id);
    left.delete(card.id);
  }
  assert.match(execFileSync(process.execPath, ['--test'], { cwd: folder, encoding: 'utf8', env }), /pass \d\d/);
});
