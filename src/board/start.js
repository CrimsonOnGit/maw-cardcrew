// The page: it signs in, follows the crew and draws what it is told. It decides nothing itself.
import { all, live } from './board.js';
import { h, show } from './dom.js';
import { Link } from './link.js';
import { away, needs } from './panels.js';
import { sheets } from './sheets.js';
import { clock } from './words.js';

/** @import { Shown, State } from './link.js' @import { Sheet } from './sheets.js' */

const page = /** @type {HTMLElement} */ (document.getElementById('page')),
  sheet = /** @type {HTMLDialogElement} */ (document.getElementById('sheet')),
  notice = /** @type {HTMLElement} */ (document.getElementById('notice'));

/** What only this page knows. */
const at = {
  /** @type {Shown | null} */ picture: null,
  /** @type {State | null} */ state: null,
  /** Since when nobody answers. */
  since: new Date(),
  tab: 'live',
  /** The point that is unfolded. null: the first one. '': none. @type {string | null} */
  open: null,
  /** @type {Sheet | null} */ sheet: null,
};

const link = new Link(
  (picture) => {
    at.picture = picture;
    draw();
  },
  (state) => {
    if (state === at.state) return;
    if (at.state === 'live') at.since = new Date();
    at.state = state;
    draw();
  },
);

/** @type {ReturnType<typeof setTimeout> | undefined} */
let gone;
/** @param {string} words */
function say(words) {
  clearTimeout(gone);
  notice.textContent = words;
  notice.classList.toggle('there', !!words);
  if (words) gone = setTimeout(() => say(''), 7000);
}
/** @param {string} name @param {object} [body] */
async function press(name, body) {
  const done = await link.press(name, body);
  say(done.ok ? '' : (done.text ?? 'That did not work.'));
  return done;
}
/** @param {string} text */
const copy = (text) =>
  void navigator.clipboard.writeText(text).then(
    () => say('Copied.'),
    () => say(`Your browser does not allow copying. Write: ${text}`),
  );
/** @param {Sheet | null} what */
function open(what) {
  at.sheet = what;
  draw();
}
sheet.addEventListener('close', () => (at.sheet = null));
sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());

// ---- drawing ----

/** @param {Shown} picture */
function top(picture) {
  const ready = at.state === 'live';
  /** @param {string} name @param {string} words */
  const tab = (name, words) =>
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': String(at.tab === name),
        onclick: () => {
          at.tab = name;
          draw();
        },
      },
      words,
    );
  /** @param {string} words @param {() => void} does */
  const button = (words, does) => h('button', { type: 'button', class: 'btn', disabled: !ready, onclick: does }, words);
  return h(
    'header',
    { class: 'top' },
    h('div', null, h('h1', null, picture.project.name), h('p', { class: 'soft', title: picture.project.root }, `Branch ${picture.project.branch}`)),
    h('nav', { class: 'tabs', 'aria-label': 'Views' }, tab('live', 'Live'), tab('all', 'All cards')),
    h(
      'div',
      { class: 'end' },
      h(
        'span',
        { class: `live ${ready && !picture.paused ? '' : 'off'}`, role: 'status' },
        h('i', null),
        ready ? (picture.paused ? 'Paused' : 'Live') : `Offline since ${clock(at.since)}`,
      ),
      button('New request', () => open({ kind: 'request' })),
      button('Report a problem', () => open({ kind: 'report' })),
      button(picture.paused ? 'Go on' : 'Pause', () => void press('pause', { on: !picture.paused })),
    ),
  );
}

/** Instead of the page, or above it. */
const TROUBLE = {
  offline: [
    'MAW Cardcrew does not answer',
    'What you see is how it stood then. This page goes on by itself if the connection comes back. If you have stopped MAW Cardcrew, start it again: it opens a new page.',
  ],
  old: ['MAW Cardcrew was started again', 'This page belongs to an earlier start. Use the newer page, or run “maw-cardcrew up” once more: it opens one.'],
  nobody: ['This page is not signed in', 'Run “maw-cardcrew up” in your project once more. It opens the page for you.'],
};
/** @param {State | null} state */
function trouble(state) {
  if (!state || state === 'live') return false;
  const [title, words] = TROUBLE[state];
  return h('section', { class: 'trouble', role: 'alert' }, h('h2', null, title), h('p', null, words));
}

function draw() {
  const { picture, state } = at;
  if (!picture || state === 'old' || state === 'nobody') {
    document.title = 'MAW Cardcrew';
    if (sheet.open) sheet.close();
    return show(page, trouble(state) || h('p', { class: 'wait' }, 'One moment.'));
  }
  const around = { picture, press, copy },
    ids = picture.needs.map(({ id }) => id),
    unfolded = at.open === null || (at.open && !ids.includes(at.open)) ? (ids[0] ?? '') : at.open;
  document.title = `${state === 'live' ? '' : 'Offline: '}${ids.length ? `(${ids.length}) ` : ''}${picture.project.name}`;
  /** @param {string} id */
  const unfold = (id) => {
    at.open = unfolded === id ? '' : id;
    draw();
  };
  /** @param {string} id */
  const card = (id) => open({ kind: 'card', id });
  document.body.classList.toggle('offline', state !== 'live');
  show(
    page,
    top(picture),
    trouble(state),
    h(
      'div',
      { class: 'sheet' },
      h('aside', { class: 'side' }, needs(around, unfolded, unfold), away(around)),
      h('main', { class: 'main', 'data-key': at.tab }, at.tab === 'live' ? live(picture, card) : all(picture, card)),
    ),
  );
  sheets(sheet, at.sheet, { picture, press, close: () => open(null) });
}

draw();
void link.start();
