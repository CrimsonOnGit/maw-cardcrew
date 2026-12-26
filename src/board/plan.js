// The plan, before it counts: what it is for, what it builds, what it touches, and the two answers.
import { h } from './dom.js';
import { colour, count } from './words.js';

/**
 * @import { PlanPage } from '../coordinator/plan-page.ts'
 * @import { Part } from './dom.js'
 * @import { Around } from './sheets.js'
 */

/** @param {string} title @param {unknown} there @param {Part[]} parts */
const part = (title, there, ...parts) => !!there && h('section', null, h('h3', null, title), ...parts);
/** @param {(string | Part[])[]} items */
const list = (items) =>
  h(
    'ul',
    { class: 'plain' },
    items.map((item) => h('li', null, ...[item].flat())),
  );
const NAMES = { setup: 'Install packages', check: 'Check', start: 'Start' };
/** @param {{ name: keyof typeof NAMES, old: string, new: string }[]} proposes */
export const changed = (proposes) =>
  list(
    proposes.map(({ name, old, new: now }) => [
      h('b', null, `${NAMES[name]}: `),
      h('code', null, now),
      old ? ' instead of ' : ', which is new',
      old && h('code', null, old),
    ]),
  );

const ANSWERS = /** @type {Record<string, string>} */ ({ included: 'is part of this plan', later: 'later', no: 'not planned' });

/** @param {PlanPage['cards'][number]} card */
const card = ({ id, title, feature, goal, why, replaces, change, rely, after, lines, check }) =>
  h(
    'details',
    { 'data-key': `plan ${id}` },
    h('summary', null, h('b', null, id), ` ${title}`, feature && h('small', null, feature)),
    goal && h('p', null, goal),
    why && h('p', null, h('b', null, 'Why it is this big: '), why),
    replaces && h('p', null, `It takes over from ${replaces}.`),
    lines.length > 0 && h('p', null, h('b', null, 'It is finished when:')),
    lines.length > 0 && list(lines),
    h('p', null, h('b', null, 'It changes: '), change.join(', ')),
    rely.length > 0 && h('p', null, h('b', null, 'It relies on: '), rely.join(', ')),
    after.length > 0 && h('p', null, h('b', null, 'It waits for: '), after.join(', ')),
    check && h('p', null, h('b', null, 'Its check: '), h('code', null, check)),
  );

/** @param {Around} around */
export function plan({ picture, data, press, close }) {
  if (!data) return [h('div', { class: 'in' }, h('p', { class: 'soft' }, 'One moment.'))];
  const page = /** @type {PlanPage} */ (data),
    { cards, wanted, later, gone, ideas } = page,
    modules = [...new Set(cards.map(({ module }) => module))].sort((a, b) => Number(!a) - Number(!b)),
    // The colours that they will have on the map.
    all = { modules: [...new Set([...picture.modules, ...modules])].filter(Boolean) };
  /** @param {string} name @param {object} [more] */
  const answer = async (name, more) => {
    if ((await press(name, { plan: page.plan, ...more })).ok) close();
  };
  return [
    h(
      'div',
      { class: 'in plan', 'data-key': `plan ${page.plan}` },
      page.about.by && h('p', null, `${page.about.by} has tried it and found this:`),
      page.about.text && h('blockquote', null, page.about.text),
      h(
        'p',
        { class: 'sum' },
        h('b', null, count(cards.length, 'card')),
        page.together > 1 && `, and ${page.together} of them can be worked on at the same time`,
      ),
      part(
        'What it builds',
        page.features.length,
        h(
          'ul',
          { class: 'builds' },
          page.features.map(({ title, say, steps, again }) =>
            h('li', null, h('b', null, title), again && ' (it is there already and changes)', h('p', null, say), steps.length > 0 && list(steps)),
          ),
        ),
      ),
      part('What comes later', later?.length, list(later ?? [])),
      part('What comes off your list without being built', gone.length, list(gone)),
      part('Finished features that it changes', page.changes.length, list(page.changes)),
      part(
        'New commands for the project',
        page.proposes.length,
        changed(page.proposes),
        h('p', { class: 'soft' }, 'They count only after another yes of yours.'),
      ),
      part('Good to know', page.warnings.length, list(page.warnings)),
      part('Protected files that it changes', page.approvals.length, list(page.approvals)),
      part('Only you can do this', page.owner.length, list(page.owner), h('p', { class: 'soft' }, 'After your yes it stands under “Needs you”.')),
      part(
        'What you saved for later',
        ideas.length,
        list(
          ideas.map(({ text, answer: what, cards: of, why }) => [
            h('b', null, text),
            `: ${ANSWERS[what] ?? what}`,
            of.length > 0 && ` (${of.join(', ')})`,
            why && `. ${why}`,
          ]),
        ),
      ),
      part('Cards that end with it', page.drop.length, list(page.drop.map(({ id, title }) => `${id} ${title}`))),
      part(
        'Most wanted files',
        wanted.length,
        h(
          'table',
          null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              ['File', 'Cards', 'Lines', 'What your planner says'].map((name) => h('th', { scope: 'col' }, name)),
            ),
          ),
          h(
            'tbody',
            null,
            wanted.map(({ file, cards: who, lines, answer: says }) =>
              h(
                'tr',
                null,
                h('td', null, file),
                h('td', { title: who.join(', ') }, count(who.length, 'card')),
                h('td', null, lines ?? 'new'),
                h('td', null, says || 'fine'),
              ),
            ),
          ),
        ),
      ),
      part(
        'The cards',
        cards.length,
        ...modules.map((module) =>
          h(
            'div',
            { class: 'cards', 'data-f': colour(all, module) },
            modules.length > 1 && h('h4', null, h('i', { class: 'dot' }), module || 'The rest'),
            cards.filter((one) => one.module === module).map(card),
          ),
        ),
      ),
      part('Every command that it runs', page.commands.length, h('pre', { tabindex: 0 }, page.commands.join('\n'))),
    ),
    h(
      'form',
      {
        class: 'answer',
        'data-key': `answer ${page.plan}`,
        onsubmit: (/** @type {SubmitEvent} */ event) => {
          event.preventDefault();
          void answer('plan/answer', { text: new FormData(/** @type {HTMLFormElement} */ (event.currentTarget)).get('text') });
        },
      },
      h('label', null, 'What should be different?', h('textarea', { name: 'text', required: true, rows: 2 })),
      h(
        'div',
        { class: 'acts' },
        h('button', { type: 'button', class: 'btn go', onclick: () => void answer('plan/approve') }, 'Approve'),
        h('button', { class: 'btn' }, 'Send back'),
      ),
    ),
  ];
}
