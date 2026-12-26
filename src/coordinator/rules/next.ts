// The next job of a chat.
import { LIMITS, TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import type { Answer, CardRow, ChatRow, Job, JobRow, JobKind, Told, Waiting } from '../rows.ts';
import { settle } from './alone.ts';
import { allPaths, behindClick, cardOf, hasDeclined, inEachOthersWay, isFree, lock, locksNow, touch, waitingCards, type Paths } from './cards.ts';
import { hear, here, isLastReviewer, listens, mayReview, mayWork, online, reviewsWaiting, tooManyReviews, type Member } from './crew.ts';
import { mayTry, untried } from './features.ts';
import { nothingLeft, nothingYet, openIdeas, planWork, wontPlan } from './goals.ts';

/** One question for every need. Asked again, it gives the same job. told: what this chat has not heard yet about something it did. */
export function next(db: Db, id: string, now: number): Answer & { told: Told[] } {
  const chat = db.one<ChatRow>('select * from chats where id = ?', id);
  if (!chat || chat.removed) return { kind: 'removed', told: [] };
  const told = hear(db, id);
  return { ...answer(db, chat, now), told };
}

function answer(db: Db, chat: ChatRow, now: number): Answer {
  db.run('update chats set seen = ?, gone = 0, parked = 0 where id = ?', now, chat.id);
  const job = db.one<JobRow>('select * from jobs where chat = ?', chat.id);
  if (job) return asAnswer(db, job); // asking again is no sign of work
  if (chat.lost_jobs >= LIMITS.lost) {
    // It takes jobs and does nothing.
    db.run('update chats set lost_jobs = 0, lazy = 1, idle_since = null, parked = 1 where id = ?', chat.id);
    db.event(now, 'chat.no_work', '', chat.id);
    return { kind: 'park', why: 'no work' };
  }
  if (db.number('paused')) return wait(db, chat, 'paused', now);
  if (chat.role === 'planner') {
    settle(db, now);
    const about = planWork(db);
    if (about && !wontPlan(db, about, chat.id)) return deal(db, chat.id, 'plan', '', about, 0, now);
  }
  const crew = online(db, now),
    broken = !!db.number('broken');
  const review = reviewsWaiting(db).find((card) => mayReview(db, card, chat.id));
  if (review) return deal(db, chat.id, 'review', review.id, '', review.try, now);
  const feature = broken ? undefined : untried(db).find((built) => mayTry(db, built, chat.id, crew));
  if (feature) return deal(db, chat.id, 'test', '', feature.id, feature.round, now);
  if (nothingLeft(db)) {
    db.run('update chats set idle_since = null, parked = 1 where id = ?', chat.id);
    return { kind: 'done' };
  }
  if ((chat.role === 'crew' || (!broken && tooMuch(db, crew, now))) && (broken || !tooManyReviews(db, crew))) {
    const card = pickCard(db, chat.id, crew, now);
    if (card) return startWork(db, chat.id, card, now);
  }
  return wait(db, chat, whatFor(db), now);
}

function asAnswer(db: Db, job: JobRow): Job {
  if (job.kind === 'plan') return { kind: 'plan', about: job.about as `card:${string}` };
  if (job.kind === 'test') return { kind: 'test', feature: job.about, try: job.try, sha: job.sha };
  if (job.checking) return { kind: 'checking', card: job.card, try: job.try };
  const card = cardOf(db, job.card)!;
  return job.kind === 'work'
    ? { kind: 'work', card: card.id, try: job.try, from: card.resume_sha }
    : { kind: 'review', card: card.id, try: job.try, sha: card.sha! };
}

function deal(db: Db, chat: string, kind: JobKind, card: string, about: string, round: number, now: number): Job {
  const request = about.startsWith('request:') ? db.one<{ kind: string }>('select kind from requests where id = ?', Number(about.slice(8)))?.kind : '';
  const ideas = kind === 'plan' && (request === 'goal' || request === 'stage') ? openIdeas(db) : [];
  const id = db.add(
    'insert into jobs(chat, kind, card, about, ideas, try, since, last_sign, sha) values(?, ?, ?, ?, ?, ?, ?, ?, ?)',
    chat,
    kind,
    card,
    about,
    JSON.stringify(ideas),
    round,
    now,
    now,
    kind === 'test' ? db.text('main') : '',
  );
  if (card) db.run(`update cards set ${kind === 'work' ? 'worker' : 'reviewer'} = ?, dealt_at = ? where id = ?`, chat, now, card);
  db.run('update chats set idle_since = null, jobs_given = jobs_given + 1 where id = ?', chat);
  db.event(now, `${kind}.started`, card, chat, about);
  return asAnswer(db, db.one<JobRow>('select * from jobs where id = ?', id)!);
}

function startWork(db: Db, chat: string, card: CardRow, now: number): Job {
  db.run(
    "update cards set state = 'working', try = try + 1, sha = null, approver = null, reviewer = null, waiting_since = null, back_why = '' where id = ?",
    card.id,
  );
  lock(db, card.id);
  touch(db, card.id, chat);
  return deal(db, chat, 'work', card.id, '', card.try + 1, now);
}

/** The first card in plan order that can be open now and that this chat may take. A card that has waited long enough for a file keeps that file free. */
function pickCard(db: Db, chat: string, crew: Member[], now: number): CardRow | null {
  const broken = !!db.number('broken'),
    everybody = here(db, now),
    paths = allPaths(db),
    locks = locksNow(db), // read once for each question, not once for each card
    waiting = waitingCards(db),
    waitsForOwner = behindClick(db, locks),
    reserved: Paths[] = [];
  for (const card of db.all<CardRow>("select * from cards where state = 'ready' and held = 0 order by ord, rowid")) {
    const mine = paths(card.id),
      free = isFree(card.id, mine, locks),
      patient = card.waiting_since !== null && now - card.waiting_since > TIMES.patience && !waitsForOwner(card.id, mine);
    if (card.own) {
      if (!free && patient) reserved.push(mine);
      continue;
    }
    if ((broken && !card.repair) || waiting.has(card.id)) continue;
    const others = (): boolean =>
      crew.some(
        (member) => member.role === 'crew' && member.id !== chat && !hasDeclined(db, card.id, member.id, 'work') && mayWork(db, card.id, member.id, everybody),
      );
    const inTheWay = reserved.some((other) => inEachOthersWay(mine, other));
    if (free && !inTheWay && !hasDeclined(db, card.id, chat, 'work') && mayWork(db, card.id, chat, everybody)) return card;
    if (card.waiting_since === null) db.run('update cards set waiting_since = ? where id = ?', now, card.id);
    // If somebody else has the file, it keeps its place. If this chat may not take it, only if another one here can.
    if (patient && (!free || (!inTheWay && others()))) reserved.push(mine);
  }
  return null;
}

/** Can more cards be open now than the chats without a job will take? Then the planner takes one too. */
function tooMuch(db: Db, crew: Member[], now: number): boolean {
  const idle = crew.filter((chat) => chat.role === 'crew' && !chat.busy && listens(chat, now)).length,
    paths = allPaths(db),
    locks = locksNow(db),
    waiting = waitingCards(db),
    together: Paths[] = [];
  for (const { id } of db.all<CardRow>("select * from cards where state = 'ready' and held = 0 and own = 0 order by ord, rowid")) {
    const mine = paths(id);
    if (waiting.has(id) || !isFree(id, mine, locks) || together.some((other) => inEachOthersWay(mine, other))) continue;
    together.push(mine);
  }
  return together.length > idle;
}

/** What a waiting chat is told. */
function whatFor(db: Db): Waiting {
  if (nothingYet(db)) return 'start';
  if (db.has("select 1 from cards where state in ('ready', 'working', 'review', 'merging') and held = 0")) return 'cards';
  if (db.has("select 1 from plans where state = 'waiting'")) return 'plan';
  return db.has("select 1 from features where state = 'try'") ? 'trying' : 'cards';
}

/** Since when it waits counts, not how often it asks. After three hours it may stop, unless nobody else could review an open card. */
function wait(db: Db, chat: ChatRow, why: Waiting, now: number): Answer {
  if (chat.idle_since === null) db.run('update chats set idle_since = ? where id = ?', now, chat.id);
  if (chat.idle_since === null || now - chat.idle_since < TIMES.park || isLastReviewer(db, chat.id, online(db, now))) return { kind: 'wait', why };
  db.run('update chats set idle_since = null, parked = 1 where id = ?', chat.id);
  return { kind: 'park', why: 'idle' };
}
