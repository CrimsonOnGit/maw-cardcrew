// What opens at the side: a card, the plan, a chat to add, and the forms.
import { commands, shown } from './commands.js';
import { h, show } from './dom.js';
import { joining } from './joining.js';
import { plan } from './plan.js';
import { trying } from './trying.js';
import { chatOf, colour, featureOf, named, stands, state } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @typedef {{ kind: 'card', id: string } | { kind: 'feature', id: string } | { kind: 'request' } | { kind: 'change', id: number } | { kind: 'commands' } | { kind: 'plan', plan: number }
 *   | { kind: 'report', feature?: string }
 *   | { kind: 'chat', role: 'crew' | 'planner', app: string, plan: string, fresh?: boolean, here: string[] }} Sheet here: the chats that were there when it opened.
 * @typedef {{ picture: Shown, press: (name: string, body?: object) => Promise<{ ok: boolean, text?: string }>, close: () => void }} Sending
 * @typedef {Sending & { copy: (text: string) => void, open: (sheet: Sheet) => void, data: Record<string, any> | null }} Around data: what was fetched for this sheet.
 */

/** @param {string} label @param {string} name @param {boolean} [needed] */
const box = (label, name, needed = true) => h('label', null, label, h('textarea', { name, required: needed, rows: 3 }));

/** Sends a form and closes it. If it was refused, it stays, with the reason. @param {Sending} around @param {string} name @param {(fields: FormData) => object} body */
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

/** @param {string} title @param {(Element | false)[]} content */
const sheet = (title, ...content) => [h('header', null, h('h2', { id: 'sheet-title' }, title), closer()), ...content];
const closer = () => h('form', { method: 'dialog', class: 'closer' }, h('button', { class: 'close', 'aria-label': 'Close' }, '×'));

/** @param {Sending} around */
export const requestForm = (around) =>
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
  );

/** @param {Around} around @param {number} id */
function change(around, id) {
  const one = around.picture.requests.find((request) => request.id === id);
  if (!one)
    return sheet('This request is answered', h('div', { class: 'in' }, h('p', null, 'Its plan counts already, or it was dropped. Write a new request.')));
  return sheet(
    'Change your request',
    h(
      'form',
      { class: 'in', 'data-key': `change ${id}`, onsubmit: sends(around, 'request/change', (fields) => ({ id, text: fields.get('text') })) },
      one.state !== 'waiting' && h('p', { class: 'soft' }, 'Your planner has begun already. It starts again with the new words.'),
      h('label', null, 'Your request', h('textarea', { name: 'text', required: true, rows: 6 }, one.text)),
      h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Save')),
    ),
  );
}

/** @param {Around} around */
function project(around) {
  const { setup } = around.picture;
  return sheet(
    'The commands of your project',
    h(
      'div',
      { class: 'in' },
      setup.state === 'ready' && h('p', null, shown(setup)),
      setup.state === 'ready' && setup.found?.state === 'red' && h('pre', { tabindex: 0 }, setup.found.output),
      commands(around),
    ),
  );
}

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

/** @param {Sheet} what @param {Around} around */
function drawn(what, around) {
  if (what.kind === 'card') return card(around, what.id);
  if (what.kind === 'feature') return trying(around, what.id, closer());
  if (what.kind === 'request') return sheet('What do you want built?', requestForm(around));
  if (what.kind === 'change') return change(around, what.id);
  if (what.kind === 'commands') return project(around);
  if (what.kind === 'chat') return sheet(what.role === 'planner' ? 'Your planner' : 'Add a chat', joining(around, what));
  if (what.kind === 'plan') return sheet(around.data?.about.title ?? 'The plan', ...plan(around));
  return report(around, what.feature ?? '');
}

/** What has to be fetched for it: the button to press, and with what. @param {Sheet} what @returns {[string, object] | null} */
export function fetched(what) {
  if (what.kind === 'plan') return ['plan', { plan: what.plan }];
  if (what.kind === 'chat') return ['code', { role: what.role, app: what.app, plan: what.plan, fresh: !!what.fresh }];
  return null;
}

/** @param {HTMLDialogElement} place @param {Sheet | null} what @param {Around} around */
export function sheets(place, what, around) {
  if (!what) return place.open ? place.close() : undefined;
  place.classList.toggle('wide', what.kind === 'plan' || what.kind === 'feature');
  show(place, ...drawn(what, around));
  if (place.open) return;
  place.showModal();
  if (what.kind !== 'feature') place.querySelector('textarea')?.focus();
}
