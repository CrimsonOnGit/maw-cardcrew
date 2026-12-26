// Ideas: written down in a second, they disturb nobody, and every plan has to answer them.
import { h } from './dom.js';
import { cross } from './later.js';

/**
 * @import { ShownIdea } from '../coordinator/picture.ts'
 * @import { Around } from './panels.js'
 */

/** @param {ShownIdea} idea */
function became({ state, reason, cards, inPlan }) {
  if (state === 'included') return `Planned${cards.length ? `: ${cards.join(', ')}` : ''}`;
  if (state === 'requested') return 'It became a request of its own.';
  if (state === 'no') return `Not planned. ${reason}`.trim();
  return inPlan ? 'You crossed it out, but the plan that waits for you still builds it. To keep it out, send the plan back.' : 'You crossed it out.';
}

/** @param {Around} around */
export function ideas({ picture, press }) {
  const open = picture.ideas.filter(({ state }) => state === 'open'),
    answered = picture.ideas.filter(({ state }) => state !== 'open').reverse();
  /** The line is empty at once, so that the next idea can follow. If it was refused, the words come back. @param {SubmitEvent} event */
  const add = async (event) => {
    event.preventDefault();
    const field = /** @type {HTMLInputElement} */ (/** @type {HTMLFormElement} */ (event.currentTarget).elements.namedItem('text')),
      text = field.value.trim();
    if (!text) return;
    field.value = '';
    if (!(await press('idea/add', { text })).ok && !field.value) field.value = text;
  };
  return h(
    'section',
    { class: 'ideas', 'aria-label': 'Ideas' },
    h('h2', null, 'Ideas'),
    h(
      'form',
      { 'data-key': 'idea', onsubmit: add },
      h('input', { name: 'text', maxlength: 500, autocomplete: 'off', 'aria-label': 'Your idea', placeholder: 'Write it down, it disturbs nobody' }),
      h('button', { class: 'btn' }, 'Add'),
    ),
    open.length > 0 &&
      h(
        'ul',
        { class: 'crossed' },
        open.map(({ id, text, answer, reason, inPlan }) =>
          h(
            'li',
            { 'data-key': `idea ${id}` },
            h(
              'span',
              null,
              text,
              inPlan
                ? h('small', null, 'The plan that waits for you builds it. To keep it out, send the plan back.')
                : answer === 'later' && h('small', null, `Later: ${reason || 'not in this plan.'}`),
              h('button', { type: 'button', class: 'link', onclick: () => press('idea/plan', { ids: [id] }) }, 'Plan it now'),
            ),
            cross(`Cross out “${text}”`, () => press('idea/drop', { id })),
          ),
        ),
      ),
    answered.length > 0 &&
      h(
        'details',
        { 'data-key': 'answered' },
        h('summary', null, `Answered (${answered.length})`),
        h(
          'ul',
          { class: 'crossed' },
          answered.map((idea) =>
            h(
              'li',
              { 'data-key': `idea ${idea.id}` },
              h(
                'span',
                null,
                idea.text,
                h('small', null, became(idea)),
                idea.state !== 'requested' && h('button', { type: 'button', class: 'link', onclick: () => press('idea/open', { id: idea.id }) }, 'Open again'),
              ),
            ),
          ),
        ),
      ),
  );
}
