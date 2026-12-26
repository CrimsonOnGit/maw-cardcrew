// The picture: all that the owner's page shows, drawn anew after every change.
import type { Folder } from '../shared/folder.ts';
import type { Db } from './db.ts';
import type { Engine } from './engine.ts';
import { limit, type Limit } from './limit.ts';
import type { Stopped } from './line.ts';
import { shownIdeas, whileAway, type ShownAway, type ShownIdea } from './meanwhile.ts';
import { needs, type Need } from './needs.ts';
import { names } from './story.ts';
import type { SetUp } from './setup.ts';
import { APPS } from '../shared/apps.ts';
import type { ShownPackages } from './packages-here.ts';
import { pcsAway } from './rules/chats.ts';
import { nextStageOf, versionName } from './rules/places.ts';
import { seats, type Seat } from './seats.ts';
import { shownBroken, type ShownBroken } from './shown-broken.ts';
import { shownCards, shownModules, type ShownCard } from './shown-cards.ts';
import { shownFeatures, type ShownFeature, type Trying } from './shown-features.ts';
import { story, type Happened } from './story.ts';
import { HOUR } from './times.ts';
import { shownWishes, type ShownWish } from './wishes.ts';

export type { Need } from './needs.ts';
export type { Seat, Word } from './seats.ts';
export type { ShownAway, ShownIdea } from './meanwhile.ts';
export type { ShownBroken } from './shown-broken.ts';
export type { ShownCard } from './shown-cards.ts';
export type { ShownFeature } from './shown-features.ts';
export type { ShownWish } from './wishes.ts';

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

export interface Picture {
  project: { id: string; name: string; root: string; branch: string };
  /** Only before there is a crew. */
  first: ShownFirst | null;
  setup: SetUp;
  /** Those in the folder of the owner. */
  packages: ShownPackages;
  requests: ShownRequest[];
  /** What the owner has told the crew, the newest first. */
  wishes: ShownWish[];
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
  /** The parts of the project. The place of a name in this list never changes. */
  modules: string[];
  /** What is being built, such as "First version" or "Stage 2", or ''. */
  version: string;
  /** The next stage that can still take something in, or null. */
  nextStage: number | null;
  /** The project's own check fails. */
  broken: ShownBroken | null;
  line: { card: string; testing: boolean }[];
  feed: Happened[];
}

export function picture({ engine, now, project, stopped, folder, setup, tryout, packages }: PictureParts): Picture {
  const asks = engine.asks(now), // first, because something may follow from it
    { db } = engine,
    cards = shownCards(db, asks, now),
    requests = shownRequests(db),
    features = shownFeatures(db, cards, tryout),
    gone = new Set(pcsAway(db, now));
  return {
    project,
    first: null,
    setup,
    packages,
    requests,
    wishes: shownWishes(db, requests),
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
    modules: shownModules(db),
    version: versionName(db),
    nextStage: nextStageOf(db),
    broken: shownBroken(db),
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
  wishes: [],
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
  modules: [],
  version: '',
  nextStage: null,
  broken: null,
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
