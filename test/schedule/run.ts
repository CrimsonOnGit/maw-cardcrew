// One made-up project of the random test: its cards, its chats, its clock, and what the coordinator does by itself. Everything follows from the seed.
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { threadId } from 'node:worker_threads';
import { foldedClash } from '../../src/shared/paths.ts';
import { Engine, UNKNOWN, type Answer, type Job, type JobRow } from '../../src/coordinator/engine.ts';
import { addCard, pathsOf } from '../../src/coordinator/rules/cards.ts';
import { TestRepo } from '../world.ts';

export interface Player {
  id: string;
  role: 'crew' | 'planner';
  pc: string;
  /** The job it knows of. It may have lost it long ago. */
  job: Job | null;
  /** The newest event when it got that job. */
  start: number;
  /** It was told to stop. */
  asleep: boolean;
  /** It takes jobs and does nothing. */
  lazy: boolean;
}
export interface Check {
  chat: string;
  card: string;
  try: number;
  sha: string;
}

const FOLDERS = ['src', 'src/ui', 'src/api', 'docs', 'Src/UI/panel'];
const FILES = ['a.ts', 'b.ts', 'C.ts', 'index.ts', 'x/y.ts'];

/** The same numbers for the same seed, on every PC. */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Run {
  readonly counts: Record<string, number> = {};
  readonly random: () => number;
  readonly file: string;
  e: Engine;
  readonly repo = new TestRepo();
  now = 1000;
  chats: Player[] = [];
  /** Commits that passed the full check, and work that must be on record somewhere. */
  readonly passed = new Set(['start']);
  readonly handedIn = new Set<string>();
  /** Where the coordinator saw an unchanged folder: no work can still arrive from there. */
  readonly unchanged = new Set<string>();
  /** Checks that are running. */
  readonly checks: Check[] = [];
  /** Messages that are on their way. */
  readonly late: (() => void)[] = [];
  /** Cards that the owner let through, and features that the owner called working, with their round. */
  readonly allowed = new Set<string>();
  readonly works = new Set<string>();
  /** Plans that counted by themselves and were looked at, and how many lines each goal had for later. */
  readonly counted = new Set<number>();
  later = new Map<number, number>();
  /** The project itself is broken. */
  red = false;
  /** Whether there is a second PC, whether it can be reached, and when it will be back. */
  two: boolean;
  up = true;
  backAt = 0;
  #leftBehind: { chat: string; card: string; try: number }[] = [];
  readonly #pcs = new Map<string, string>();
  /** Which feature a chat is trying, as far as it knows. */
  readonly testing = new Map<string, string>();
  readonly #due = new Map<string, string[]>();
  #numbers = 0;

  constructor(seed: number) {
    this.random = randomFrom(seed);
    this.file = path.join(tmpdir(), `cardcrew-schedule-${process.pid}-${threadId}-${seed}.db`);
    this.wipe();
    this.e = this.#open();
    this.e.tick(this.now);
    this.two = this.chance(0.6);
    if (this.chance(0.8)) this.e.useCommands({ setup: '', check: 'c', start: '' }, this.now);
    const merge = this.repo.merge.bind(this.repo),
      conflict = randomFrom(seed * 7 + 1);
    this.repo.merge = async (tip, sha) => (conflict() < 0.02 ? (this.count('text conflict'), null) : merge(tip, sha));
  }
  #open(): Engine {
    const engine = new Engine(this.file);
    engine.db.run('pragma synchronous = off'); // this test is about rules, not about a power cut
    return engine;
  }
  wipe(): void {
    for (const end of ['', '-wal', '-shm']) rmSync(this.file + end, { force: true });
  }
  end(): void {
    this.e.close();
    this.wipe();
  }

  count(what: string, n = 1): void {
    this.counts[what] = (this.counts[what] ?? 0) + n;
  }
  chance(p: number): boolean {
    return this.random() < p;
  }
  below(n: number): number {
    return Math.floor(this.random() * n);
  }
  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)]!;
  }
  number(): number {
    return this.#numbers++;
  }
  commit(name: string): string {
    return this.repo.commit(name);
  }
  aFile(): string {
    return `${this.pick(FOLDERS)}/${this.pick(FILES)}`;
  }
  aPath(): string {
    return this.chance(0.2) ? this.pick(FOLDERS) : this.aFile();
  }

  /** Cards that are there from the start. Some wait for each other, and some finish a feature. */
  deck(size: number): void {
    for (let n = 0; n < size; n++) {
      const change = [...new Set(Array.from({ length: 1 + this.below(3) }, () => this.aPath()))];
      const rely = this.chance(0.35) ? [this.aPath()].filter((file) => !change.includes(file)) : [];
      const before = n && this.chance(0.4) ? this.below(n) : -1,
        after = before < 0 ? [] : [`c${before}`],
        feature = this.chance(0.3) ? `f${this.number()}` : '';
      addCard(this.e.db, { id: `c${n}`, ord: n, change, rely_on: rely, after, feature });
      if (!feature) continue;
      this.e.db.run('insert into features(id, title, finish_card) values(?, ?, ?)', feature, feature, `c${n}`);
      if (after.length) this.e.db.run("update cards set feature = ? where id = ? and feature = ''", feature, after[0]!);
    }
  }

  // ---- chats ----
  join(role: Player['role'] = 'crew'): Player {
    const pc = this.two && this.up && this.chance(0.45) ? 'pc2' : '';
    if (pc) this.e.pcSeen(pc, this.now);
    const joined = this.e.join(this.e.newCode(role, 'test', this.now), pc, '', this.now);
    if (!joined.ok) throw new Error('nobody can join');
    const player: Player = { id: joined.id, role, pc, job: null, start: 0, asleep: false, lazy: this.chance(0.08) };
    this.chats.push(player);
    this.#pcs.set(player.id, pc);
    return player;
  }
  /** Its PC cannot be reached. */
  off(id: string): boolean {
    return !this.up && this.#pcs.get(id) === 'pc2';
  }
  /** It has not been removed. */
  isIn(id: string): boolean {
    return this.e.db.has('select 1 from chats where id = ? and removed = 0', id);
  }

  /** What this chat has to be told the next time it asks. */
  owe(chat: string, what: string, card: string, round: number): void {
    this.#due.set(chat, [...(this.#due.get(chat) ?? []), `${what} ${card} ${round}`]);
  }
  /** It has heard that already, as the answer to its command. */
  paid(chat: string, what: string, card: string, round: number): void {
    this.#due.set(
      chat,
      (this.#due.get(chat) ?? []).filter((text) => text !== `${what} ${card} ${round}`),
    );
  }
  /** One question. What the chat is told must be exactly what has happened, and it hears it once. */
  ask(id: string): Answer {
    if (this.off(id)) throw new Error('test: this PC is away');
    if (this.#pcs.get(id)) this.e.pcSeen('pc2', this.now);
    const { told, ...answer } = this.e.next(id, this.now);
    // If somebody else has answered for a feature that it was trying, it hears that too.
    const trying = this.testing.get(id),
      over = !!trying && !(answer.kind === 'test' && `${answer.feature} ${answer.try}` === trying);
    if (over) this.testing.delete(id);
    if (answer.kind === 'test') this.testing.set(id, `${answer.feature} ${answer.try}`);
    const inWords = told.map((one) => `${one.what} ${one.card} ${one.try}`).sort(),
      got = inWords.join(', '),
      want = [...(this.#due.get(id) ?? []), ...(over ? [`answered ${trying}`] : [])].sort().join(', ');
    if (got !== want) throw new Error(`14: ${id} was told "${got}" instead of "${want}"`);
    this.#due.delete(id);
    return answer;
  }

  /** The owner removes the second PC with everything on it. */
  removePc(): void {
    this.e.removePc('pc2', this.now);
    this.two = false;
    this.up = true;
    this.#leftBehind = [];
    this.chats = this.chats.filter((chat) => !chat.pc);
    for (let n = this.checks.length - 1; n >= 0; n--) if (this.#pcs.get(this.checks[n]!.chat)) this.checks.splice(n, 1);
    this.count('second PC was removed');
  }

  // ---- the coordinator ----

  /** It starts again. Checks that were running are gone. */
  restart(): void {
    this.e.close();
    this.e = this.#open();
    for (const job of this.e.db.all<JobRow>('select * from jobs where checking = 1')) this.owe(job.chat, 'again', job.card, job.try);
    this.checks.length = 0;
    this.e.restarted(this.now);
  }
  /** Some results of checks that were stopped still arrive. */
  stopCheck(card: string): void {
    for (let n = this.checks.length - 1; n >= 0; n--) if (this.checks[n]!.card === card && this.chance(0.8)) this.checks.splice(n, 1);
  }
  workOf(card: string): JobRow | undefined {
    return this.e.db.one<JobRow>("select * from jobs where card = ? and kind = 'work'", card);
  }
  /** Saves the files of a chat. null: it had changed nothing. */
  save(chat: string, card: string, round: number, likely: number, name: string): string | null {
    if (this.chance(likely)) return this.commit(name);
    this.unchanged.add(`${chat} ${card} ${round}`);
    return null;
  }

  /** Time goes by. Every minute the coordinator looks around. */
  pass(seconds: number): void {
    for (let left = seconds; left > 0; left -= 60) {
      this.now += Math.min(60, left);
      if (this.two && this.up) this.e.pcSeen('pc2', this.now);
      else if (this.two && this.now >= this.backAt) this.#back();
      this.e.tick(this.now);
      this.e.ownTurn(this.now);
      this.#clearWay();
      for (const job of this.e.overdue(this.now)) this.#reclaim(job);
    }
  }
  /** The second PC is back. Its helper sends what lies in the folders whose try has ended meanwhile. */
  #back(): void {
    this.up = true;
    this.e.pcSeen('pc2', this.now);
    this.count('second PC is back');
    for (const { chat, card, try: round } of this.#leftBehind.splice(0)) {
      const sha = this.save(chat, card, round, 0.7, 'late');
      if (!this.e.saveLate(chat, card, round, sha, this.now).ok) continue;
      if (sha) this.handedIn.add(sha);
      this.count(sha ? 'work of the second PC kept late' : 'nothing had changed on the second PC');
    }
  }
  #clearWay(): void {
    for (const { card, try: round } of this.e.inTheWay()) {
      const job = this.workOf(card),
        away = job && this.off(job.chat),
        saved = job && !away ? this.commit('way') : null;
      if (!this.e.clearWay(card, round, saved, this.now).ok) continue;
      if (saved) this.handedIn.add(saved);
      if (job) this.lost(job, !!away);
      this.count('work gave way to a repair');
    }
  }
  /** This chat no longer has its card and must hear that. */
  lost(job: JobRow, away: boolean): void {
    this.owe(job.chat, 'late', job.card, job.try);
    this.stopCheck(job.card);
    if (away) this.#leftBehind.push({ chat: job.chat, card: job.card, try: job.try });
  }
  #reclaim(job: JobRow): void {
    const what = job.card || job.about,
      away = this.off(job.chat);
    let saved: string | null = null;
    if (away) saved = UNKNOWN;
    else if (job.kind === 'work' && this.chance(0.8)) saved = this.commit('quiet');
    if (!away && this.chance(0.1)) {
      this.e.sign(job.chat, what, job.try, 0, this.now);
      this.count('sign of work just before the take-back');
    }
    if (!this.e.reclaim(job.chat, what, job.try, saved, this.now).ok) return;
    this.count(`quiet chat lost its ${job.kind}`);
    if (job.kind === 'test') this.testing.delete(job.chat);
    if (job.kind !== 'work') return;
    this.owe(job.chat, 'late', job.card, job.try);
    if (away) this.#leftBehind.push({ chat: job.chat, card: job.card, try: job.try });
    else if (saved) this.handedIn.add(saved);
    else this.unchanged.add(`${job.chat} ${job.card} ${job.try}`);
  }

  /** The check of one hand-in is over. */
  checkOver(): void {
    this.#afterClick();
    if (!this.checks.length) return;
    const { chat, card, try: round, sha } = this.checks.splice(this.below(this.checks.length), 1)[0]!;
    if (this.chance(0.04) && this.e.needsClick(chat, card, round, sha, '', this.now).ok) {
      this.handedIn.add(sha);
      this.owe(chat, 'click', card, round);
      this.count('new packages wait for a click');
      return;
    }
    const good = this.chance(0.75),
      end = good ? this.e.checkPassed(chat, card, round, sha, '', this.now) : this.e.checkFailed(chat, card, round, sha, 'red', this.now);
    if (!end.ok && end.code === 'OLD') {
      this.count('result of a stopped check ignored');
      return;
    }
    this.handedIn.add(sha);
    this.owe(chat, end.ok ? (good ? 'in' : 'failed') : 'over', card, round);
    this.count(end.ok ? (good ? 'check passed' : 'check failed') : 'five failed checks ended a try');
  }

  /** The owner has said yes, and the check that ran then is over. */
  #afterClick(): void {
    const running = this.e.db.list('select id from cards where click = 2 order by id');
    if (!running.length) return;
    const card = this.pick(running),
      end = this.pick(['passed', 'passed', 'passed', 'failed', 'lost'] as const);
    if (end === 'lost') this.e.askAgain(card, this.now);
    else if (!this.e.clicked(card, end, '', this.now).ok) throw new Error(`16: the check of ${card} counts for nothing`);
    if (end === 'passed') this.allowed.add(card);
    this.count(`check after the click: ${end}`);
  }

  /** One step of the merge line. */
  async line(calm: boolean): Promise<void> {
    const { db } = this.e;
    const built = db.all<{ id: number; card: string; candidate: string }>("select id, card, candidate from line where state = 'built'");
    const isRepair = (card: string): boolean => db.has('select 1 from cards where id = ? and repair = 1', card);
    if (built.length) {
      if (this.red && !(built.length === 1 && isRepair(built[0]!.card))) {
        this.e.mainBroken('red', this.now);
        this.count('main found broken');
        return;
      }
      const good = this.chance(calm ? 0.97 : 0.75),
        check = this.pick(this.e.needed(built[0]!.card).checks);
      if (good) for (const { candidate } of built) this.passed.add(candidate);
      this.e.lineResult(
        built.map(({ id }) => id),
        good,
        'red',
        this.now,
        check,
      );
      this.count(good ? 'merge line passed' : 'merge line failed');
      return;
    }
    const green = db.list("select card from line where state = 'green'");
    if (!green.length) {
      await this.e.lineBuild(this.repo, 1 + this.below(4), this.now);
      return;
    }
    const repairs = green.some(isRepair);
    if (!calm && this.chance(0.15)) {
      const own = this.repo.commit('own', this.repo.head);
      this.repo.log.push(own);
      this.passed.add(own);
      this.count('owner changed main');
    }
    if (!calm && this.chance(0.3)) {
      // The crash falls between moving main and noting it.
      const last = db.one<{ base: string; candidate: string }>("select base, candidate from line where state = 'green' order by id desc limit 1")!;
      if (!(await this.repo.contains(this.repo.head, last.candidate))) await this.repo.move(last.base, last.candidate);
      this.restart();
      this.count('crash while landing');
      return;
    }
    const planner = this.#planner();
    const landed = (await this.e.lineFinish(this.repo, this.now)) === 'landed';
    this.#nothingToRepair(planner);
    if (!landed) return;
    if (this.red && repairs) {
      this.red = false;
      this.count('main repaired');
    }
  }
  /** The coordinator tests a broken main again and again. */
  testAgain(): void {
    if (this.red && this.chance(0.012)) {
      this.red = false;
      this.count('main is fine again without a repair');
    }
    if (!this.red && this.e.db.number('broken') && this.chance(0.5)) {
      const planner = this.#planner();
      this.e.mainFine(this.now);
      this.#nothingToRepair(planner);
    }
  }
  /** Who is planning the repair of main. */
  #planner(): string {
    return this.e.db.list("select chat from jobs where kind = 'plan' and about = 'repair'")[0] ?? '';
  }
  #nothingToRepair(planner: string): void {
    if (!planner || this.e.db.number('broken')) return;
    this.owe(planner, 'fine', '', 0);
    this.count('main was fine before its repair was planned');
  }

  /** None of the files of this card has changed on `main` since this event. */
  untouched(card: string, since: number): boolean {
    const mine = pathsOf(this.e.db, card);
    const landed = this.e.db.list(
      "select key from card_files where kind = 'change' and card in (select card from events where type = 'card.done' and seq > ?)",
      since,
    );
    return !landed.some((file) => [...mine.change, ...mine.rely].some((own) => foldedClash(own, file)));
  }
}
