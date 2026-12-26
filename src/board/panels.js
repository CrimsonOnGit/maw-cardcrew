// "Needs you": what each point says, and its buttons.
import { h, sign } from './dom.js';
import { prototype, stage } from './later.js';
import { changed } from './plan.js';
import { goesOn } from './trying.js';
import { cardOf, chatOf, count, featureOf, long, named } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { Need } from '../coordinator/picture.ts'
 * @import { Part } from './dom.js'
 * @import { Sheet } from './sheets.js'
 * @typedef {{ picture: Shown, press: (name: string, body?: object) => Promise<{ ok: boolean, text?: string }>, copy: (text: string) => void, open: (sheet: Sheet) => void, join: (role: 'crew' | 'planner') => void }} Around
 * @typedef {{ icon: string, title: string, body: Part[], acts?: Element[] }} Panel
 */

/** @param {string} words @param {() => void} does @param {boolean} [main] */
const button = (words, does, main = false) => h('button', { type: 'button', class: main ? 'btn main-act' : 'btn', onclick: does }, words);
/** @param {Part[]} words */
const p = (...words) => h('p', null, ...words);
/** @param {string[]} items */
const list = (items) =>
  h(
    'ul',
    { class: 'plain' },
    items.map((item) => h('li', null, item)),
  );
/** The end of what a program has printed. @param {string} text */
const output = (text) => h('pre', { tabindex: 0 }, text.trim() || '(it printed nothing)');
/** @param {string} pc @param {Shown} picture */
const where = (pc, picture) => (pc ? `on ${picture.pcs.find(({ id }) => id === pc)?.name || pc}` : 'on this PC');

/** @type {{ [K in Need['kind']]: (need: Extract<Need, { kind: K }>, around: Around) => Panel }} */
const PANELS = {
  plan: ({ plan, about, changes }, { open }) => {
    const repair = about === 'repair';
    return {
      icon: repair ? 'wrench' : 'planning',
      title: repair ? 'A repair needs your yes' : 'A plan waits for your answer',
      body: [
        p(
          repair
            ? 'Your planner has found out why the project’s own check fails. The repair goes first, and the crew goes on after it.'
            : 'Your planner has written a plan.',
        ),
        changes.length > 0 && p('It changes what is finished already: ', h('b', null, changes.join(', ')), '.'),
      ],
      acts: [button('Read the plan', () => open({ kind: 'plan', plan }), true)],
    };
  },
  commands: ({ plan, wants }, { press }) => ({
    icon: 'box',
    title: 'The plan wants new commands',
    body: [p('They run on your PC, so nothing of it runs before your yes.'), changed(wants)],
    acts: [button('Allow', () => press('accept', { plan }), true), button('Send back', () => press('refuse', { plan }))],
  }),
  click: ({ card }, { picture, open }) => ({
    icon: 'box',
    title: 'A card waits for your yes',
    body: [p(named(picture, card), ' brings new packages or changes a protected file. Nothing of it runs before your yes.')],
    acts: [button('Look at it', () => open({ kind: 'card', id: card }), true)],
  }),
  broken: ({ output: text }, { press }) => ({
    icon: 'wrench',
    title: 'Only you can repair this',
    body: [
      p('The project’s own check fails, and your planner says that the cause lies outside the project. What you have to do stands under “On your list”.'),
      h('details', null, h('summary', null, 'What the check says'), output(text)),
    ],
    acts: [button('It is repaired', () => press('note-done'), true)],
  }),
  line: ({ why, text, lost, commits }, { press }) => ({
    icon: 'needs',
    title: 'Finished cards cannot be added to your project',
    body:
      why === 'git'
        ? [p('Git did not work, twice in a row:'), output(text)]
        : [
            p(
              lost
                ? 'Somebody else has moved the project’s store, and finished work is no longer part of it. Put it back.'
                : 'Somebody else has put this into the project’s store:',
            ),
            commits.length > 0 && list(commits.map(({ title, author, files }) => `${title} (${author}, ${count(files.length, 'file')})`)),
          ],
    acts:
      why === 'git'
        ? [button('Try again', () => press('line/go'), true)]
        : [...(lost ? [] : [button('Take them over', () => press('line/adopt'), true)]), button('Put main back', () => press('line/restore'), lost)],
  }),
  prototype,
  try: ({ feature: id }, around) => {
    const feature = featureOf(around.picture, id),
      who = chatOf(around.picture, feature?.tried.by ?? '')?.name;
    return {
      icon: 'try',
      title: `${feature?.title ?? id} is ready to try`,
      body: [p(feature?.try.say), p(who ? `${who} has tried it already.` : 'No chat has tried this, so you are the first.')],
      acts: [button('Try it', () => around.open({ kind: 'feature', id }), true)],
    };
  },
  again: ({ card, feature }, { picture, press, open }) => ({
    icon: 'needs',
    title: card ? 'This card fails again and again' : `${featureOf(picture, feature)?.title ?? feature} fails again and again`,
    body: [
      card ? p(named(picture, card), ' was planned anew twice and still failed.') : p('Chats found a fault three times in a row, so you decide.'),
      !card && p(featureOf(picture, feature)?.tried.text),
    ],
    acts: card
      ? [
          button('Let the planner cut it again', () => press('card/again', { card }), true),
          button('What was tried', () => open({ kind: 'card', id: card })),
          button('Drop', () => press('drop', { card })),
        ]
      : [button('Try it', () => open({ kind: 'feature', id: feature }), true)],
  }),
  review: ({ card }, { picture, open, join }) => ({
    icon: 'reviewing',
    title: 'A card needs your review',
    body: [p('No chat may review ', named(picture, card), ', because all of them have worked on it. One more chat can do it, or you.')],
    acts: [button('Look at it', () => open({ kind: 'card', id: card }), true), button('Add a chat', () => join('crew'))],
  }),
  stopped: ({ card }, { picture, open, join }) => ({
    icon: 'planning',
    title: 'A card needs a planner',
    body: [p(named(picture, card), ' has failed, and no planner is here to plan it anew.')],
    acts: [button('Your planner', () => join('planner'), true), button('What was tried', () => open({ kind: 'card', id: card }))],
  }),
  'given back': ({ about, reasons }, { picture, press, open, join }) => {
    const request = picture.requests.find(({ id }) => about === `request:${id}`);
    return {
      icon: 'planning',
      title: 'The planner could not plan this',
      body: [
        request && p(request.text || 'The next stage'),
        about.startsWith('card:') && p(named(picture, about.slice(5))),
        p(h('b', null, 'Your planner says:')),
        ...reasons.map((reason) => h('blockquote', null, reason)),
      ],
      acts: [
        ...(request
          ? [
              button('Change the request', () => open({ kind: 'change', id: request.id }), true),
              button('Drop it', () => press('request/drop', { id: request.id })),
            ]
          : []),
        button('New planner line', () => join('planner'), !request),
      ],
    };
  },
  pc: ({ pc, name }) => ({
    icon: 'quiet',
    title: `${name || pc} is away`,
    body: [p('It has not reported for more than five minutes. Is it off, or without a connection?')],
  }),
  silent: ({ chat, name, app }, { picture, press, copy }) => ({
    icon: 'quiet',
    title: `${name} has probably stopped`,
    body: [
      p(
        `It has a job and has given no sign for ${long(chatOf(picture, chat)?.silent ?? 0)}. Look at its chat in ${app}: some apps stop a chat after a while, or when its hours are used up.`,
      ),
      p('If it only waits, write: ', h('b', null, 'continue')),
    ],
    acts: [button('Copy “continue”', () => copy('continue'), true), button('Out of hours: give its job to others', () => press('chat/out', { chat }))],
  }),
  wake: ({ chats }, { picture, press, copy }) => ({
    icon: 'quiet',
    title: chats.length === 1 ? 'Wake a chat' : `Wake ${count(chats.length, 'chat')}`,
    body: [
      p('Open each one and write: ', h('b', null, 'continue')),
      h(
        'ul',
        { class: 'wake' },
        chats.map(({ id, name, app, pc }) =>
          h(
            'li',
            { 'data-key': id },
            h('span', null, h('b', null, name), ` (${app}, ${where(pc, picture)})`),
            button('It’s gone', () => press('chat/gone', { chat: id })),
          ),
        ),
      ),
    ],
    acts: [button('Copy “continue”', () => copy('continue'), true)],
  }),
  lazy: ({ chats }) => ({
    icon: 'quiet',
    title: `${chats.map(({ name }) => name).join(', ')} did nothing`,
    body: [p('It took three cards in a row and did nothing with them, so it was told to stop. Have a look at that chat. Another model may do better.')],
  }),
  planner: (_, { join }) => ({
    icon: 'planning',
    title: 'A planner is missing',
    body: [p('There is something to plan, and no planner chat is here.')],
    acts: [button('Your planner', () => join('planner'), true)],
  }),
  chat: (_, { join }) => ({
    icon: 'working',
    title: 'A chat is missing',
    body: [p('There is a card that none of your chats may take. One more chat can.')],
    acts: [button('Add a chat', () => join('crew'), true)],
  }),
  stronger: ({ cards }, { picture, join }) => ({
    icon: 'working',
    title: 'A stronger model may help',
    body: [
      p('These cards failed although they were planned anew:'),
      list(cards.map((id) => `${id} ${cardOf(picture, id)?.title ?? ''}`)),
      p('One more chat with a stronger model may manage them.'),
    ],
    acts: [button('Add a chat', () => join('crew'), true)],
  }),
  stage,
  slow: ({ card, chat }, { picture, open }) => ({
    icon: 'waiting',
    title: 'A card takes very long',
    body: [p(h('b', null, chatOf(picture, chat)?.name ?? 'A chat'), ' has had ', named(picture, card), ' for more than two hours.')],
    acts: [button('Look at it', () => open({ kind: 'card', id: card }), true)],
  }),
  edits: ({ files }) => ({ icon: 'needs', title: 'Whose edit is this?', body: [p('These files in your folder were changed:'), list(files)] }),
  folder: ({ by, files, text }, { picture, press }) => ({
    icon: 'box',
    title: `Your folder is ${count(by, 'card')} behind`,
    body: [
      p('What is finished is safe, but it could not be put into your folder.'),
      files.length > 0 && p('These files are in the way: you have changed them, or a program holds them open.'),
      files.length > 0 && list(files),
      ...picture.features
        .filter((feature) => goesOn(feature) && !feature.now?.copy)
        .map(({ id, title }) =>
          h(
            'p',
            { class: 'line' },
            h('span', null, h('b', null, title), ' still runs and may hold them.'),
            button('Stop', () => press('try/stop', { feature: id })),
          ),
        ),
      text && output(text),
    ],
    acts: [button('Try again', () => press('folder'), true)],
  }),
  packages: ({ state, output: text }, { press }) => ({
    icon: 'box',
    title: 'New packages for your folder',
    body: [
      state === 'installing'
        ? p(sign('loading'), ' They are being installed.')
        : p('A finished card has brought new packages. Until they are installed in your folder, your project may not run there.'),
      state === 'failed' && output(text),
    ],
    acts: state === 'installing' ? [] : [button('Install the new packages', () => press('folder/setup'), true)],
  }),
  list: ({ item, text }, { press }) => ({
    icon: 'needs',
    title: 'On your list',
    body: [p(text)],
    acts: [button('Done', () => press('list-done', { item }), true)],
  }),
  ideas: ({ count: n }, { picture, press }) => ({
    icon: 'ready',
    title: n === 1 ? 'You saved something for later' : `You saved ${n} things for later`,
    body: [p('Nothing else is left to plan.')],
    acts: [
      button(
        n === 1 ? 'Plan it now' : 'Plan them now',
        () =>
          press('idea/plan', {
            ids: picture.wishes.filter(({ kind, state }) => kind === 'later' && ['saved', 'later', 'answer'].includes(state)).map(({ id }) => id),
          }),
        true,
      ),
    ],
  }),
};

/** @param {Need} need @param {Around} around @returns {Panel} */
const panelOf = (need, around) => /** @type {(need: Need, around: Around) => Panel} */ (PANELS[need.kind])(need, around);

/** All of them, one unfolded. @param {Around} around @param {string} open @param {(id: string) => void} unfold */
export function needs(around, open, unfold) {
  const all = around.picture.needs;
  return h(
    'section',
    { class: 'needs-you', 'aria-label': 'Needs you' },
    h('h2', null, all.length ? `Needs you (${all.length})` : 'Needs you'),
    all.length
      ? h(
          'div',
          { class: 'calls' },
          all.map((need) => {
            const { icon, title, body, acts = [] } = panelOf(need, around),
              isOpen = need.id === open;
            return h(
              'article',
              { class: isOpen ? 'call open' : 'call', 'data-key': need.id },
              h('h3', null, h('button', { type: 'button', 'aria-expanded': String(isOpen), onclick: () => unfold(need.id) }, sign(icon), title)),
              isOpen && h('div', { class: 'more' }, ...body, acts.length > 0 && h('div', { class: 'acts' }, acts)),
            );
          }),
        )
      : h('p', { class: 'calm' }, sign('done'), 'Nothing right now.'),
  );
}
