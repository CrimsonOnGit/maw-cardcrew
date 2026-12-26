// What the owner has told the crew, and what became of it.
import { deepEqual, equal } from 'node:assert/strict';
import { test } from 'node:test';
import { look } from './look.ts';
import { feature, fresh, planned, type World } from './world.ts';

const said = (w: World, at: number): string[] => look(w, at).wishes.map(({ text, state, cards, reason }) => [text, state, cards.join('+'), reason].join('/'));

test('a request from the first word to the last card', async () => {
  const w = fresh('A', 'B');
  w.chat('P', 'planner', 1);
  const id = w.e.request('A pause button', false, 1),
    about = `request:${id}`;
  deepEqual(said(w, 2), ['A pause button/waiting//']);
  w.e.next('P', 2);
  deepEqual([said(w, 3), look(w, 3).wishes[0]!.by], [['A pause button/writing//'], 'P']);
  w.e.db.run('delete from jobs');
  w.send(about, [planned('c1', ['a.ts']), planned('c2', ['b.ts'])], 4);
  deepEqual(said(w, 5), ['A pause button/answer//']);
  w.e.approvePlan(6);
  deepEqual(said(w, 6), ['A pause button/building/c1+c2/']);
  w.plan('card:c2', [planned('c3', ['b.ts'], { replaces: 'c2' })], 7);
  await w.build('c1', 8);
  deepEqual(said(w, 8), ['A pause button/building/c1+c3/']);
  await w.build('c3', 9);
  deepEqual(said(w, 9), ['A pause button/done/c1+c3/']);
});

test('what was saved for later, and what a plan has answered', async () => {
  const w = fresh('A', 'B');
  for (const [n, text] of ['Dark mode', 'Sounds', 'Printing', 'A tray icon', 'A map'].entries()) w.e.idea(text, 10 + n);
  w.send('', [planned('c1', ['a.ts'])], 20, {
    ideas: [
      { id: 1, answer: 'included', cards: ['c1'], why: '' },
      { id: 2, answer: 'later', cards: [], why: 'It needs the export first.' },
      { id: 3, answer: 'no', cards: [], why: 'Nobody prints.' },
    ],
  });
  equal(said(w, 21).at(-1), 'Dark mode/answer//');
  w.e.approvePlan(22);
  w.e.dropIdea(4, 23);
  w.e.planIdeas([5], 24);
  deepEqual(
    said(w, 25),
    ['A map/waiting//', 'A tray icon/back//', 'Printing/no//Nobody prints.', 'Sounds/later//It needs the export first.', 'Dark mode/building/c1/'],
    'the newest first, and an idea that became a request stands there once',
  );
  await w.build('c1', 26);
  equal(said(w, 27).at(-1), 'Dark mode/done/c1/');
});

test('what the owner has found counts, but not what a chat has found, nor what was dropped', async () => {
  const w = fresh('A', 'B', 'C');
  w.plan('', [planned('c1', ['a.ts'], { feature: 'entry' })], 1, { features: [feature('entry', 'c1')] });
  await w.build('c1', 2);
  w.e.next('C', 3);
  w.e.tried('C', 'entry', 1, false, 'It shows 0.', 4);
  deepEqual(said(w, 5), []);
  w.e.report('It is blue.', [], '', 6);
  w.e.report('It hangs.', [], '', 7);
  w.e.dropRequest(w.requests('report')[0]!.id, 8);
  deepEqual(said(w, 9), ['It hangs./waiting//']);
});
