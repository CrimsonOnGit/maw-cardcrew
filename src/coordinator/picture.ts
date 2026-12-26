// The picture: all that the owner's page shows, drawn anew after every change.
import type { Folder } from '../shared/folder.ts';
import type { Db } from './db.ts';
import type { Asks, Engine } from './engine.ts';
import { limit, type Limit } from './limit.ts';
import type { Stopped } from './line.ts';
import { shownIdeas, whileAway, type ShownAway, type ShownIdea } from './meanwhile.ts';
import { needs, type Need } from './needs.ts';
import { names } from './story.ts';
import type { SetUp } from './setup.ts';
import { APPS } from '../shared/apps.ts';
import type { ShownPackages } from './packages-here.ts';
import type { CardRow } from './rows.ts';
import { UNFINISHED } from './rules/cards.ts';
import { pcsAway } from './rules/chats.ts';
import { seats, type Seat } from './seats.ts';
import { shownFeatures, type ShownFeature, type Trying } from './shown-features.ts';
import { story, type Happened } from './story.ts';
import { HOUR } from './times.ts';

export type { Need } from './needs.ts';
export type { Seat, Word } from './seats.ts';
export type { ShownAway, ShownIdea } from './meanwhile.ts';
export type { ShownFeature } from './shown-features.ts';

/** So many things that have happened are shown. */
const FEED = 50;

export interface PictureParts {
  engine: Engine;
  /** Seconds. */
  now: number;
  project: Picture['project'];
  stopped: Stopped | null;
  folder: Folder | null;
  setup: SetUp;
  tryout: Trying;
  packages: ShownPackages;
}

/** What the first version of a folder would hold. */
export interface ShownFirst {
  /** Not more than a page can show. */
  files: string[];
  count: number;
  bytes: number;
  left: { path: string; why: string }[];
}
/** Something that the owner has asked for and that no plan has answered yet. */
export interface ShownRequest {
  id: number;
  kind: 'goal' | 'stage' | 'feature' | 'report';
  text: string;
  /** answer: its plan waits for the owner. */
  state: 'waiting' | 'writing' | 'answer';
  /** Which planner. */
  by: string;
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
export interface Picture {
  project: { id: string; name: string; root: string; branch: string };
  /** Only before there is a crew. */
  first: ShownFirst | null;
  setup: SetUp;
  /** Those in the folder of the owner. */
  packages: ShownPackages;
  requests: ShownRequest[];
  /** The names of the apps that are known. */
  apps: string[];
  paused: boolean;
  alone: boolean;
  /** What happened while the crew went on without the owner. null: nothing, or the owner has read it. */
  away: ShownAway | null;
  ideas: ShownIdea[];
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

export function picture({ engine, now, project, stopped, folder, setup, tryout, packages }: PictureParts): Picture {
  const asks = engine.asks(now), // first, because something may follow from it
    { db } = engine,
    cards = shownCards(db, asks),
    features = shownFeatures(db, cards, tryout),
    gone = new Set(pcsAway(db, now));
  return {
    project,
    first: null,
    setup,
    packages,
    requests: shownRequests(db),
    apps: APPS,
    paused: !!db.number('paused'),
    alone: !!db.number('alone'),
    away: whileAway(db),
    ideas: shownIdeas(db),
    needs: needs(db, { asks, stopped, folder, packages }),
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
      .map(({ id, name, seen }) => ({ id, name, away: gone.has(id), ago: Math.max(0, now - seen) })),
    cards,
    line: db
      .all<{ card: string; state: string }>("select card, state from line where state in ('waiting', 'built', 'green') order by id")
      .map(({ card, state }) => ({ card, testing: state !== 'waiting' })),
    feed: story(db, FEED),
  };
}

/** For a folder without a crew. */
export const emptyPicture = (project: Picture['project']): Picture => ({
  project,
  first: null,
  setup: { state: 'ask', commands: { setup: '', check: '', start: '' }, protected: [], exempt: [], found: null, trouble: '' },
  packages: { state: 'fine', output: '' },
  requests: [],
  apps: APPS,
  paused: false,
  alone: false,
  away: null,
  ideas: [],
  needs: [],
  limit: { text: '', useful: 0, here: 0 },
  progress: { cards: { done: 0, all: 0 }, features: { done: 0, all: 0 } },
  features: [],
  lastHour: 0,
  chats: [],
  pcs: [],
  cards: [],
  line: [],
  feed: [],
});

function shownRequests(db: Db): ShownRequest[] {
  const who = names(db),
    writing = new Map(db.all<{ about: string; chat: string }>("select about, chat from jobs where kind = 'plan'").map(({ about, chat }) => [about, chat])),
    answered = new Map(db.all<{ about: string; by: string }>("select about, by from plans where state = 'waiting'").map(({ about, by }) => [about, by]));
  return db.all<Pick<ShownRequest, 'id' | 'kind' | 'text'>>("select id, kind, text from requests where state = 'open' order by id").map((request) => {
    const about = `request:${request.id}`,
      chat = answered.get(about) ?? writing.get(about);
    return { ...request, state: answered.has(about) ? 'answer' : chat ? 'writing' : 'waiting', by: chat ? who(chat) : '' };
  });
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
