// What comes after a stage: the lines that are still to be built, each with a cross, and how the next stage is asked for.
import { h } from './dom.js';
import { featureOf, featureStands, named } from './words.js';

/**
 * @import { Around, Panel } from './panels.js'
 * @import { Need } from '../coordinator/picture.ts'
 */

/** A small cross. @param {string} label @param {() => void} does */
export const cross = (label, does) => h('button', { type: 'button', class: 'cross', 'aria-label': label, title: label, onclick: does }, '×');

/** @param {Around} around @param {string[]} features */
const built = ({ picture, open }, features) =>
  h(
    'ul',
    { class: 'built' },
    features.map((id) => {
      const feature = featureOf(picture, id);
      return h(
        'li',
        { 'data-key': id },
        h('button', { type: 'button', class: 'name', onclick: () => open({ kind: 'feature', id }) }, feature?.title ?? id),
        feature && featureStands(feature),
      );
    }),
  );

/** @param {Around} around @param {number} goal @param {string[]} lines */
const later = ({ press }, goal, lines) => [
  h('h4', null, 'Still to come'),
  h(
    'ul',
    { class: 'crossed' },
    lines.map((text, line) =>
      h(
        'li',
        null,
        h('span', null, text),
        cross(`Take “${text}” off the list`, () => press('later/drop', { goal, line, text })),
      ),
    ),
  ),
];
/** @param {Around} around @param {number} goal */
const enough = ({ press }, goal) => h('button', { type: 'button', class: 'btn', onclick: () => press('later/end', { goal }) }, 'That is enough');

/** @param {Extract<Need, { kind: 'prototype' }>} need @param {Around} around @returns {Panel} */
export const prototype = ({ goal, features, later: lines }, around) => ({
  icon: 'try',
  title: 'The prototype is ready',
  body: [
    h('p', null, features.length ? 'Try it before the next stage is planned:' : 'The next stage can be planned.'),
    built(around, features),
    ...later(around, goal, lines),
  ],
  acts: [
    h(
      'button',
      { type: 'button', class: features.length ? 'btn' : 'btn main-act', onclick: () => around.press('stage', { goal, text: '' }) },
      features.length ? 'Go on without trying' : 'Plan the next stage',
    ),
    enough(around, goal),
  ],
});

/** @param {Extract<Need, { kind: 'stage' }>} need @param {Around} around @returns {Panel} */
export function stage({ goal, stage: number, features, open, later: lines }, around) {
  const saved = around.picture.wishes.filter(({ kind, state: at }) => kind === 'later' && ['saved', 'later'].includes(at));
  return {
    icon: 'planning',
    title: `Stage ${number} is ${open.length ? 'nearly ' : ''}built`,
    body: [
      features.length > 0 && built(around, features),
      open.length > 0 && h('h4', null, 'Not finished yet'),
      open.length > 0 &&
        h(
          'ul',
          { class: 'plain' },
          open.map((card) => h('li', null, named(around.picture, card))),
        ),
      ...later(around, goal, lines),
      saved.length > 0 && h('h4', null, 'What you saved for it'),
      saved.length > 0 &&
        h(
          'ul',
          { class: 'crossed' },
          saved.map(({ id, text }) =>
            h(
              'li',
              { 'data-key': `saved ${id}` },
              h('span', null, text),
              cross(`Leave “${text}” out`, () => void around.press('idea/drop', { id })),
            ),
          ),
        ),
      h(
        'form',
        {
          'data-key': `stage ${goal} ${number}`,
          onsubmit: (/** @type {SubmitEvent} */ event) => {
            event.preventDefault();
            around.press('stage', { goal, text: new FormData(/** @type {HTMLFormElement} */ (event.currentTarget)).get('text') });
          },
        },
        h('label', null, 'What should change first?', h('small', null, 'Leave it empty if you like it as it is.'), h('textarea', { name: 'text', rows: 2 })),
        h('div', { class: 'acts' }, h('button', { class: 'btn main-act' }, 'Plan the next stage'), enough(around, goal)),
      ),
    ],
  };
}
