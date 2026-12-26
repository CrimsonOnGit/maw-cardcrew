import type { JobKind } from '../shared/open.ts';
import type { CardState, Commands, IdeaAnswer, Joined } from '../shared/plan-types.ts';

// The rows of the database, as far as the rules read them.

export interface CardRow {
  id: string;
  ord: number;
  state: CardState;
  held: number;
  try: number;
  fails: number;
  merge_fails: number;
  extra: number;
  waiting_since: number | null;
  back_why: string;
  feature: string;
  of_goal: number | null;
  title: string;
  goal: string;
  context: string;
  why: string;
  bug: string;
  check_cmd: string;
  proof_cmd: string;
  proof_text: string;
  /** 1: it waits for the owner's click, and nothing of it runs before. 2: the owner said yes, and its check is running. */
  click: number;
  /** Its plan counted without the owner, and it names a protected file. */
  guarded: number;
  repair: number;
  /** The owner's own commits. */
  own: number;
  resume_sha: string | null;
  sha: string | null;
  approver: string | null;
  /** Who got this try last, for work and for review. */
  worker: string | null;
  reviewer: string | null;
  dealt_at: number | null;
  replaced_by: string;
  recut: number;
  /** The part of the project, or '' if its plan named none. */
  module: string;
  /** The request that brought it. null: a repair of the project itself. */
  request: number | null;
  /** The request with which the version began that it belongs to. */
  version: number | null;
}

export type { JobKind } from '../shared/open.ts';

export interface JobRow {
  id: number;
  chat: string;
  kind: JobKind;
  card: string;
  about: string;
  ideas: string;
  try: number;
  since: number;
  last_sign: number;
  /** 1: a hand-in is being checked. 2: the chat only wants to know whether its check passes. */
  checking: number;
  /** Which file, plan or folder it was asked about once already. */
  asked: string;
  sha: string;
  bad_checks: number;
  /** A file it asked for was refused. */
  refused: number;
}

export interface ChatRow {
  id: string;
  name: string;
  app: string;
  pc: string;
  role: 'crew' | 'planner';
  seen: number;
  idle_since: number | null;
  lost_jobs: number;
  parked: number;
  lazy: number;
  /** 1: the owner says that it is gone. OUT: it has no hours left. Either way it is back as soon as it asks again. */
  gone: number;
  removed: number;
  tell: string;
}

export const OUT = 2;

export type FeatureState = 'building' | 'test' | 'try' | 'works' | 'broken';

export interface FeatureRow {
  id: string;
  of_goal: number | null;
  title: string;
  finish_card: string;
  try_say: string;
  try_steps: string;
  try_cmd: string;
  try_open: string;
  state: FeatureState;
  round: number;
  faults: number;
  tried_by: string;
  tried_text: string;
  said: string;
}

export type RequestKind = 'feature' | 'report' | 'goal' | 'stage';

export interface RequestRow {
  id: number;
  kind: RequestKind;
  state: string;
  feature: string;
  goal: number | null;
  number: number;
  prototype: number;
  by: string;
  text: string;
  pictures: string;
}

export interface PlanRow {
  id: number;
  by: string;
  about: string;
  body: string;
  /** JSON */
  warnings: string;
  state: string;
  breakage: number;
  commands: string;
  alone: number;
  answer: string;
}

export interface LineRow {
  id: number;
  card: string;
  try: number;
  sha: string;
  base: string | null;
  candidate: string | null;
  state: string;
  /** The check that it passed. '' if there was none: not checked. */
  passed_with: string | null;
}

/** What the engine keeps of a plan until the owner has answered. */
export type PlanBody = Pick<Joined, 'news' | 'more' | 'drop' | 'later' | 'owner' | 'guarded'> & {
  /** The file as the planner sent it. */
  file?: string;
  features: Joined['whole']['features'];
  proposes: Commands;
  ideas: IdeaAnswer[];
} & Partial<Pick<Joined, 'wanted' | 'commands' | 'approvals' | 'changes'>>; // only for the page

export type Code =
  | 'STALE'
  | 'BUSY'
  | 'TOO_MANY'
  | 'PROTECTED'
  | 'NOT_A_FILE'
  | 'CHECKING'
  | 'OLD'
  | 'TRY_OVER'
  | 'LANDING'
  | 'NOT_OPEN'
  | 'NEEDED'
  /** The folder of the owner has to be up to date first. */
  | 'BEHIND'
  | 'CAME_BACK'
  | 'NO_PLAN'
  | 'PROBLEMS';

export interface Refused {
  ok: false;
  code: Code;
  problems?: string[];
}
export type Result = { ok: true; note?: string } | Refused;
export const no = (code: Code): Refused => ({ ok: false, code });

/** What a chat has not been told yet about something it did. It hears it once. */
export interface Told {
  what: 'in' | 'failed' | 'over' | 'click' | 'again' | 'late' | 'answered' | 'fine' | 'passed';
  /** The card, or the feature for "answered". Empty for "fine": `main` works again, so its repair need not be planned. */
  card: string;
  try: number;
  /** The output of a check. For "again": "check" if nothing was handed in. */
  text?: string;
}

/** Why there is no job. start: nothing has been asked for yet. trying: only the owner's tries are left. */
export type Waiting = 'paused' | 'start' | 'plan' | 'trying' | 'cards';

/** What a planning job is about. */
export type About = 'repair' | `card:${string}` | `request:${number}`;

export type Job =
  | { kind: 'work'; card: string; try: number; from: string | null }
  | { kind: 'review'; card: string; try: number; sha: string }
  | { kind: 'test'; feature: string; try: number; sha: string }
  | { kind: 'plan'; about: About }
  | { kind: 'checking'; card: string; try: number };
export type Answer = Job | { kind: 'wait'; why: Waiting } | { kind: 'park'; why: 'idle' | 'no work' } | { kind: 'done' } | { kind: 'removed' };

/** What stays in the folder of a try and is in no commit. unread: git could not read it, so nobody knows what lies there. */
export interface Behind {
  files: string[];
  unread: boolean;
}

/** Text that stands for a commit when nobody can look whether there is work: the PC of the chat is away, or its files cannot be read. */
export const UNKNOWN = 'UNKNOWN';
