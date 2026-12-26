// What the owner's page shows of the features: how far they are, how to try them, and what others have said about them.
import type { Db } from './db.ts';
import type { FeatureRow, FeatureState } from './rows.ts';
import type { ShownCard } from './shown-cards.ts';
import type { Attempt } from './tryout.ts';

/** The part of the tryout that the page sees. */
export interface Trying {
  shown: (feature: string) => Attempt | null;
  place: (feature: FeatureRow) => string;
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
  /** How to see it. place: where the owner finds it on this PC. */
  try: { say: string; steps: string[]; open: string; run: string; place: string };
  /** What the owner has reported about it, as long as it does not work. */
  said: string;
  /** What its cards have made and nothing uses yet. */
  notYet: string[];
  /** What was opened or run last. */
  now: Attempt | null;
}

export function shownFeatures(db: Db, cards: ShownCard[], tryout: Trying): ShownFeature[] {
  return db.all<FeatureRow>('select * from features order by rowid').map((feature) => {
    const { id, title, try_say: say, try_steps: steps, try_open: open, try_cmd: run } = feature,
      mine = cards.filter((card) => card.feature === id);
    return {
      id,
      title,
      goal: feature.of_goal,
      state: feature.state,
      round: feature.round,
      done: mine.filter(({ state }) => state === 'done').length,
      all: mine.length,
      tried: { by: feature.tried_by, text: feature.tried_text },
      try: { say, steps: JSON.parse(steps) as string[], open, run, place: tryout.place(feature) },
      said: feature.said,
      notYet: notYet(db, feature.finish_card),
      now: tryout.shown(id),
    };
  });
}

/** The chat that made the finish card names it, or the one that reviewed it. */
function notYet(db: Db, finish: string): string[] {
  const texts = [
    ...db.list('select note from tries where card = ? order by at desc limit 1', finish),
    ...db.list("select text from reviews where card = ? and verdict = 'approve' order by n desc limit 1", finish),
  ];
  return [...new Set(texts.flatMap((text) => [...text.matchAll(/NOT YET:[ \t]*(\S.*)/g)].map(([, what]) => what!.trim())))];
}
