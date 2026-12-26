// "Report a problem" with one feature.
import { h } from './dom.js';
import { choosing } from './pictures.js';
import { featureOf } from './words.js';

/** @import { Around, Sheet } from './sheets.js' */

/** @param {Around} around @param {Extract<Sheet, { kind: 'report' }>} what */
export function report({ picture, press, open, close, say }, what) {
  const has = what.pictures ?? [],
    // Shows the form as it is now, and leaves alone what is written in it.
    { field, pasted } = choosing({ has, say, keep: (pictures) => open({ ...what, pictures }) });
  /** @param {SubmitEvent} event */
  const send = async (event) => {
    event.preventDefault();
    const form = /** @type {HTMLFormElement} */ (event.currentTarget),
      text = new FormData(form).get('text');
    if (!(await press('report', { text, feature: what.feature, pictures: has.map(({ data }) => data) })).ok) return;
    form.reset();
    close();
  };
  return h(
    'form',
    { class: 'in', 'data-key': `report ${what.feature}`, onsubmit: send, onpaste: pasted },
    h(
      'label',
      null,
      `What is wrong with “${featureOf(picture, what.feature)?.title ?? what.feature}”?`,
      h('small', null, 'What happens, and what should happen instead?'),
      h('textarea', { name: 'text', required: true, rows: 5 }),
    ),
    field,
    h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Send')),
  );
}
