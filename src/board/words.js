// Words that several parts of the page use.
import { h, sign } from './dom.js';

/**
 * @import { Shown } from './link.js'
 * @import { ShownCard, ShownFeature } from '../coordinator/picture.ts'
 */

/** @param {number} n @param {string} thing */
export const count = (n, thing) => `${n} ${thing}${n === 1 ? '' : 's'}`;

/** @param {number} seconds */
export function ago(seconds) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${count(Math.floor(seconds), 'second')} ago`;
  if (seconds < 3600) return `${count(Math.floor(seconds / 60), 'minute')} ago`;
  return seconds < 86_400 ? `${count(Math.floor(seconds / 3600), 'hour')} ago` : `${count(Math.floor(seconds / 86_400), 'day')} ago`;
}
/** How long something has been going on. @param {number} seconds */
export const long = (seconds) => ago(Math.max(5, seconds)).replace(' ago', '');
/** The time on the clock of this PC. @param {Date} at */
export const clock = (at) => at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** name: the colour and the sign. @param {string} name @param {string} words @param {string} [icon] */
export const state = (name, words, icon = name) => h('span', { class: 'state', 'data-s': name }, sign(icon), words);

/** @param {Shown} picture @param {string} id */
export const cardOf = (picture, id) => picture.cards.find((card) => card.id === id);
/** @param {Shown} picture @param {string} id */
export const featureOf = (picture, id) => picture.features.find((feature) => feature.id === id);
/** @param {Shown} picture @param {string} id */
export const chatOf = (picture, id) => picture.chats.find((chat) => chat.id === id);
/** @param {Shown} picture @param {string} id */
export const named = (picture, id) => h('b', null, `${id} ${cardOf(picture, id)?.title ?? ''}`.trim());

/** Each part of the project has a colour of its own, as long as there are enough. Cards without one share a colour. */
const COLOURS = 10;
/** @param {{ modules: string[] }} picture @param {string} module */
export function colour({ modules }, module) {
  const n = modules.indexOf(module);
  return n < 0 ? 'none' : String(n % COLOURS);
}

/** What a card is doing: the column, the sign and the words. @param {Shown} picture @param {ShownCard} card @returns {{ step: 'deck' | 'build' | 'check' | 'review' | 'join' | 'done', sign: string, words: string }} */
export function stands(picture, { id, place, state: at, checking, waits, reviewer, repair, worker }) {
  if (place === 'needs') return { step: at === 'review' ? 'review' : at === 'working' ? 'build' : 'deck', sign: 'needs', words: 'waits for you' };
  if (at === 'working')
    return checking
      ? { step: 'check', sign: 'checking', words: 'being checked' }
      : { step: 'build', sign: 'working', words: `${chatOf(picture, worker)?.name ?? 'a chat'} builds it` };
  if (at === 'review') {
    if (checking) return { step: 'check', sign: 'checking', words: 'being checked' };
    const who = chatOf(picture, reviewer)?.name;
    return who ? { step: 'review', sign: 'reviewing', words: `${who} reviews it` } : { step: 'review', sign: 'waiting', words: 'waits for a review' };
  }
  if (at === 'merging') {
    const tested = picture.line.some((entry) => entry.card === id && entry.testing);
    return { step: 'join', sign: 'joining', words: tested ? 'being added' : 'waits to be added' };
  }
  if (at === 'done') return { step: 'done', sign: 'done', words: 'finished' };
  if (at === 'stopped') return { step: 'deck', sign: 'planning', words: 'the planner looks at it' };
  if (picture.broken && !repair)
    return { step: 'deck', sign: 'waiting', words: `waits for the repair${picture.broken.cards.length ? ` (${picture.broken.cards.join(', ')})` : ''}` };
  if (waits.length) return { step: 'deck', sign: 'waiting', words: waits.length > 3 ? `after ${waits.length} other cards` : `after ${waits.join(', ')}` };
  return { step: 'deck', sign: 'ready', words: 'ready to start' };
}

/** @param {ShownFeature} feature */
export function featureStands({ state: at, done, all }) {
  if (at === 'works') return state('done', 'Works');
  if (at === 'try') return state('needs', 'Ready to try', 'try');
  if (at === 'test') return state('trying', 'A chat tries it');
  if (at === 'broken') return state('working', 'Being repaired');
  return h('span', { class: 'state', 'data-s': 'soft' }, `${done} of ${count(all, 'card')}`);
}
