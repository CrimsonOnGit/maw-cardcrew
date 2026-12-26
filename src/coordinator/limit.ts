// What the crew is waiting for, and how many chats are useful.
import type { Asks } from './engine.ts';
import type { Db } from './db.ts';
import { sideBySide } from '../shared/shape.ts';
import { isFree, locksNow, pathsOf, UNFINISHED, waitingCards } from './rules/cards.ts';
import { online } from './rules/crew.ts';
import { most } from '../shared/apps.ts';

/** In a plan of so few cards more chats cost more than they bring. */
const SMALL = { cards: 8, chats: 3 };

export interface Limit {
  /** '' if there is nothing to say. */
  text: string;
  /** So many chats that build and review. The planner is not one of them. */
  useful: number;
  here: number;
}

/** together: cards that can be open side by side. left, cards: those that are not finished, and all of them. most: so many chats the app allows, or 0. plannerToo: it is in the same app. */
export function useful({
  together,
  left,
  cards,
  most,
  plannerToo,
}: {
  together: number;
  left: number;
  cards: number;
  most: number;
  plannerToo: boolean;
}): number {
  if (!left) return 0;
  const wanted = left === 1 ? 2 : together + Math.ceil(together / 4),
    fits = cards <= SMALL.cards ? Math.min(wanted, SMALL.chats) : wanted;
  return most ? Math.min(fits, most - (plannerToo ? 1 : 0)) : fits;
}

export function limit(db: Db, asks: Asks, now: number): Limit {
  const app = db.text('chats_app');
  return {
    text: sentence(db, asks),
    useful: useful({
      together: together(db),
      left: db.count(`select count(*) from cards where own = 0 and ${UNFINISHED}`),
      cards: db.count("select count(*) from cards where own = 0 and state <> 'replaced'"),
      most: most(app, db.text('chats_plan')),
      plannerToo: db.has("select 1 from chats where role = 'planner' and removed = 0 and gone = 0 and app = ?", app),
    }),
    here: online(db, now).filter(({ role }) => role === 'crew').length,
  };
}

function together(db: Db): number {
  const files = Map.groupBy(db.all<{ card: string; kind: string; path: string }>('select card, kind, path from card_files'), ({ card }) => card),
    after = Map.groupBy(db.all<{ card: string; needs: string }>('select card, needs from card_after'), ({ card }) => card);
  const cards = db.list("select id from cards where own = 0 and state <> 'replaced' order by ord, rowid").map((id) => ({
    id,
    change: (files.get(id) ?? []).filter(({ kind }) => kind === 'change').map(({ path }) => path),
    rely_on: (files.get(id) ?? []).filter(({ kind }) => kind === 'rely').map(({ path }) => path),
    after: (after.get(id) ?? []).map(({ needs }) => needs),
  }));
  return sideBySide({ cards }, new Set(db.list("select id from cards where state = 'done'"))).length;
}

/** The first of these that is true. */
function sentence(db: Db, asks: Asks): string {
  if (db.number('paused')) return 'The crew is paused.';
  if (db.number('broken')) return "The project's own check fails. Only its repair goes on.";
  const idle = !goesOn(db);
  if (idle && asks.plan) return 'The crew waits for your answer to the plan.';
  if (idle && db.has("select 1 from jobs where kind = 'plan'")) return 'The planner is writing the plan.';
  if (asks.prototypes.length) return 'The prototype is ready. Try it, then the next stage can be planned.';
  return allDone(db) ? 'All cards are finished.' : '';
}

/** Is somebody at work on a card, or could somebody take one now? */
function goesOn(db: Db): boolean {
  if (db.has("select 1 from cards where state in ('working', 'merging') or (state = 'review' and click <> 1)")) return true;
  const waiting = waitingCards(db),
    locks = locksNow(db);
  return db.list("select id from cards where state = 'ready' and held = 0 and own = 0").some((id) => !waiting.has(id) && isFree(id, pathsOf(db, id), locks));
}

const allDone = (db: Db): boolean =>
  db.has("select 1 from cards where state = 'done'") &&
  !db.has(`select 1 from cards where ${UNFINISHED}`) &&
  !db.has("select 1 from requests where state = 'open'") &&
  !db.has("select 1 from plans where state = 'waiting'");
