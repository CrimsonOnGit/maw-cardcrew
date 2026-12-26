// The face of a chat: its colour and its look show what it does, and the plant on its head who it is.
import { h } from './dom.js';

/** @import { Seat } from '../coordinator/picture.ts' */

/** Shapes and colours. Each name has the same one every time. */
const PLANTS = [
    ['M60 32V20M60 21 46 14l5-1-3-9 8 4 4-8 4 8 8-4-3 9 5 1z'],
    ['M60 32V16', 'M60 22C46 22 42 12 43 4c10 0 17 7 17 18zM60 18C73 18 78 9 77 2 67 2 60 8 60 18z'],
    ['M60 0 74 18H67l10 14H43l10-14h-7z'],
    ['M60 32V20', 'M60 23C48 21 45 12 50 6c4-4 7-4 10-9 3 5 6 5 10 9 5 6 2 15-10 17z'],
    ['M60 32V20', 'M42 8c0-8 12-10 18-3 6-7 18-5 18 3 0 9-9 13-18 13S42 17 42 8z'],
    ['M60 32V18', 'M60 2l7 8-7 10-7-10zM46 10l8 4-1 9-9-4zM74 10l-8 4 1 9 9-4z'],
    ['M60 32C58 20 52 14 44 12M60 32C62 18 68 12 78 10M60 32V6'],
    ['M50 32 44 18l8-14h16l8 14-6 14zM44 18h32M52 4l8 14 8-14'],
  ],
  COLOURS = ['#ff7a5c', '#a6e05a', '#2fbf8f', '#ffa94d', '#ff5c85', '#6fd3ff', '#c79bff', '#ff9ed0'],
  NAMES =
    'maple birch cedar aspen poppy hazel fern garnet rowan willow juniper linden lotus clover myrtle quartz alder laurel spruce olive saffron jasmine nettle flint sequoia magnolia cypress elder sorrel thistle basil jade acacia poplar heather ivy fennel pepper sage opal tansy thyme amber coral cobalt marble onyx topaz pebble slate'.split(
      ' ',
    );

/** @param {string} name @returns {[string[], string]} */
function plantOf(name) {
  const known = NAMES.indexOf(name.replace(/\d+$/, '')),
    n = known >= 0 ? known : [...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  return [PLANTS[n % PLANTS.length] ?? [], COLOURS[(n + Math.floor(n / PLANTS.length) * 3) % COLOURS.length] ?? ''];
}

/** @param {string} d */
const line = (d) => h('path', { d, class: 'l' });
/** @param {number} cx @param {number} cy @param {number} r @param {string} [kind] */
const dot = (cx, cy, r, kind) => h('circle', { cx, cy, r, class: kind });
/** @param {number} down where they look */
const eyes = (down) => h('g', { class: 'blink' }, dot(43, 68, 12, 'white'), dot(77, 68, 12, 'white'), dot(43, 68 + down, 6), dot(77, 68 + down, 6));
const asleep = () => line('M33 70c4 6 16 6 20 0M67 70c4 6 16 6 20 0');

/** @type {Record<Seat['word'], () => Element[]>} */
const LOOKS = {
  working: () => [eyes(2), line('M50 91c6 5 14 5 20 0')],
  checking: () => [eyes(-5), dot(60, 93, 5)],
  reviewing: () => [
    dot(42, 68, 16, 'white'),
    dot(78, 68, 16, 'white'),
    h('g', { class: 'read' }, dot(42, 70, 6), dot(78, 70, 6)),
    h('g', { class: 'l' }, dot(42, 68, 16), dot(78, 68, 16), h('path', { d: 'M53 96h14' })),
  ],
  planning: () => [eyes(-4), line('M52 93h16'), line('M32 48c6-5 14-5 19-1M69 47c5-4 13-4 19 1')],
  trying: () => [eyes(3), h('path', { d: 'M49 88h22c0 14-22 14-22 0z' })],
  waiting: () => [eyes(0), line('M50 90c5 6 15 6 20 0')],
  quiet: () => [asleep(), line('M55 92h10')],
  parked: () => [asleep(), line('M52 90c4 4 12 4 16 0')],
  out: () => [asleep(), line('M52 90c4 4 12 4 16 0')],
  left: () => [asleep(), line('M55 92h10')],
};

/** @param {Pick<Seat, 'name' | 'word'>} chat @param {string} [kind] */
export function face({ name, word }, kind = '') {
  const [shape, colour] = plantOf(name);
  return h(
    'svg',
    { class: `face ${kind}`, viewBox: '14 -6 92 130', 'aria-hidden': 'true' },
    h(
      'g',
      { class: word === 'working' ? 'bob' : 'breathe' },
      h('g', { class: 'plant', vars: { '--plant': colour } }, ...shape.map((d) => h('path', { d }))),
      h('rect', { x: 16, y: 31, width: 88, height: 92, rx: 26, class: 'head' }),
      h('g', { class: 'look' }, ...LOOKS[word]()),
    ),
  );
}
