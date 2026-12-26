// The way to the first result: the first version, and then one step after the other.
import { commands, shown } from './commands.js';
import { h, sign } from './dom.js';
import { requestForm } from './sheets.js';
import { count } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { ShownFirst, ShownRequest } from '../coordinator/picture.ts'
 * @import { Part } from './dom.js'
 * @import { Sheet } from './sheets.js'
 * @typedef {{ picture: Shown, press: (name: string, body?: object) => Promise<{ ok: boolean, text?: string }>, open: (sheet: Sheet) => void, join: (role: 'crew' | 'planner') => void }} Around
 */

/** @param {number} bytes */
const size = (bytes) => (bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${Math.round(bytes / 1e6)} MB`);

/** A folder that has no saved version yet. @param {ShownFirst} first @param {{ save: () => void, look: () => void }} does */
export const firstVersion = ({ files, count: all, bytes, left }, { save, look }) =>
  h(
    'main',
    { class: 'first' },
    h('h2', null, 'Save a first version'),
    h('p', null, 'The crew starts from a saved version of your project, and this folder has none yet. Your files stay where they are.'),
    h('h3', null, all ? `It holds ${count(all, 'file')} (${size(bytes)})` : 'The folder is empty, so the first version is empty too'),
    all > 0 &&
      h(
        'ul',
        { class: 'names', tabindex: 0, 'aria-label': 'Files of the first version' },
        files.map((file) => h('li', null, file)),
        all > files.length && h('li', null, `and ${all - files.length} more`),
      ),
    left.length > 0 && h('h3', null, 'These stay out'),
    left.length > 0 &&
      h(
        'ul',
        { class: 'names', tabindex: 0, 'aria-label': 'Files that stay out' },
        left.map(({ path, why }) => h('li', null, h('b', null, path), h('small', null, why))),
      ),
    h(
      'div',
      { class: 'acts' },
      h('button', { type: 'button', class: 'btn go', onclick: save }, 'Save first version'),
      h('button', { type: 'button', class: 'btn', onclick: look }, 'Look again'),
    ),
  );

/** @param {string} words @param {() => void} does @param {boolean} [main] */
const button = (words, does, main = true) => h('button', { type: 'button', class: main ? 'btn go' : 'btn', onclick: does }, words);

/** What has to be done until the crew builds. Which of them come first does not matter, so each one looks for itself whether it is done. @param {Around} around */
function stepsOf(around) {
  const { picture, open, join } = around,
    { setup, requests, cards, chats } = picture,
    plan = picture.needs.find((need) => need.kind === 'plan'),
    writing = requests.find(({ state }) => state === 'writing');
  /** @type {{ title: string, done: boolean, note?: string, body: () => Part[] }[]} */
  const steps = [
    { title: 'Check the commands of your project', done: setup.state === 'ready', note: shown(setup), body: () => [commands(around)] },
    { title: 'Say what you want built', done: requests.length > 0 || cards.length > 0 || !!plan, body: () => [requestForm({ ...around, close: () => {} })] },
    {
      title: 'Bring in your planner',
      done: cards.length > 0 || !!plan || chats.some(({ role, word }) => role === 'planner' && word !== 'left'),
      body: () => [
        h('p', null, 'It is a chat that turns what you want into cards. You paste one line into it.'),
        h(
          'div',
          { class: 'acts' },
          button('Show me the line', () => join('planner')),
        ),
      ],
    },
    {
      title: 'Approve the plan',
      done: cards.length > 0,
      body: () =>
        plan
          ? [
              h('p', null, 'Your planner has written it.'),
              h(
                'div',
                { class: 'acts' },
                button('Read the plan', () => open({ kind: 'plan', plan: plan.plan })),
              ),
            ]
          : [
              h(
                'p',
                { role: 'status' },
                writing ? `${writing.by} is writing the plan. That can take some minutes.` : 'Your planner gets your request with its next command.',
              ),
            ],
    },
    {
      title: 'Add chats that build',
      done: chats.some(({ role }) => role === 'crew') || cards.some(({ state }) => state === 'done'),
      body: () => [
        h('p', null, 'Three or more work best, because they review each other.'),
        h(
          'div',
          { class: 'acts' },
          button('Add a chat', () => join('crew')),
        ),
      ],
    },
  ];
  return steps;
}

/** null: the crew has everything it needs. @param {Around} around */
export function steps(around) {
  const all = stepsOf(around),
    next = all.findIndex(({ done }) => !done);
  if (next < 0) return null;
  return h(
    'section',
    { class: 'steps', 'aria-label': 'To the first result' },
    h('h2', null, 'To the first result'),
    h(
      'ol',
      null,
      all.map(({ title, done, note, body }, n) =>
        h(
          'li',
          { class: done ? 'done' : n === next ? 'now' : 'then', 'data-key': `step ${n}`, 'aria-current': n === next ? 'step' : null },
          h('h3', null, h('span', { class: 'n' }, done ? sign('done') : n + 1), title),
          done && note && h('p', { class: 'soft' }, note),
          n === next && h('div', { class: 'body' }, ...body()),
        ),
      ),
    ),
  );
}

const KIND = /** @type {Record<ShownRequest['kind'], string>} */ ({
  goal: '',
  stage: 'The next stage',
  feature: 'What does not work',
  report: 'What you reported',
});

/** What the owner has asked for, until a plan for it counts. @param {Around} around */
export const requests = ({ picture: { requests: all }, press, open }) =>
  all.length > 0 &&
  h(
    'section',
    { class: 'asked', 'aria-label': 'What you asked for' },
    h('h2', null, 'What you asked for'),
    h(
      'ul',
      null,
      all.map(({ id, kind, text, state, by }) =>
        h(
          'li',
          { 'data-key': `request ${id}` },
          KIND[kind] && h('b', null, KIND[kind]),
          text && h('p', { class: 'words' }, text),
          h(
            'p',
            { class: 'state', 'data-s': state === 'waiting' ? 'waiting' : state === 'writing' ? 'planning' : 'needs' },
            sign(state === 'waiting' ? 'waiting' : 'planning'),
            state === 'waiting' ? 'waits for a planner' : state === 'writing' ? `${by} is writing the plan` : 'its plan waits for your answer',
          ),
          h(
            'div',
            { class: 'acts' },
            button('Change', () => open({ kind: 'change', id }), false),
            state === 'waiting' && button('Drop it', () => void press('request/drop', { id }), false),
          ),
        ),
      ),
    ),
  );
