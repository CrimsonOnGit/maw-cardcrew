// The way in to the card rules. Only this class changes the state of cards. Every method takes the time in seconds and runs in one transaction; the rules themselves stand in rules/.
import type { Commands, Joined as JoinedPlan } from '../shared/plan-types.ts';
import { Db } from './db.ts';
import type { Package } from './packages.ts';
import { no, type Answer, type Behind, type JobRow, type LineRow, type Result, type Told } from './rows.ts';
import { TIMES } from './times.ts';
import { haveSeen, keepGoing, settle } from './rules/alone.ts';
import { asks, type Asks } from './rules/asks.ts';
import * as chats from './rules/chats.ts';
import { ownerTried, tried } from './rules/features.ts';
import * as goals from './rules/goals.ts';
import * as line from './rules/line.ts';
import { needed, type Needed } from './rules/needed.ts';
import { next } from './rules/next.ts';
import { planJob, type PlanJob } from './rules/plan-job.ts';
import * as plans from './rules/plans.ts';
import { judge, ownerJudge } from './rules/review.ts';
import * as lost from './rules/lost.ts';
import * as work from './rules/work.ts';

export type * from './rows.ts';
export type { Asks } from './rules/asks.ts';
export type { Package } from './packages.ts';
export type { Needed, Proof } from './rules/needed.ts';
export { UNKNOWN } from './rows.ts';

/** What the merge line needs from git. Git works while no transaction is open. */
export interface Repo {
  main(): Promise<string>;
  /** Puts a commit on top of another. null: it does not fit. */
  merge(tip: string, sha: string, card: string): Promise<string | null>;
  contains(tip: string, sha: string): Promise<boolean>;
  move(expected: string, to: string): Promise<'moved' | 'main changed' | { failed: string }>;
}

export class Engine {
  readonly db: Db;
  /** Is called after every step that may give somebody something to do. */
  changed: () => void = () => {};

  constructor(file: string) {
    this.db = new Db(file);
  }
  close(): void {
    this.db.close();
  }

  /** One transaction. First it notices whether the PC was asleep: that time counts against nobody. nothing: with this result, nothing has changed for anybody. */
  #do<T>(now: number, work: (db: Db) => T, nothing: (result: T) => boolean = () => false): T {
    const db = this.db;
    const result = db.tx(() => {
      const last = db.number('looked') || now,
        gap = now - last;
      if (gap > TIMES.asleep) {
        db.run('update jobs set last_sign = last_sign + ?, since = since + ?', gap, gap);
        db.run('update chats set seen = seen + ?, idle_since = idle_since + ?', gap, gap);
        db.run('update cards set waiting_since = waiting_since + ?', gap);
        db.run('update pcs set seen = seen + ?', gap);
      }
      if (gap >= 0) db.set('looked', now);
      return work(db);
    });
    if (!nothing(result)) this.changed();
    return result;
  }

  // ---- chats ----
  join(code: string, pc: string, mark: string, now: number): chats.Joined {
    return this.#do(now, (db) => chats.join(db, code, pc, mark, now));
  }
  next(chat: string, now: number): Answer & { told: Told[] } {
    return this.#do(
      now,
      (db) => next(db, chat, now),
      ({ kind }) => kind === 'wait' || kind === 'checking',
    );
  }
  need(chat: string, card: string, round: number, path: string, now: number): Result {
    return this.#do(now, (db) => work.need(db, chat, card, round, path, now));
  }
  startCheck(chat: string, card: string, round: number, sha: string, untouched: boolean, now: number): Result {
    return this.#do(now, (db) => work.startCheck(db, chat, card, round, sha, untouched, now));
  }
  startLook(chat: string, card: string, round: number, sha: string, now: number): Result {
    return this.#do(now, (db) => work.startLook(db, chat, card, round, sha));
  }
  /** output: null if the check passed. */
  endLook(chat: string, card: string, round: number, sha: string, output: string | null, seconds: number, now: number): Result {
    return this.#do(now, (db) => work.endLook(db, chat, card, round, sha, output, seconds, now));
  }
  /** Was the chat asked about this once already? */
  askedBefore(chat: string, about: string, now: number): boolean {
    return this.#do(
      now,
      (db) => work.askedBefore(db, chat, about),
      () => true,
    );
  }
  judge(chat: string, card: string, round: number, sha: string, verdict: 'approve' | 'changes', text: string, now: number): Result {
    return this.#do(now, (db) => judge(db, chat, card, round, sha, verdict === 'approve', text, now));
  }
  tried(chat: string, feature: string, round: number, works: boolean, text: string, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, tried(db, chat, feature, round, works, text, now)));
  }
  /** what: the card, the feature, or what the planning job is about. saved: a commit of the chat's files, or null. */
  giveBack(chat: string, what: string, round: number, text: string, saved: string | null, now: number, behind?: Behind): Result {
    return this.#do(now, (db) => this.#then(db, now, work.giveBack(db, chat, what, round, text, saved, now, behind)));
  }
  planJob(chat: string): PlanJob | null {
    return planJob(this.db, chat);
  }
  /** file: as the planner has written it. */
  sendPlan(chat: string, joined: JoinedPlan, now: number, file = ''): Result {
    return this.#do(now, (db) => {
      const result = plans.sendPlan(db, chat, joined, file, now);
      if (!result.ok || result.note) return result;
      settle(db, now);
      return plans.waitingPlan(db) ? result : { ok: true, note: 'counts' };
    });
  }

  // ---- the coordinator, once a minute or when something has ended ----
  tick(now: number): void {
    this.#do(now, (db) => settle(db, now));
  }
  sign(chat: string, what: string, round: number, age: number, now: number): Result {
    return this.#do(now, (db) => work.sign(db, chat, what, round, age, now));
  }
  overdue(now: number): JobRow[] {
    return this.#do(now, (db) => lost.overdue(db, now));
  }
  reclaim(chat: string, what: string, round: number, saved: string | null, now: number, behind?: Behind): Result {
    return this.#do(now, (db) => this.#then(db, now, lost.reclaim(db, chat, what, round, saved, now, behind)));
  }
  checkPassed(chat: string, card: string, round: number, sha: string, note: string, now: number): Result {
    return this.#do(now, (db) => work.checkPassed(db, chat, card, round, sha, note, now));
  }
  checkFailed(chat: string, card: string, round: number, sha: string, output: string, now: number): Result {
    return this.#do(now, (db) => work.checkFailed(db, chat, card, round, sha, output, now));
  }
  needsClick(chat: string, card: string, round: number, sha: string, note: string, now: number): Result {
    return this.#do(now, (db) => work.needsClick(db, chat, card, round, sha, note, now));
  }
  checkLost(chat: string, card: string, round: number, sha: string, now: number): Result {
    return this.#do(now, (db) => work.checkLost(db, chat, card, round, sha, now));
  }
  restarted(now: number): void {
    this.#do(now, (db) => work.restarted(db, now));
  }
  inTheWay(): { card: string; try: number; chat: string | null }[] {
    return line.inTheWay(this.db);
  }
  clearWay(card: string, round: number, saved: string | null, now: number, behind?: Behind): Result {
    return this.#do(now, (db) => line.clearWay(db, card, round, saved, now, behind));
  }
  ownTurn(now: number): void {
    this.#do(now, (db) => line.ownTurn(db));
  }
  asks(now: number): Asks {
    return this.#do(
      now,
      (db) => asks(db, now),
      () => true,
    );
  }

  // ---- the second PC ----
  pcSeen(pc: string, now: number): Result {
    return this.#do(now, (db) => chats.pcSeen(db, pc, now));
  }
  pcsAway(now: number): string[] {
    return chats.pcsAway(this.db, now);
  }
  saveLate(chat: string, card: string, round: number, sha: string | null, now: number): Result {
    return this.#do(now, (db) => lost.saveLate(db, chat, card, round, sha, now));
  }

  // ---- the merge line: three separate steps, so that a crash can fall between any two ----
  async lineBuild(repo: Repo, most: number, now: number): Promise<number[]> {
    const rows = line.toBuild(this.db, most);
    if (!rows.length) return [];
    const base = await repo.main(),
      built: Parameters<typeof line.noteBuilt>[2] = [];
    let tip = base;
    for (const row of rows) {
      const sha = await repo.merge(tip, row.sha, row.card);
      built.push({ row, sha });
      tip = sha ?? tip;
    }
    return this.#do(now, (db) => line.noteBuilt(db, base, built, now));
  }
  /** What waits for its test, and what has to pass. card: '' for `main` itself. */
  lineUntested(): LineRow | undefined {
    return line.untested(this.db);
  }
  /** Is there a card that could be built now? */
  lineWaits(): boolean {
    return line.toBuild(this.db, 1).length > 0;
  }
  needed(card: string): Needed {
    return needed(this.db, card);
  }
  lineResult(ids: number[], passed: boolean, output: string, now: number, check = ''): void {
    this.#do(now, (db) => line.noteResult(db, ids, passed, output, check, now));
  }
  /** Moves `main` to what was tested. After a crash it finishes what had already moved. */
  async lineFinish(repo: Repo, now: number): Promise<'nothing' | 'landed' | 'build again' | { failed: string }> {
    const rows = line.tested(this.db),
      last = rows.at(-1);
    if (!last) return 'nothing';
    if (!(await repo.contains(await repo.main(), last.candidate!))) {
      const moved = await repo.move(last.base!, last.candidate!);
      if (typeof moved === 'object') return moved;
      if (moved === 'main changed') {
        this.#do(now, (db) => line.buildAgain(db, rows));
        return 'build again';
      }
    }
    this.#do(now, (db) => {
      line.noteLanded(db, rows, now);
      settle(db, now);
    });
    return 'landed';
  }
  /** The line has stopped, and why. */
  lineStopped(text: string, now: number): void {
    this.#do(now, (db) => db.event(now, 'line.stopped', '', '', text));
  }
  /** Where `main` stands before the first card lands. */
  noteMain(sha: string, now: number): void {
    this.#do(now, (db) => db.set('main', sha));
  }
  adoptMain(sha: string, now: number): void {
    this.#do(now, (db) => line.adoptMain(db, sha, now));
  }
  /** A mark for the packages that are installed in the owner's folder. */
  noteInstalled(mark: string, now: number): void {
    this.#do(now, (db) => db.set('installed', mark));
  }
  /** From now on every new folder gets its own packages. */
  setUpAlways(now: number): void {
    this.#do(now, (db) => db.set('setup_always', 1));
  }
  mainBroken(output: string, now: number): void {
    this.#do(now, (db) => line.mainBroken(db, output, now));
  }
  mainFine(now: number): void {
    this.#do(now, (db) => {
      line.mainFine(db, now);
      settle(db, now);
    });
  }

  // ---- the owner ----
  newCode(role: 'crew' | 'planner', app: string, now: number): string {
    return this.#do(now, (db) => chats.newCode(db, role, app, now));
  }
  /** The commands of the project, as the owner confirmed them. */
  useCommands(commands: Commands, now: number): void {
    this.#do(now, (db) => Object.entries({ ...commands, new_check: '' }).forEach(([name, command]) => db.set(name, command)));
  }
  /** In which app the chats of the crew run, and on which plan of that app: as many as it allows are useful at most. */
  chatsUse(app: string, plan: string, now: number): void {
    this.#do(now, (db) => {
      db.set('chats_app', app);
      db.set('chats_plan', plan);
    });
  }
  /** Names that the owner adds: protected files. */
  protect(names: string[], now: number): void {
    this.#do(now, (db) => db.set('protected', JSON.stringify(names)));
  }
  /** Ignored files that every new folder gets, because the check needs them. Chats can read them. */
  copyInto(names: string[], now: number): void {
    this.#do(now, (db) => db.set('copies', JSON.stringify(names)));
  }
  /** What the first test of the project has shown. done: it is over. */
  noteProject(always: boolean, inTurn: boolean, now: number, done: boolean): void {
    this.#do(now, (db) => {
      db.set('setup_always', always ? 1 : 0);
      db.set('one_at_a_time', inTurn ? 1 : 0);
      db.set('tried', done ? 1 : 0);
    });
  }
  /** Files that the owner protects, and files whose length does not count. */
  nameFiles(names: { protected?: string[]; exempt?: string[] }, now: number): void {
    this.#do(now, (db) => Object.entries(names).forEach(([key, files]) => db.set(key, JSON.stringify(files))));
  }
  /** While the commands of the project are open, no planner gets anything to do. */
  holdPlans(on: boolean, now: number): void {
    this.#do(now, (db) => db.set('hold_plans', on ? 1 : 0));
  }
  /** Returns the number of the request. */
  request(text: string, prototype: boolean, now: number, pictures: string[] = []): number {
    return this.#do(now, (db) => goals.addGoal(db, text, prototype, pictures, now));
  }
  changeRequest(id: number, text: string, now: number): Result {
    return this.#do(now, (db) => goals.changeRequest(db, id, text));
  }
  dropRequest(id: number, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, goals.dropRequest(db, id)));
  }
  approvePlan(now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, plans.approvePlan(db, now)));
  }
  answerPlan(text: string, now: number): Result {
    return this.#do(now, (db) => plans.answerPlan(db, text, now));
  }
  acceptCommands(plan: number, yes: boolean, now: number): Result {
    return this.#do(now, (db) => plans.acceptCommands(db, plan, yes, now));
  }
  keepGoing(on: boolean, now: number): Result {
    return this.#do(now, (db) => keepGoing(db, on, now));
  }
  /** "Got it" below what happened while the owner was away. */
  seen(now: number): void {
    this.#do(now, haveSeen);
  }
  /** "Works" or "Doesn't work". */
  feature(id: string, works: boolean, text: string, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, ownerTried(db, id, works, text, [], now)));
  }
  /** A problem that can be reported at any time. feature: '' if the owner does not know which one it is. */
  report(text: string, pictures: string[], feature: string, now: number): Result {
    return this.#do(now, (db) => goals.report(db, text, pictures, feature, now));
  }
  nextStage(goal: number, text: string, now: number): Result {
    return this.#do(now, (db) => goals.nextStage(db, goal, text, now));
  }
  /** line: which one, or null for all of them: "That is enough". */
  dropLater(goal: number, which: number | null, now: number): Result {
    return this.#do(now, (db) => goals.dropLater(db, goal, which, now));
  }
  idea(text: string, now: number): Result {
    return this.#do(now, (db) => goals.addIdea(db, text, now));
  }
  dropIdea(id: number, now: number): Result {
    return this.#do(now, (db) => goals.dropIdea(db, id));
  }
  openIdea(id: number, now: number): Result {
    return this.#do(now, (db) => goals.openIdea(db, id));
  }
  planIdeas(ids: number[], now: number): Result {
    return this.#do(now, (db) => goals.planIdeas(db, ids, now));
  }
  ownerJudge(card: string, verdict: 'approve' | 'changes', text: string, now: number): Result {
    return this.#do(now, (db) => ownerJudge(db, card, verdict === 'approve', text, now));
  }
  takeBack(card: string, saved: string | null, now: number, behind?: Behind): Result {
    return this.#do(now, (db) => lost.takeBack(db, card, saved, now, behind));
  }
  drop(card: string, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, plans.dropCard(db, card, now)));
  }
  /** A card that failed again and again goes to the planner once more. */
  cutAgain(card: string, now: number): Result {
    return this.#do(now, (db) => goals.cutAgain(db, card));
  }
  /** `main` is tested again as soon as possible. */
  testMain(now: number): void {
    this.#do(now, (db) => db.set('test_main', db.number('test_main') + 1));
  }
  chatGone(chat: string, now: number): Result {
    return this.#do(now, (db) => chats.chatGone(db, chat));
  }
  removeChat(chat: string, saved: string | null, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, chats.removeChat(db, chat, saved, now)));
  }
  chatOut(chat: string, saved: string | null, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, chats.chatOut(db, chat, saved, now)));
  }
  removePc(pc: string, now: number): Result {
    return this.#do(now, (db) => this.#then(db, now, chats.removePc(db, pc, now)));
  }
  pause(on: boolean, now: number): void {
    this.#do(now, (db) => {
      db.set('paused', on ? 1 : 0);
      settle(db, now);
    });
  }
  land(commits: string[], files: string[], wait: boolean, now: number): Result {
    return this.#do(now, (db) => line.land(db, commits, files, wait, now));
  }
  allow(card: string, packages: Package[], now: number): Result {
    return this.#do(now, (db) => work.allow(db, card, packages, now));
  }
  askAgain(card: string, now: number): void {
    this.#do(now, (db) => work.askAgain(db, card));
  }
  clicked(card: string, end: 'passed' | 'failed' | 'refused', text: string, now: number): Result {
    return this.#do(now, (db) => work.clicked(db, card, end, text, now));
  }
  /** The owner has done what the planner's note asks for. `main` is tested again. */
  noteDone(now: number): Result {
    return this.#do(now, (db) => {
      const plan = db.number('note');
      if (!plan) return no('NOT_OPEN');
      db.run('update owner_list set done = 1 where plan = ?', plan);
      db.set('note', 0);
      db.set('test_main', 1);
      return { ok: true };
    });
  }
  ownerDone(item: number, now: number): Result {
    return this.#do(now, (db) => (db.run('update owner_list set done = 1 where id = ? and done = 0', item) ? { ok: true } : no('NOT_OPEN')));
  }
  /** This line only looks like a key. */
  allowLine(card: string, text: string, now: number): void {
    this.#do(now, (db) => db.run('insert or ignore into allowed values(?, ?)', card, text));
  }
  /** Files changed in the owner's folder, and nobody knows who did it. */
  strayEdits(files: string[], now: number): void {
    this.#do(now, (db) => files.forEach((file) => db.run('insert or ignore into edits(path) values(?)', file)));
  }
  whoseEdit(files: string[], mine: boolean, now: number): Result {
    return this.#do(now, (db) => {
      const known = files.map((file) => db.run("update edits set state = ? where path = ? and state = 'open'", mine ? 'mine' : 'aside', file));
      return known.every(Boolean) && files.length ? { ok: true } : no('NOT_OPEN');
    });
  }

  /** What follows from a step happens at once, not only with the next tick. */
  #then(db: Db, now: number, result: Result): Result {
    if (result.ok) settle(db, now);
    return result;
  }
}
