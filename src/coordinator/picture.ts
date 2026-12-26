// The picture: all that the owner's page shows, drawn anew after every change.
import type { Folder } from '../shared/folder.ts';
import type { Db } from './db.ts';
import type { Asks, Engine } from './engine.ts';
import { limit, type Limit } from './limit.ts';
import type { Stopped } from './line.ts';
import { needs, type Need } from './needs.ts';
import type { CardRow, FeatureRow, FeatureState } from './rows.ts';
import { UNFINISHED } from './rules/cards.ts';
import { pcsAway } from './rules/chats.ts';
import { seats, type Seat } from './seats.ts';
import { story, type Happened } from './story.ts';
import { HOUR } from './times.ts';

export type { Need } from './needs.ts';
export type { Seat, Word } from './seats.ts';

/** So many things that have happened are shown. */
const FEED = 50;

export interface PictureParts {
  engine: Engine;
  /** Seconds. */
  now: number;
  project: Picture['project'];
  stopped: Stopped | null;
  folder: Folder | null;
}

export interface ShownCard {
  id: string;
  title: string;
  feature: string;
  state: CardRow['state'];
  place: 'deck' | `seat:${string}` | 'review' | 'line' | `pile:${string}` | 'needs';
  /** The cards that have to be finished before it. */
  waits: string[];
  worker: string;
  /** Who reviews it now, or ''. */
  reviewer: string;
  checking: boolean;
  try: number;
  repair: boolean;
  own: boolean;
}
export interface ShownFeature {
  id: string;
  title: string;
  goal: number | null;
  state: FeatureState;
  /** How often it was built. An answer of the owner belongs to one of these times. */
  round: number;
  /** Its cards. */
  done: number;
  all: number;
  /** What a chat found when it tried the feature. by: '' if no chat has. */
  tried: { by: string; text: string };
}

export interface Picture {
  project: { id: string; name: string; root: string; branch: string };
  paused: boolean;
  alone: boolean;
  needs: Need[];
  limit: Limit;
  progress: Record<'cards' | 'features', { done: number; all: number }>;
  features: ShownFeature[];
  /** Cards that landed in the last 60 minutes. */
  lastHour: number;
  chats: Seat[];
  pcs: { id: string; name: string; away: boolean; ago: number }[];
  cards: ShownCard[];
  line: { card: string; testing: boolean }[];
  feed: Happened[];
}

export function picture({ engine, now, project, stopped, folder }: PictureParts): Picture {
  const asks = engine.asks(now), // first, because something may follow from it
    { db } = engine,
    cards = shownCards(db, asks),
    features = shownFeatures(db, cards),
    away = new Set(pcsAway(db, now));
  return {
    project,
    paused: !!db.number('paused'),
    alone: !!db.number('alone'),
    needs: needs(db, { asks, stopped, folder }),
    limit: limit(db, asks, now),
    progress: {
      cards: { done: cards.filter(({ state }) => state === 'done').length, all: cards.length },
      features: { done: features.filter(({ state }) => state === 'works').length, all: features.length },
    },
    features,
    lastHour: db.count("select count(distinct card) from events where type = 'card.done' and at > ?", now - HOUR),
    chats: seats(db, now),
    pcs: db
      .all<{ id: string; name: string; seen: number }>('select id, name, seen from pcs where removed = 0 order by rowid')
      .map(({ id, name, seen }) => ({ id, name, away: away.has(id), ago: Math.max(0, now - seen) })),
    cards,
    line: db
      .all<{ card: string; state: string }>("select card, state from line where state in ('waiting', 'built', 'green') order by id")
      .map(({ card, state }) => ({ card, testing: state !== 'waiting' })),
    feed: story(db, FEED),
  };
}

function shownCards(db: Db, asks: Asks): ShownCard[] {
  const jobs = new Map(
      db.all<{ card: string; chat: string; kind: string; checking: number }>("select * from jobs where card <> ''").map((job) => [job.card, job]),
    ),
    open = new Set(db.list(`select id from cards where ${UNFINISHED}`)),
    after = Map.groupBy(db.all<{ card: string; needs: string }>('select card, needs from card_after order by rowid'), ({ card }) => card),
    planner = asks.planner && asks.planJob?.startsWith('card:') ? asks.planJob.slice(5) : '',
    owner = new Set([...asks.clicks, ...asks.stuck, ...asks.reviewer, planner]);
  return db.all<CardRow>("select * from cards where state <> 'replaced' order by ord, rowid").map((card) => {
    const job = jobs.get(card.id);
    return {
      id: card.id,
      title: card.title,
      feature: card.feature,
      state: card.state,
      place: owner.has(card.id) ? 'needs' : placeOf(card),
      waits: card.state === 'ready' ? (after.get(card.id) ?? []).map(({ needs }) => needs).filter((id) => open.has(id)) : [],
      worker: card.worker ?? '',
      reviewer: job?.kind === 'review' ? job.chat : '',
      checking: !!job?.checking || card.click === 2,
      try: card.try,
      repair: !!card.repair,
      own: !!card.own,
    };
  });
}
function placeOf({ state, worker, feature }: CardRow): ShownCard['place'] {
  if (state === 'working') return `seat:${worker}`;
  if (state === 'review') return 'review';
  if (state === 'merging') return 'line';
  return state === 'done' ? `pile:${feature}` : 'deck';
}

function shownFeatures(db: Db, cards: ShownCard[]): ShownFeature[] {
  return db.all<FeatureRow>('select * from features order by rowid').map((feature) => {
    const mine = cards.filter((card) => card.feature === feature.id);
    return {
      id: feature.id,
      title: feature.title,
      goal: feature.of_goal,
      state: feature.state,
      round: feature.round,
      done: mine.filter(({ state }) => state === 'done').length,
      all: mine.length,
      tried: { by: feature.tried_by, text: feature.tried_text },
    };
  });
}
