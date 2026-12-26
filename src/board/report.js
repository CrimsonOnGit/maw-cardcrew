// "Report a problem", with up to three pictures.
import { h } from './dom.js';
import { cross } from './later.js';

/**
 * @import { Around, Sheet } from './sheets.js'
 * @typedef {{ name: string, data: string }} Picture data: in base64.
 */

const MOST = 3,
  LARGEST = 5 << 20,
  KINDS = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

/** @param {File} file @returns {Promise<string>} */
const read = (file) =>
  new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(file);
  });

/** @param {Around} around @param {Extract<Sheet, { kind: 'report' }>} what */
export function report(around, what) {
  const { picture, press, open, close, say } = around,
    pictures = what.pictures ?? [];
  /** Shows the form as it is now, and leaves alone what is written in it. @param {Picture[]} now */
  const has = (now) => open({ ...what, pictures: now });
  /** @param {File[]} files */
  const add = async (files) => {
    if (!files.length) return;
    if (files.some(({ type }) => !KINDS.includes(type))) return say('That is no picture of the kind PNG, JPG, WEBP or GIF.');
    if (files.some(({ size }) => size > LARGEST)) return say('A picture may have 5 MB at most.');
    if (pictures.length + files.length > MOST) return say('Three pictures at most.');
    has([
      ...pictures,
      ...(await Promise.all(files.map(async (file, n) => ({ name: file.name || `Picture ${pictures.length + n + 1}`, data: await read(file) })))),
    ]);
  };
  /** @param {SubmitEvent} event */
  const send = async (event) => {
    event.preventDefault();
    const form = /** @type {HTMLFormElement} */ (event.currentTarget),
      { chosen: _, ...fields } = Object.fromEntries(new FormData(form));
    if (!(await press('report', { ...fields, pictures: pictures.map(({ data }) => data) })).ok) return;
    form.reset();
    close();
  };
  /** @param {string} label @param {string} name @param {boolean} [needed] */
  const box = (label, name, needed = true) => h('label', null, label, h('textarea', { name, required: needed, rows: 3 }));
  return h(
    'form',
    {
      class: 'in',
      'data-key': 'report',
      onsubmit: send,
      onpaste: (/** @type {ClipboardEvent} */ event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (!files.length) return;
        event.preventDefault();
        void add(files);
      },
    },
    box('What happens?', 'happens'),
    box('What should happen instead?', 'instead'),
    box('Where in the code, if you know', 'where', false),
    h(
      'label',
      null,
      'Which feature?',
      h(
        'select',
        { name: 'feature' },
        h('option', { value: '' }, 'I don’t know'),
        picture.features
          .filter(({ state: at }) => ['test', 'try', 'works'].includes(at))
          .map(({ id, title }) => h('option', { value: id, selected: id === (what.feature ?? '') }, title)),
      ),
    ),
    h(
      'section',
      null,
      h('h3', null, 'Pictures'),
      h('p', { class: 'soft' }, 'Choose up to three, or paste one with Ctrl+V.'),
      h(
        'label',
        { class: 'btn' },
        'Choose pictures',
        h('input', {
          type: 'file',
          name: 'chosen',
          multiple: true,
          accept: '.png,.jpg,.jpeg,.webp,.gif',
          onchange: (/** @type {Event} */ event) => {
            const field = /** @type {HTMLInputElement} */ (event.currentTarget),
              files = [...(field.files ?? [])];
            field.value = '';
            void add(files);
          },
        }),
      ),
      pictures.length > 0 &&
        h(
          'ul',
          { class: 'crossed' },
          pictures.map((one, n) =>
            h(
              'li',
              null,
              h('span', null, one.name),
              cross(`Take “${one.name}” away`, () => has(pictures.toSpliced(n, 1))),
            ),
          ),
        ),
      h('p', { class: 'soft' }, 'Every chat and its AI provider can see this picture. Not every chat can look at pictures, so say what matters in words too.'),
    ),
    h('div', { class: 'acts' }, h('button', { class: 'btn go' }, 'Send')),
  );
}
