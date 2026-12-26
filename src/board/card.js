// One card at the side: what it is for, how it stands, what it has changed, and what the owner can say to it.
import { h } from './dom.js';
import { chatOf, colour, featureOf, named, stands, state } from './words.js';

/**
 * @import { Part } from './dom.js'
 * @import { CardPage } from '../coordinator/card-page.ts'
 * @import { ShownCard } from '../coordinator/picture.ts'
 * @import { Around } from './sheets.js'
 */

/** @param {string} title @param {unknown} there @param {(Part | Part[])[]} parts */
const part = (title, there, ...parts) => !!there && h('section', null, h('h3', null, title), ...parts);
/** @param {Part[]} items */
const list = (items) =>
  h(
    'ul',
    { class: 'plain' },
    items.map((item) => h('li', null, item)),
  );
/** @param {{ who: string, text: string }[]} said */
const quotes = (said) => said.flatMap(({ who, text }) => [h('p', { class: 'soft' }, who), h('blockquote', null, text)]);

const LINES = /** @type {Record<string, string>} */ ({ '+': 'more', '-': 'less', '@': 'at' });
/** @param {string} diff */
const change = (diff) =>
  h(
    'pre',
    { class: 'diff', tabindex: 0 },
    diff.split('\n').map((line) => h('span', { class: /^(\+\+\+|---) /.test(line) ? 'file' : (LINES[line[0] ?? ''] ?? null) }, `${line}\n`)),
  );

/** @param {CardPage} page */
const about = ({
  goal,
  context,
  lines,
  bug,
  packages,
  locked,
  protected: safe,
  tries,
  note,
  by,
  reviews,
  files,
  diff,
  cut,
  saved,
  check,
  change: may,
  rely,
}) => [
  goal && h('p', { class: 'goal' }, goal),
  part('What it is good for', context, h('p', null, context)),
  part('The fault that it repairs', bug, bug && list(Object.values(bug).filter((value) => typeof value === 'string' && value))),
  part('New packages', packages.length, list(packages)),
  part(
    'What those packages need themselves',
    locked.length,
    h('details', null, h('summary', null, `${locked.length} entries of the lock file`), h('pre', { tabindex: 0 }, locked.join('\n'))),
  ),
  part('Protected files that it changes', safe.length, list(safe)),
  part('It is finished when', lines.length, list(lines)),
  part('What was tried', tries.length, ...quotes(tries)),
  part(`What ${by} says about it`, note, h('blockquote', null, note)),
  part('What the review says', reviews.length, ...quotes(reviews)),
  part(
    saved ? 'The work so far. It is kept for the next chat' : 'What it changes',
    diff,
    h('p', { class: 'soft' }, files.join(', ')),
    change(diff),
    cut && h('p', { class: 'soft' }, 'The rest is too long for this page.'),
  ),
  part(
    'Files',
    true,
    h('p', null, h('b', null, 'It may change: '), may.join(', ')),
    rely.length > 0 && h('p', null, h('b', null, 'It relies on: '), rely.join(', ')),
  ),
  part('Its check', check, h('p', null, h('code', null, check))),
];

/** What the owner is asked about it. It belongs to the hand-in that is on the page. @param {Around} around @param {ShownCard} one @param {CardPage} page @returns {Element | false} */
function answer({ picture, press, close }, { id, try: round }, page) {
  const click = picture.needs.some((need) => need.kind === 'click' && need.card === id),
    review = picture.needs.some((need) => need.kind === 'review' && need.card === id);
  if ((!click && !review) || page.try !== round) return false;
  /** @param {string} name @param {object} body */
  const send = async (name, body) => {
    if ((await press(name, { card: id, try: page.try, ...body })).ok) close();
  };
  return h(
    'form',
    {
      class: 'answer',
      'data-key': `answer ${id} ${round}`,
      onsubmit: (/** @type {SubmitEvent} */ event) => {
        event.preventDefault();
        const text = new FormData(/** @type {HTMLFormElement} */ (event.currentTarget)).get('text');
        void (click ? send('refuse', { text }) : send('judge', { works: false, text }));
      },
    },
    h(
      'p',
      null,
      click ? 'Nothing of it has run yet. After your yes the packages are installed and its check runs.' : 'Its check has passed. Does it do what it should?',
    ),
    h('label', null, 'What should be different?', h('textarea', { name: 'text', required: true, rows: 2 })),
    h(
      'div',
      { class: 'acts' },
      h(
        'button',
        { type: 'button', class: 'btn go', onclick: () => void (click ? send('accept', {}) : send('judge', { works: true })) },
        click ? 'Allow' : 'Approve',
      ),
      h('button', { class: 'btn' }, 'Send back'),
    ),
  );
}

/** @param {Around} around @param {string} id @param {Element} closer */
export function card(around, id, closer) {
  const { picture, press } = around,
    one = picture.cards.find((entry) => entry.id === id);
  if (!one)
    return [
      h('header', null, h('h2', { id: 'sheet-title' }, 'This card is gone'), closer),
      h('div', { class: 'in' }, h('p', null, 'A newer plan has replaced it.')),
    ];
  const { sign, words } = stands(picture, one),
    feature = featureOf(picture, one.feature),
    who = chatOf(picture, one.worker)?.name,
    canDrop = one.state === 'ready' || one.state === 'stopped',
    canTake = ['working', 'review', 'merging'].includes(one.state) && !one.own,
    again = picture.needs.some((need) => need.kind === 'again' && need.card === id),
    page = /** @type {CardPage | null} */ (around.data?.card === id ? around.data : null);
  return [
    h(
      'header',
      { 'data-f': colour(picture, one.feature) },
      h('span', null, feature ? `${id}, part of ${feature.title}` : id),
      h('h2', { id: 'sheet-title' }, one.title),
      state(sign, words),
      closer,
    ),
    h(
      'div',
      { class: 'in', 'data-key': `card ${id}` },
      who &&
        h(
          'p',
          null,
          `${one.state === 'working' ? 'In work with' : ['review', 'merging', 'done'].includes(one.state) ? 'Made by' : 'Last taken by'} `,
          h('b', null, who),
          one.try > 1 ? `, in the ${one.try}. try` : '',
        ),
      ...(page ? about(page) : []),
      part('It waits for', one.waits.length, list(one.waits.map((needed) => named(picture, needed)))),
      (canTake || canDrop) &&
        h(
          'div',
          { class: 'acts' },
          again && h('button', { type: 'button', class: 'btn go', onclick: () => void press('card/again', { card: id }) }, 'Let the planner cut it again'),
          canTake && h('button', { type: 'button', class: 'btn', onclick: () => void press('take-back', { card: id, try: one.try }) }, 'Take back'),
          canDrop && h('button', { type: 'button', class: 'btn', onclick: () => void press('drop', { card: id }) }, 'Drop'),
        ),
      canTake && h('p', { class: 'soft' }, '“Take back” frees the card for another chat. The work so far is kept.'),
      canDrop && h('p', { class: 'soft' }, '“Drop” takes the card out of the plan.'),
    ),
    page && answer(around, one, page),
  ];
}
