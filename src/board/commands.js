// The commands of the project: what was found, the owner's yes, and what the test with them has shown.
import { h, sign } from './dom.js';

/**
 * @import { Shown } from './link.js'
 * @typedef {{ picture: Shown, press: (name: string, body?: object) => Promise<{ ok: boolean, text?: string }> }} Around
 */

const FIELDS = /** @type {const} */ ([
  ['setup', 'Install packages', 'Empty if your project needs none.'],
  ['check', 'Check', 'It tests the project. Everything that is built has to pass it.'],
  ['start', 'Start', 'It runs your project. Empty if there is nothing to start.'],
]);
/** One name in each line. @param {FormDataEntryValue | null} text */
const lines = (text) =>
  String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** @param {Around} around */
export function commands({ picture: { setup }, press }) {
  const { state, commands: now, found, trouble } = setup;
  if (state === 'testing')
    return h(
      'div',
      { class: 'told', role: 'status' },
      h('p', null, sign('checking'), h('b', null, 'Your project is being tested in a new folder.')),
      h('p', { class: 'soft' }, now.setup ? 'Installing its packages can take some minutes.' : 'This takes about as long as your check, a few times over.'),
    );
  if (state === 'missing' && found) return missing(found.missing, press);
  /** @param {HTMLFormElement} form @param {boolean} [none] there is no check */
  const send = (form, none) => {
    const fields = new FormData(form);
    void press('commands', {
      ...Object.fromEntries(FIELDS.map(([name]) => [name, fields.get(name)])),
      ...(none ? { check: '' } : {}),
      protected: lines(fields.get('protected')),
      exempt: lines(fields.get('exempt')),
    });
  };
  return h(
    'form',
    {
      class: 'commands',
      'data-key': 'commands',
      onsubmit: (/** @type {SubmitEvent} */ event) => {
        event.preventDefault();
        send(/** @type {HTMLFormElement} */ (event.currentTarget));
      },
    },
    trouble && h('p', { role: 'alert' }, `The test could not be made: ${trouble}`),
    FIELDS.map(([name, label, words]) =>
      h('label', { 'data-key': name }, label, h('small', null, words), h('input', { name, value: now[name], spellcheck: 'false', autocomplete: 'off' })),
    ),
    h(
      'details',
      null,
      h('summary', null, 'Files with rules of their own'),
      h(
        'label',
        null,
        'Protected files',
        h('small', null, 'No card changes them without your yes. One name in each line.'),
        h('textarea', { name: 'protected', rows: 2 }, setup.protected.join('\n')),
      ),
      h(
        'label',
        null,
        'Files that may be long',
        h('small', null, 'Lists or data, for example. One name in each line.'),
        h('textarea', { name: 'exempt', rows: 2 }, setup.exempt.join('\n')),
      ),
    ),
    h(
      'div',
      { class: 'acts' },
      h('button', { class: 'btn go' }, 'Use these'),
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          onclick: (/** @type {Event} */ event) =>
            send(/** @type {HTMLFormElement} */ (/** @type {HTMLElement} */ (event.currentTarget).closest('form')), true),
        },
        'This project has no check yet',
      ),
    ),
  );
}

/** @param {string[]} files @param {Around['press']} press */
const missing = (files, press) =>
  h(
    'div',
    { class: 'told' },
    h('p', null, h('b', null, 'The check passes in your own folder, but not in a new one.')),
    h('p', null, 'Git ignores these files, so a new folder does not have them:'),
    h(
      'ul',
      { class: 'plain' },
      files.map((file) => h('li', null, file)),
    ),
    h('p', null, 'Every chat and its AI provider can read what you copy. Use a test file with made-up values.'),
    h(
      'div',
      { class: 'acts' },
      h('button', { type: 'button', class: 'btn go', onclick: () => void press('commands/copy', { files }) }, 'Copy them into every folder'),
      h('button', { type: 'button', class: 'btn', onclick: () => void press('commands/copy', { files: [] }) }, 'Leave them out'),
    ),
  );

/** What the last test has shown, in one line. @param {Shown['setup']} setup */
export function shown({ found, commands: { check } }) {
  if (!check) return 'This project has no check yet, so your planner starts with one.';
  if (found?.state === 'red') return 'The check fails. Your planner repairs that first.';
  if (found?.state === 'green') return `The check passes: ${check}`;
  return `Check: ${check}`;
}
