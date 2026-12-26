// The map: what has to be finished first stands on the left, and lines show which card opens which.
import { counted, current, details, look, spoken } from './bar.js';
import { h, sign } from './dom.js';
import { layout, straight } from './layout.js';
import { marks } from './marks.js';
import { lit } from './news.js';
import { late } from './tile.js';
import { cardOf, colour, stands, state } from './words.js';

/** @import { Around } from './bar.js' */

/** The size of a card, and the room around it. */
const WIDE = 178,
  HIGH = 66,
  GAP = 15,
  BETWEEN = 36,
  /** Lines get no longer than this, however wide the window is. */
  FAR = 190,
  TOP = 13,
  LEFT = 5,
  TIP = 9;

/** Everything along these ways, however far. @param {string} id @param {(id: string) => string[]} next @param {Set<string>} [seen] */
function along(id, next, seen = new Set()) {
  for (const one of next(id))
    if (!seen.has(one)) {
      seen.add(one);
      along(one, next, seen);
    }
  return seen;
}

/** wide: how much room there is. @param {Around & { wide: number }} around */
export function mapping(around) {
  const { picture, chosen, choose, wide } = around,
    cards = current(picture),
    needs = straight(cards),
    { columns, height, spots, lines } = layout(cards),
    between = columns > 1 ? Math.min(FAR, Math.max(BETWEEN, (wide - LEFT * 2 - columns * WIDE) / (columns - 1))) : 0,
    x = (/** @type {number} */ column) => LEFT + column * (WIDE + between),
    y = (/** @type {number} */ at) => TOP + at * (HIGH + GAP),
    size = { w: x(columns - 1) + WIDE + LEFT, h: y(height) },
    way = needs.has(chosen)
      ? new Set([
          chosen,
          ...along(chosen, (id) => needs.get(id) ?? []),
          ...along(chosen, (id) => cards.filter((card) => needs.get(card.id)?.includes(id)).map((card) => card.id)),
        ])
      : null;
  const drawn = lines.map(({ from, to, way: points }) => {
    const round = (/** @type {number} */ n) => Math.round(n * 10) / 10,
      middle = (/** @type {number} */ at) => round(y(at) + HIGH / 2),
      source = cardOf(picture, from);
    let path = '';
    points.forEach((point, n) => {
      const last = points[n - 1];
      if (!last) return void (path = `M${round(x(point.column) + WIDE)} ${middle(point.y)}`);
      const end = n === points.length - 1,
        start = x(last.column) + WIDE,
        there = x(point.column) - (end ? TIP : 0),
        half = round((start + there) / 2);
      path += `C${half} ${middle(last.y)} ${half} ${middle(point.y)} ${round(there)} ${middle(point.y)}${end ? '' : `H${round(x(point.column) + WIDE)}`}`;
    });
    const target = points.at(-1),
      tip = target && `M${round(x(target.column) - TIP - 5)} ${middle(target.y) - 5}l6 5-6 5`;
    return h(
      'g',
      {
        class: `way ${source?.state === 'done' ? 'open' : 'shut'}${way ? (way.has(from) && way.has(to) ? ' on' : ' off') : ''}`,
        'data-key': `${from} ${to}`,
        'data-f': colour(picture, source?.module ?? ''),
      },
      h('path', { d: path }),
      h('path', { class: 'tip', d: tip }),
    );
  });
  const special = marks(picture.cards),
    modules = picture.modules.filter((name) => cards.some(({ module }) => module === name));
  return h(
    'section',
    { 'aria-label': 'Map of the cards', class: 'mapping' },
    counted(
      picture,
      chosen ? '' : `Left comes first. Click a card to follow its way${wide && size.w > wide ? '. The map is wider than the window: move it sideways' : ''}`,
    ),
    cards.length > 0 &&
      h(
        'p',
        { class: 'legend top-legend' },
        modules.map((name) => h('span', { 'data-f': colour(picture, name) }, h('i', { class: 'dot' }), name)),
        h('span', null, h('i', { class: 'sample open' }), 'way is open'),
        h('span', null, h('i', { class: 'sample' }), 'still blocked'),
      ),
    cards.length > 0 &&
      h(
        'div',
        { class: 'scroll', 'data-key': 'map', tabindex: 0, role: 'group', 'aria-label': 'The map. It can be moved sideways.' },
        h(
          'div',
          { class: 'map', vars: { '--w': `${size.w}px`, '--h': `${size.h}px` } },
          h('svg', { width: size.w, height: size.h, 'aria-hidden': 'true' }, drawn),
          cards.map((card) => {
            const spot = spots.get(card.id) ?? { column: 0, y: 0 },
              { step, sign: icon, words } = stands(picture, card),
              mark = special.get(card.id);
            return h(
              'button',
              {
                type: 'button',
                class: ['node', ...look(picture, card), way && !way.has(card.id) && 'off'].filter(Boolean).join(' '),
                'data-key': `node ${card.id}`,
                'data-piece': card.id,
                'data-f': colour(picture, card.module),
                vars: { '--x': `${x(spot.column)}px`, '--y': `${y(spot.y)}px`, ...late(lit(picture).indexOf(card.id)) },
                'aria-expanded': String(card.id === chosen),
                'aria-label': spoken(picture, card),
                title: spoken(picture, card),
                onclick: () => choose(card.id === chosen ? '' : card.id),
              },
              h('b', null, mark && sign(mark.icon), mark && ' ', `${card.id} ${card.title}`),
              state(step === 'done' ? 'soft' : icon, words, icon),
            );
          }),
        ),
      ),
    details(around),
  );
}
