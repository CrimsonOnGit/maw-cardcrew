// The live board: how far the project is, a row for each chat whose cards travel to the right, what comes next and what has happened.
import { h, sign } from './dom.js';
import { face } from './faces.js';
import { ago, cardOf, chatOf, colour, count, featureOf, featureStands, long, named, stands, state } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { Seat, ShownCard } from '../coordinator/picture.ts'
 * @typedef {(id: string) => void} Open
 */

/** So many cards of the deck and so many events are shown at first sight. */
const NEXT = 6,
  EVENTS = 8;

/** @param {Shown} picture @param {ShownCard} card @param {Open} open */
function tile(picture, card, open) {
  const { step, sign: name, words } = stands(picture, card),
    guest = step === 'review' ? chatOf(picture, card.reviewer) : undefined;
  return h(
    'button',
    {
      type: 'button',
      class: `card${card.place === 'needs' ? ' calls-you' : ''}${guest ? ' visited' : ''}`,
      'data-key': card.id,
      'data-f': colour(picture, card.feature),
      onclick: () => open(card.id),
    },
    h('span', { class: 'title' }, h('span', { class: 'num' }, card.id), ' ', card.title),
    state(name, words),
    guest && face(guest, 'guest'),
  );
}

// ---- the project ----

/** @param {Shown} picture @param {Open} open */
function project(picture, open) {
  const { cards } = picture.progress,
    others = picture.cards.filter(({ feature }) => !featureOf(picture, feature));
  /** @param {ShownCard} card */
  const mark = (card) => {
    const { step } = stands(picture, card);
    return h('i', { class: `mark ${step === 'done' ? 'on' : step === 'deck' ? '' : 'going'}` });
  };
  return h(
    'section',
    { 'aria-label': 'Your project', class: 'project' },
    h(
      'p',
      { class: 'goalline' },
      h('b', null, cards.all ? `${cards.done} of ${count(cards.all, 'card')} finished` : 'No cards yet'),
      h('span', { class: 'limit' }, picture.limit.text),
      picture.lastHour > 0 && h('span', null, `${picture.lastHour} in the last hour`),
    ),
    h(
      'div',
      { class: 'features' },
      picture.features.map((feature) => {
        const mine = picture.cards.filter((card) => card.feature === feature.id);
        return h(
          'div',
          { class: 'feature', 'data-key': feature.id, 'data-f': colour(picture, feature.id), vars: { '--n': Math.max(1, mine.length) } },
          h('div', { class: 'marks', 'aria-hidden': 'true' }, mine.map(mark)),
          h('button', { type: 'button', class: 'name', onclick: () => open(feature.id) }, feature.title),
          featureStands(feature),
        );
      }),
      others.length > 0 &&
        h(
          'div',
          { class: 'feature', 'data-key': ' other', 'data-f': 'none', vars: { '--n': others.length } },
          h('div', { class: 'marks', 'aria-hidden': 'true' }, others.map(mark)),
          h('strong', null, 'Other cards'),
          h('span', { class: 'state', 'data-s': 'soft' }, `${others.filter((card) => card.state === 'done').length} of ${count(others.length, 'card')}`),
        ),
    ),
  );
}

// ---- the crew ----

const COLUMNS = /** @type {const} */ ([
  ['Building', 'build'],
  ['Checking', 'check'],
  ['Review', 'review'],
  ['Joining the project', 'join'],
]);

/** What a chat without a card of its own does. @param {Shown} picture @param {Seat} chat */
function without(picture, { word, job, role }) {
  if (word === 'reviewing') return ['Reviews ', named(picture, job)];
  if (word === 'trying') return ['Tries ', h('b', null, featureOf(picture, job)?.title ?? job)];
  if (word === 'planning') return ['Writes the plan.'];
  if (word === 'parked') return ['Was told to stop, because there was nothing to do.'];
  if (word === 'out') return ['Has no hours left. It is back as soon as you write “continue” there.'];
  if (word === 'quiet') return ['No sign of it.'];
  if (word === 'left') return ['Is not here any more.'];
  return [role === 'planner' ? 'Your planner. It waits for something to plan.' : 'Waits for the next card.'];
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
        state(chat.word, chat.word),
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
  );
}

// ---- below it ----

/** The colour and the sign of something that has happened. */
const HAPPENED = /** @type {Record<string, string>} */ ({
  'card.done': 'done',
  'feature.works': 'done',
  'main.fine': 'done',
  'feature.to_try': 'needs',
  'main.broken': 'needs',
  'line.stopped': 'needs',
  'plan.sent': 'planning',
  'work.started': 'working',
  'work.in': 'checking',
  'card.approved': 'joining',
});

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
      picture.feed.slice(0, EVENTS).map(({ seq, at, type, card, text }) => {
        const name = HAPPENED[type] ?? 'ready',
          title = card && cardOf(picture, card)?.title;
        return h(
          'li',
          { 'data-key': `event ${seq}`, 'data-s': name },
          sign(name),
          h('span', null, text, title && h('small', null, title)),
          h('time', null, ago(Date.parse(picture.at) / 1000 - at)),
        );
      }),
      !picture.feed.length && h('li', { class: 'none' }, 'Nothing yet.'),
    ),
  );

/** feature: opens a feature. @param {Shown} picture @param {Open} open @param {Open} feature */
export const live = (picture, open, feature) => [
  project(picture, feature),
  crew(picture, open),
  h('div', { class: 'under' }, next(picture, open), happened(picture)),
];

/** Every card, by its feature. @param {Shown} picture @param {Open} open */
export function all(picture, open) {
  /** @param {string} title @param {ShownCard[]} cards @param {Element | false} at */
  const group = (title, cards, at) =>
    cards.length > 0 &&
    h(
      'section',
      { 'data-key': `all ${title}` },
      h('h2', null, title, at),
      h(
        'ul',
        null,
        cards.map((card) => h('li', { 'data-key': `all ${card.id}` }, tile(picture, card, open))),
      ),
    );
  return h(
    'div',
    { class: 'all' },
    picture.features.map((feature) =>
      group(
        feature.title,
        picture.cards.filter((card) => card.feature === feature.id),
        featureStands(feature),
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
