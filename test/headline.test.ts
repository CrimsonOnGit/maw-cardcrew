// The one sentence at the top of the page, and what is special about a card.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Picture } from '../src/coordinator/picture.ts';
import { card, chat, feature, quietPicture } from './busy.ts';

interface Headline {
  title: string;
  text: string;
  path?: number;
  act?: { words: string };
}
const board = (file: string): Promise<unknown> => import(new URL(`../src/board/${file}`, import.meta.url).href);
const { headline } = (await board('headline.js')) as { headline: (picture: Picture & { at: string }) => Headline };
const { marks } = (await board('marks.js')) as { marks: (cards: Picture['cards']) => Map<string, { kind: string; words: string }> };
const AT = '2026-01-01T12:00:00.000Z',
  says = (more: Partial<Picture>): Headline => headline({ ...quietPicture(more), at: AT });
const need = (one: object): Picture['needs'] => [{ id: 'x', ...one } as Picture['needs'][number]];

const GAME = [
  card('C1', 'Shell', '', { state: 'done' }),
  card('C2', 'Battle core', '', { state: 'working', place: 'seat:maple', worker: 'maple', after: ['C1'] }),
  ...['C3', 'C4', 'C5', 'C6'].map((id) => card(id, id, '', { after: ['C2'], waits: ['C2'] })),
  card('C7', 'Wire it', '', { after: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'], waits: ['C2', 'C3', 'C4', 'C5', 'C6'] }),
];

test('a card that opens many, the one that finishes the version, and a repair', () => {
  const all = marks([...GAME, card('R1', 'Repair', '', { repair: true })]);
  deepEqual(
    [...all].map(([id, { kind, words }]) => `${id} ${kind}: ${words}`),
    ['C2 opens: Opens 4 cards', 'C7 last: Finishes this version', 'R1 fix: Repair'],
  );
  equal(marks([...GAME, card('C8', 'Alone', '')]).get('C7'), undefined, 'something else is left when it is finished');
  equal(marks(GAME.slice(0, 2)).size, 0, 'two cards need no flag');
});

test('while the crew builds, the card that most others wait for is named', () => {
  const { title, text } = says({ cards: GAME, chats: [chat('maple', 'working', { job: 'C2' })] });
  equal(title, 'Your crew is building');
  match(text, /^maple is building C2 Battle core\. As soon as it is in, 4 more cards can start\. You have nothing to do right now\.$/);
  ok(!says({ cards: GAME, chats: [chat('maple', 'working')], needs: need({ kind: 'planner' }) }).text.includes('nothing to do'));
});

test('a big card that has just landed', () => {
  const cards = GAME.map((one) => (one.id === 'C2' ? { ...one, state: 'done' as const } : { ...one, waits: [] })),
    landed = (seconds: number) => ({ seq: 1, at: Date.parse(AT) / 1000 - seconds, type: 'card.done', card: 'C2', chat: '', text: '' }),
    fresh = says({ cards, feed: [landed(20)] });
  equal(fresh.title, 'C2 Battle core is in!');
  match(fresh.text, /It opened 4 cards/);
  ok(says({ cards, feed: [landed(300)] }).title !== fresh.title);
});

test('a repair shows how far it is', () => {
  const at = (step: string): number | undefined =>
    says({ broken: { output: 'x', step, cards: ['R1'] } as Picture['broken'], needs: need({ kind: 'plan', plan: 1, about: 'repair', changes: [] }) }).path;
  deepEqual(['look', 'answer', 'build', 'review', 'join', 'check'].map(at), [0, 1, 2, 3, 4, 4]);
  match(says({ broken: { output: 'x', step: 'owner', cards: [] } }).title, /Only you/);
});

test('what stands still comes before what goes on', () => {
  const going = { cards: GAME, chats: [chat('maple', 'working', { job: 'C2', silent: 900 })] };
  equal(says({ ...going, paused: true, broken: { output: '', step: 'look', cards: [] } }).title, 'The crew is paused');
  match(says({ ...going, needs: need({ kind: 'silent', chat: 'maple', name: 'maple', app: 'Freebuff' }) }).title, /maple has probably stopped/);
  match(says({ ...going, needs: need({ kind: 'plan', plan: 1, about: '', changes: [] }) }).title, /plan waits for your yes/);
});

test('planning, and nobody there to plan', () => {
  const requests: Picture['requests'] = [{ id: 1, kind: 'goal', text: 'A game', state: 'writing', by: 'cedar' }];
  match(says({ requests, chats: [chat('cedar', 'planning', { role: 'planner' })] }).title, /^cedar is writing the plan/);
  match(says({ requests: [{ ...requests[0]!, state: 'waiting', by: '' }] }).title, /waits for a planner/);
});

test('when all cards are in, a chat tries it, and then the owner', () => {
  const cards = [card('C1', 'One', 'play', { state: 'done' }), card('C2', 'Two', 'play', { state: 'done' })],
    with_ = (state: 'test' | 'try' | 'works', more: Partial<Picture> = {}): Headline =>
      says({ cards, features: [feature('play', 'The game', { state })], ...more });
  const tried = with_('test', { chats: [chat('cedar', 'trying', { job: 'play' })] });
  match(tried.title, /^All 2 cards are finished\. cedar is trying it$/);
  equal(tried.act?.words, 'Try it now');
  match(with_('try').title, /Your turn/);
  equal(with_('try').act?.words, 'Try it now');
  match(with_('works').title, /Everything is finished/);
});

test('cards that could start, and nobody at work; and nothing planned at all', () => {
  match(says({ cards: [card('C1', 'One', '')], chats: [chat('maple', 'parked')] }).title, /Nobody is at work/);
  match(says({}).title, /Nothing is planned/);
});
