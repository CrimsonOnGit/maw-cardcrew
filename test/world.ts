// What the tests of the card rules share: an engine with chats and cards in it, and short ways to do what the crew does.
import type { Card, Feature, Joined } from '../src/shared/plan-types.ts';
import {
  Engine,
  type Answer,
  type CardRow,
  type FeatureRow,
  type JobRow,
  type Repo,
  type RequestRow,
  type Result,
  type Told,
} from '../src/coordinator/engine.ts';
import { addCard } from '../src/coordinator/rules/cards.ts';
import { nothing } from './plans.ts';

export const M = 60;
export const H = 3600;

/** Git as far as the merge line needs it: commits and their parents. */
export class TestRepo implements Repo {
  readonly #parents = new Map<string, string[]>([['start', []]]);
  readonly log = ['start'];
  #count = 0;

  get head(): string {
    return this.log.at(-1)!;
  }
  /** A new commit of a chat, or of the owner. */
  commit(name = 'w', ...parents: string[]): string {
    const sha = `${name}${++this.#count}`;
    this.#parents.set(sha, parents);
    return sha;
  }
  has(tip: string, sha: string): boolean {
    const open = [tip],
      seen = new Set<string>();
    for (let next = open.pop(); next !== undefined; next = open.pop()) {
      if (next === sha) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      open.push(...(this.#parents.get(next) ?? []));
    }
    return false;
  }
  async main(): Promise<string> {
    return this.head;
  }
  async merge(tip: string, sha: string, _card = ''): Promise<string | null> {
    return this.commit('m', tip, sha);
  }
  async contains(tip: string, sha: string): Promise<boolean> {
    return this.has(tip, sha);
  }
  async move(expected: string, to: string): Promise<'moved' | 'main changed' | { failed: string }> {
    if (this.head !== expected) return 'main changed';
    this.log.push(to);
    return 'moved';
  }
}

export interface PlanParts {
  features?: Feature[];
  more?: Joined['more'];
  drop?: string[];
  later?: string[] | null;
  owner?: string[];
  guarded?: string[];
  proposes?: Partial<Joined['proposes']>;
  ideas?: Joined['ideas'];
  note?: boolean;
}

/** A card of a plan. */
export const planned = (id: string, change: string[], more: Partial<Card> = {}): Card => ({
  id,
  title: id,
  feature: '',
  module: '',
  goal: '',
  context: '',
  why: '',
  replaces: '',
  change,
  rely_on: [],
  after: [],
  done_when: [],
  check: '',
  ...more,
});
export const feature = (id: string, finish: string): Feature => ({ id, title: id, finish, try: { say: `Try ${id}.`, open: '', run: '', steps: ['Look.'] } });
export const joined = (news: Card[], parts: PlanParts = {}): Joined => ({
  ...nothing,
  ...parts,
  news,
  proposes: { ...nothing.proposes, ...parts.proposes },
  whole: { features: parts.features ?? [], cards: [] },
});

/** What a chat was told, in short: "late c1 1". */
export const heard = ({ told }: { told: Told[] }): string => told.map(({ what, card, try: round }) => `${what} ${card} ${round}`).join(', ');
export const cardIn = (answer: Answer): string => ('card' in answer ? answer.card : '');
export const from = (answer: Answer): string | null => (answer.kind === 'work' ? answer.from : null);
export const code = (result: Result): string => (result.ok ? '' : result.code);
export const note = (result: Result): string => (result.ok ? (result.note ?? '') : '');
export const problems = (result: Result): string => (result.ok ? '' : (result.problems ?? []).join('\n'));

export class World {
  readonly e: Engine;
  readonly repo = new TestRepo();

  constructor(chats: string[], file = ':memory:') {
    this.e = new Engine(file);
    this.e.tick(0);
    for (const id of chats) this.chat(id);
  }

  chat(id: string, role: 'crew' | 'planner' = 'crew', now = 0, pc = ''): void {
    this.e.db.run('insert into chats(id, name, app, role, pc, seen) values(?, ?, ?, ?, ?, ?)', id, id, 'test', role, pc, now);
  }
  /** Cards come in the order in which they are added. */
  card(id: string, change: string[], more: { after?: string[]; rely?: string[]; ord?: number; repair?: number; feature?: string; goal?: number } = {}): void {
    const { after = [], rely = [], ord = this.e.db.count('select count(*) from cards'), repair = 0, feature: of = '', goal = null } = more;
    addCard(this.e.db, { id, ord, repair, feature: of, of_goal: goal, change, rely_on: rely, after });
  }

  row(id: string): CardRow {
    return this.e.db.one<CardRow>('select * from cards where id = ?', id)!;
  }
  job(card: string): JobRow | undefined {
    return this.e.db.one<JobRow>('select * from jobs where card = ?', card);
  }
  feature(id: string): FeatureRow {
    return this.e.db.one<FeatureRow>('select * from features where id = ?', id)!;
  }
  requests(kind = ''): RequestRow[] {
    return this.e.db.all<RequestRow>("select * from requests where ? in ('', kind) order by id", kind);
  }
  after(id: string): string {
    return this.e.db.list('select needs from card_after where card = ? order by needs', id).join(' ');
  }
  later(goal: number): string {
    return this.e.db.list('select text from later where goal = ? order by n', goal).join(', ');
  }
  isSaved(sha: string): boolean {
    return this.e.db.has('select 1 from saved where sha = ?', sha);
  }

  /** Hands in, and the check passes at once. */
  handIn(chat: string, card: string, round: number, sha: string, now: number, untouched = true): Result {
    const start = this.e.startCheck(chat, card, round, sha, untouched, now);
    return start.ok && start.note !== 'repeat' ? this.e.checkPassed(chat, card, round, sha, '', now) : start;
  }
  /** Takes a review and gives a verdict. */
  review(chat: string, approve: boolean, now: number): Result {
    const job = this.e.next(chat, now);
    if (job.kind !== 'review') throw new Error(`${chat} got ${JSON.stringify(job)} instead of a review`);
    return this.e.judge(chat, job.card, job.try, job.sha, approve ? 'approve' : 'changes', '', now);
  }
  /** The merge line tests what waits, and it lands. */
  async land(now: number): Promise<void> {
    this.e.lineResult(await this.e.lineBuild(this.repo, 5, now), true, '', now);
    await this.e.lineFinish(this.repo, now);
  }
  /** One card from the deck to `main`, built by the first chat, reviewed by the second. */
  async build(card: string, now: number, worker = 'A', reviewer = 'B'): Promise<void> {
    const job = this.e.next(worker, now);
    if (job.kind !== 'work' || job.card !== card) throw new Error(`${worker} got ${JSON.stringify(job)} instead of ${card}`);
    this.handIn(worker, card, job.try, this.repo.commit(), now);
    this.review(reviewer, true, now);
    await this.land(now);
  }

  /** A plan arrives from a planner of its own, who is not part of the crew. */
  send(about: string, news: Card[], now: number, parts: PlanParts = {}): Result {
    const { db } = this.e;
    if (!db.has("select 1 from chats where id = 'DESK'")) {
      this.chat('DESK', 'planner', now);
      db.run("update chats set gone = 1 where id = 'DESK'");
    }
    db.run("insert into jobs(chat, kind, about, since, last_sign) values('DESK', 'plan', ?, ?, ?)", about, now, now);
    const result = this.e.sendPlan('DESK', joined(news, parts), now);
    db.run("delete from jobs where chat = 'DESK'");
    return result;
  }
  /** The plan arrives, and the owner says yes. */
  plan(about: string, news: Card[], now: number, parts: PlanParts = {}): Result {
    const sent = this.send(about, news, now, parts);
    return sent.ok && note(sent) !== 'counts' ? this.e.approvePlan(now) : sent;
  }

  /** Takes back what is overdue. saved: the commit with the work of a chat, or null if it changed nothing. */
  collect(now: number, saved: string | null = null): string[] {
    return this.e
      .overdue(now)
      .filter((job) => this.e.reclaim(job.chat, job.card || job.about, job.try, saved, now).ok)
      .map((job) => job.chat);
  }
  /** Time goes by, minute by minute, while the coordinator is awake. */
  pass(start: number, end: number, asking: string[] = [], saved: string | null = null): void {
    for (let now = start; now <= end; now += 60) {
      this.e.tick(now);
      for (const chat of asking) this.e.next(chat, now);
      this.collect(now, saved);
    }
  }
}
export const fresh = (...chats: string[]): World => new World(chats);
