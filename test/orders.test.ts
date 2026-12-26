// What stands in the way of a command before the card rules are asked: trouble with the files, missing evidence, no reason, a plan with questions.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Reply, Said } from '../src/coordinator/desk.ts';
import { doneWhen } from '../src/coordinator/rules/done-when.ts';
import type { Joined } from '../src/shared/plan-types.ts';
import { NEXT, TRIED } from '../src/shared/texts.ts';
import { brief, DeskWorld, NOTE, type Chat } from './desk.ts';
import { feature, joined, planned } from './world.ts';

const said = (reply: Reply | null): Said => reply!.said!;
/** A has C1 with two lines, and B is there too. */
async function working(): Promise<{ d: DeskWorld; a: Chat; b: Chat }> {
  const d = new DeskWorld('A', 'B');
  d.w.plan('', [planned('C1', ['a.js'], { done_when: ['one', 'two'], check: 'c' })], d.now);
  d.waits = 1;
  const a = d.chat('A');
  equal(brief(await a.say('next')), 'work C1');
  return { d, a, b: d.chat('B') };
}

test('trouble with the files: nothing is handed in, and the chat keeps its card', async () => {
  const { d, a } = await working();
  const trouble = [{ why: 'key' as const, path: 'a.js', line: 3 }];
  a.sha = 'w1';
  a.more = { trouble, left: ['b.js'] };
  const answer = await a.say('submit');
  equal(brief(answer), 'submit C1 TROUBLE, work C1');
  deepEqual([said(answer).try, said(answer).more], [1, { kind: 'work', trouble, left: ['b.js'] }]);
  equal(d.w.job('C1')!.checking, 0);
  equal(brief(await a.say('check')), 'check C1 TROUBLE, work C1');
  a.more = { sha: null, unreadable: 'open("a.js"): Permission denied' };
  const locked = await a.say('submit');
  equal(brief(locked), 'submit C1 UNREADABLE, work C1');
  equal(said(locked).more!.words, 'open("a.js"): Permission denied');
});

test('nothing has changed: files in the wrong place are named', async () => {
  const { a } = await working();
  a.more = { sha: null, trouble: [{ why: 'nothing' }], inRoot: ['a.js'] };
  const answer = await a.say('submit');
  equal(brief(answer), 'submit C1 NOTHING, work C1');
  deepEqual(said(answer).more!.inRoot, ['a.js']);
});

test('trouble with work for a card that is lost meanwhile: it is kept, and nobody is asked to repair it', async () => {
  const { d, a } = await working();
  d.w.e.takeBack('C1', null, d.now);
  a.sha = 'w1';
  a.more = { trouble: [{ why: 'size', path: 'big.bin' }] };
  equal(brief(await a.say('submit')).startsWith('submit C1 STALE'), true);
  ok(d.kept.includes('w1') && d.w.isSaved('w1'));
});

test('the note of a chat goes to the next ones, and what stays behind is part of the answer', async () => {
  const { d, a } = await working();
  a.text = `${TRIED}I looked at it, 5 m\n${NEXT}dates are kept as text`;
  a.more = { left: ['b.js'], ignored: ['x.log'] };
  const answer = await a.submit('w1');
  equal(brief(answer), 'submit C1, in C1, wait cards');
  deepEqual(said(answer).more, { kind: 'work', left: ['b.js'], ignored: ['x.log'] });
  equal(d.noted.at(-1), 'dates are kept as text');
});

test('nothing is handed in before its chat has used it itself', async () => {
  const { d, a } = await working();
  a.text = 'dates are kept as text';
  equal(brief(await a.submit('w1')), 'submit C1 UNTRIED, work C1');
  equal(d.w.job('C1')!.checking, 0);
  equal(brief(await a.say('check')), 'check C1, passed C1, work C1', 'its check may run any time');
  a.text = `${TRIED}there is nothing to use, it is only a table`;
  equal(brief(await a.submit('w1')), 'submit C1, in C1, wait cards');
});

test('the check that a chat asks for: also if nothing has changed, but not without a command', async () => {
  const { d, a } = await working();
  a.more = { sha: null, trouble: [{ why: 'nothing' }] };
  equal(brief(await a.say('check')), 'check C1, passed C1, work C1');
  equal(d.w.job('C1')!.checking, 0);
  d.w.e.db.run("update cards set check_cmd = 'review only'");
  equal(brief(await a.say('check')), 'check C1 NO_COMMAND, work C1');
});

test('a review needs evidence for every line', async () => {
  const { d, a, b } = await working();
  await a.submit('w1');
  equal(brief(await b.say('next')), 'review C1');
  b.text = 'Line 1: I ran it, it prints 5\nLine 2: \nProblems I found: ';
  const answer = await b.say('approve');
  equal(brief(answer), 'approve C1 EVIDENCE, review C1');
  deepEqual(said(answer).more, { kind: 'review', missing: [2] });
  b.text = 'Line 1: \nLine 2: \nProblems I found: ';
  equal(brief(await b.say('approve')), 'approve C1 EMPTY, review C1');
  equal(brief(await b.say('changes')), 'changes C1 NO_PROBLEM, review C1');
  equal(brief(await b.say('giveback')), 'giveback C1 NO_REASON, review C1');
  equal(d.w.row('C1').state, 'review');
  b.text = NOTE;
  equal(brief(await b.say('approve')), 'approve C1, wait cards');
});

test('a changed review folder is asked about once', async () => {
  const { a, b } = await working();
  await a.submit('w1');
  await b.say('next');
  b.more = { touched: ['a.js'] };
  const answer = await b.say('approve');
  equal(brief(answer), 'approve C1 TOUCHED, review C1');
  deepEqual(said(answer).more!.touched, ['a.js']);
  equal(brief(await b.say('approve')), 'approve C1, wait cards');
});

test('the try of a feature needs a line for each step', async () => {
  const d = new DeskWorld('A', 'B', 'C'),
    c = d.chat('C');
  const steps = { ...feature('f', 'C1'), try: { say: '', open: '', run: '', steps: ['one', 'two'] } };
  d.w.plan('', [planned('C1', ['a.js'], { feature: 'f' })], d.now, { features: [steps] });
  await d.w.build('C1', d.now);
  equal(brief(await c.say('next')), 'test f');
  c.text = 'I did step one and saw 5';
  const answer = await c.say('approve');
  equal(brief(answer), 'approve f EVIDENCE, test f');
  deepEqual(said(answer).more, { kind: 'test', missing: [2] });
  c.text = '';
  equal(brief(await c.say('approve')), 'approve f EMPTY, test f');
  equal(brief(await c.say('changes')), 'changes f NO_PROBLEM, test f');
  d.w.e.db.run('update features set faults = 2');
  c.text = 'Step one prints a stack trace';
  equal(said(await c.say('changes')).more!.toOwner, true, 'the third fault in a row is for the owner');
});

test('a plan: problems, one question, and then it is sent', async () => {
  const d = new DeskWorld('A');
  d.w.chat('P', 'planner', d.now);
  d.w.e.request('a goal', true, d.now);
  const p = d.chat('P');
  const plan = (warnings: string[]): Joined => ({
    ...joined([planned('C1', ['a.js']), planned('C2', ['b.js']), planned('C3', ['b.js'])]),
    whole: { features: [], cards: [planned('C1', ['a.js']), planned('C2', ['b.js']), planned('C3', ['b.js'])] },
    warnings,
  });
  equal(brief(await p.say('next')), 'plan request:1');
  p.more = { plan: 'bad' };
  const bad = await p.say('plan');
  equal(brief(bad), 'plan request:1 PROBLEMS, plan request:1');
  deepEqual(said(bad).more!.problems, ['It is bad.']);
  d.plan = plan(['Is it big?']);
  p.more = { plan: 'mine' };
  const asked = await p.say('plan');
  equal(brief(asked), 'plan request:1 WARNINGS, plan request:1');
  deepEqual(said(asked).more!.problems, ['Is it big?']);
  p.more = { plan: 'mine, changed' };
  equal(brief(await p.say('plan')), 'plan request:1 WARNINGS, plan request:1', 'another file is another question');
  const sent = await p.say('plan');
  equal(brief(sent), 'plan request:1, wait plan');
  deepEqual(said(sent).more, { kind: 'plan', cards: 3, side: 2 });
});

test('a plan for a job that the planner has lost does not count for the next one', async () => {
  const d = new DeskWorld('A');
  d.w.chat('P', 'planner', d.now);
  d.w.e.request('a goal', true, d.now);
  const p = d.chat('P');
  await p.say('next');
  p.job = { ...p.job!, n: 1 };
  d.w.e.changeRequest(1, 'another goal', d.now); // the same number, another job
  d.w.e.next('P', d.now);
  d.plan = joined([planned('C1', ['a.js'])]);
  p.more = { plan: 'mine' };
  equal(brief(await p.say('plan')), 'plan request:1 STALE, plan request:1');
  equal(d.w.e.asks(d.now).plan, null);
});

test('a finish card names the work that it has to connect', async () => {
  const d = new DeskWorld('A', 'B'),
    { db } = d.w.e;
  const proof = { run: 'p', expect: 'q' };
  d.w.plan(
    '',
    [
      planned('C1', ['test/a.test.js', 'lib/a.js'], { title: 'First' }),
      planned('C2', ['b.js'], { title: 'Second', after: ['C1'] }),
      planned('C3', ['c.js'], { after: ['C2'], proof, done_when: ['it works'] }),
      planned('C4', ['d.js'], { title: 'Fourth' }),
      planned('C5', ['e.js'], { after: ['C3', 'C4'], proof, done_when: ['all works'] }),
    ],
    d.now,
  );
  deepEqual(doneWhen(db, 'C1'), []);
  db.run("update cards set state = 'done' where id in ('C1', 'C2')");
  deepEqual(doneWhen(db, 'C3'), [
    'it works',
    'The product really uses what these cards made: C1 First (lib/a.js), C2 Second (b.js). Write for each where it is used. If something waits for a later stage, write in its own line: NOT YET: what, and why.',
  ]);
  db.run("update cards set state = 'done' where id in ('C3', 'C4')");
  equal(/C1|C2|C3/.test(doneWhen(db, 'C5')[1]!), false, 'another finish card has answered for them');
  ok(doneWhen(db, 'C5')[1]!.includes('C4 Fourth (d.js)'));
});
