// What has happened, in words that the owner understands.
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';

/** The name of a chat as people say it. */
export const names = (db: Db): ((chat: string | null) => string) => {
  const known = new Map(db.all<{ id: string; name: string }>('select id, name from chats').map(({ id, name }) => [id, short(name)]));
  return (chat) => (chat === 'OWNER' ? 'you' : (known.get(chat ?? '') ?? 'a chat'));
};

export interface Happened {
  seq: number;
  at: number;
  type: string;
  card: string;
  chat: string;
  text: string;
}
const BACK: Record<string, (card: string) => string> = {
  'merge failed': (card) => `The merge line sent ${card} back: it did not pass together with the newest version.`,
  'text conflict': (card) => `The merge line sent ${card} back: it changes the same lines as a card that landed before it.`,
  changes: (card) => `The review sent ${card} back.`,
  'checks failed': (card) => `${card} went back because its check failed.`,
  silent: (card) => `${card} went back because its chat fell silent.`,
  'out of hours': (card) => `${card} went back to the others, because its chat has no hours left.`,
  'given back': (card) => `${card} went back to the others.`,
  'taken back': (card) => `You took ${card} back.`,
  'gave way': (card) => `${card} gave way to a repair.`,
  'the owner said no': (card) => `You sent ${card} back.`,
};
type Say = (event: Happened, chat: string) => string;
/** Only what somebody would look for later. */
const SAY: Record<string, Say> = {
  'goal.new': ({ text }) => `You asked for: ${text}`,
  'report.new': ({ text }) => `You reported a problem: ${text}`,
  'plan.sent': (_, chat) => `${chat} sent a plan.`,
  'plan.approved': () => 'The plan was approved.',
  'plan.counted': () => 'The plan counted without you.',
  'plan.sent_back': ({ text }) => `You sent the plan back: ${text}`,
  'work.started': ({ card }, chat) => `${chat} took ${card}.`,
  'work.in': ({ card }, chat) => `${chat} handed in ${card}.`,
  'card.allowed': ({ card }) => `You allowed ${card}.`,
  'card.approved': ({ card }, chat) => `${chat} approved ${card}.`,
  'card.done': ({ card }) => `${card} has landed.`,
  'card.back': ({ card, text }) => BACK[text]?.(card) ?? `${card} went back.`,
  'card.stopped': ({ card }) => `${card} was stopped. The planner looks at it.`,
  'card.replaced': ({ card, text }) => `${card} was replaced by ${text}.`,
  'card.dropped': ({ card }) => `${card} was dropped.`,
  'later.gone': ({ text }) => `The planner took "${text}" off the list of what comes later.`,
  'feature.to_try': ({ text }) => `The feature "${text}" is ready for you to try.`,
  'feature.works': ({ text }) => `You said that the feature "${text}" works.`,
  'feature.broken': ({ text, chat: by }, chat) => `${by ? chat : 'You'} found that the feature "${text}" does not work.`,
  'check.new': ({ text }) => `The project has a new check: ${text}`,
  'main.broken': () => 'The check of the project itself fails. Only a repair may land.',
  'main.fine': () => 'The check of the project passes again.',
  'main.adopted': () => 'You took over commits that somebody else had put on main.',
  'line.stopped': ({ text }) => `The merge line stopped: ${text}`,
};

/** The newest first. as: how words of a person or a chat are written there. */
export function story(db: Db, most: number, as: (text: string) => string = (text) => text): Happened[] {
  const who = names(db),
    kinds = Object.keys(SAY),
    titles = new Map(db.all<{ id: string; title: string }>('select id, title from features').map(({ id, title }) => [id, title]));
  return db.all<Happened>(`select * from events where type in (${kinds.map(() => '?').join(', ')}) order by seq desc limit ?`, ...kinds, most).map((event) => {
    const text = event.type.startsWith('feature.') ? (titles.get(event.text) ?? event.text) : event.text;
    return { ...event, text: SAY[event.type]!({ ...event, text: as(text) }, who(event.chat)) };
  });
}
