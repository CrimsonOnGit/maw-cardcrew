// What happens by itself, without a command of a chat or a click of the owner.
import type { Db } from '../db.ts';
import type { PlanRow, Result } from '../rows.ts';
import { hasDeclined, stopCard } from './cards.ts';
import { here } from './crew.ts';
import { handOver } from './features.ts';
import { laterOf, nextStage, offers, requestOf } from './goals.ts';
import { approvePlan, bodyOf, waitingPlan } from './plans.ts';

/** "Keep going without me", or "Ask me each time". It can be changed at any time; work that is under way goes on. */
export function keepGoing(db: Db, on: boolean, now: number): Result {
  if (!!db.number('alone') === on) return { ok: true, note: 'repeat' };
  db.set('alone', on ? 1 : 0);
  db.event(now, on ? 'owner.away' : 'owner.back');
  // A list that nobody has closed yet goes on.
  if (on && !db.number('away_from')) db.set('away_from', lastEvent(db));
  db.set('away_to', on ? 0 : lastEvent(db));
  settle(db, now);
  return { ok: true };
}

const lastEvent = (db: Db): number => db.count('select coalesce(max(seq), 0) from events');
/** The owner has read what happened without them. */
export const haveSeen = (db: Db): void => db.set('away_from', db.number('alone') ? lastEvent(db) : 0);

/** Why a plan has to wait for the owner, even if the owner lets plans count by themselves. */
export function whyItWaits(db: Db, plan: PlanRow): 'commands' | 'later' | null {
  const { proposes, later } = bodyOf(plan),
    request = requestOf(db, plan.about);
  if (Object.values(proposes).some(Boolean)) return 'commands';
  // Every stage has to make the list shorter, so that the work has an end.
  if (request?.kind === 'stage' && later && later.length >= laterOf(db, request.goal!).length) return 'later';
  return null;
}

/** Runs once a minute and whenever something may follow from what has just happened. */
export function settle(db: Db, now: number): void {
  stopRefused(db, now);
  handOver(db, now);
  if (!db.number('alone') || db.number('paused')) return;
  const plan = waitingPlan(db);
  if (plan && !whyItWaits(db, plan)) approvePlan(db, now, true);
  for (const goal of offers(db, now).stages) nextStage(db, goal, '', now);
}

/** A card that everybody here has given back goes to the planner. */
function stopRefused(db: Db, now: number): void {
  const refused = db.list("select id from cards where state = 'ready' and held = 0 and own = 0 and id in (select card from declined where kind = 'work')");
  if (!refused.length) return;
  const crew = here(db, now).filter((chat) => chat.role === 'crew');
  for (const id of refused) if (crew.length && crew.every((chat) => hasDeclined(db, id, chat.id, 'work'))) stopCard(db, id, 'given back', now);
}
