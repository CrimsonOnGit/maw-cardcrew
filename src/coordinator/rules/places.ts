// Where new cards stand: which request brought them, which version they belong to, and before which cards they come.
import type { Db } from '../db.ts';
import type { CardRow } from '../rows.ts';
import { cardOf, UNFINISHED } from './cards.ts';
import { requestOf } from './goals.ts';

export type From = Pick<CardRow, 'request' | 'version'>;

/** A version is the first goal, a stage, or a later request when nothing else was open. What is wanted or broken meanwhile belongs to it too. */
export function comesFrom(db: Db, about: string): From {
  if (about.startsWith('card:')) {
    const { request = null, version = null } = cardOf(db, about.slice(5)) ?? {};
    return { request, version };
  }
  const latest = (where = '1'): number | null => db.one<{ n: number | null }>(`select max(version) n from cards where own = 0 and ${where}`)?.n ?? null,
    asked = requestOf(db, about),
    request = asked?.id ?? null;
  if (asked?.kind === 'stage') return { request, version: asked.id };
  if (asked?.kind === 'goal') return { request, version: latest(UNFINISHED) ?? asked.id };
  return { request, version: latest() };
}

/** What the owner wants or reports now does not wait until everything else is built. A stage does. */
const isUrgent = (db: Db, about: string): boolean => ['goal', 'feature', 'report'].includes(requestOf(db, about)?.kind ?? '');

/** The numbers for so many new cards, in their order. They stand before the first card that nobody has begun. Only repairs keep their place before them. */
export function placesFor(db: Db, about: string, count: number): number[] {
  const last = db.count('select coalesce(max(ord), 0) from cards'),
    next = isUrgent(db, about)
      ? db.one<{ ord: number }>(
          `select ord from cards where state = 'ready' and try = 0 and own = 0 and repair = 0
           and coalesce(request, 0) not in (select id from requests where kind in ('feature', 'report')) order by ord, rowid limit 1`,
        )
      : undefined;
  if (!next) return Array.from({ length: count }, (_, n) => last + 1 + n);
  const before = db.one<{ ord: number | null }>('select max(ord) ord from cards where ord < ?', next.ord)?.ord ?? next.ord - 1;
  return Array.from({ length: count }, (_, n) => before + ((next.ord - before) * (n + 1)) / (count + 1));
}

/** The place of a card that takes over from an old one: right behind it, and before the next one. n: the how manieth of so many. */
export function placeAfter(db: Db, old: number, n: number, count: number): number {
  const next = db.one<{ ord: number | null }>('select min(ord) ord from cards where ord > ?', old)?.ord ?? old + 1;
  return old + Math.min(0.01, (next - old) / (count + 1)) * (n + 1);
}

/** The versions that are being built, or the last one if nothing is open. */
export function versionsNow(db: Db): Set<number> {
  const open = db.all<{ v: number }>(`select distinct coalesce(version, 0) v from cards where own = 0 and ${UNFINISHED}`).map(({ v }) => v);
  return new Set(open.length ? open : [db.count("select coalesce(max(version), 0) from cards where own = 0 and state <> 'replaced'")]);
}

/** As the page calls the newest of them. '' if no request stands behind it. */
export function versionName(db: Db): string {
  const newest = Math.max(...versionsNow(db)),
    request = requestOf(db, `request:${newest}`);
  if (!request) return '';
  if (request.kind === 'stage') return `Stage ${request.number}`;
  return newest === db.count('select min(version) from cards') ? 'First version' : 'Your request';
}

/** The number of the stage that has not been asked for yet, or null if none is to come. */
export function nextStageOf(db: Db): number | null {
  const goal = db.one<{ goal: number }>('select goal from later order by goal desc limit 1')?.goal;
  if (goal === undefined) return null;
  const lines = db.count('select count(*) from later where goal = ?', goal),
    planned = db.has("select 1 from requests where kind = 'stage' and state = 'open' and goal = ?", goal) ? 1 : 0; // its line stands there until its plan counts
  return lines > planned ? 2 + db.count("select count(*) from requests where kind = 'stage' and goal = ?", goal) : null;
}
