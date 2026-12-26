// What the owner has told the crew, and what became of each message.
import type { Db } from './db.ts';
import type { ShownRequest } from './picture.ts';
import { shownIdeas } from './meanwhile.ts';
import type { RequestRow } from './rows.ts';

export interface ShownWish {
  /** broken: something does not work. build: something new. later: saved for a stage to come. */
  kind: 'broken' | 'build' | 'later';
  /** Of the request, or of what was saved for later. */
  id: number;
  text: string;
  /** answer: its plan waits for the owner. saved: no plan has looked at it yet. later, no: what the planner said. back: the owner took it back. gone: its cards were dropped. */
  state: 'waiting' | 'writing' | 'answer' | 'building' | 'done' | 'saved' | 'later' | 'no' | 'back' | 'gone';
  /** Which planner writes its plan, or ''. */
  by: string;
  /** What the planner said about it, or ''. */
  reason: string;
  cards: string[];
  pictures: number;
}

export function shownWishes(db: Db, open: ShownRequest[]): ShownWish[] {
  const cards = new Map(db.all<{ id: string; state: string; replaced_by: string }>('select id, state, replaced_by from cards').map((card) => [card.id, card])),
    /** Those that took over from it. */
    now = (id: string): string[] => {
      const card = cards.get(id);
      return !card ? [] : card.state === 'replaced' ? (JSON.parse(card.replaced_by) as string[]).flatMap(now) : [id];
    },
    built = (ids: string[]): Pick<ShownWish, 'state' | 'cards'> => ({
      state: !ids.length ? 'gone' : ids.every((id) => cards.get(id)!.state === 'done') ? 'done' : 'building',
      cards: ids,
    });
  type Entry = ShownWish & { at: number };
  const requests = db
    .all<RequestRow & { at: number }>("select * from requests where kind <> 'stage' and state <> 'dropped' and by = '' order by id")
    .map(({ id, kind, text, state, pictures, at }): Entry => {
      const waits = open.find((request) => request.id === id),
        said = { kind: kind === 'goal' ? ('build' as const) : ('broken' as const), id, text, at, by: waits?.by ?? '', reason: '' },
        stands = state === 'open' ? { state: waits?.state ?? ('waiting' as const), cards: [] } : built(cardsOf(db, id));
      return { ...said, ...stands, pictures: (JSON.parse(pictures) as string[]).length };
    });
  const when = new Map(db.all<{ id: number; at: number }>('select id, at from ideas').map(({ id, at }) => [id, at]));
  const saved = shownIdeas(db)
    .filter(({ state }) => state !== 'requested') // it stands there as a request
    .map(({ id, text, state, answer, reason, cards: of, inPlan }): Entry => {
      const stands: Pick<ShownWish, 'state' | 'cards'> =
        state === 'included'
          ? built([...new Set(of.flatMap(now))])
          : { state: inPlan ? 'answer' : state === 'no' ? 'no' : state === 'crossed out' ? 'back' : answer === 'later' ? 'later' : 'saved', cards: [] };
      return { kind: 'later', id, text, at: when.get(id)!, by: '', reason: ['no', 'later'].includes(stands.state) ? reason : '', pictures: 0, ...stands };
    });
  return [...requests, ...saved].sort((a, b) => b.at - a.at || b.id - a.id).map(({ at: _, ...wish }) => wish);
}
const cardsOf = (db: Db, request: number): string[] => db.list("select id from cards where request = ? and state <> 'replaced' order by ord, rowid", request);
