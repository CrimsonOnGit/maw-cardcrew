// The cards as the page shows them: where each one lies, what it waits for, and to which part of the project it belongs.
import type { Db } from './db.ts';
import type { Asks } from './engine.ts';
import type { CardRow, FeatureRow, JobRow } from './rows.ts';
import { UNFINISHED } from './rules/cards.ts';
import { versionsNow } from './rules/places.ts';

export interface ShownCard {
  id: string;
  title: string;
  /** What it is good for, in one sentence. */
  says: string;
  feature: string;
  /** Its part of the project, or ''. */
  module: string;
  state: CardRow['state'];
  place: 'deck' | `seat:${string}` | 'review' | 'line' | `pile:${string}` | 'needs';
  /** All cards that have to be finished before it. */
  after: string[];
  /** Those of them that are not finished yet. */
  waits: string[];
  worker: string;
  /** Who reviews it now, or ''. */
  reviewer: string;
  checking: boolean;
  /** For so many seconds somebody has been working on it or reviewing it. */
  since: number;
  try: number;
  repair: boolean;
  own: boolean;
  /** It belongs to the version that is being built. */
  now: boolean;
}

export function shownCards(db: Db, asks: Asks, now: number): ShownCard[] {
  const jobs = new Map(db.all<JobRow>("select * from jobs where card <> ''").map((job) => [job.card, job])),
    open = new Set(db.list(`select id from cards where ${UNFINISHED}`)),
    needs = Map.groupBy(db.all<{ card: string; needs: string }>('select card, needs from card_after order by rowid'), ({ card }) => card),
    planner = asks.planner && asks.planJob?.startsWith('card:') ? asks.planJob.slice(5) : '',
    owner = new Set([...asks.clicks, ...asks.stuck, ...asks.reviewer, planner]),
    modules = modulesOf(db),
    versions = versionsNow(db);
  return db.all<CardRow>("select * from cards where state <> 'replaced' order by ord, rowid").map((card) => {
    const job = jobs.get(card.id),
      after = (needs.get(card.id) ?? []).map((entry) => entry.needs);
    return {
      id: card.id,
      title: card.title,
      says: card.context,
      feature: card.feature,
      module: modules.get(card.id) ?? '',
      state: card.state,
      place: owner.has(card.id) ? 'needs' : placeOf(card),
      after,
      waits: card.state === 'ready' ? after.filter((id) => open.has(id)) : [],
      worker: card.worker ?? '',
      reviewer: job?.kind === 'review' ? job.chat : '',
      checking: !!job?.checking || card.click === 2,
      since: job ? Math.max(0, now - job.since) : 0,
      try: card.try,
      repair: !!card.repair,
      own: !!card.own,
      now: !card.own && versions.has(card.version ?? 0),
    };
  });
}
function placeOf({ state, worker, feature }: CardRow): ShownCard['place'] {
  if (state === 'working') return `seat:${worker}`;
  if (state === 'review') return 'review';
  if (state === 'merging') return 'line';
  return state === 'done' ? `pile:${feature}` : 'deck';
}

/** The names of all modules, in the order in which they came up. Cards that were replaced count too, so a module keeps its place, and with it its colour. */
export const shownModules = (db: Db): string[] => [...new Set(modulesOf(db).values())].filter(Boolean);

/** A card for which no plan has named a module stands with the others of its feature. */
function modulesOf(db: Db): Map<string, string> {
  const cards = db.all<CardRow>('select * from cards where own = 0 order by rowid'),
    groups = new Map(db.all<FeatureRow>('select * from features').map(({ id, title }) => [id, title]));
  for (const { feature, module } of cards) if (module && feature) groups.set(feature, module);
  return new Map(cards.map(({ id, module, repair, feature }) => [id, module || (repair ? 'Repairs' : (groups.get(feature) ?? ''))]));
}
