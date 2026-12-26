// What has to be true when a card is done: the lines of the plan, and one more for the last card of a feature.
import type { Db } from '../db.ts';
import type { CardRow, FeatureRow } from '../rows.ts';
import { cardOf } from './cards.ts';

/** All cards that it waits for, directly or not. */
export function upstream(db: Db, id: string, found = new Set<string>()): Set<string> {
  for (const need of db.list('select needs from card_after where card = ? order by rowid', id)) if (!found.has(need)) upstream(db, need, found.add(need));
  return found;
}

const isTest = (file: string): boolean => /(^|\/)(tests?|spec)\/|\.(test|spec)\./.test(file);

/** The cards whose work a finish card has to connect. Another one that has landed has answered for its own already. */
function partsOf(db: Db, card: CardRow): string[] {
  if (!card.proof_cmd) return [];
  const answered = new Set<string>();
  for (const other of db.list("select id from cards where proof_cmd <> '' and state = 'done' and id <> ?", card.id))
    for (const id of upstream(db, other).add(other)) answered.add(id);
  const mine = upstream(db, card.id);
  return db
    .all<CardRow>("select * from cards where state = 'done' and own = 0 order by ord, rowid")
    .filter(({ id }) => mine.has(id) && !answered.has(id))
    .map(({ id, title }) => {
      const files = db.list("select path from card_files where card = ? and kind = 'change' order by rowid", id);
      return `${id} ${title} (${files.find((file) => !isTest(file)) ?? files[0]})`;
    });
}

/** What the owner will do to try the features that end with this card. */
export const stepsOf = (db: Db, card: string): { feature: string; steps: string[] }[] =>
  db
    .all<FeatureRow>('select * from features where finish_card = ? order by rowid', card)
    .map(({ id, try_steps }) => ({ feature: id, steps: JSON.parse(try_steps) as string[] }));

/** So both the chat that makes a finish card and the one that reviews it look for work that nothing uses. */
export function doneWhen(db: Db, id: string): string[] {
  const card = cardOf(db, id),
    lines = db.list('select text from card_lines where card = ? order by n', id),
    parts = card ? partsOf(db, card) : [],
    steps = stepsOf(db, id).flatMap((entry) => entry.steps.map((step) => `As your user does it, in the running product: ${step}`));
  if (!parts.length) return [...lines, ...steps];
  return [
    ...lines,
    `The product really uses what these cards made: ${parts.join(', ')}. Write for each where it is used. If something waits for a later stage, write in its own line: NOT YET: what, and why.`,
    ...steps, // always the last ones: see featureLanded
  ];
}
