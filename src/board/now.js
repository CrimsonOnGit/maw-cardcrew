// Draws the sentence at the top.
import { h, sign } from './dom.js';
import { face } from './faces.js';
import { headline, PATH } from './headline.js';
import { chatOf } from './words.js';

/** @import { Around } from './panels.js' */

/** @param {Around} around */
export function now({ picture, press, open }) {
  const { title, text, icon, colour, chat: who, path, act } = headline(picture),
    chat = who && chatOf(picture, who);
  return h(
    'section',
    { class: 'now-line', 'data-key': 'now-line', role: 'status' },
    chat ? h('div', { 'data-s': chat.word }, face(chat)) : h('span', { class: 'big', 'data-s': colour }, sign(icon)),
    h('div', null, h('h2', null, title), h('p', null, text)),
    act && h('button', { type: 'button', class: 'btn go', onclick: () => (act.open ? open(act.open) : act.press && void press(...act.press)) }, act.words),
    path !== undefined &&
      h(
        'ol',
        { class: 'path' },
        PATH.map((step, n) =>
          h(
            'li',
            { class: n < path ? 'past' : n === path ? 'here' : null, 'aria-current': n === path ? 'step' : null },
            sign(n < path ? 'done' : n === path ? 'needs' : 'waiting'),
            step,
          ),
        ),
      ),
    path !== undefined &&
      h(
        'details',
        { 'data-key': 'check says' },
        h('summary', null, 'Details'),
        h('pre', { tabindex: 0 }, picture.broken?.output.trim() || '(it printed nothing)'),
        h('p', null, 'Only if you have fixed something yourself: '),
        h('button', { type: 'button', class: 'btn', onclick: () => void press('test-main') }, 'Test again'),
      ),
  );
}
