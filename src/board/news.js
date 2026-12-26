// A card that many others were waiting for has just landed: which one, and what it has opened.
import { straight } from './layout.js';
import { marks } from './marks.js';
import { cardOf } from './words.js';

/** @import { Shown } from './link.js' @import { ShownCard } from '../coordinator/picture.ts' */

/** So long it is news, in seconds. */
const NEWS = 60;

/** @param {Shown} picture @returns {ShownCard | undefined} */
export function landed(picture) {
  const now = Date.parse(picture.at) / 1000,
    lately = picture.feed.filter(({ type, at }) => type === 'card.done' && now - at <= NEWS);
  if (!lately.length) return undefined;
  const special = marks(picture.cards),
    found = lately.find(({ card }) => special.get(card)?.kind === 'opens');
  return found && cardOf(picture, found.card);
}

/** The cards that it has opened. @param {Shown} picture @returns {string[]} */
export function lit(picture) {
  const card = landed(picture);
  if (!card) return [];
  return [...straight(picture.cards.filter(({ now }) => now))].filter(([, needs]) => needs.includes(card.id)).map(([id]) => id);
}
