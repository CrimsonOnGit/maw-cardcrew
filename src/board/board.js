// The live board: a row for each chat whose cards travel to the right, what comes next and what has happened.
import { h, sign } from './dom.js';
import { face } from './faces.js';
import { tile } from './tile.js';
import { ago, cardOf, featureOf, featureStands, long, named, stands, state } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { Seat, ShownCard } from '../coordinator/picture.ts'
 * @typedef {(id: string) => void} Open
 */

/** So many cards of the deck and so many events are shown at first sight. */
const NEXT = 6,
  EVENTS = 8;

// ---- the crew ----

const COLUMNS = /** @type {const} */ ([
  ['Building', 'build'],
  ['Checking', 'check'],
  ['Review', 'review'],
  ['Being added', 'join'],
]);

/** @type {Record<string, string>} */
const WORDS = { working: 'building', quiet: 'no sign', parked: 'stopped', out: 'out of hours', left: 'gone' };

/** What a chat without a card of its own does. @param {Shown} picture @param {Seat} chat */
function without(picture, { word, job, role }) {
  if (word === 'reviewing') return ['Reviews ', named(picture, job)];
  if (word === 'trying') return ['Tries ', h('b', null, featureOf(picture, job)?.title ?? job)];
  if (word === 'planning') return ['Writes the plan.'];
  if (word === 'parked') return ['Had nothing to do. It goes on as soon as you write “continue” there.'];
  if (word === 'out') return ['Has no hours left. It is back as soon as you write “continue” there.'];
  if (word === 'quiet') return ['No sign of it.'];
  if (word === 'left') return ['Is not here any more.'];
  if (role === 'planner') return ['Your planner. It waits for something to plan.'];
  if (picture.broken) return [`Waits until the check is repaired${picture.broken.cards.length ? ` (${picture.broken.cards.join(', ')})` : ''}.`];
  const over = picture.cards.length > 0 && !picture.requests.length && picture.cards.every((card) => card.state === 'done' || card.own);
  return [over ? 'Has nothing left to do. You may stop it to save its hours.' : 'Waits for the next card.'];
}

/** @param {Shown} picture @param {Seat} chat @param {ShownCard[]} mine @param {Open} open */
function seat(picture, chat, mine, open) {
  return h(
    'div',
    { class: `seat${mine.length ? '' : ' free'}`, 'data-key': `seat ${chat.id}`, 'data-s': chat.word },
    h(
      'div',
      { class: 'who' },
      face(chat),
      h(
        'div',
        null,
        h('strong', null, chat.name),
        state(chat.word, WORDS[chat.word] ?? chat.word),
        h('span', { class: 'ago' }, `for ${long(chat.since)}`),
        chat.silent > 0 && h('span', { class: 'ago late' }, `no sign for ${long(chat.silent)}`),
      ),
    ),
    COLUMNS.map(([, step]) =>
      h(
        'div',
        { class: 'cell' },
        mine.filter((card) => stands(picture, card).step === step).map((card) => tile(picture, card, open)),
      ),
    ),
    !mine.length && h('p', { class: 'idle' }, h('span', null, ...without(picture, chat))),
  );
}

/** @param {Shown} picture @param {Open} open */
function crew(picture, open) {
  const under = picture.cards.filter((card) => !['deck', 'done'].includes(stands(picture, card).step)),
    cardsOf = (/** @type {Seat} */ chat) => under.filter((card) => !card.own && card.worker === chat.id),
    seats = picture.chats.filter((chat) => chat.word !== 'left' || cardsOf(chat).length),
    pcs = [...new Set(seats.map(({ pc }) => pc))].sort();
  if (!seats.length)
    return h(
      'section',
      { class: 'crew empty', 'aria-label': 'Your crew' },
      h('h2', null, 'Your crew'),
      h('p', null, 'Your chats appear here as soon as they join.'),
    );
  return h(
    'section',
    { class: 'crew', 'aria-label': 'Your crew' },
    h('h2', { class: 'colhead' }, 'Your crew'),
    COLUMNS.map(([title, step]) => {
      const there = under.filter((card) => stands(picture, card).step === step).length;
      return h('div', { class: 'colhead' }, title, there > 0 && h('b', null, there));
    }),
    pcs.flatMap((pc) => {
      const known = picture.pcs.find(({ id }) => id === pc);
      return [
        h(
          'div',
          { class: 'pc', 'data-key': `pc ${pc}` },
          h('h3', null, pc ? `${known?.name || pc}${known?.away ? ' (away)' : ''}` : 'This PC'),
          COLUMNS.map(() => h('i', null)),
        ),
        ...seats.filter((chat) => chat.pc === pc).map((chat) => seat(picture, chat, cardsOf(chat), open)),
      ];
    }),
    picture.limit.text && h('p', { class: 'limit' }, picture.limit.text),
  );
}

// ---- below it ----

/** The sign of something that has happened, and its colour. */
const HAPPENED = /** @type {Record<string, [sign: string, colour: string]>} */ ({
  'goal.new': ['told', 'ready'],
  'report.new': ['told', 'ready'],
  'card.done': ['done', 'done'],
  'card.approved': ['reviewing', 'reviewing'],
  'card.back': ['back', 'ready'],
  'feature.works': ['done', 'done'],
  'feature.to_try': ['try', 'needs'],
  'feature.broken': ['wrench', 'repair'],
  'main.broken': ['needs', 'repair'],
  'main.fine': ['wrench', 'repair'],
  'line.stopped': ['needs', 'needs'],
  'plan.sent': ['planning', 'planning'],
  'work.started': ['working', 'working'],
  'work.in': ['handed', 'checking'],
});
/** When the page opens, the signs move one after the other. Later each one moves when it comes. @type {Map<number, number>} */
const waits = new Map();
/** @param {number} seq @param {number} n */
const wait = (seq, n) => {
  if (!waits.has(seq)) waits.set(seq, n * 0.18);
  return { '--late': `${waits.get(seq)}s` };
};

/** @param {Shown} picture @param {Open} open */
function next(picture, open) {
  const deck = picture.cards.filter((card) => stands(picture, card).step === 'deck');
  return h(
    'section',
    { class: 'next' },
    h('h2', null, 'Next cards'),
    h(
      'ul',
      null,
      deck.slice(0, NEXT).map((card) => h('li', { 'data-key': `next ${card.id}` }, tile(picture, card, open))),
      !deck.length && h('li', { class: 'none' }, picture.cards.length ? 'Every card has been dealt.' : 'They come with the first plan.'),
    ),
    deck.length > NEXT && h('p', { class: 'soft' }, `and ${deck.length - NEXT} more under “All cards”`),
  );
}
/** @param {Shown} picture */
const happened = (picture) =>
  h(
    'section',
    { class: 'feed' },
    h('h2', null, 'What happened'),
    h(
      'ul',
      null,
      picture.feed.slice(0, EVENTS).map(({ seq, at, type, card, text }, n) => {
        const [icon, colour] = HAPPENED[type] ?? ['ready', 'ready'],
          title = card && cardOf(picture, card)?.title;
        return h(
          'li',
          { 'data-key': `event ${seq}`, 'data-s': colour, 'data-m': icon, vars: wait(seq, n) },
          sign(icon),
          h('span', null, text, title && h('small', null, title)),
          h('time', null, ago(Date.parse(picture.at) / 1000 - at)),
        );
      }),
      !picture.feed.length && h('li', { class: 'none' }, 'Nothing yet.'),
    ),
  );

/** @param {Shown} picture @param {Open} open */
export const live = (picture, open) => [crew(picture, open), h('div', { class: 'under' }, next(picture, open), happened(picture))];

/** Every card, by its feature. feature: opens one. @param {Shown} picture @param {Open} open @param {Open} feature */
export function all(picture, open, feature) {
  /** @param {string} title @param {ShownCard[]} cards @param {Element | false} at @param {string} [id] */
  const group = (title, cards, at, id) =>
    cards.length > 0 &&
    h(
      'section',
      { 'data-key': `all ${title}` },
      h('h2', null, id ? h('button', { type: 'button', class: 'name', onclick: () => feature(id) }, title) : title, at),
      h(
        'ul',
        null,
        cards.map((card) => h('li', { 'data-key': `all ${card.id}` }, tile(picture, card, open))),
      ),
    );
  return h(
    'div',
    { class: 'all' },
    picture.features.map((one) =>
      group(
        one.title,
        picture.cards.filter((card) => card.feature === one.id),
        featureStands(one),
        one.id,
      ),
    ),
    group(
      'Other cards',
      picture.cards.filter(({ feature }) => !featureOf(picture, feature)),
      false,
    ),
    !picture.cards.length && h('p', { class: 'soft' }, 'There are no cards yet. They come with the first plan.'),
  );
}
