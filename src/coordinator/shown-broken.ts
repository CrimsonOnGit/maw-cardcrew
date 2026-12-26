// How the repair of a project whose own check fails is getting on.
import type { Db } from './db.ts';
import { UNFINISHED } from './rules/cards.ts';
import { waitingPlan } from './rules/plans.ts';

export interface ShownBroken {
  output: string;
  /** look: a planner has to find the cause. answer: its plan waits for the owner. owner: only the owner can do something about it. check: the repair is in, and the check runs again. */
  step: 'look' | 'answer' | 'owner' | 'build' | 'review' | 'join' | 'check';
  /** The repairs that are not in yet. */
  cards: string[];
}

export function shownBroken(db: Db): ShownBroken | null {
  if (!db.number('broken')) return null;
  const open = db.all<{ id: string; state: string }>(`select id, state from cards where repair = 1 and own = 0 and ${UNFINISHED} order by ord, rowid`),
    all = (...states: string[]): boolean => open.every(({ state }) => states.includes(state));
  const step = (): ShownBroken['step'] => {
    if (waitingPlan(db)?.about === 'repair') return 'answer';
    if (open.length) return all('merging') ? 'join' : all('merging', 'review') ? 'review' : 'build';
    if (db.number('note')) return 'owner';
    const since = db.count("select max(seq) from events where type = 'main.broken'");
    return db.has("select 1 from events e join cards c on c.id = e.card where e.type = 'card.done' and c.repair = 1 and e.seq > ?", since) ? 'check' : 'look';
  };
  return { output: db.text('broken_output'), step: step(), cards: open.map(({ id }) => id) };
}
