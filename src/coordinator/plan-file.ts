// A copy of the plan and its history that a person can read without MAW Cardcrew: .cardcrew/PLAN.md.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole } from '../shared/disk.ts';
import type { Db } from './db.ts';
import type { CardRow, FeatureRow, FeatureState } from './rows.ts';
import { names, story } from './story.ts';

const HISTORY = 500;

/** One line, and nothing in it changes how the rest looks. */
const plain = (text: string): string =>
  text
    .replace(/[\s\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .replace(/[\\`*<[]/g, '\\$&');
const list = (items: string[]): string => items.map((item) => `- ${item}\n`).join('');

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

const history = (db: Db): string[] => story(db, HISTORY, plain).map(({ at, text }) => `${new Date(at * 1000).toLocaleString('sv-SE').slice(0, 16)} ${text}`);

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
