// What the owner is needed for.
import { TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import type { About, CardRow, FeatureRow, PlanRow } from '../rows.ts';
import { settle } from './alone.ts';
import { allPaths, hasDeclined, inEachOthersWay, isFree, locksNow, waitingCards, type Paths } from './cards.ts';
import { pcsAway } from './chats.ts';
import { here, known, listens, mayReview, mayWork, online, reviewsWaiting, tooManyReviews, type Member } from './crew.ts';
import { mayTry, untried } from './features.ts';
import { givenUp, ideasWait, offers, planWork, wontPlan } from './goals.ts';
import { waitingPlan } from './plans.ts';

export interface Asks {
  /** The plan that waits for an answer. */
  plan: number | null;
  /** An approved plan whose new commands wait for a yes. */
  commands: number | null;
  /** What a planner should do next. */
  planJob: About | null;
  /** Why planners gave that job back. */
  reasons: string[];
  /** Cards that wait for a click: new packages, or a protected file. */
  clicks: string[];
  /** The plan that says what the owner has to do outside the project. */
  note: number | null;
  /** Goals whose prototype is ready, features to try, and goals whose next stage can be planned. */
  prototypes: number[];
  features: string[];
  stages: number[];
  /** What failed again and again: stopped cards that wait for the owner, and stopped cards for which a stronger model may help. */
  stuck: string[];
  stronger: string[];
  /** Chats that have something to do but were told to stop or fell silent. */
  wake: string[];
  /** No chat may do these jobs: a planner is missing, a chat is missing, or the owner has to review. */
  planner: boolean;
  chats: boolean;
  reviewer: string[];
  /** Cards that one chat has had for more than two hours, and chats that took jobs and did nothing. */
  slow: string[];
  lazy: string[];
  /** Chats with a job that have given no sign of work for a while. Nobody but the owner can see what stands in them. */
  silent: string[];
  /** PCs without a report for more than five minutes. */
  pcs: string[];
  /** Files in the owner's folder that somebody changed. */
  edits: string[];
  /** Things that only the owner can do. */
  list: { id: number; text: string }[];
  /** How many ideas are open while nothing else is left to plan. */
  ideas: number;
}

export function asks(db: Db, now: number): Asks {
  settle(db, now);
  const planJob = planWork(db),
    paused = !!db.number('paused');
  const { stages, prototypes } = paused ? { stages: [], prototypes: [] } : offers(db, now);
  return {
    plan: waitingPlan(db)?.id ?? null,
    commands: db.one<PlanRow>("select id from plans where state = 'approved' and commands = 'waiting' order by id limit 1")?.id ?? null,
    planJob,
    reasons: db.list("select text from declined where kind = 'plan' and card = ?", `PLAN:${planJob}`),
    clicks: db.list('select id from cards where click = 1 order by ord, rowid'),
    note: db.number('note') || null,
    prototypes,
    features: db.all<FeatureRow>("select id from features where state = 'try' order by rowid").map(({ id }) => id),
    stages,
    stuck: givenUp(db),
    stronger: db.list("select id from cards where state = 'stopped' and recut > 0 order by ord, rowid"),
    ...(paused ? { wake: [], planner: false, chats: false, reviewer: [] } : missing(db, planJob, now)),
    slow: db.list("select card from jobs where kind = 'work' and checking = 0 and since < ?", now - TIMES.slow),
    lazy: db.list('select id from chats where lazy = 1 and parked = 1 and gone = 0'),
    silent: silent(db, now),
    pcs: pcsAway(db, now, TIMES.pcMissed),
    edits: db.list("select path from edits where state = 'open' order by path"),
    list: db.all<{ id: number; text: string }>('select id, text from owner_list where done = 0 order by id').map((item) => ({ ...item })),
    ideas: ideasWait(db),
  };
}

function silent(db: Db, now: number): string[] {
  const away = new Set(pcsAway(db, now));
  return db
    .all<{ chat: string; pc: string }>(
      'select j.chat, c.pc from jobs j join chats c on c.id = j.chat where j.checking = 0 and j.last_sign < ?',
      now - TIMES.look,
    )
    .filter(({ pc }) => !away.has(pc))
    .map(({ chat }) => chat);
}

/** For every job that nobody has, somebody of its own is looked for, so that after a new request the whole crew comes back and not just one chat. */
function missing(db: Db, planJob: About | null, now: number): Pick<Asks, 'wake' | 'planner' | 'chats' | 'reviewer'> {
  const everybody = known(db, now),
    wake = new Set<string>(),
    used = new Set<string>();
  /** Best is a chat without a job that is asking right now. Otherwise one is woken. If all of them are busy, one of them will get to it. */
  const somebody = (able: Member[]): boolean => {
    const idle = able.filter((chat) => !chat.busy && !used.has(chat.id));
    const best = idle.find((chat) => listens(chat, now)) ?? idle[0];
    if (best) {
      used.add(best.id);
      if (!listens(best, now)) wake.add(best.id);
    }
    return able.length > 0;
  };
  const broken = !!db.number('broken'),
    crew = online(db, now),
    reviewer: string[] = [];
  const planner = !!planJob && !somebody(everybody.filter((chat) => chat.role === 'planner' && !wontPlan(db, planJob, chat.id)));
  for (const card of reviewsWaiting(db)) if (!somebody(everybody.filter((chat) => mayReview(db, card, chat.id)))) reviewer.push(card.id);
  if (!broken) for (const feature of untried(db)) somebody(everybody.filter((chat) => mayTry(db, feature, chat.id, crew)));
  let chats = false;
  if (broken || !tooManyReviews(db, crew)) {
    const paths = allPaths(db),
      locks = locksNow(db),
      waiting = waitingCards(db),
      around = here(db, now),
      together: Paths[] = []; // only cards that could be open at the same time
    for (const card of db.all<CardRow>("select * from cards where state = 'ready' and held = 0 and own = 0 order by ord, rowid")) {
      const mine = paths(card.id);
      if ((broken && !card.repair) || waiting.has(card.id) || !isFree(card.id, mine, locks) || together.some((other) => inEachOthersWay(mine, other))) continue;
      together.push(mine);
      const able = everybody.filter((chat) => chat.role === 'crew' && !hasDeclined(db, card.id, chat.id, 'work') && mayWork(db, card.id, chat.id, around));
      if (!somebody(able)) chats = true;
    }
  }
  return { wake: [...wake], planner, chats, reviewer };
}
