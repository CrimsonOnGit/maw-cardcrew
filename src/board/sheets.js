// What opens at the side: one card, and the forms.
import { h, show } from './dom.js';
import { chatOf, colour, featureOf, named, stands, state } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @typedef {{ kind: 'card', id: string } | { kind: 'request' } | { kind: 'report', feature?: string }} Sheet
 * @typedef {{ picture: Shown, press: (name: string, body?: object) => Promise<{ ok: boolean, text?: string }>, close: () => void }} Around
 */

/** @param {string} label @param {string} name @param {boolean} [needed] */
const box = (label, name, needed = true) => h('label', null, label, h('textarea', { name, required: needed, rows: 3 }));

/** Sends a form and closes it. If it was refused, it stays, with the reason. @param {Around} around @param {string} name @param {(fields: FormData) => object} body */
const sends =
  ({ press, close }, name, body) =>
  /** @param {SubmitEvent} event */ async (event) => {
    event.preventDefault();
    const form = /** @type {HTMLFormElement} */ (event.currentTarget),
      done = await press(name, body(new FormData(form)));
    if (!done.ok) return;
    form.reset();
    close();
  };

/** @param {string} title @param {Element[]} content */
const sheet = (title, ...content) => [h('header', null, h('h2', { id: 'sheet-title' }, title), closer()), ...content];
const closer = () => h('form', { method: 'dialog', class: 'closer' }, h('button', { class: 'close', 'aria-label': 'Close' }, '×'));

/** @param {Around} around */
const request = (around) =>
  sheet(
    'What do you want built?',
    h(
      'form',
      {
        class: 'in',
        'data-key': 'request',
        onsubmit: sends(around, 'request', (fields) => ({ text: fields.get('text'), prototype: fields.has('prototype') })),
      },
      h('p', { class: 'soft' }, 'Write what you want to see at the end. Your planner chat turns it into cards. For something small, one chat alone is faster.'),
      box('Your request', 'text'),
      h('label', { class: 'tick' }, h('input', { type: 'checkbox', name: 'prototype', checked: true }), 'Show me a prototype first'),
      h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Make a plan')),
    ),
  );

/** @param {Around} around @param {string} chosen */
const report = (around, chosen) =>
  sheet(
    'Report a problem',
    h(
      'form',
      { class: 'in', 'data-key': 'report', onsubmit: sends(around, 'report', (fields) => Object.fromEntries(fields)) },
      box('What happens?', 'happens'),
      box('What should happen instead?', 'instead'),
      box('Where in the code, if you know', 'where', false),
      h(
        'label',
        null,
        'Which feature?',
        h(
          'select',
          { name: 'feature' },
          h('option', { value: '' }, 'I don’t know'),
          around.picture.features
            .filter(({ state: at }) => ['test', 'try', 'works'].includes(at))
            .map(({ id, title }) => h('option', { value: id, selected: id === chosen }, title)),
        ),
      ),
      h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Send')),
    ),
  );

/** @param {Around} around @param {string} id */
function card({ picture, press }, id) {
  const one = picture.cards.find((entry) => entry.id === id);
  if (!one) return sheet('This card is gone', h('div', { class: 'in' }, h('p', null, 'A newer plan has replaced it.')));
  const { sign, words } = stands(picture, one),
    feature = featureOf(picture, one.feature),
    who = chatOf(picture, one.worker)?.name,
    canDrop = one.state === 'ready' || one.state === 'stopped',
    canTake = ['working', 'review', 'merging'].includes(one.state) && !one.own;
  return [
    h(
      'header',
      { 'data-f': colour(picture, one.feature) },
      h('span', null, feature ? `${id}, part of ${feature.title}` : id),
      h('h2', { id: 'sheet-title' }, one.title),
      state(sign, words),
      closer(),
    ),
    h(
      'div',
      { class: 'in' },
      who &&
        h(
          'p',
          null,
          `${{ done: 'Made by', working: 'In work with' }[String(one.state)] ?? 'Last taken by'} `,
          h('b', null, who),
          one.try > 1 ? `, in the ${one.try}. try` : '',
        ),
      one.waits.length > 0 &&
        h(
          'section',
          null,
          h('h3', null, 'It waits for'),
          h(
            'ul',
            { class: 'plain' },
            one.waits.map((needed) => h('li', null, named(picture, needed))),
          ),
        ),
      (canTake || canDrop) &&
        h(
          'div',
          { class: 'acts' },
          canTake && h('button', { type: 'button', class: 'btn', onclick: () => void press('take-back', { card: id, try: one.try }) }, 'Take back'),
          canDrop && h('button', { type: 'button', class: 'btn', onclick: () => void press('drop', { card: id }) }, 'Drop'),
        ),
      canTake && h('p', { class: 'soft' }, '“Take back” frees the card for another chat. The work so far is kept.'),
      canDrop && h('p', { class: 'soft' }, '“Drop” takes the card out of the plan.'),
    ),
  ];
}

/** @param {HTMLDialogElement} place @param {Sheet | null} what @param {Around} around */
export function sheets(place, what, around) {
  if (!what) return place.open ? place.close() : undefined;
  show(place, ...(what.kind === 'card' ? card(around, what.id) : what.kind === 'request' ? request(around) : report(around, what.feature ?? '')));
  if (place.open) return;
  place.showModal();
  place.querySelector('textarea')?.focus();
}
