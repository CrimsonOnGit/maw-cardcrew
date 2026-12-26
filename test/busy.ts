// A picture in which everything happens at once. For the tests of the page.
import { emptyPicture, type Need, type Picture, type Seat, type ShownCard, type ShownFeature } from '../src/coordinator/picture.ts';
import type { ShownWish as Wish } from '../src/coordinator/wishes.ts';

export const chat = (name: string, word: Seat['word'], more: Partial<Seat> = {}): Seat =>
  ({ id: name, name, app: 'Claude Code', role: 'crew', pc: '', word, job: '', since: 12, silent: 0, ...more }) as Seat;
export const card = (id: string, title: string, feature: string, more: Partial<ShownCard> = {}): ShownCard => ({
  id,
  title,
  feature,
  state: 'ready',
  place: 'deck',
  waits: [],
  worker: '',
  reviewer: '',
  checking: false,
  try: 1,
  repair: false,
  own: false,
  says: '',
  module: '',
  after: more.waits ?? [],
  since: 0,
  now: true,
  ...more,
});
export const feature = (id: string, title: string, more: Partial<ShownFeature> = {}): ShownFeature => ({
  id,
  title,
  goal: 1,
  state: 'try',
  round: 1,
  done: 1,
  all: 1,
  tried: { by: '', text: '' },
  try: { say: `Look at ${title}.`, steps: ['Type 5 km.', 'It shows 5000 m.'], open: '', run: '', place: 'C:/converter' },
  said: '',
  notYet: [],
  now: null,
  ...more,
});
export const LONG = 'A_very_long_name_without_any_space_that_somebody_has_given_to_a_card_or_to_a_file.js';

/** One of each kind. */
export const NEEDS: Need[] = [
  { id: 'plan:1', kind: 'plan', plan: 1, about: '', changes: ['Type numbers'] },
  { id: 'commands:1', kind: 'commands', plan: 1, wants: [{ name: 'check', old: '', new: 'node --test' }] },
  { id: 'click:C1', kind: 'click', card: 'C1' },
  { id: 'broken', kind: 'broken', output: `Error: ${LONG}\n  at one\n  at two`, note: 1 },
  { id: 'line', kind: 'line', why: 'moved', text: '', lost: false, commits: [{ sha: 'a1b2c3', author: 'Zoë', title: LONG, files: ['a.js'] }] },
  { id: 'prototype:1', kind: 'prototype', goal: 1, features: ['entry'], later: ['Weights', LONG] },
  { id: 'try:units', kind: 'try', feature: 'units' },
  { id: 'again:C2', kind: 'again', card: 'C2', feature: '' },
  { id: 'again:entry', kind: 'again', card: '', feature: 'entry' },
  { id: 'review:C3', kind: 'review', card: 'C3' },
  { id: 'stopped:C2', kind: 'stopped', card: 'C2' },
  { id: 'back:1', kind: 'given back', about: '', reasons: ['Too vague.'] },
  { id: 'pc:b', kind: 'pc', pc: 'b', name: 'Laptop' },
  { id: 'wake', kind: 'wake', chats: [{ id: 'fern', name: 'fern', app: 'Claude Code', pc: '' }] },
  { id: 'silent:maple', kind: 'silent', chat: 'maple', name: 'maple', app: 'Freebuff' },
  { id: 'lazy', kind: 'lazy', chats: [{ id: 'hazel', name: 'hazel', app: 'Freebuff', pc: 'b' }] },
  { id: 'planner', kind: 'planner' },
  { id: 'chat', kind: 'chat' },
  { id: 'stronger', kind: 'stronger', cards: ['C2'] },
  { id: 'stage:1', kind: 'stage', goal: 1, stage: 2, features: ['entry'], open: ['C6', 'C7'], later: ['Weights', 'Colours'] },
  { id: 'slow:C1', kind: 'slow', card: 'C1', chat: 'maple' },
  { id: 'edits', kind: 'edits', files: [LONG] },
  { id: 'folder', kind: 'folder', by: 2, why: 'files', files: ['a.js'], text: '' },
  { id: 'packages', kind: 'packages', state: 'missing', output: '' },
  { id: 'list:1', kind: 'list', item: 1, text: 'Get a key for the weather.' },
  { id: 'ideas', kind: 'ideas', count: 3 },
];

export const NIGHT: Picture['away'] = {
  plans: ['Stage 2: Weights', 'Repair: Type numbers'],
  landed: [
    { id: 'C10', title: 'Number field' },
    { id: 'C11', title: LONG },
  ],
  faults: [
    { feature: 'entry', title: 'Type numbers', by: 'cedar', repaired: true },
    { feature: 'units', title: 'Choose units', by: 'birch', repaired: false },
  ],
  gone: ['Themes'],
};
export const wish = (id: number, kind: Wish['kind'], text: string, state: Wish['state'], more: Partial<Wish> = {}): Wish => ({
  ...{ kind, id, text, state, by: '', reason: '', cards: [], pictures: 0 },
  ...more,
});
export const WISHES: Wish[] = [
  wish(9, 'broken', 'The sum is wrong', 'writing', { by: 'aspen', pictures: 2 }),
  wish(8, 'build', 'A clear button', 'waiting'),
  wish(1, 'later', 'Dark mode', 'later', { reason: 'It needs the colours first.' }),
  wish(2, 'later', LONG, 'answer'),
  wish(3, 'later', 'Sounds', 'saved'),
  wish(4, 'later', 'Export as a table', 'building', { cards: ['C6', 'C7'] }),
  wish(5, 'later', 'Printing', 'no', { reason: 'Nobody prints.' }),
  wish(6, 'later', 'A tray icon', 'back'),
  wish(7, 'broken', 'It hangs', 'done', { cards: ['C9'] }),
];

export const quietPicture = (more: Partial<Picture> = {}): Picture => {
  const empty = emptyPicture({ id: 'p1', name: 'converter', root: 'C:/converter', branch: 'main' });
  return { ...empty, setup: { ...empty.setup, state: 'ready' }, ...more };
};
export const busyPicture = (more: Partial<Picture> = {}): Picture =>
  quietPicture({
    needs: NEEDS,
    limit: { text: '5 of 6 chats are busy. One more would help.' } as Picture['limit'],
    alone: true,
    away: NIGHT,
    wishes: WISHES,
    nextStage: 2,
    features: [
      feature('entry', 'Type numbers', { state: 'works', done: 2, all: 2, tried: { by: 'maple', text: 'It works.' } }),
      feature('units', 'Choose units', { done: 0, all: 5, tried: { by: 'maple', text: 'I chose km and got 5000 m.' } }),
      feature('look', 'Colours and a dark look', { state: 'building', round: 0, done: 0, all: 4 }),
    ],
    chats: [
      chat('maple', 'working', { job: 'C1', since: 1500, silent: 900 }),
      chat('birch', 'checking', { job: 'C2' }),
      chat('cedar', 'reviewing', { job: 'C3' }),
      chat('aspen', 'planning', { role: 'planner' }),
      chat('fern', 'quiet', { since: 700 }),
      chat('jasmine', 'out'),
      chat('poppy', 'waiting', { pc: 'b' }),
      chat('hazel', 'parked', { pc: 'b' }),
      chat('garnet', 'trying', { pc: 'b', job: 'units' }),
      chat('rowan', 'left', { pc: 'b' }),
    ],
    pcs: [{ id: 'b', name: 'Laptop', away: true, ago: 400 }],
    cards: [
      card('C10', 'Number field', 'entry', { state: 'done', place: 'pile:entry', worker: 'maple' }),
      card('C11', 'Comma and dot', 'entry', { state: 'done', place: 'pile:entry', worker: 'birch' }),
      card('C1', 'List of units', 'units', { state: 'working', place: 'seat:maple', worker: 'maple' }),
      card('C2', 'Convert lengths', 'units', { state: 'working', place: 'seat:birch', worker: 'birch', checking: true, try: 2 }),
      card('C3', 'Swap both units', 'units', { state: 'review', place: 'review', worker: 'maple', reviewer: 'cedar' }),
      card('C4', LONG, 'look', { state: 'merging', place: 'line', worker: 'birch' }),
      card('C5', 'New package for colours', 'look', { state: 'review', place: 'needs', worker: 'fern' }),
      card('C6', 'Dark look', 'look', { waits: ['C4', 'C5'] }),
      card('C7', 'Remember the choice', 'look'),
      card('C8', 'Weights', 'units', { state: 'stopped' }),
      card('C9', 'Volumes', 'units'),
      card('C12', 'Repair a typing mistake', ''),
    ],
    line: [{ card: 'C4', testing: true }],
    feed: [
      { seq: 3, at: 100, type: 'card.done', card: 'C11', text: 'birch finished C11.' },
      { seq: 2, at: 50, type: 'plan.sent', card: '', text: 'aspen sent a plan.' },
    ] as Picture['feed'],
    ...more,
  });
