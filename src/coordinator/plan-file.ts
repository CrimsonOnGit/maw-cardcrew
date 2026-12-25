// A copy of the plan and its history that a person can read without MAW Cardcrew: .cardcrew/PLAN.md.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole } from '../shared/disk.ts';
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';
import type { CardRow, FeatureRow, FeatureState } from './rows.ts';

const HISTORY = 500;

/** One line, and nothing in it changes how the rest looks. */
const plain = (text: string): string =>
  text
    .replace(/[\s\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .replace(/[\\`*<[]/g, '\\$&');
const list = (items: string[]): string => items.map((item) => `- ${item}\n`).join('');
const names = (db: Db): ((chat: string | null) => string) => {
  const known = new Map(db.all<{ id: string; name: string }>('select id, name from chats').map(({ id, name }) => [id, short(name)]));
  return (chat) => (chat === 'OWNER' ? 'you' : (known.get(chat ?? '') ?? 'a chat'));
};

export function planText(db: Db): string {
  const cards = db.all<CardRow>('select * from cards order by ord, rowid'),
    active = cards.filter(({ state }) => state !== 'replaced'),
    done = active.filter(({ state }) => state === 'done').length,
    features = db.all<FeatureRow>('select * from features order by rowid'),
    known = new Set(features.map(({ id }) => id)),
    show = cardLine(db, cards);
  const section = (title: string, text: string): string => (text ? `\n## ${title}\n\n${text}` : '');
  const of = (some: (card: CardRow) => boolean): string =>
    list([...active.filter(some), ...cards.filter((card) => card.state === 'replaced' && some(card))].map(show));
  const goals = list(db.list("select text from requests where kind = 'goal' order by id").map(plain)),
    later = list(db.list('select text from later order by goal, n').map(plain));
  return [
    '# The plan\n\nMAW Cardcrew writes this file after every change. What you write into it is lost.\n\n',
    active.length ? `${done} of ${active.length} cards ${done === 1 ? 'is' : 'are'} finished.\n` : 'There are no cards yet.\n',
    section('Goals', goals + (later && `\nLater:\n\n${later}`)),
    ...features.map((feature) =>
      section(
        `${plain(feature.title)} (${FEATURE[feature.state]})`,
        of((card) => card.feature === feature.id),
      ),
    ),
    section(
      features.length ? 'Other cards' : 'Cards',
      of((card) => !known.has(card.feature)),
    ),
    section('Ideas', list(db.list("select text from ideas where state = 'open' order by id").map(plain))),
    section('History', list(history(db))),
  ].join('');
}

const FEATURE: Record<FeatureState, string> = {
  building: 'being built',
  test: 'a chat will try it',
  try: 'ready to try',
  works: 'works',
  broken: 'does not work, a repair is planned',
};

function cardLine(db: Db, cards: CardRow[]): (card: CardRow) => string {
  const who = names(db),
    states = new Map(cards.map(({ id, state }) => [id, state])),
    heirs = new Map(cards.flatMap(({ id, replaced_by }) => (JSON.parse(replaced_by) as string[]).map((heir) => [heir, id])));
  const stands = (card: CardRow): string => {
    if (card.own && card.state === 'replaced') return 'did not land';
    if (card.state === 'replaced') return card.replaced_by !== '[]' ? `replaced by ${(JSON.parse(card.replaced_by) as string[]).join(', ')}` : 'dropped';
    if (card.state === 'done') return card.own ? 'yours' : `made by ${who(card.worker)}, reviewed by ${who(card.approver)}`;
    if (card.state === 'working') return `${who(card.worker)} is working on it`;
    if (card.state === 'review') return ['waits for its review', 'waits for your click', 'is being checked after your click'][card.click]!;
    if (card.state === 'merging') return 'approved, waits to land';
    if (card.state === 'stopped') return 'stopped, the planner looks at it';
    const waits = db.list('select needs from card_after where card = ? order by rowid', card.id).filter((id) => states.get(id) !== 'done');
    return waits.length ? `waits for ${waits.join(', ')}` : 'ready';
  };
  return (card) => {
    const from = heirs.get(card.id),
      name = `**${card.id}** ${plain(card.title)}`,
      state = `(${stands(card)}${from ? `, takes over from ${from}` : ''})`;
    return card.state === 'replaced' ? `~~${name}~~ ${state}` : `[${card.state === 'done' ? 'x' : ' '}] ${name} ${state}`;
  };
}

// ---- history ----

interface EventRow {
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
  'given back': (card) => `${card} went back to the others.`,
  'taken back': (card) => `You took ${card} back.`,
  'gave way': (card) => `${card} gave way to a repair.`,
  'the owner said no': (card) => `You sent ${card} back.`,
};
type Say = (event: EventRow, chat: string) => string;
/** Only what somebody would look for later. */
const SAY: Record<string, Say> = {
  'goal.new': ({ text }) => `You asked for: ${plain(text)}`,
  'report.new': ({ text }) => `You reported a problem: ${plain(text)}`,
  'plan.sent': (_, chat) => `${chat} sent a plan.`,
  'plan.approved': () => 'The plan was approved.',
  'plan.counted': () => 'The plan counted without you.',
  'plan.sent_back': ({ text }) => `You sent the plan back: ${plain(text)}`,
  'work.started': ({ card }, chat) => `${chat} took ${card}.`,
  'work.in': ({ card }, chat) => `${chat} handed in ${card}.`,
  'card.allowed': ({ card }) => `You allowed ${card}.`,
  'card.approved': ({ card }, chat) => `${chat} approved ${card}.`,
  'card.done': ({ card }) => `${card} has landed.`,
  'card.back': ({ card, text }) => BACK[text]?.(card) ?? `${card} went back.`,
  'card.stopped': ({ card }) => `${card} was stopped. The planner looks at it.`,
  'card.replaced': ({ card, text }) => `${card} was replaced by ${text}.`,
  'card.dropped': ({ card }) => `${card} was dropped.`,
  'feature.to_try': ({ text }) => `The feature "${plain(text)}" is ready for you to try.`,
  'feature.works': ({ text }) => `You said that the feature "${plain(text)}" works.`,
  'feature.broken': ({ text, chat: by }, chat) => `${by ? chat : 'You'} found that the feature "${plain(text)}" does not work.`,
  'check.new': ({ text }) => `The project has a new check: ${plain(text)}`,
  'main.broken': () => 'The check of the project itself fails. Only a repair may land.',
  'main.fine': () => 'The check of the project passes again.',
  'main.adopted': () => 'You took over commits that somebody else had put on main.',
  'line.stopped': ({ text }) => `The merge line stopped: ${plain(text)}`,
};

function history(db: Db): string[] {
  const who = names(db);
  return db
    .all<EventRow>(
      `select * from events where type in (${Object.keys(SAY)
        .map(() => '?')
        .join(', ')}) order by seq desc limit ${HISTORY}`,
      ...Object.keys(SAY),
    )
    .map((event) => `${new Date(event.at * 1000).toLocaleString('sv-SE').slice(0, 16)} ${SAY[event.type]!(event, who(event.chat))}`);
}

/** Never an error: the file may be open in another program, and the next change writes it again. */
export async function writePlanFile(db: Db, root: string): Promise<'written' | 'as it was' | 'not possible'> {
  const file = path.join(root, '.cardcrew', 'PLAN.md'),
    text = planText(db);
  try {
    if ((await readFile(file, 'utf8').catch(() => '')) === text) return 'as it was';
    await writeWhole(file, text);
    return 'written';
  } catch {
    return 'not possible';
  }
}
