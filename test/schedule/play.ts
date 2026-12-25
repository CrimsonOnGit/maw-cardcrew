// The random test plays a project in two parts: first anything can happen at any time, then everybody works honestly until all is finished.
import { UNKNOWN } from '../../src/coordinator/engine.ts';
import { TIMES } from '../../src/coordinator/times.ts';
import { check } from './always.ts';
import { asks, finish, givesBack, handIn, needsFile, signOfWork } from './chats.ts';
import { Owner } from './owner.ts';
import { Run, type Player } from './run.ts';
import { disturb, strange } from './strange.ts';

const HOUR = 3600;
/** What the board can ask for so that the work goes on. The rest is good to know. */
const WAITED_FOR = ['plan', 'commands', 'clicks', 'note', 'prototypes', 'features', 'stages', 'stuck', 'wake', 'planner', 'chats', 'reviewer'] as const;

export async function play(seed: number, steps: number): Promise<Record<string, number>> {
  const run = new Run(seed);
  try {
    const owner = new Owner(run);
    run.deck(run.chance(0.85) ? 3 + run.below(16) : 0);
    const crew = 1 + run.below(6);
    for (let n = 0; n < crew; n++) run.join();
    if (run.chance(0.8)) run.join('planner');
    if (run.chance(0.7)) owner.wish();
    if (run.chance(0.4)) owner.switches(true);
    disturb(run, () => {
      between(run, owner);
      check(run);
    });
    check(run);
    for (let n = 0; n < steps; n++) {
      await wild(run, owner);
      check(run);
      if (run.chance(0.25)) strange(run);
      check(run);
    }
    run.calm = true;
    await calm(run, owner);
    run.count(`crew of ${crew}`);
    return run.counts;
  } finally {
    run.end();
  }
}

/** What happens while git is at work for the merge line. */
function between(run: Run, owner: Owner): void {
  const there = run.chats.filter((chat) => !run.off(chat.id)),
    what = run.random();
  run.count('something while git was at work');
  if (what < 0.1) run.pass(run.below(200));
  else if (what < 0.2) run.checkOver();
  else if (what < 0.3) owner.anything();
  else if (what < 0.35) owner.plan();
  else if (what < 0.5) strange(run);
  else if (there.length) (run.chance(0.5) ? asks : endJob)(run, run.pick(there));
}

/** One step in which anything can happen. */
async function wild(run: Run, owner: Owner): Promise<void> {
  run.pass(run.below(240));
  run.testAgain();
  if (run.two && run.up && run.chance(0.012)) {
    run.up = false;
    run.backAt = run.now + 60 * Math.floor(1 + run.random() * run.random() * 120);
    run.count('second PC away');
  }
  if (run.chance(0.35)) run.checkOver();
  if (!run.chats.length) run.join();
  const there = run.chats.filter((chat) => !run.off(chat.id));
  if (!there.length) return run.line(false);
  const chat = run.pick(there);
  if (chat.asleep && run.chance(0.8)) return run.line(false);
  if (chat.lazy && run.chance(0.9)) {
    asks(run, chat);
    return run.line(false);
  }
  const what = run.random();
  if (what < 0.36) asks(run, chat);
  else if (what < 0.38) handsInAgain(run);
  else if (what < 0.62) endJob(run, chat);
  else if (what < 0.65) signOfWork(run, chat);
  else if (what < 0.68) needsFile(run, chat);
  else if (what < 0.71) chat.job && (chat.job.kind !== 'plan' || run.chance(0.2)) && givesBack(run, chat);
  else if (what < 0.74) {
    run.pass(TIMES.quiet + 120);
    run.count('long silence');
  } else if (what < 0.75) leaves(run, chat);
  else if (what < 0.79) run.late.length && run.late.splice(run.below(run.late.length), 1)[0]!();
  else if (what < 0.81) {
    run.restart();
    run.count('restart');
  } else if (what < 0.82) sleeps(run);
  else if (what < 0.827) run.red = true;
  else if (what < 0.8275 && run.two && run.e.db.has("select 1 from pcs where id = 'pc2'")) run.removePc();
  else if (what < 0.84) owner.plan();
  else if (what < 0.9) owner.anything();
  else await run.line(false);
}

/** A chat goes on working while its check runs, and hands in once more. */
function handsInAgain(run: Run): void {
  const running = run.checks.filter((one) => !run.off(one.chat) && run.isIn(one.chat));
  if (!running.length) return;
  const { chat, card, try: round } = run.pick(running);
  handIn(run, chat, card, round, run.commit('w'), false);
}

/** It finishes its job, or its message is on its way for a long time, or it arrives twice. */
function endJob(run: Run, chat: Player): void {
  if (!chat.job) return;
  const done = finish(run, chat, 0.7),
    isPlan = chat.job.kind === 'plan';
  if (!isPlan && run.chance(0.25)) {
    run.late.push(done);
    run.count('message delayed');
    if (run.chance(0.5)) done();
  } else done();
  if (!isPlan) chat.job = null;
}

function leaves(run: Run, chat: Player): void {
  if (run.chats.length < 2) return;
  run.chats = run.chats.filter((one) => one !== chat);
  const how = run.pick(['silently', 'gone', 'removed']);
  if (how === 'gone') run.e.chatGone(chat.id, run.now);
  if (how === 'removed') {
    const job = run.e.db.one<{ card: string }>("select card from jobs where kind = 'work' and chat = ?", chat.id),
      saved = job ? (run.off(chat.id) ? UNKNOWN : run.chance(0.7) ? run.commit('left') : null) : null;
    run.e.removeChat(chat.id, saved, run.now);
    if (saved && saved !== UNKNOWN) run.handedIn.add(saved);
    if (chat.job) finish(run, chat, 0.9)(); // its command was on the way
  }
  run.count(`chat left: ${how}`);
}

/** The PC slept, and a chat asks before the coordinator has looked around. */
function sleeps(run: Run): void {
  const jobs = (): number => run.e.db.count("select count(*) from jobs where kind in ('work', 'review')"),
    before = jobs();
  run.now += HOUR * (1 + run.below(8));
  const there = run.chats.filter((chat) => !run.off(chat.id));
  if (there.length) asks(run, run.pick(there));
  else run.e.tick(run.now);
  if (jobs() < before) throw new Error('10: a job was lost while the PC slept');
  run.count('PC slept');
}

/** Everybody works honestly and stops when told to. The owner looks at the board now and then, or not at all for a whole night, and does only what it asks for. */
async function calm(run: Run, owner: Owner): Promise<void> {
  const { db } = run.e;
  for (const chat of run.chats) chat.lazy = false;
  if (run.two && run.chance(0.15)) {
    run.up = false;
    run.backAt = Infinity;
    run.count('second PC switched off for good');
  } else if (!run.up) run.backAt = Math.min(run.backAt, run.now + HOUR);
  let night = 0,
    last = '',
    quiet = 0,
    useless = 0;
  for (let round = 0; !isOver(run); round++) {
    if (round > 12000) throw new Error('8: it never ends');
    run.pass(30);
    run.testAgain();
    for (const chat of [...run.chats]) {
      if (chat.asleep || run.off(chat.id)) continue;
      if (!chat.job) asks(run, chat);
      else if (run.chance(0.15)) {
        const isPlan = chat.job.kind === 'plan';
        finish(run, chat, 0.95)();
        if (!isPlan) chat.job = null;
      } else signOfWork(run, chat);
    }
    if (run.chance(0.5)) run.checkOver();
    await run.line(true);
    await run.line(true);
    check(run);

    const board = run.e.asks(run.now);
    if (!night && run.chance(0.002)) {
      night = 960;
      owner.switches(run.chance(0.8));
      run.count('a night without the owner');
    }
    let helped = false;
    if (night) night--;
    else if (run.chance(0.08)) helped = owner.helps(board);
    if (db.count('select count(*) from cards') > 400) throw new Error('8: the planner goes round in circles');
    const now = JSON.stringify([
      db.all('select id, state, try, fails, click, held from cards'),
      db.all('select id, state from requests'),
      db.all('select id, state, commands from plans'),
      db.all('select id, state, round from features'),
      db.count('select count(*) from later'),
    ]);
    const wants = WAITED_FOR.some((what) => (Array.isArray(board[what]) ? board[what].length : board[what]));
    useless = now !== last ? 0 : useless + (helped ? 1 : 0);
    quiet = now === last && !wants ? quiet + 1 : 0;
    last = now;
    if (quiet > 360) throw new Error(`8: nothing moved for 3 hours and the board asks for nothing\n${picture(run)}`);
    if (useless > 60) throw new Error(`8: the owner does what the board asks and nothing changes\n${picture(run)}`);
  }
  // 13. Now everybody who asks hears that all is finished. If nothing was ever asked for, they wait for the first goal.
  if (db.number('broken') || !db.has('select 1 from requests union select 1 from cards')) return;
  for (const chat of run.chats) {
    if (chat.asleep || run.off(chat.id)) continue;
    asks(run, chat);
    if (!chat.asleep || chat.job) throw new Error(`13: ${chat.id} does not hear that all is finished\n${picture(run)}`);
  }
}
export const isOver = (run: Run): boolean =>
  !run.e.db.has("select 1 from cards where state not in ('done', 'replaced')") &&
  !run.e.db.has("select 1 from requests where state = 'open'") &&
  !run.e.db.has("select 1 from plans where state = 'waiting'") &&
  !run.e.db.has('select 1 from later') &&
  !run.e.db.has("select 1 from features where state <> 'works'");

/** Everything that helps to understand why nothing moves. */
export function picture(run: Run): string {
  const { db } = run.e;
  return JSON.stringify(
    {
      asks: run.e.asks(run.now),
      now: run.now,
      cards: db.all(
        "select id, state, try, fails, held, click, guarded, repair, own, recut, back_why, waiting_since from cards where state not in ('done', 'replaced')",
      ),
      jobs: db.all('select * from jobs'),
      requests: db.all("select * from requests where state = 'open'"),
      plans: db.all("select id, about, state from plans where state in ('waiting', 'note')"),
      features: db.all("select * from features where state <> 'works'"),
      later: db.all('select * from later'),
      settings: db.all('select * from settings'),
      declined: db.all('select * from declined'),
      chats: db.all('select id, role, pc, seen, idle_since, parked, gone, removed from chats'),
      players: run.chats,
    },
    null,
    1,
  );
}
