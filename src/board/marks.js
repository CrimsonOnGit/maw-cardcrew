// What is special about a card: it opens many others, it finishes the version, or it repairs something.
import { straight } from './layout.js';

/**
 * @import { ShownCard } from '../coordinator/picture.ts'
 * @typedef {{ kind: 'opens' | 'last' | 'fix', icon: string, words: string, opens: number }} Mark
 */

/** So many cards wait for it alone, and so many cards are worth a flag. */
const MANY = 4,
  WORTH = 3;

/** @param {ShownCard[]} cards @returns {Map<string, Mark>} */
export function marks(cards) {
  const mine = cards.filter(({ now, own }) => now && !own),
    plain = mine.filter(({ repair }) => !repair),
    needs = straight(mine),
    used = new Set([...needs.values()].flat()),
    ends = plain.filter(({ id }) => !used.has(id)),
    /** @type {Map<string, Mark>} */ all = new Map();
  for (const { id, repair } of mine) {
    const opens = mine.filter((other) => needs.get(other.id)?.includes(id)).length;
    if (repair) all.set(id, { kind: 'fix', icon: 'wrench', words: 'Repair', opens });
    else if (opens >= MANY) all.set(id, { kind: 'opens', icon: 'opens', words: `Opens ${opens} cards`, opens });
    else if (plain.length >= WORTH && ends.length === 1 && ends[0]?.id === id)
      all.set(id, { kind: 'last', icon: 'flag', words: 'Finishes this version', opens });
  }
  return all;
}
