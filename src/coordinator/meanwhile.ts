// What the owner may have missed: what the crew did without them, and what became of their ideas.
import type { Db } from './db.ts';
import { aboutOf } from './plan-page.ts';
import { bodyOf, waitingPlan } from './rules/plans.ts';
import { names } from './story.ts';

export interface ShownAway {
  /** What the plans were for that counted without a yes. */
  plans: string[];
  landed: { id: string; title: string }[];
  /** What chats found wrong. repaired: it was built once more since then. */
  faults: { feature: string; title: string; by: string; repaired: boolean }[];
  /** Cards that were dropped, and lines that came off the list of what comes later. */
  gone: string[];
}
interface Event {
  seq: number;
  type: string;
  card: string;
  chat: string;
  text: string;
}

/** null: nothing has happened, or the owner has read it already. */
export function whileAway(db: Db): ShownAway | null {
  const from = db.number('away_from');
  if (!from) return null;
  const to = db.number('away_to') || Number.MAX_SAFE_INTEGER,
    events = db.all<Event>('select * from events where seq > ? and seq <= ? order by seq', from, to),
    of = (type: string): Event[] => events.filter((event) => event.type === type);
  const cards = new Map(db.all<{ id: string; title: string }>('select id, title from cards').map(({ id, title }) => [id, title])),
    features = new Map(db.all<{ id: string; title: string }>('select id, title from features').map(({ id, title }) => [id, title])),
    who = names(db);
  const all: ShownAway = {
    plans: of('plan.counted').map(({ text }) => {
      const [about = '', ...stage] = text.split(' ');
      return aboutOf(db, about, features, stage.join(' ')).title;
    }),
    landed: [...new Set(of('card.done').map(({ card }) => card))].map((id) => ({ id, title: cards.get(id) ?? '' })),
    faults: of('feature.broken')
      .filter(({ chat }) => chat)
      .map(({ seq, chat, text }) => ({
        feature: text,
        title: features.get(text) ?? text,
        by: who(chat),
        repaired: db.has("select 1 from events where type = 'feature.built' and text = ? and seq > ?", text, seq),
      })),
    gone: events.flatMap(({ type, card, text }) =>
      type === 'card.dropped' ? [`${card} ${cards.get(card) ?? ''}`.trim()] : type === 'later.gone' ? [text] : [],
    ),
  };
  return Object.values(all).some((list) => list.length) ? all : null;
}

export interface ShownIdea {
  id: number;
  text: string;
  state: 'open' | 'included' | 'no' | 'crossed out' | 'requested';
  /** What the planner has said last, or ''. */
  answer: string;
  reason: string;
  cards: string[];
  /** The plan that waits for the owner builds it. */
  inPlan: boolean;
}

export function shownIdeas(db: Db): ShownIdea[] {
  const plan = waitingPlan(db),
    planned = new Set(plan ? bodyOf(plan).ideas.flatMap(({ id, answer }) => (answer === 'included' ? [id] : [])) : []);
  return db
    .all<Omit<ShownIdea, 'cards' | 'inPlan'> & { cards: string }>('select id, text, state, answer, reason, cards from ideas order by id')
    .map((idea) => ({ ...idea, cards: JSON.parse(idea.cards) as string[], inPlan: planned.has(idea.id) }));
}
