// "Tell the crew": one box for everything that the owner has noticed or would like, and what became of it.
import { h, sign } from './dom.js';
import { cross } from './later.js';
import { choosing } from './pictures.js';
import { state } from './words.js';

/**
 * @import { ShownRequest } from '../coordinator/picture.ts'
 * @import { ShownWish } from '../coordinator/wishes.ts'
 * @import { Around } from './panels.js'
 * @import { Picture } from './pictures.js'
 * @typedef {Around & { say: (words: string) => void, pictures: Picture[], keep: (pictures: Picture[]) => void }} Telling pictures: those that go with the next message.
 */

/** So many messages stand there at first sight. */
const FIRST = 5,
  LETTERS = 160;

/** A long text shows how it begins, and the rest after a click. @param {string} text @param {string} key */
function short(text, key) {
  if (text.length <= LETTERS) return text;
  const cut = text.lastIndexOf(' ', LETTERS - 20),
    end = cut > LETTERS / 2 ? cut : LETTERS - 20;
  return h('details', { class: 'long', 'data-key': key }, h('summary', null, `${text.slice(0, end)} …`), h('p', { tabindex: 0 }, text));
}

/** @param {ShownWish} wish @param {number | null} next @returns {[colour: string, icon: string, words: string]} */
function became({ kind, state: at, by, reason, cards }, next) {
  const broken = kind === 'broken',
    named = cards.length > 3 ? `${cards.slice(0, 3).join(', ')} and ${cards.length - 3} more` : cards.join(', '),
    first = broken ? 'Comes first' : 'Comes next';
  switch (at) {
    case 'waiting':
      return ['waiting', broken ? 'wrench' : 'waiting', `${first}. Waits for a planner`];
    case 'writing':
      return ['planning', 'planning', `${first}. ${by} plans ${broken ? 'the repair' : 'it'}`];
    case 'answer':
      return ['needs', 'needs', 'Is in the plan that waits for your yes'];
    case 'building':
      return ['working', broken ? 'wrench' : 'working', `${broken ? 'Is being repaired' : 'Is being built'}: ${named}`];
    case 'done':
      return ['done', 'done', `${broken ? 'Repaired' : 'Finished'} with ${named}`];
    case 'later':
      return ['waiting', 'later', `Saved for later. ${reason}`.trim()];
    case 'no':
      return ['soft', 'left', `Not planned. ${reason}`.trim()];
    case 'back':
      return ['soft', 'left', 'You crossed it out'];
    case 'gone':
      return ['soft', 'left', 'Its cards were dropped'];
    default:
      return ['waiting', 'later', next ? `Saved for stage ${next}` : 'Saved for later'];
  }
}

/** @param {string} words @param {() => void} does */
const link = (words, does) => h('button', { type: 'button', class: 'link', onclick: does }, words);

/** @param {Around} around @param {ShownWish} wish */
function message({ picture, press, open }, wish) {
  const { kind, id, text, state: at, pictures } = wish,
    [colour, icon, words] = became(wish, picture.nextStage),
    saved = kind === 'later' && ['saved', 'later', 'answer'].includes(at);
  return h(
    'li',
    { 'data-key': `${kind} ${id}` },
    h(
      'span',
      null,
      short(text, `words ${kind} ${id}`),
      pictures > 0 && h('small', null, pictures === 1 ? 'with a picture' : `with ${pictures} pictures`),
      state(colour, words, icon),
      kind !== 'later' && ['waiting', 'writing', 'answer'].includes(at) && link('Change', () => open({ kind: 'change', id })),
      kind !== 'later' && at === 'waiting' && link('Drop it', () => void press('request/drop', { id })),
      saved && at !== 'answer' && link('Plan it now', () => void press('idea/plan', { ids: [id] })),
      kind === 'later' && ['no', 'back'].includes(at) && link('Open it again', () => void press('idea/open', { id })),
    ),
    saved && at !== 'answer' && cross(`Cross out “${text.length > LETTERS ? `${text.slice(0, 60)} …` : text}”`, () => void press('idea/drop', { id })),
  );
}

/** The next stage is asked for at another place, but it can be changed here like the rest. @param {Around} around @param {ShownRequest} request */
const stage = (around, { id, text, state: at, by }) =>
  message(around, { kind: 'build', id, text: text ? `The next stage: ${text}` : 'The next stage', state: at, by, reason: '', cards: [], pictures: 0 });

/** Every message with what became of it. false: there is none. @param {Around} around */
export function told(around) {
  const { requests, wishes } = around.picture,
    all = [...requests.filter(({ kind }) => kind === 'stage').map((request) => stage(around, request)), ...wishes.map((wish) => message(around, wish))];
  return (
    all.length > 0 &&
    h(
      'div',
      { class: 'told-list' },
      h('h3', null, 'What you told the crew'),
      h('ul', { class: 'crossed' }, all.slice(0, FIRST)),
      all.length > FIRST &&
        h('details', { 'data-key': 'older' }, h('summary', null, `Older (${all.length - FIRST})`), h('ul', { class: 'crossed' }, all.slice(FIRST))),
    )
  );
}

/** @param {Telling} around */
export function tell(around) {
  const { picture, press, say, pictures, keep } = around,
    { field, pasted } = choosing({ has: pictures, keep, say });
  /** @param {SubmitEvent} event */
  const send = async (event) => {
    event.preventDefault();
    const form = /** @type {HTMLFormElement} */ (event.currentTarget),
      box = /** @type {HTMLTextAreaElement} */ (form.elements.namedItem('text')),
      kind = /** @type {HTMLButtonElement | null} */ (event.submitter)?.value,
      text = box.value.trim(),
      data = pictures.map((one) => one.data);
    if (!text) return say('Write a few words first.');
    if (kind === 'later' && data.length) return say('What you save for later keeps no pictures. Take them away, or send it now.');
    const done =
      kind === 'later'
        ? await press('idea/add', { text })
        : await press(kind === 'broken' ? 'report' : 'request', { text, pictures: data, ...(kind === 'build' ? { prototype: false } : {}) });
    if (!done.ok) return;
    // Somebody may have gone on writing meanwhile.
    if (box.value.trim() === text) box.value = '';
    keep([]);
  };
  /** @param {string} kind @param {string} icon @param {string} name @param {string} words */
  const big = (kind, icon, name, words) => h('button', { class: `btn ${kind}`, value: kind }, sign(icon), h('span', null, name), h('small', null, words));
  return h(
    'section',
    { class: 'tell', 'aria-label': 'Tell the crew' },
    h('h2', null, 'Tell the crew'),
    h(
      'form',
      { 'data-key': 'tell', onsubmit: send, onpaste: pasted },
      h('textarea', { name: 'text', required: true, rows: 3, 'aria-label': 'Your message', placeholder: 'What did you notice, or what would you like?' }),
      field,
      h(
        'div',
        { class: 'two' },
        big('broken', 'wrench', 'Something is broken', 'Repaired before any new card starts'),
        big('build', 'working', 'Build this', picture.alone ? 'Comes next' : 'Comes next, after you approve its plan'),
      ),
      picture.nextStage !== null && h('button', { class: 'link', value: 'later' }, `Save for stage ${picture.nextStage}`),
      h('p', { class: 'soft' }, 'Nobody has to stop working for it.'),
    ),
    told(around),
  );
}
