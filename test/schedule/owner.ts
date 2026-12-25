// What the owner of the random test does: anything at any time in the wild part, and later only what the board asks for.
import type { Asks, CardRow, FeatureRow } from '../../src/coordinator/engine.ts';
import { asks as question } from './chats.ts';
import type { Run } from './run.ts';

const MOST_WISHES = 6;

export class Owner {
  readonly #run: Run;
  #wishes = 0;

  constructor(run: Run) {
    this.#run = run;
  }

  // ---- single answers ----
  plan(): void {
    const run = this.#run;
    if (!run.e.db.has("select 1 from plans where state = 'waiting'")) return;
    if (run.chance(0.75)) {
      const result = run.e.approvePlan(run.now);
      if (!result.ok) throw new Error(`11: a plan went stale while it waited: ${result.problems?.join(' ')}`);
      run.count('plan approved');
    } else {
      run.e.answerPlan('Not like this.', run.now);
      run.count('plan sent back');
    }
  }
  commands(plan: number): void {
    const run = this.#run,
      yes = run.chance(0.9);
    if (run.e.acceptCommands(plan, yes, run.now).ok) run.count(`new commands ${yes ? 'accepted' : 'refused'}`);
  }
  click(card: string): void {
    const run = this.#run,
      yes = run.chance(0.8);
    if (!(yes ? run.e.allow(card, [], run.now) : run.e.clicked(card, 'refused', '', run.now)).ok) return;
    run.count(`click: ${yes ? 'allowed' : 'refused'}`);
  }
  feature(id: string, likely: number): void {
    const run = this.#run,
      works = this.#wishes >= MOST_WISHES || run.chance(likely),
      { round } = run.e.db.one<FeatureRow>('select * from features where id = ?', id)!;
    if (!run.e.feature(id, works, 'what I saw', run.now).ok) return;
    if (works) run.works.add(`${id} ${round}`);
    else this.#wishes++;
    run.count(works ? 'owner says "Works"' : 'owner says "Doesn\'t work"');
  }
  wish(): void {
    const run = this.#run;
    if (this.#wishes >= MOST_WISHES) return;
    this.#wishes++;
    const n = run.number();
    if (run.chance(0.6)) {
      run.e.request(`goal ${n}`, run.chance(0.7), run.now);
      run.count('owner has a new goal');
    } else {
      run.e.report(`problem ${n}`, [], '', run.now);
      run.count('owner reports a problem');
    }
  }
  later(goal: number): void {
    const run = this.#run;
    if (run.chance(0.25)) {
      run.e.dropLater(goal, run.chance(0.5) ? 0 : null, run.now);
      run.count('owner takes something off the list for later');
    } else if (run.e.nextStage(goal, '', run.now).ok) run.count('owner lets the next stage be planned');
  }
  review(id: string): void {
    const run = this.#run;
    if (run.e.ownerJudge(id, run.chance(0.9) ? 'approve' : 'changes', '', run.now).ok) run.count('owner reviewed');
  }
  /** The switch: "Ask me each time" or "Keep going without me". */
  switches(on = !this.#run.e.db.number('alone')): void {
    if (this.#run.e.keepGoing(on, this.#run.now).ok) this.#run.count(on ? '"Keep going without me"' : '"Ask me each time"');
  }

  /** Something at any time, asked for or not. */
  anything(): void {
    const run = this.#run,
      { db } = run.e,
      cards = db.all<CardRow>('select * from cards'),
      card = cards.length ? run.pick(cards) : undefined,
      goals = db.all<{ goal: number }>('select distinct goal from later').map(({ goal }) => goal);
    const what = run.below(12);
    if (what === 0 && this.#wishes < 4) this.wish();
    if (what === 1) for (const id of db.list('select id from cards where click = 1')) this.click(id);
    if (what === 2) for (const id of db.list('select id from features')) if (run.chance(0.4)) this.feature(id, 0.6);
    if (what === 3 && goals.length) this.later(run.pick(goals));
    if (what === 4) this.switches();
    if (what === 5 && card) this.review(card.id);
    if (what === 6 && card) this.#takeBack(card);
    if (what === 7 && card && run.e.drop(card.id, run.now).ok) run.count('owner dropped a card');
    if (what === 8) this.#ownChanges();
    if (what === 9) this.#pause();
    if (what === 10) for (const { id } of db.all<{ id: number }>("select id from plans where commands = 'waiting'")) this.commands(id);
    if (what === 11) {
      run.e.idea(`idea ${run.number()}`, run.now);
      if (run.chance(0.2) && this.#wishes < 4 && run.e.planIdeas([db.count('select max(id) from ideas')], run.now).ok) this.#wishes++;
      const open = db.all<{ id: number }>("select id from requests where state = 'open'");
      if (open.length && run.chance(0.2) && run.e.dropRequest(run.pick(open).id, run.now).ok) run.count('owner dropped a request');
      if (open.length && run.chance(0.4)) this.#otherWords(run.pick(open).id);
    }
  }
  #otherWords(id: number): void {
    const run = this.#run,
      { db } = run.e,
      busy = db.has(
        "select 1 from jobs where kind = 'plan' and about = ? union select 1 from plans where state = 'waiting' and about = ?",
        `request:${id}`,
        `request:${id}`,
      );
    if (!run.e.changeRequest(id, `other words ${run.number()}`, run.now).ok) return;
    run.changed.set(id, db.count('select coalesce(max(id), 0) from plans'));
    run.count(busy ? 'owner changed a goal while it was being planned' : 'owner changed a goal');
  }
  #takeBack(card: CardRow): void {
    const run = this.#run,
      job = run.workOf(card.id),
      away = !!job && run.off(job.chat),
      saved = job && !away && run.chance(0.6) ? run.commit('back') : null;
    const result = run.e.takeBack(card.id, saved, run.now);
    if (!result.ok) return run.count(`take back refused: ${result.code}`);
    if (saved) run.handedIn.add(saved);
    else if (job?.checking) run.handedIn.add(job.sha);
    if (job) run.lost(job, away);
    run.count('owner took a card back');
  }
  #ownChanges(): void {
    const run = this.#run,
      result = run.e.land([run.commit('own')], [run.aFile()], run.chance(0.5), run.now);
    run.count(result.ok ? (result.note === 'waits' ? 'own changes wait for a file' : 'owner sent in own changes') : 'owner told that a card holds the file');
  }
  /** While the crew is paused nobody gets a job that it does not already have. */
  #pause(): void {
    const run = this.#run;
    run.e.pause(true, run.now);
    for (const chat of run.chats) {
      if (chat.asleep || run.off(chat.id)) continue;
      const had = run.e.db.count('select count(*) from jobs');
      run.ask(chat.id);
      if (run.e.db.count('select count(*) from jobs') > had) throw new Error('a paused crew got work');
    }
    run.e.pause(false, run.now);
    run.count('crew paused and resumed');
  }

  /** One thing that the board asks for. Returns false if it asks for nothing that this owner can do. */
  helps(asks: Asks): boolean {
    const run = this.#run,
      cards = run.e.db.count('select count(*) from cards');
    const can: (() => void)[] = [];
    if (asks.plan) can.push(() => this.plan());
    if (asks.commands) can.push(() => this.commands(asks.commands!));
    for (const card of asks.clicks) can.push(() => this.click(card));
    if (asks.note) can.push(() => this.#note());
    for (const id of asks.features) can.push(() => this.feature(id, 0.75));
    for (const goal of [...asks.prototypes, ...asks.stages]) can.push(() => (cards > 120 ? void run.e.dropLater(goal, null, run.now) : this.later(goal)));
    for (const id of asks.stuck) can.push(() => (run.chance(0.5) && run.e.drop(id, run.now).ok ? run.count('owner dropped a stuck card') : this.#cutAgain(id)));
    if (asks.wake.length) can.push(() => asks.wake.forEach((id) => this.#wake(id)));
    if (asks.planner) can.push(() => (run.join('planner'), run.count('board asked for a planner')));
    if (asks.chats) can.push(() => (run.join(), run.count('board asked for a chat')));
    for (const id of asks.reviewer) can.push(() => (run.chance(0.5) ? this.review(id) : (run.join(), run.count('board asked for a reviewer'))));
    if (!can.length) return false;
    run.pick(can)();
    return true;
  }
  #note(): void {
    const run = this.#run;
    run.e.noteDone(run.now);
    if (run.chance(0.5)) {
      run.red = false;
      run.e.mainFine(run.now);
    }
    run.count('owner did what a note asked for');
  }
  #cutAgain(card: string): void {
    this.#run.e.cutAgain(card, this.#run.now);
    this.#run.count('owner lets a stuck card be cut again');
  }
  #wake(id: string): void {
    const run = this.#run,
      chat = run.chats.find((one) => one.id === id);
    if (chat && !run.off(id)) {
      chat.asleep = false;
      question(run, chat);
      return run.count('owner wakes a chat');
    }
    // 17. The board never names a chat whose PC is away.
    if (chat && run.e.pcsAway(run.now).includes('pc2')) throw new Error(`17: the board names ${id}, whose PC is away`);
    run.e.chatGone(id, run.now);
    run.chats = run.chats.filter((one) => one !== chat);
    run.count('owner says that a chat is gone');
  }
}
