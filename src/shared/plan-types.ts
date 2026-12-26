/** What a plan holds, and what the checks say about it. */

export type CardState = 'ready' | 'working' | 'review' | 'merging' | 'done' | 'stopped' | 'replaced';

export interface Bug {
  steps: string;
  expected: string;
  actual: string;
  cause: string;
  /** "confirmed" or "suspected" */
  cause_is: string;
  output: string;
}

/** Texts that the planner left out are empty. */
export interface Card {
  id: string;
  title: string;
  /** Empty only for a repair of the project itself. */
  feature: string;
  /** The part of the project it belongs to. */
  module: string;
  goal: string;
  context: string;
  /** Why the card is so big, or needs a whole folder. */
  why: string;
  /** The card that this one takes over. */
  replaces: string;
  change: string[];
  rely_on: string[];
  after: string[];
  done_when: string[];
  check: string;
  proof?: { run: string; expect: string };
  bug?: Bug;
}

export interface Feature {
  id: string;
  title: string;
  finish: string;
  try: { say: string; open: string; run: string; steps: string[] };
}

export interface Shared {
  files: string[];
  split: string;
  why: string;
}

export interface IdeaAnswer {
  id: number;
  /** "included", "later" or "no" */
  answer: string;
  cards: string[];
  why: string;
}

export interface Plan {
  features: Feature[];
  cards: Card[];
  shared: Shared[];
  ideas: IdeaAnswer[];
  drop: string[];
  for_owner: string[];
  /** null if the plan says nothing about it. */
  later: string[] | null;
  setup: string;
  check: string;
  start: string;
}

export interface Project {
  /** The tracked files. */
  files: string[];
  /** Files and folders that git ignores. */
  ignored: string[];
  /** For text files: their length and their first 5 lines. */
  lines: Record<string, number>;
  heads: Record<string, string>;
  /** Names that the owner added: protected files, and files whose length does not count. */
  protected?: string[];
  exempt?: string[];
}

/** The commands of a project. An empty text means that there is none. */
export interface Commands {
  setup: string;
  check: string;
  start: string;
}

/** What the planning job is about. */
export interface Must {
  /** A stopped card that has to be taken over or dropped. */
  card?: string;
  /** A feature that does not work. */
  feature?: string;
  /** A problem that the owner reported without naming a feature. */
  report?: boolean;
  /** `main` is broken. */
  repair?: boolean;
  /** The first plan of a goal. false: the owner wants no prototype. */
  first?: boolean;
  /** The project has no check yet. */
  newCheck?: boolean;
  /** The card that creates the check, as long as it has not landed. */
  base?: string;
  /** For a stage: the lines that still come after it. */
  later?: string[];
  /** The open ideas that the planner was shown. */
  ideas?: number[];
  /** The commands in force. */
  commands?: Commands;
  /** So many chats can build. */
  builders?: number;
  /** The owner is away and lets plans count by themselves. */
  alone?: boolean;
}

export interface Wanted {
  file: string;
  lines?: number;
  change: string[];
  rely: string[];
  answer?: { split?: string; why?: string };
}

export interface Joined {
  whole: Pick<Plan, 'features' | 'cards'>;
  news: Card[];
  /** Old cards that now wait for something they did not wait for before. */
  more: { id: string; after: string[] }[];
  drop: string[];
  /** Old features that the plan changes. */
  changes: string[];
  later: string[] | null;
  /** What only the owner can do. */
  owner: string[];
  /** A repair without cards: the cause lies outside the project. */
  note: boolean;
  wanted: Wanted[];
  problems: string[];
  warnings: string[];
  /** Protected files that the new cards change. */
  approvals: string[];
  /** The new cards that change protected files. */
  guarded: string[];
  /** Every command that this plan brings. */
  commands: string[];
  /** The commands of the project that it wants to change. An empty text means: no change. */
  proposes: Commands;
  ideas: IdeaAnswer[];
}
