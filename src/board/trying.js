// A feature at the side: what a chat has seen, the steps, the buttons that open and run it, and the owner's answer.
import { h, sign } from './dom.js';
import { chatOf, colour, count, featureOf, featureStands, state } from './words.js';

/**
 * @import { ShownFeature } from '../coordinator/picture.ts'
 * @import { Around } from './sheets.js'
 * @typedef {NonNullable<ShownFeature['now']>} Now
 */

const GOES_ON = ['preparing', 'starting', 'silent', 'running'];
/** @param {ShownFeature} feature */
export const goesOn = ({ now }) => !!now && GOES_ON.includes(now.state);

/** @param {string} words @param {() => void} does @param {string} [look] */
const button = (words, does, look = 'btn') => h('button', { type: 'button', class: look, onclick: does }, words);
/** @param {string} title @param {(Node | string | false)[]} content */
const part = (title, ...content) => h('section', null, h('h3', null, title), ...content);
/** @param {string[]} items */
const list = (items) =>
  h(
    'ul',
    { class: 'plain' },
    items.map((item) => h('li', null, item)),
  );

/** @param {Around} around @param {ShownFeature} feature */
function seen({ picture }, { tried, said, state: at }) {
  const who = tried.text && (chatOf(picture, tried.by)?.name ?? 'A chat');
  return [
    said && at !== 'works' && part('You had reported', h('blockquote', null, said)),
    who
      ? part(`${who} has tried it`, h('blockquote', null, tried.text))
      : at === 'try' && h('p', { class: 'soft' }, 'No chat has tried this, so you are the first.'),
    at === 'test' && h('p', { class: 'soft' }, 'A chat is to try it first. You need not wait for that.'),
  ];
}

/** What a click has led to. @type {Record<Now['state'], (at: Now) => Element>} */
const STANDS = {
  preparing: () => state('checking', 'Getting it ready', 'loading'),
  starting: () => state('checking', 'Starting', 'loading'),
  silent: () => state('needs', 'No answer yet'),
  running: () => state('working', 'It is running'),
  opened: () => state('done', 'Opened on your PC'),
  ended: () => state('done', 'It has ended.'),
  failed: () => state('needs', 'That did not work'),
};
/** @param {Around} around @param {ShownFeature} feature */
function attempt({ picture, press }, feature) {
  const { now, id } = feature,
    { packages } = picture;
  if (!now) return false;
  const missing = now.packages && packages.state !== 'fine';
  return h(
    'div',
    { class: 'now', role: 'status', 'data-key': 'now' },
    h('div', { class: 'line' }, STANDS[now.state](now), goesOn(feature) && button('Stop', () => void press('try/stop', { feature: id }))),
    now.text && h('p', null, now.text),
    now.old && h('p', { class: 'strong' }, 'A newer version is there. Stop it and open it again.'),
    now.copy &&
      h(
        'p',
        { class: 'soft' },
        'Your folder is behind, so this is a copy of the newest version. A page that keeps its data in the browser may start empty there.',
      ),
    now.packages && packages.state === 'fine' && h('p', null, 'They are installed now, so you can try again.'),
    missing && packages.state === 'installing' && h('p', null, sign('loading'), ' The packages are being installed.'),
    missing && packages.state === 'failed' && h('pre', { tabindex: 0 }, packages.output),
    missing && packages.state !== 'installing' && button('Install the new packages', () => void press('folder/setup'), 'btn go'),
    now.output && h('pre', { tabindex: 0 }, now.output),
  );
}

/** @param {Around} around @param {ShownFeature} feature */
function use(around, feature) {
  const { press, copy } = around,
    { id, try: way } = feature,
    main = goesOn(feature) ? 'btn' : 'btn go';
  return h(
    'section',
    { class: 'use' },
    (way.open || way.run) &&
      h(
        'div',
        { class: 'acts' },
        way.open
          ? button('Open it', () => void press('try/open', { feature: id }), main)
          : button('Run it', () => void press('try/run', { feature: id }), main),
        !way.open && button('In a terminal window', () => void press('try/run', { feature: id, window: true }), 'link'),
      ),
    way.run && h('p', { class: 'soft' }, 'Runs on your PC: ', h('code', null, way.run)),
    way.open && h('p', { class: 'soft' }, 'Opens: ', h('code', null, way.open)),
    attempt(around, feature),
    h(
      'div',
      { class: 'acts' },
      button('Show in folder', () => void press('try/folder', { feature: id })),
    ),
    h(
      'div',
      { class: 'copied' },
      h('pre', { tabindex: 0 }, way.place),
      h('button', { type: 'button', class: 'btn', 'aria-label': 'Copy the path', onclick: () => copy(way.place) }, 'Copy'),
    ),
  );
}

/** @param {string} label @param {string} name */
const box = (label, name) => h('label', null, label, h('textarea', { name, required: true, rows: 2 }));

/** @param {Around} around @param {ShownFeature} feature */
function verdict({ press, open }, { id, round, state: at }) {
  if (at === 'broken')
    return h(
      'div',
      { class: 'verdict', 'data-key': 'broken' },
      state('working', 'Being repaired'),
      h('p', { class: 'soft' }, 'You are asked again as soon as the repair is in.'),
    );
  if (at === 'works')
    return h(
      'div',
      { class: 'verdict', 'data-key': 'works' },
      state('done', 'Works'),
      button('Report a problem', () => open({ kind: 'report', feature: id }), 'link'),
    );
  /** @param {SubmitEvent} event */
  const send = async (event) => {
    event.preventDefault();
    const form = /** @type {HTMLFormElement} */ (event.currentTarget);
    if ((await press('feature', { feature: id, round, works: false, ...Object.fromEntries(new FormData(form)) })).ok) form.reset();
  };
  return h(
    'div',
    { class: 'verdict', 'data-key': `answer ${round}` },
    h('h3', null, 'Does it work?'),
    button('Works', () => void press('feature', { feature: id, round, works: true }), 'btn yes'),
    h(
      'details',
      null,
      h('summary', { class: 'btn' }, 'Doesn’t work'),
      h(
        'form',
        { onsubmit: send },
        box('What did you do?', 'did'),
        box('What did you expect?', 'expected'),
        box('What happened?', 'happened'),
        h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Send')),
      ),
    ),
  );
}

/** @param {Around} around @param {string} id @param {Element} closer */
export function trying(around, id, closer) {
  const { picture } = around,
    feature = featureOf(picture, id);
  if (!feature) return [h('header', null, h('h2', { id: 'sheet-title' }, 'This feature is gone'), closer)];
  const { title, state: at, try: way, notYet, done, all } = feature,
    built = at !== 'building';
  return [
    h(
      'header',
      { 'data-f': colour(picture, picture.cards.find((card) => card.feature === id)?.module ?? '') },
      h('h2', { id: 'sheet-title' }, title),
      featureStands(feature),
      closer,
    ),
    h(
      'div',
      { class: 'in feature-sheet', 'data-key': `feature ${id}` },
      !built && h('p', null, `It is being built: ${done} of ${count(all, 'card')} finished. When all of them are in, you can try it here.`),
      built && seen(around, feature),
      h(
        'div',
        { class: 'both' },
        h(
          'section',
          { class: 'steps-to-try' },
          h('h3', null, 'How to try it'),
          h('p', null, way.say),
          h(
            'ol',
            { class: 'todo' },
            way.steps.map((one) => h('li', null, one)),
          ),
        ),
        built && use(around, feature),
      ),
      built && notYet.length > 0 && part('Not used yet', h('p', { class: 'soft' }, 'This is built, and waits for a later stage:'), list(notYet)),
    ),
    built && verdict(around, feature),
  ];
}
