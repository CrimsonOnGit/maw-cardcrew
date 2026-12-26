// What the owner reads before a plan is approved: what it is for, what it builds, what it touches and what it runs.
import type { Commands } from '../shared/plan-types.ts';
import { sideBySide } from '../shared/shape.ts';
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';
import type { FeatureRow, PlanBody, PlanRow } from './rows.ts';
import { cardOf } from './rules/cards.ts';
import { laterOf, requestOf } from './rules/goals.ts';
import { bodyOf } from './rules/plans.ts';

export interface NewCommand {
  name: keyof Commands;
  old: string;
  new: string;
}
export interface PlanPage {
  plan: number;
  /** text: what the owner had asked for or reported, or what a chat has found. by: that chat, or ''. */
  about: { title: string; text: string; by: string };
  /** again: it is there already, and this plan changes it. */
  features: { title: string; say: string; steps: string[]; again: boolean }[];
  /** What comes after it. null: the plan does not touch that. gone: lines that were there before, and that this plan does not build. */
  later: string[] | null;
  gone: string[];
  /** answer: what the planner says to so many cards wanting one file. */
  wanted: { file: string; cards: string[]; lines: number | null; answer: string }[];
  cards: PageCard[];
  /** So many of them can run side by side. */
  together: number;
  commands: string[];
  proposes: NewCommand[];
  warnings: string[];
  /** Protected files that it changes. */
  approvals: string[];
  /** Finished features that it changes. */
  changes: string[];
  ideas: { text: string; answer: string; cards: string[]; why: string }[];
  /** What only the owner can do. */
  owner: string[];
  drop: { id: string; title: string }[];
}
interface PageCard {
  id: string;
  title: string;
  feature: string;
  module: string;
  goal: string;
  /** Why it is so big, or needs a whole folder. */
  why: string;
  replaces: string;
  change: string[];
  rely: string[];
  after: string[];
  lines: string[];
  check: string;
}

/** So many files are shown. */
const WANTED = 5;

export const newCommands = (db: Db, { proposes }: PlanBody): NewCommand[] =>
  (Object.entries(proposes) as [keyof Commands, string][])
    .filter(([, command]) => command)
    .map(([name, command]) => ({ name, old: db.text(name), new: command }));

/** null: this plan does not wait for an answer any more. */
export function planPage(db: Db, id: number): PlanPage | null {
  const plan = db.one<PlanRow>("select * from plans where id = ? and state = 'waiting'", id);
  if (!plan) return null;
  const body = bodyOf(plan),
    known = new Map(db.all<FeatureRow>('select * from features').map((feature) => [feature.id, feature.title])),
    titles = new Map([...known, ...body.features.map(({ id: key, title }): [string, string] => [key, title])]),
    news = new Set(body.news.map((card) => card.id));
  return {
    plan: id,
    about: aboutOf(db, plan.about, titles),
    features: body.features
      .filter((feature) => news.has(feature.finish))
      .map((feature) => ({ title: feature.title, say: feature.try.say, steps: feature.try.steps, again: known.has(feature.id) })),
    ...laterIn(db, plan.about, body),
    wanted: (body.wanted ?? []).slice(0, WANTED).map(({ file, change, lines, answer }) => ({
      file,
      cards: change,
      lines: lines ?? null,
      answer: answer?.split ? `${answer.split} splits it first` : (answer?.why ?? ''),
    })),
    cards: body.news.map((card) => ({
      id: card.id,
      title: card.title,
      feature: titles.get(card.feature) ?? card.feature,
      module: card.module ?? '',
      goal: card.goal,
      why: card.why,
      replaces: card.replaces,
      change: card.change,
      rely: card.rely_on,
      after: card.after,
      lines: card.done_when,
      check: card.check,
    })),
    together: sideBySide({ cards: body.news.map((card) => ({ ...card, after: card.after.filter((other) => news.has(other)) })) }).length,
    commands: body.commands ?? [],
    proposes: newCommands(db, body),
    warnings: JSON.parse(plan.warnings) as string[],
    approvals: body.approvals ?? [],
    changes: (body.changes ?? []).map((feature) => titles.get(feature) ?? feature),
    ideas: body.ideas.map(({ id: idea, answer, cards, why }) => ({
      text: db.one<{ text: string }>('select text from ideas where id = ?', idea)?.text ?? '',
      answer,
      cards,
      why,
    })),
    owner: body.owner,
    drop: body.drop.map((old) => ({ id: old, title: cardOf(db, old)?.title ?? '' })),
  };
}

/** stage: what a stage builds, if it does not stand on the list any more. */
export function aboutOf(db: Db, about: string, titles: Map<string, string>, stage = ''): PlanPage['about'] {
  if (about === 'repair') return { title: 'Repair of the project itself', text: '', by: '' };
  if (about.startsWith('card:')) {
    const id = about.slice(5);
    return { title: `Another way for ${id} ${cardOf(db, id)?.title ?? ''}`.trim(), text: '', by: '' };
  }
  const request = requestOf(db, about);
  if (!request) return { title: 'Plan', text: '', by: '' };
  const { kind, text, prototype, number, goal, feature, by } = request,
    finder = by && db.one<{ name: string }>('select name from chats where id = ?', by);
  if (kind === 'stage') return { title: `Stage ${number}: ${stage || (laterOf(db, goal!)[0] ?? '')}`, text, by: '' };
  if (kind === 'feature') return { title: `Repair: ${titles.get(feature) ?? feature}`, text, by: finder ? short(finder.name) : '' };
  if (kind === 'report') return { title: 'Repair of what you reported', text, by: '' };
  return { title: prototype ? 'Prototype' : 'New request', text, by: '' };
}

function laterIn(db: Db, about: string, body: PlanBody): Pick<PlanPage, 'later' | 'gone'> {
  const request = requestOf(db, about);
  if (request?.kind !== 'goal' && request?.kind !== 'stage') return { later: null, gone: [] };
  // The first line of a stage is the one that it builds.
  const before = request.kind === 'stage' ? laterOf(db, request.goal!).slice(1) : [],
    later = body.later ?? before;
  return { later, gone: before.filter((line) => !later.includes(line)) };
}
