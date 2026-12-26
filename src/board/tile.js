// A card as it lies in front of a chat or in the deck, and the badge of a special one.
import { h, sign } from './dom.js';
import { face } from './faces.js';
import { marks } from './marks.js';
import { lit } from './news.js';
import { chatOf, colour, stands, state } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { Mark } from './marks.js'
 * @import { ShownCard } from '../coordinator/picture.ts'
 */

/** @param {Mark | undefined} mark */
export const badge = (mark) => mark && h('span', { class: 'badge' }, sign(mark.icon), mark.words);

/** When cards light up, one follows the other. @param {number} n */
export const late = (n) => ({ '--late': `${0.25 + Math.max(0, n) * 0.14}s` });

/** @param {Shown} picture @param {ShownCard} card @param {(id: string) => void} open */
export function tile(picture, card, open) {
  const { step, sign: name, words } = stands(picture, card),
    mark = marks(picture.cards).get(card.id),
    guest = step === 'review' ? chatOf(picture, card.reviewer) : undefined,
    maker = step === 'review' && chatOf(picture, card.worker)?.name,
    fresh = lit(picture).indexOf(card.id);
  return h(
    'button',
    {
      type: 'button',
      class: ['card', mark?.kind, card.place === 'needs' && 'calls-you', guest && 'visited', fresh >= 0 && 'lit'].filter(Boolean).join(' '),
      'data-key': card.id,
      'data-f': colour(picture, card.module),
      vars: late(fresh),
      onclick: () => open(card.id),
    },
    badge(mark),
    h('span', { class: 'title' }, h('span', { class: 'num' }, card.id), ' ', card.title),
    mark?.kind === 'fix' && step !== 'done' && picture.broken && h('span', { class: 'why' }, 'Goes first: fixes the failing check'),
    state(name, words),
    maker && h('span', { class: 'by' }, `made by ${maker}`),
    guest && face(guest, 'guest'),
  );
}
