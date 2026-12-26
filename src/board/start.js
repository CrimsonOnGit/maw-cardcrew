// The page: it signs in, follows the crew and draws what it is told. It decides nothing itself.
import { all, live } from './board.js';
import { firstVersion, steps } from './begin.js';
import { project } from './bar.js';
import { h, show } from './dom.js';
import { newChat } from './joining.js';
import { Link } from './link.js';
import { mapping } from './mapping.js';
import { away, meanwhile } from './meanwhile.js';
import { now } from './now.js';
import { needs } from './panels.js';
import { fetched, sheets } from './sheets.js';
import { tell, told } from './tell.js';
import { clock } from './words.js';

/** @import { Shown, State } from './link.js' @import { Sheet } from './sheets.js' @import { Picture } from './pictures.js' */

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
  /** The card that the bar and the map tell about, or ''. */ chosen: '',
  /** @type {Picture[]} Those that go with the next message to the crew. */ pictures: [],
  /** The room for the map. */ wide: 0,
  /** @type {Sheet | null} */ sheet: null,
  /** How the card at the side stood when it was fetched. */
  stood: '',
  /** What was fetched for it. @type {Record<string, any> | null} */ data: null,
  /** The first version is saved, and the crew is starting. */
  saved: false,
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
  at.data = null;
  at.stood = standing();
  draw();
  fetching();
}
/** Gets what the page at the side needs. */
function fetching() {
  const what = at.sheet,
    wanted = what && fetched(what);
  if (!wanted) return;
  at.stood = standing();
  void press(...wanted).then((answer) => {
    if (at.sheet !== what) return;
    // How a card stands is known without it.
    if (!answer.ok) return what.kind === 'card' ? undefined : open(null);
    at.data = answer;
    draw();
  });
}
/** Says when the card at the side has moved on, so that its page is fetched again. */
function standing() {
  const { sheet: what, picture } = at,
    card = what?.kind === 'card' && picture?.cards.find(({ id }) => id === what.id);
  return card ? `${card.state} ${card.try} ${card.place}` : '';
}
/** @param {'crew' | 'planner'} role */
const join = (role) => at.picture && open(newChat(role, at.picture));

/** So long the crew has for its start before the page wonders. */
const START = 10_000;
async function save() {
  if (!(await press('first-version')).ok) return;
  at.saved = true;
  draw();
  setTimeout(() => {
    at.saved = false;
    draw();
  }, START);
}
sheet.addEventListener('close', () => (at.sheet = null));
sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());

// ---- drawing ----

window.addEventListener('resize', () => at.tab === 'map' && draw());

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
    h('nav', { class: 'tabs', 'aria-label': 'Views' }, tab('live', 'Live'), tab('map', 'Map'), tab('all', 'All cards')),
    h(
      'div',
      { class: 'end' },
      h(
        'span',
        { class: `live ${ready && !picture.paused ? '' : 'off'}`, role: 'status' },
        h('i', null),
        ready ? (picture.paused ? 'Paused' : 'Live') : `Offline since ${clock(at.since)}`,
      ),
      button('Add a chat', () => join('crew')),
      button('Your planner', () => join('planner')),
      button('Commands', () => open({ kind: 'commands' })),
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
  if (picture.first) {
    document.title = picture.project.name;
    const { first, project } = picture;
    return show(
      page,
      h('header', { class: 'top' }, h('div', null, h('h1', null, project.name), h('p', { class: 'soft' }, project.root))),
      !at.saved && trouble(state),
      at.saved
        ? h('p', { class: 'wait', role: 'status' }, 'Your first version is saved. The crew starts now.')
        : firstVersion(first, { save: () => void save(), look: () => void press('first-version/look') }),
    );
  }
  const around = { picture, press, copy, open, join },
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
  /** @param {string} id */
  const feature = (id) => open({ kind: 'feature', id });
  const guide = steps(around);
  /** @param {Picture[]} pictures */
  const keep = (pictures) => {
    at.pictures = pictures;
    draw();
  };
  const telling = {
    ...around,
    chosen: at.chosen,
    wide: at.wide,
    choose: (/** @type {string} */ id) => {
      at.chosen = id;
      draw();
    },
  };
  document.body.classList.toggle('offline', state !== 'live');
  show(
    page,
    top(picture),
    trouble(state),
    h(
      'div',
      { class: 'sheet' },
      h(
        'aside',
        { class: 'side' },
        needs(around, unfolded, unfold), // The first request is written in the guide. After that the box is always there, also when no chat is.
        guide && !picture.cards.length ? told(around) : tell({ ...around, say, pictures: at.pictures, keep }),
        away(around),
      ),
      h(
        'main',
        { class: 'main', 'data-key': at.tab },
        ...(at.tab === 'live'
          ? [meanwhile(around), guide ?? now(around), project(telling), live(picture, card)]
          : at.tab === 'map'
            ? [now(around), mapping(telling)]
            : [all(picture, card, feature)]),
      ),
    ),
  );
  const room = page.querySelector('.scroll')?.clientWidth;
  if (room && room !== at.wide) {
    at.wide = room;
    return draw();
  }
  sheets(sheet, at.sheet, { picture, press, copy, say, open, data: at.data, close: () => open(null) });
  if (at.stood !== standing()) fetching();
}

draw();
void link.start();
