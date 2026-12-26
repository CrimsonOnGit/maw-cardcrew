// "Add a chat" and "Your planner": what to do in the app of the chat, and the line to paste.
import { h, sign } from './dom.js';
import { count } from './words.js';

/**
 * @import { Around, Sheet } from './sheets.js'
 * @typedef {Extract<Sheet, { kind: 'chat' }>} Joining
 * @typedef {{ text: string, folder: string, setting: { do: string, text: string }, most: number }} Line
 */

const LAST = 'app',
  ACCOUNT = 'account';
/** @param {'crew' | 'planner'} role @param {Around['picture']} picture @returns {Joining} */
export const newChat = (role, picture) => ({
  kind: 'chat',
  role,
  app: lastApp(picture),
  plan: localStorage.getItem(ACCOUNT) ?? 'free',
  here: picture.chats.map(({ id }) => id),
});
/** The app of the last chat that was added, as far as this browser remembers it. @param {Around['picture']} picture */
const lastApp = (picture) => localStorage.getItem(LAST) ?? picture.chats.at(-1)?.app ?? picture.apps[0] ?? '';

/** @param {string} label @param {string} name @param {string[]} choices @param {string} chosen @param {(value: string) => void} does */
const choice = (label, name, choices, chosen, does) =>
  h(
    'label',
    null,
    label,
    h(
      'select',
      { name, onchange: (/** @type {Event} */ event) => does(/** @type {HTMLSelectElement} */ (event.currentTarget).value) },
      choices.map((one) => h('option', { value: one, selected: one === chosen }, one)),
    ),
  );

/** @param {Around} around @param {Joining} sheet */
export function joining(around, sheet) {
  const { picture, copy, open, press } = around,
    { role, app, plan, here } = sheet,
    line = /** @type {Line | undefined} */ (around.data),
    planner = role === 'planner',
    joined = picture.chats.filter((chat) => chat.role === role && !here.includes(chat.id) && chat.word !== 'left'),
    { useful, here: now } = picture.limit;
  /** @param {Partial<Joining>} change */
  const other = (change) => {
    const next = { ...sheet, fresh: false, ...change };
    localStorage.setItem(LAST, next.app);
    localStorage.setItem(ACCOUNT, next.plan);
    if (!planner) void press('chats', { app: next.app, plan: next.plan });
    open(next);
  };
  /** @param {string} text @param {string} name */
  const copied = (text, name) =>
    h(
      'div',
      { class: 'copied' },
      h('pre', { tabindex: 0 }, text),
      h('button', { type: 'button', class: 'btn', 'aria-label': `Copy ${name}`, onclick: () => copy(text) }, 'Copy'),
    );
  return h(
    'div',
    { class: 'in', 'data-key': `join ${role}` },
    h(
      'p',
      { class: 'soft' },
      planner
        ? 'Take your strongest chat for this. It turns what you want into cards.'
        : 'Take a new chat for each one. The same line works for as many as you like.',
    ),
    choice('Which app does the chat run in?', 'app', picture.apps, app, (value) => other({ app: value })),
    app === 'Freebuff' && choice('Which account?', 'plan', ['free', 'paid'], plan, (value) => other({ plan: value })),
    line &&
      h(
        'ol',
        { class: 'todo' },
        line.setting.text &&
          h(
            'li',
            null,
            h('p', null, line.setting.do),
            copied(line.setting.text, 'the setting'),
            h(
              'p',
              { class: 'soft' },
              'Without it, the app asks you before every command. This lets the chat run any code it writes, because the command runs its tests. Never allow everything.',
            ),
          ),
        h('li', null, h('p', null, 'Open the chat in this folder:'), copied(line.folder, 'the folder')),
        h('li', null, h('p', null, 'Paste this line into the chat:'), copied(line.text, 'the line')),
      ),
    joined.length > 0
      ? h(
          'p',
          { class: 'joined', role: 'status' },
          sign('done'),
          `${joined.map(({ name }) => name).join(', ')} ${joined.length === 1 ? 'has' : 'have'} joined.`,
        )
      : h('p', { class: 'soft', role: 'status' }, 'As soon as the chat has joined, it shows here.'),
    !planner && useful > 0 && h('p', null, `${count(useful, 'chat')} can build and review at the moment, and ${now === 1 ? '1 is' : `${now} are`} here.`),
    !planner && !!line?.most && h('p', null, `${app} allows ${line.most} chats at the same time on this account, your planner included.`),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => open({ ...sheet, fresh: true }) }, 'New line')),
  );
}
