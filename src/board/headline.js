// The one sentence at the top: what is going on right now, and whether the owner has to do something.
import { marks } from './marks.js';
import { landed } from './news.js';
import { cardOf, chatOf, count, long, stands } from './words.js';

/**
 * @import { Shown } from './link.js'
 * @import { Sheet } from './sheets.js'
 * @import { ShownCard, ShownFeature } from '../coordinator/picture.ts'
 * @typedef {{ words: string, press?: [name: string, body: object], open?: Sheet }} Act
 * @typedef {{ title: string, text: string, icon: string, colour: string, chat?: string, path?: number, act?: Act }} Headline chat: whose face stands beside it. path: how far a repair is.
 */

export const PATH = ['The cause is found', 'Your yes to the plan', 'The repair is built', 'Another chat reviews it', 'It is added, and the crew goes on'];
const STEPS = { look: 0, answer: 1, owner: 0, build: 2, review: 3, join: 4, check: 4 };

/** @param {string} title @param {string} text @param {string} icon @param {Partial<Headline>} [more] @returns {Headline} */
const say = (title, text, icon, more = {}) => ({ title, text, icon, colour: icon, ...more });
/** @param {ShownCard} card */
const name = ({ id, title }) => `${id} ${title}`;

/** @param {Shown} picture @returns {Headline} */
export const headline = (picture) => standsStill(picture) ?? news(picture) ?? building(picture) ?? planning(picture) ?? finished(picture) ?? quiet(picture);

/** @param {Shown} picture @returns {Headline | null} */
function standsStill(picture) {
  const { paused, broken, needs } = picture,
    of = (/** @type {string} */ kind) => needs.find((need) => need.kind === kind);
  if (paused)
    return say('The crew is paused', 'Nobody gets a new card until you press “Go on”.', 'parked', { act: { words: 'Go on', press: ['pause', { on: false }] } });
  if (broken?.step === 'owner')
    return say('Only you can repair this', 'The project’s own check fails, and the cause lies outside the project. See “Needs you”.', 'needs');
  if (broken) {
    const what = broken.cards.map((id) => cardOf(picture, id)).find(Boolean);
    return say(
      'The crew is repairing something',
      `The project’s own check fails${what ? `, and ${name(what)} repairs it` : ''}. Nothing is lost, and the other cards go on after this.`,
      'wrench',
      { colour: 'repair', path: STEPS[broken.step] },
    );
  }
  if (of('line')) return say('Nothing can be added to your project', 'What is finished is safe and waits. See “Needs you”.', 'needs');
  const silent = of('silent');
  if (silent?.kind === 'silent') {
    const chat = chatOf(picture, silent.chat),
      card = chat && cardOf(picture, chat.job);
    return say(
      `${silent.name} has probably stopped`,
      `It has ${card ? name(card) : 'a job'} and has given no sign for ${long(chat?.silent ?? 0)}. Look at its chat.`,
      'needs',
    );
  }
  const plan = of('plan');
  if (plan?.kind !== 'plan') return null;
  return say('A plan waits for your yes', 'Nothing of it is built before. What was planned earlier goes on meanwhile.', 'planning', {
    act: { words: 'Read the plan', open: { kind: 'plan', plan: plan.plan } },
  });
}

/** A card that others were waiting for has just landed. @param {Shown} picture @returns {Headline | null} */
function news(picture) {
  const card = landed(picture),
    opens = card && marks(picture.cards).get(card.id)?.opens;
  return card ? say(`${name(card)} is in!`, `It opened ${count(opens ?? 0, 'card')} at once.`, 'opens', { colour: 'done' }) : null;
}

/** @param {Shown} picture @returns {Headline | null} */
function building(picture) {
  const going = picture.cards.filter((card) => ['build', 'check', 'review', 'join'].includes(stands(picture, card).step));
  if (!going.length) return null;
  const special = marks(picture.cards),
    /** The one that most others wait for. */
    main = going.toSorted((a, b) => (special.get(b.id)?.opens ?? 0) - (special.get(a.id)?.opens ?? 0))[0],
    opens = (main && special.get(main.id)?.opens) || picture.cards.filter(({ waits }) => main && waits.length === 1 && waits[0] === main.id).length,
    calm = picture.needs.length ? '' : ' You have nothing to do right now.';
  if (!main) return null;
  const { step } = stands(picture, main),
    who = chatOf(picture, main.worker)?.name ?? 'A chat',
    reviewer = chatOf(picture, main.reviewer)?.name,
    does = {
      build: `${who} is building ${name(main)}.`,
      check: `${name(main)} is being checked.`,
      review: reviewer ? `${reviewer} is reviewing ${name(main)}.` : `${name(main)} waits for a review.`,
      join: `${name(main)} is being added to your project.`,
      deck: '',
      done: '',
    }[step],
    then = opens ? ` As soon as it is in, ${opens === 1 ? 'the next card' : `${opens} more cards`} can start.` : '',
    builds = going.some((card) => stands(picture, card).step === 'build');
  return say(builds ? 'Your crew is building' : 'Your crew is checking what it has built', `${does}${then}${calm}`, builds ? 'working' : 'reviewing');
}

/** @param {Shown} picture @returns {Headline | null} */
function planning({ requests, chats }) {
  const planner = chats.find(({ word }) => word === 'planning'),
    first = requests[0];
  if (planner)
    return say(`${planner.name} is writing the plan`, 'That can take 5 to 30 minutes. You get it to read before anything is built.', 'planning', {
      chat: planner.id,
    });
  return first ? say('What you asked for waits for a planner', 'Your planner gets it with its next command.', 'waiting') : null;
}

/** @param {Shown} picture @returns {Headline | null} */
function finished(picture) {
  const { cards, features, chats } = picture,
    mine = cards.filter(({ now }) => now);
  if (!mine.length || cards.some(({ state, own }) => state !== 'done' && !own)) return null;
  const all = `All ${count(mine.length, 'card')} are finished`,
    of = (/** @type {ShownFeature['state']} */ state) => features.find((feature) => feature.state === state),
    /** @type {(feature: ShownFeature) => Act} */ tryIt = ({ id }) => ({ words: 'Try it now', open: { kind: 'feature', id } }),
    yours = of('try'),
    theirs = of('test');
  if (yours)
    return say(`${all}. Your turn: try it`, `“${yours.title}” is ready. Say whether it works, and the crew knows how to go on.`, 'try', {
      colour: 'needs',
      act: tryIt(yours),
    });
  if (theirs) {
    const chat = chats.find(({ word, job }) => word === 'trying' && job === theirs.id);
    return say(
      chat ? `${all}. ${chat.name} is trying it` : `${all}. A chat tries it next`,
      `${chat ? `It began ${long(chat.since)} ago. ` : ''}After that it is your turn, but you need not wait.`,
      'trying',
      { chat: chat?.id, act: tryIt(theirs) },
    );
  }
  return say('Everything is finished', 'Tell the crew what you would like next.', 'done');
}

/** @param {Shown} picture @returns {Headline} */
function quiet({ cards, chats }) {
  const open = cards.filter(({ state, own, waits }) => state === 'ready' && !own && !waits.length).length;
  if (!cards.length) return say('Nothing is planned yet', 'Tell the crew what you would like.', 'ready');
  if (chats.some(({ role, word }) => role === 'crew' && word === 'waiting'))
    return say('Your crew waits for its next cards', 'They are dealt within a minute.', 'waiting');
  return say('Nobody is at work', `${open ? `${count(open, 'card')} could start. ` : ''}Write “continue” in your chats, or add one.`, 'quiet');
}
