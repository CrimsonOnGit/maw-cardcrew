// Choosing up to three pictures, or pasting one.
import { h, sign } from './dom.js';
import { cross } from './later.js';

/** @typedef {{ name: string, data: string }} Picture data: in base64. */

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

/** field: goes into the form. pasted: what the form does when somebody pastes. @param {{ has: Picture[], keep: (now: Picture[]) => void, say: (words: string) => void }} around */
export function choosing({ has, keep, say }) {
  /** @param {File[]} files */
  const add = async (files) => {
    if (!files.length) return;
    if (files.some(({ type }) => !KINDS.includes(type))) return say('That is no picture of the kind PNG, JPG, WEBP or GIF.');
    if (files.some(({ size }) => size > LARGEST)) return say('A picture may have 5 MB at most.');
    if (has.length + files.length > MOST) return say('Three pictures at most.');
    keep([...has, ...(await Promise.all(files.map(async (file, n) => ({ name: file.name || `Picture ${has.length + n + 1}`, data: await read(file) }))))]);
  };
  return {
    /** @param {ClipboardEvent} event */
    pasted: (event) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (!files.length) return;
      event.preventDefault();
      void add(files);
    },
    field: h(
      'div',
      { class: 'pictures' },
      h(
        'label',
        { class: 'link pic' },
        sign('picture'),
        'Add a picture',
        h('input', {
          type: 'file',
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
      has.length > 0 &&
        h(
          'ul',
          { class: 'crossed' },
          has.map((one, n) =>
            h(
              'li',
              null,
              h('span', null, one.name),
              cross(`Take “${one.name}” away`, () => keep(has.toSpliced(n, 1))),
            ),
          ),
        ),
      has.length > 0 &&
        h('p', { class: 'soft' }, 'Every chat and its AI provider can see it. Not every chat can look at pictures, so say what matters in words too.'),
    ),
  };
}
