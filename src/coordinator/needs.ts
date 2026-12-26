// "Needs you": everything that waits for the owner, the most important first.
import type { Folder } from '../shared/folder.ts';
import type { Commit } from '../shared/look.ts';
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';
import type { Asks } from './engine.ts';
import type { Stopped } from './line.ts';
import type { ChatRow, FeatureRow, PlanRow } from './rows.ts';
import type { ShownPackages } from './packages-here.ts';
import { newCommands, type NewCommand } from './plan-page.ts';
import { cardOf, UNFINISHED } from './rules/cards.ts';
import { failsAgain, featureOf } from './rules/features.ts';
import { laterOf } from './rules/goals.ts';
import { bodyOf, waitingPlan } from './rules/plans.ts';

export type Who = Pick<ChatRow, 'id' | 'name' | 'app' | 'pc'>;

type Entry =
  /** changes: titles of finished features that this plan builds anew. */
  | { kind: 'plan'; plan: number; about: string; changes: string[] }
  | { kind: 'commands'; plan: number; wants: NewCommand[] }
  /** New packages, or a protected file. */
  | { kind: 'click'; card: string }
  /** note: the plan that says what the owner has to do. */
  /** The project's own check fails, and only the owner can do something about it. */
  | { kind: 'broken'; output: string; note: number }
  /** commits: those that nobody knows. lost: something that had landed is not part of `main` any more. */
  | { kind: 'line'; why: Stopped['why']; text: string; lost: boolean; commits: Commit[] }
  | { kind: 'prototype'; goal: number; features: string[]; later: string[] }
  | { kind: 'try'; feature: string }
  /** It failed again and again. One of the two is ''. */
  | { kind: 'again'; card: string; feature: string }
  | { kind: 'review'; card: string }
  | { kind: 'stopped'; card: string }
  | { kind: 'given back'; about: string; reasons: string[] }
  | { kind: 'pc'; pc: string; name: string }
  | { kind: 'wake'; chats: Who[] }
  /** It has a job and gives no sign of work. */
  | { kind: 'silent'; chat: string; name: string; app: string }
  /** They took jobs and did nothing. */
  | { kind: 'lazy'; chats: Who[] }
  | { kind: 'planner' }
  | { kind: 'chat' }
  /** A chat with a stronger model may manage what the others did not. */
  | { kind: 'stronger'; cards: string[] }
  /** stage: the one that is nearly built, with its features and the cards that are still open. */
  | { kind: 'stage'; goal: number; stage: number; features: string[]; open: string[]; later: string[] }
  | { kind: 'slow'; card: string; chat: string }
  | { kind: 'edits'; files: string[] }
  | { kind: 'folder'; by: number; why: string; files: string[]; text: string }
  /** New packages came with a card, and they are not installed in the folder of the owner. */
  | { kind: 'packages'; state: ShownPackages['state']; output: string }
  | { kind: 'list'; item: number; text: string }
  | { kind: 'ideas'; count: number };
/** id: stays the same as long as it is the same thing. */
export type Need = Entry & { id: string };

export interface Around {
  asks: Asks;
  stopped: Stopped | null;
  folder: Folder | null;
  packages: ShownPackages;
}

export function needs(db: Db, { asks, stopped, folder, packages }: Around): Need[] {
  return [
    ...plans(db, asks),
    ...asks.clicks.map((card): Need => ({ id: `click:${card}`, kind: 'click', card })),
    ...(db.number('broken') && asks.note ? [{ id: 'broken', kind: 'broken', output: db.text('broken_output'), note: asks.note } as const] : []),
    ...(stopped ? [lineStands(stopped)] : []),
    ...toTry(db, asks),
    ...asks.reviewer.map((card): Need => ({ id: `review:${card}`, kind: 'review', card })),
    ...crew(db, asks),
    ...asks.stages.map((goal) => stage(db, goal)),
    ...asks.slow.map((card): Need => ({ id: `slow:${card}`, kind: 'slow', card, chat: cardOf(db, card)!.worker ?? '' })),
    ...(asks.edits.length ? [{ id: 'edits', kind: 'edits', files: asks.edits } as const] : []),
    ...(folder?.state === 'behind'
      ? [{ id: 'folder', kind: 'folder', by: folder.by, why: folder.why ?? '', files: folder.files ?? [], text: folder.text ?? '' } as const]
      : packages.state !== 'fine' // before the folder is up to date they cannot be installed
        ? [{ id: 'packages', kind: 'packages', ...packages } as const]
        : []),
    ...asks.list.map(({ id, text }): Need => ({ id: `list:${id}`, kind: 'list', item: id, text })),
    ...(asks.ideas ? [{ id: 'ideas', kind: 'ideas', count: asks.ideas } as const] : []),
  ];
}

const lineStands = (stopped: Stopped): Need =>
  stopped.why === 'git'
    ? { id: 'line', kind: 'line', why: 'git', text: stopped.text, lost: false, commits: [] }
    : { id: 'line', kind: 'line', why: 'moved', text: '', lost: stopped.lost, commits: stopped.commits };

function stage(db: Db, goal: number): Need {
  const number = 1 + db.count("select count(*) from requests where kind = 'stage' and goal = ?", goal);
  return {
    id: `stage:${goal}:${number}`,
    kind: 'stage',
    goal,
    stage: number,
    later: laterOf(db, goal),
    features: db.list('select id from features where of_goal = ? order by rowid', goal),
    open: db.list(`select id from cards where own = 0 and ${UNFINISHED} order by ord, rowid`),
  };
}

function plans(db: Db, asks: Asks): Need[] {
  const all: Need[] = [],
    plan = waitingPlan(db);
  if (plan) all.push({ id: `plan:${plan.id}`, kind: 'plan', plan: plan.id, about: plan.about, changes: finishedOnes(db, plan) });
  if (asks.commands) {
    const asking = db.one<PlanRow>('select * from plans where id = ?', asks.commands)!;
    all.push({ id: `commands:${asks.commands}`, kind: 'commands', plan: asks.commands, wants: newCommands(db, bodyOf(asking)) });
  }
  return all;
}
function finishedOnes(db: Db, plan: PlanRow): string[] {
  const { news, features } = bodyOf(plan),
    fresh = new Set(news.map(({ id }) => id));
  return features
    .filter(({ finish }) => fresh.has(finish))
    .map(({ id }) => featureOf(db, id))
    .filter((old) => old?.state === 'works')
    .map((old) => old!.title);
}

/** The features of a prototype stand in its entry, and not each on its own. */
function toTry(db: Db, asks: Asks): Need[] {
  const features = db.all<FeatureRow>("select * from features where state = 'try' order by rowid"),
    again = features.filter(failsAgain),
    others = features.filter((feature) => !failsAgain(feature));
  return [
    ...asks.prototypes.map((goal): Need => {
      const mine = others.filter(({ of_goal }) => of_goal === goal).map(({ id }) => id);
      return { id: `prototype:${goal}`, kind: 'prototype', goal, features: mine, later: laterOf(db, goal) };
    }),
    ...others
      .filter(({ of_goal }) => of_goal === null || !asks.prototypes.includes(of_goal))
      .map(({ id, round }): Need => ({ id: `try:${id}:${round}`, kind: 'try', feature: id })),
    ...asks.stuck.map((card): Need => ({ id: `again:${card}`, kind: 'again', card, feature: '' })),
    ...again.map(({ id, round }): Need => ({ id: `again:${id}:${round}`, kind: 'again', card: '', feature: id })),
  ];
}

/** Who is missing. */
function crew(db: Db, asks: Asks): Need[] {
  const all: Need[] = [],
    who = (id: string): Who => {
      const { name, app, pc } = db.one<ChatRow>('select * from chats where id = ?', id)!;
      return { id, name: short(name), app, pc };
    },
    about = asks.planJob ?? '',
    stronger = asks.stronger.filter((card) => !asks.stuck.includes(card));
  if (asks.planner && asks.reasons.length) all.push({ id: `given back:${about}`, kind: 'given back', about, reasons: asks.reasons });
  else if (asks.planner && about.startsWith('card:')) all.push({ id: `stopped:${about.slice(5)}`, kind: 'stopped', card: about.slice(5) });
  for (const pc of asks.pcs) all.push({ id: `pc:${pc}`, kind: 'pc', pc, name: db.one<{ name: string }>('select name from pcs where id = ?', pc)!.name });
  for (const { id: chat, name, app } of asks.silent.map(who)) all.push({ id: `silent:${chat}`, kind: 'silent', chat, name, app });
  if (asks.wake.length) all.push({ id: 'wake', kind: 'wake', chats: asks.wake.map(who) });
  if (asks.lazy.length) all.push({ id: 'lazy', kind: 'lazy', chats: asks.lazy.map(who) });
  if (asks.planner && !asks.reasons.length && !about.startsWith('card:')) all.push({ id: 'planner', kind: 'planner' });
  if (asks.chats) all.push({ id: 'chat', kind: 'chat' });
  if (stronger.length) all.push({ id: 'stronger', kind: 'stronger', cards: stronger });
  return all;
}
