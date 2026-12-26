// How far the version is: a piece for each card, by the parts of the project, and what a chosen card needs and opens.
import { h, sign } from './dom.js';
import { straight } from './layout.js';
import { marks } from './marks.js';
import { lit } from './news.js';
import { badge, late } from './tile.js';
import { cardOf, chatOf, colour, count, featureStands, long, stands } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { ShownCard } from '../coordinator/picture.ts'
 * @typedef {{ picture: Shown, chosen: string, choose: (id: string) => void, open: (sheet: import('./sheets.js').Sheet) => void }} Around chosen: the card that is told about, or ''.
 */

/** Those of the version that is being built. @param {Shown} picture */
export const current = (picture) => picture.cards.filter(({ now, own }) => now && !own);

/** @param {ShownCard[]} cards @param {string} id */
export function relatives(cards, id) {
  const needs = straight(cards);
  return { first: needs.get(id) ?? [], then: cards.filter((card) => needs.get(card.id)?.includes(id)).map((card) => card.id) };
}

/** @param {Shown} picture @param {string} hint */
export function counted({ cards, version, ...rest }, hint) {
  const mine = current({ cards, version, ...rest }),
    done = mine.filter(({ state: at }) => at === 'done').length;
  return h(
    'p',
    { class: 'count' },
    h('b', null, mine.length ? `${version ? `${version}: ` : ''}${done} of ${count(mine.length, 'card')} finished` : 'No cards yet'),
    mine.length > 0 && hint && h('span', null, hint),
  );
}

/** How a card looks on the bar and on the map. @param {Shown} picture @param {ShownCard} card */
export function look(picture, card) {
  const { step } = stands(picture, card);
  return [
    marks(picture.cards).get(card.id)?.kind,
    card.place === 'needs' && 'asks',
    step === 'done' ? 'done' : step !== 'deck' && 'going',
    lit(picture).includes(card.id) && 'lit',
  ];
}
/** @param {Shown} picture @param {ShownCard} card */
export function spoken(picture, card) {
  return [`${card.id} ${card.title}`, stands(picture, card).words, marks(picture.cards).get(card.id)?.words].filter(Boolean).join(', ');
}

/** @param {Around} around @param {ShownCard} card */
function piece({ picture, chosen, choose }, card) {
  const { first, then } = relatives(current(picture), chosen),
    before = first.includes(card.id),
    after = then.includes(card.id),
    far = cardOf(picture, chosen) && !before && !after && card.id !== chosen;
  return h(
    'button',
    {
      type: 'button',
      class: ['piece', ...look(picture, card), before && 'before', after && 'after', far && 'far'].filter(Boolean).join(' '),
      'data-key': `piece ${card.id}`,
      'data-piece': card.id,
      'data-f': colour(picture, card.module),
      vars: late(lit(picture).indexOf(card.id)),
      'aria-expanded': String(card.id === chosen),
      'aria-label': spoken(picture, card),
      title: spoken(picture, card),
      onclick: () => choose(card.id === chosen ? '' : card.id),
    },
    card.id,
    sign(stands(picture, card).sign),
    before && h('small', { class: 'rel' }, 'needed'),
    after && h('small', { class: 'rel' }, 'opens'),
  );
}

const LEGEND = [
  ['done', 'finished'],
  ['ready', 'can start'],
  ['working', 'being built'],
  ['checking', 'being checked'],
  ['reviewing', 'in review'],
  ['waiting', 'waits'],
  ['opens', 'pile: opens many cards'],
  ['flag', 'flag: finishes the version'],
];

/** The parts of the project, with their cards. @param {Shown} picture @returns {[name: string, cards: ShownCard[]][]} */
export function parts(picture) {
  const cards = current(picture),
    known = picture.modules.map((name) => /** @type {[string, ShownCard[]]} */ ([name, cards.filter(({ module }) => module === name)]));
  return [...known, /** @type {[string, ShownCard[]]} */ (['Other cards', cards.filter(({ module }) => !picture.modules.includes(module))])].filter(
    ([, mine]) => mine.length,
  );
}

/** @param {Around} around */
export function project(around) {
  const { picture, chosen } = around,
    told = details(around);
  return h(
    'section',
    { 'aria-label': 'Your project', class: 'project' },
    counted(picture, chosen ? '' : 'Click a card to see what it needs and what it opens'),
    h(
      'div',
      { class: 'modules' },
      parts(picture).map(([name, cards]) =>
        h(
          'div',
          { class: 'module', 'data-key': `module ${name}`, 'data-f': colour(picture, name), vars: { '--n': cards.length } },
          h('h3', null, name, h('small', null, `${cards.filter((card) => card.state === 'done').length} of ${cards.length}`)),
          h(
            'div',
            { class: 'bar' },
            cards.map((card) => piece(around, card)),
          ),
        ),
      ),
    ),
    told ||
      (current(picture).length > 0 &&
        h(
          'p',
          { class: 'legend' },
          LEGEND.map(([icon, words]) => h('span', null, sign(icon ?? ''), words)),
        )),
    toTry(around),
  );
}

/** @param {Around} around */
export function details({ picture, chosen, choose, open }) {
  const card = cardOf(picture, chosen);
  if (!card) return false;
  const { step, sign: icon, words } = stands(picture, card),
    { first, then } = relatives(current(picture), chosen),
    maker = step !== 'build' && step !== 'deck' && chatOf(picture, card.worker)?.name;
  /** @param {string} name @param {Node | string | (Node | string)[]} value */
  const fact = (name, value) => h('div', null, h('dt', null, name), h('dd', null, ...[value].flat()));
  /** @param {string} title @param {string[]} ids */
  const way = (title, ids) =>
    h(
      'div',
      { class: 'ways' },
      h('p', null, title),
      ids.length > 0 &&
        h(
          'span',
          { class: 'chips' },
          ids.map((id) => {
            const other = cardOf(picture, id);
            return (
              other &&
              h(
                'button',
                { type: 'button', class: 'chip', 'data-key': `chip ${id}`, 'data-f': colour(picture, other.module), onclick: () => choose(id) },
                sign(other.state === 'done' ? 'done' : 'waiting'),
                `${id} ${other.title}`,
              )
            );
          }),
        ),
    );
  return h(
    'div',
    { class: 'tellme', 'data-key': 'tellme', 'data-f': colour(picture, card.module), role: 'status' },
    h('div', null, badge(marks(picture.cards).get(card.id)), h('h3', null, `${card.id} ${card.title}`)),
    h('button', { type: 'button', class: 'cross', 'aria-label': 'Close', onclick: () => choose('') }, '×'),
    card.says && h('p', null, card.says),
    h(
      'dl',
      null,
      card.module && fact('Part', card.module),
      fact('Now', [sign(icon), ` ${words}`]),
      card.since > 0 && fact('For', long(card.since)),
      maker && fact('Made by', maker),
    ),
    way(first.length ? 'Needs first' : 'Needs nothing first', first),
    then.length > 0 && way('Opens', then),
    h('button', { type: 'button', class: 'link', onclick: () => open({ kind: 'card', id: card.id }) }, 'Show the whole card'),
  );
}

/** What somebody can try, is trying or has tried. @param {Around} around */
function toTry({ picture, open }) {
  const ready = picture.features.filter(({ state: at }) => ['test', 'try', 'broken', 'works'].includes(at));
  return (
    ready.length > 0 &&
    h(
      'p',
      { class: 'to-try', 'data-key': 'to-try' },
      h('b', null, 'To try'),
      ready.map((feature) =>
        h(
          'span',
          { 'data-key': feature.id },
          h('button', { type: 'button', class: 'name', onclick: () => open({ kind: 'feature', id: feature.id }) }, feature.title),
          ' ',
          featureStands(feature),
        ),
      ),
    )
  );
}
