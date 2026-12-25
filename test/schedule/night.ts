// A night without the owner: "Keep going without me" is on, and an honest crew goes on by itself. In the end only that may be left for which rule by rule the owner is needed.
import { TIMES } from '../../src/coordinator/times.ts';
import type { CardRow, FeatureRow, PlanRow, RequestRow } from '../../src/coordinator/engine.ts';
import { whyItWaits } from '../../src/coordinator/rules/alone.ts';
import { allPaths, inEachOthersWay } from '../../src/coordinator/rules/cards.ts';
import { check } from './always.ts';
import { asks, finish } from './chats.ts';
import { isOver, picture } from './play.ts';
import { Run } from './run.ts';

export async function night(seed: number): Promise<Record<string, number>> {
  const run = new Run(seed);
  try {
    run.two = false;
    run.deck(run.below(8));
    for (let n = 3 + run.below(4); n > 0; n--) run.join();
    run.join('planner');
    for (const chat of run.chats) chat.lazy = false;
    for (let n = 1 + run.below(3); n > 0; n--) run.e.request(`goal ${n}`, run.chance(0.7), run.now);
    run.e.keepGoing(true, run.now);
    const { db } = run.e,
      good = run.pick([0.92, 0.92, 0.92, 0.5, 0.15]); // in some nights hardly anything goes right
    let quiet = 0;
    for (let last = ''; quiet < TIMES.park / 30 + 60 && !isOver(run);) {
      run.pass(30);
      for (const chat of run.chats) {
        if (chat.asleep) continue;
        if (!chat.job) asks(run, chat);
        else if (run.chance(0.2)) {
          const isPlan = chat.job.kind === 'plan';
          finish(run, chat, good)();
          if (!isPlan) chat.job = null;
        } else
          run.e.sign(
            chat.id,
            'card' in chat.job ? chat.job.card : 'about' in chat.job ? chat.job.about : 'feature' in chat.job ? chat.job.feature : '',
            'try' in chat.job ? chat.job.try : 0,
            0,
            run.now,
          );
      }
      run.checkOver();
      await run.line(true);
      check(run);
      const now = JSON.stringify([
        db.all('select id, state, try from cards'),
        db.all('select id, state from requests'),
        db.all('select id, state from plans'),
        db.all('select id, state, round from features'),
      ]);
      quiet = now === last ? quiet + 1 : 0;
      last = now;
      if (db.count('select count(*) from cards') > 400) throw new Error('19: the crew goes round in circles');
    }
    explain(run);
    run.count(`cards built without the owner`, db.count("select count(*) from cards where state = 'done'"));
    run.count('stages planned without the owner', db.count("select count(*) from requests where kind = 'stage'"));
    return run.counts;
  } finally {
    run.end();
  }
}

/** 19. Everything that is left must have a reason. */
function explain(run: Run): void {
  const { db } = run.e,
    board = run.e.asks(run.now);
  const wrong = (text: string): never => {
    throw new Error(`19: ${text}\n${picture(run)}`);
  };
  if (board.stages.length) wrong('a stage could be planned');
  if (board.planner || board.chats) wrong('a chat is missing');
  const plan = db.one<PlanRow>("select * from plans where state = 'waiting'");
  if (plan && !whyItWaits(db, plan)) wrong('a plan waits for no reason');
  if (plan) run.count(`left in the morning: a plan with ${whyItWaits(db, plan)}`);
  if (db.has("select 1 from features where state = 'test'") && !board.wake.length) wrong('nobody tries a finished feature');
  const requests = db.all<RequestRow>("select * from requests where state = 'open'");
  if (requests.length && !plan) wrong('a request is not planned');
  for (const feature of db.all<FeatureRow>("select * from features where state = 'broken'"))
    if (!requests.some((request) => request.feature === feature.id)) wrong(`nobody repairs ${feature.id}`);

  // A card may wait for the owner itself, or for another card that does.
  const cards = db.all<CardRow>("select * from cards where state not in ('done', 'replaced')"),
    paths = allPaths(db),
    waits = new Set<string>();
  for (const card of cards) {
    const reason =
      card.click === 1
        ? 'click'
        : board.stuck.includes(card.id)
          ? 'stuck'
          : card.held
            ? 'plan'
            : board.reviewer.includes(card.id)
              ? 'review'
              : card.state === 'stopped' && plan
                ? 'plan'
                : '';
    if (!reason) continue;
    waits.add(card.id);
    run.count(`left in the morning: a card that waits for the owner (${reason})`);
  }
  for (let before = -1; before !== waits.size;) {
    before = waits.size;
    for (const { id, state } of cards) {
      const needs = db.list('select needs from card_after where card = ?', id);
      if (
        needs.some((other) => waits.has(other)) ||
        (state === 'ready' && cards.some((other) => waits.has(other.id) && other.state === 'review' && inEachOthersWay(paths(id), paths(other.id))))
      )
        waits.add(id);
    }
  }
  const unexplained = cards.filter(({ id }) => !waits.has(id));
  if (unexplained.length && board.wake.length) run.count('left in the morning: a chat has to be woken');
  else if (unexplained.length) wrong(`${unexplained.map(({ id }) => id).join(', ')} could go on`);
  for (const goal of db.list('select distinct goal from later').map(Number)) {
    const open = cards.some((card) => card.of_goal === goal) || cards.length > run.chats.length || requests.some((request) => request.goal === goal);
    if (!open && !board.prototypes.includes(goal)) wrong(`goal ${goal} does not go on`);
  }
  if (isOver(run) || cards.length + requests.length === 0) run.count('nights that ended with everything built');
}
