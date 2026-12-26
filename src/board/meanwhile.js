// The switch for the time without the owner, and what happened then.
import { h, sign } from './dom.js';
import { count } from './words.js';

/** @import { Around } from './panels.js' @import { Part } from './dom.js' */

/** Why a night will not get far. @param {Around['picture']} picture */
function warning({ limit, chats }) {
  const missing = [
    limit.here < 3 &&
      (limit.here
        ? `only ${count(limit.here, 'building chat')} ${limit.here === 1 ? 'is' : 'are'} here, and three can review each other`
        : 'no building chat is here'),
    !chats.some(({ role, word }) => role === 'planner' && !['left', 'quiet', 'parked'].includes(word)) && 'no planner is here to write the next plan',
  ].filter(Boolean);
  return missing.length ? `This will not get far: ${missing.join(', and ')}.` : '';
}

/** What the crew does without the owner. @param {Around} around */
export function away({ picture, press }) {
  const { alone } = picture,
    why = alone && warning(picture);
  return h(
    'section',
    { class: 'away', 'aria-label': 'While you are away' },
    h('h2', null, 'While you are away'),
    h(
      'div',
      { class: 'switch', role: 'group', 'aria-label': 'What the crew does without you' },
      h('button', { type: 'button', 'aria-pressed': String(!alone), onclick: () => press('alone', { on: false }) }, 'Ask me each time'),
      h('button', { type: 'button', 'aria-pressed': String(alone), onclick: () => press('alone', { on: true }) }, 'Keep going without me'),
    ),
    h(
      'p',
      { class: 'soft' },
      alone
        ? 'Your crew approves its own plans and goes on until your list is finished. What you should try is collected here.'
        : 'Every new plan waits for your yes.',
    ),
    why && h('p', { class: 'warns' }, sign('needs'), ' ', why),
  );
}

/** @param {Around} around */
export function meanwhile({ picture, press, open }) {
  const { away: was, needs } = picture;
  if (!was) return null;
  const { plans, landed, faults, gone } = was;
  /** @param {string} icon @param {string} title @param {Part[]} items */
  const part = (icon, title, items) =>
    items.length > 0 &&
    h(
      'section',
      { 'data-s': icon },
      h('h3', null, sign(icon), title),
      h(
        'ul',
        { class: 'plain' },
        items.map((item) => h('li', null, item)),
      ),
    );
  return h(
    'section',
    { class: 'meanwhile', 'aria-label': 'While you were away' },
    h(
      'div',
      { class: 'line' },
      h('h2', null, 'While you were away'),
      h('button', { type: 'button', class: 'btn', onclick: () => press('away/seen') }, 'Got it'),
    ),
    h(
      'div',
      { class: 'parts' },
      part(
        'done',
        `${count(landed.length, 'card')} finished`,
        landed.map(({ id, title }) => h('button', { type: 'button', class: 'name', onclick: () => open({ kind: 'card', id }) }, `${id} ${title}`)),
      ),
      part('planning', 'Plans that counted without you', plans),
      part(
        'working',
        'What chats found wrong',
        faults.map(({ title, by, repaired }) => `${title}, found by ${by}${repaired ? ' and repaired' : '. The repair is not finished yet'}`),
      ),
      part('left', 'Dropped, or taken off the list', gone),
      needs.length > 0 && h('p', null, h('b', null, needs.length === 1 ? 'One point waits' : `${needs.length} points wait`), ' for you under “Needs you”.'),
    ),
  );
}
