// Plans: who may send one, what it may touch, and what changes when it counts.
import type { Card, Joined } from '../../shared/plan-types.ts';
import type { Db } from '../db.ts';
import { no, type CardRow, type JobRow, type PlanBody, type PlanRow, type Result } from '../rows.ts';
import { addCard, cardOf, letGo } from './cards.ts';
import { notLazy } from './crew.ts';
import { stopTest } from './features.ts';
import { breakage, laterOf, requestOf, setLater } from './goals.ts';
import { countFirstCheck } from './needed.ts';
import { comesFrom, placeAfter, placesFor } from './places.ts';

export const waitingPlan = (db: Db): PlanRow | undefined => db.one<PlanRow>("select * from plans where state = 'waiting'");
export const bodyOf = (plan: PlanRow): PlanBody => JSON.parse(plan.body) as PlanBody;
const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];
const refused = (problems: string[]): Result => ({ ok: false, code: 'PROBLEMS', problems });

// ---- what a plan does to the cards that are there ----

/** Old cards that end with this plan. */
const endsWith = (plan: PlanBody): Set<string> => new Set([...plan.news.map((card) => card.replaces).filter(Boolean), ...plan.drop]);
/** Old cards that it touches in any way. Nobody gets them before the owner has answered. */
const holds = (plan: PlanBody): string[] => unique([...endsWith(plan), ...plan.more.map((entry) => entry.id)]);

/** Who waits for whom once this plan counts. Whoever waited for a card that ends waits for those that take over from it. */
function waitsAfter(db: Db, plan: PlanBody): Map<string, string[]> {
  const gone = endsWith(plan);
  const forward = (ids: string[]): string[] =>
    unique(ids.flatMap((id) => (gone.has(id) ? plan.news.filter((card) => card.replaces === id).map((card) => card.id) : [id])));
  const waits = new Map<string, string[]>();
  for (const id of db.list("select id from cards where state <> 'replaced' order by ord, rowid")) {
    if (gone.has(id)) continue;
    const more = plan.more.filter((entry) => entry.id === id).flatMap((entry) => entry.after);
    waits.set(id, forward([...db.list('select needs from card_after where card = ? order by rowid', id), ...more]));
  }
  for (const card of plan.news) waits.set(card.id, forward(card.after));
  return waits;
}

function hasCircle(waits: Map<string, string[]>): boolean {
  const seen = new Map<string, 'open' | 'closed'>();
  const visit = (id: string): boolean => {
    if (seen.has(id)) return seen.get(id) === 'open';
    seen.set(id, 'open');
    if ((waits.get(id) ?? []).some(visit)) return true;
    seen.set(id, 'closed');
    return false;
  };
  return [...waits.keys()].some(visit);
}

/** Why a plan cannot count as the cards stand now. It is looked at when it arrives and again at the yes, because the crew goes on working meanwhile. */
function problemsNow(db: Db, plan: PlanBody, repairs: boolean, forBreakage: number): string[] {
  const cards = new Map(db.all<CardRow>('select * from cards').map((card) => [card.id, card])),
    problems: string[] = [],
    taken = new Set([...cards.keys()].map((id) => id.toLowerCase())); // on Windows two folders cannot differ only in upper and lower case
  if (!plan.news.length && !plan.drop.length) problems.push('There are no cards.');
  for (const { id } of plan.news) {
    if (taken.has(id.toLowerCase())) problems.push(`${id}: this number is taken. Use a new one.`);
    taken.add(id.toLowerCase());
  }
  for (const id of holds(plan)) {
    const card = cards.get(id);
    if (!card || card.own) problems.push(`${id}: this card does not exist.`);
    else if (['working', 'review', 'merging'].includes(card.state)) problems.push(`${id}: a chat is working on it. Leave it as it is.`);
    else if (card.state === 'done') problems.push(`${id}: it is finished. Leave it as it is.`);
    else if (card.state === 'replaced') problems.push(`${id}: it was already replaced.`);
  }
  for (const id of plan.drop) if (plan.news.some((card) => card.replaces === id)) problems.push(`${id}: a card cannot be dropped and taken over.`);
  const waits = waitsAfter(db, plan);
  for (const [id, needs] of waits)
    for (const need of needs) if (!waits.has(need) || cards.get(need)?.own) problems.push(`${id}: it waits for ${need}, which does not exist.`);
  // While `main` is broken only repairs are worked on, so a repair that waits for ordinary work would wait for ever.
  if (forBreakage && forBreakage === breakage(db)) {
    const isRepair = (card: Card): boolean => repairs || !!cards.get(card.replaces)?.repair;
    const fine = new Set([
      ...[...cards.values()].filter((card) => card.repair || card.state === 'done').map((card) => card.id),
      ...plan.news.filter(isRepair).map((card) => card.id),
    ]);
    for (const card of plan.news.filter(isRepair))
      for (const need of waits.get(card.id)!) if (!fine.has(need)) problems.push(`${card.id}: it repairs the project, so it cannot wait for ${need}.`);
  }
  if (hasCircle(waits)) problems.push('Cards would wait for each other in a circle.');
  return problems;
}

/** The goal that a plan belongs to, or null for a repair of the project itself. */
function goalOf(db: Db, about: string): number | null {
  if (about.startsWith('card:')) return cardOf(db, about.slice(5))?.of_goal ?? null;
  return requestOf(db, about)?.goal ?? null;
}

function addNews(db: Db, plan: PlanBody, about: string, forBreakage: number, byItself: boolean): void {
  const waits = waitsAfter(db, plan),
    goal = goalOf(db, about),
    from = comesFrom(db, about),
    places = placesFor(db, about, plan.news.length);
  plan.news.forEach((card, n) => {
    const old = card.replaces ? cardOf(db, card.replaces) : undefined;
    const repairs = forBreakage > 0 && forBreakage === breakage(db) && (about === 'repair' || !!old?.repair);
    addCard(db, {
      id: card.id,
      ord: old ? placeAfter(db, old.ord, n, plan.news.length) : places[n]!,
      module: card.module ?? '', // a plan from an earlier version has none
      request: old ? old.request : from.request,
      version: old ? old.version : from.version,
      title: card.title,
      feature: card.feature,
      goal: card.goal,
      context: card.context,
      why: card.why,
      bug: card.bug ? JSON.stringify(card.bug) : '',
      check_cmd: card.check,
      proof_cmd: card.proof?.run ?? '',
      proof_text: card.proof?.expect ?? '',
      of_goal: old?.of_goal ?? goal,
      repair: repairs ? 1 : 0,
      guarded: byItself && plan.guarded.includes(card.id) ? 1 : 0,
      recut: old ? old.recut + (old.state === 'stopped' ? 1 : 0) : 0,
      resume_sha: old?.resume_sha ?? null,
      change: card.change,
      rely_on: card.rely_on,
      after: waits.get(card.id)!,
      done_when: card.done_when,
    });
    // Saved work moves on to the new card, and with it the knowledge of who wrote it. Such a mark is never taken away again.
    if (old?.resume_sha) db.run('insert or ignore into touched(card, chat, kept) select ?, chat, 1 from touched where card = ?', card.id, old.id);
  });
}

function changeOldCards(db: Db, plan: PlanBody, waits: Map<string, string[]>, now: number): void {
  const fresh = new Set(plan.news.map((card) => card.id));
  for (const [id, needs] of waits) {
    if (fresh.has(id)) continue;
    db.run('delete from card_after where card = ?', id);
    for (const need of needs) db.run('insert or ignore into card_after values(?, ?)', id, need);
  }
  for (const id of endsWith(plan)) {
    const heirs = plan.news.filter((card) => card.replaces === id).map((card) => card.id);
    db.run("update cards set state = 'replaced', replaced_by = ? where id = ?", JSON.stringify(heirs), id);
    db.event(now, heirs.length ? 'card.replaced' : 'card.dropped', id, '', heirs.join(', '));
  }
}

function changeFeatures(db: Db, plan: PlanBody, about: string): void {
  const fresh = new Set(plan.news.map((card) => card.id));
  for (const feature of plan.features.filter((entry) => fresh.has(entry.finish))) {
    stopTest(db, feature.id);
    const how = [feature.title, feature.finish, feature.try.say, JSON.stringify(feature.try.steps), feature.try.run, feature.try.open];
    const known = db.run(
      "update features set title = ?, finish_card = ?, try_say = ?, try_steps = ?, try_cmd = ?, try_open = ?, state = 'building' where id = ?",
      ...how,
      feature.id,
    );
    if (!known)
      db.run(
        'insert into features(title, finish_card, try_say, try_steps, try_cmd, try_open, id, of_goal) values(?, ?, ?, ?, ?, ?, ?, ?)',
        ...how,
        feature.id,
        goalOf(db, about),
      );
  }
  // Without its finish card a feature ends.
  for (const id of plan.drop) db.run('delete from features where finish_card = ?', id);
}

/** The first card of a project without a check creates it. Until it has landed, everybody waits for it. */
function noteBase(db: Db, plan: PlanBody): void {
  const base = db.text('base');
  const parts = base ? plan.news.filter((card) => card.replaces === base) : plan.proposes.check && !db.text('check') ? plan.news : [];
  const first = parts.find((card) => !card.after.some((id) => parts.some((part) => part.id === id)));
  if (first) db.set('base', first.id);
}

function answerIdeas(db: Db, plan: PlanBody, id: number): void {
  for (const idea of plan.ideas)
    db.run(
      "update ideas set state = ?, answer = ?, reason = ?, cards = ?, plan = ? where id = ? and state = 'open'",
      idea.answer === 'later' ? 'open' : idea.answer,
      idea.answer,
      idea.why,
      JSON.stringify(idea.cards),
      id,
      idea.id,
    );
}

/** Only a plan for a goal or for one of its stages changes what comes later. */
function changeLater(db: Db, plan: PlanBody, about: string, now: number): void {
  const request = requestOf(db, about);
  if (request?.kind === 'goal') setLater(db, request.goal!, plan.later ?? []);
  if (request?.kind !== 'stage') return;
  const before = laterOf(db, request.goal!).slice(1), // the first line is the one that this stage builds
    after = plan.later ?? before;
  setLater(db, request.goal!, after);
  for (const line of before) if (!after.includes(line)) db.event(now, 'later.gone', '', '', line);
}

// ---- sending and answering ----

/** The planner sends a plan. The owner answers it, or it counts by itself (see alone.ts). */
export function sendPlan(db: Db, chat: string, joined: Joined, file: string, now: number): Result {
  const job = db.one<JobRow>("select * from jobs where chat = ? and kind = 'plan'", chat);
  if (!job) return no('STALE');
  if (waitingPlan(db)) return no('BUSY');
  if (joined.problems.length) return refused(joined.problems);
  const body: PlanBody = {
    news: joined.news,
    features: joined.whole.features,
    more: joined.more,
    drop: joined.drop,
    later: joined.later,
    owner: joined.owner,
    guarded: joined.guarded,
    proposes: joined.proposes,
    ideas: joined.ideas,
    wanted: joined.wanted,
    commands: joined.commands,
    approvals: joined.approvals,
    changes: joined.changes,
    file,
  };
  const isNote = joined.note && job.about === 'repair';
  if (!isNote) {
    const problems = problemsNow(db, body, job.about === 'repair', breakage(db));
    if (problems.length) return refused(problems);
  }
  const plan = db.add(
    'insert into plans(by, about, body, warnings, state, breakage, at) values(?, ?, ?, ?, ?, ?, ?)',
    chat,
    job.about,
    JSON.stringify(body),
    JSON.stringify(joined.warnings),
    isNote ? 'note' : 'waiting',
    breakage(db),
    now,
  );
  db.run('delete from jobs where id = ?', job.id);
  notLazy(db, chat);
  if (isNote) {
    // The cause lies outside the project, such as a program that blocks a port. Until the owner has looked at it, nobody is asked for a repair.
    for (const text of body.owner) db.run('insert into owner_list(plan, text) values(?, ?)', plan, text);
    db.set('note', plan);
    return { ok: true, note: 'note' };
  }
  for (const id of holds(body)) db.run('update cards set held = 1, waiting_since = null where id = ?', id);
  db.event(now, 'plan.sent', '', chat, job.about);
  return { ok: true };
}

/** The yes. Everything is looked at once more, then changed in one step. byItself: the owner lets plans count without a yes. */
export function approvePlan(db: Db, now: number, byItself = false): Result {
  const plan = waitingPlan(db);
  if (!plan) return no('NO_PLAN');
  const body = bodyOf(plan);
  letGo(db);
  const problems = problemsNow(db, body, plan.about === 'repair', plan.breakage);
  if (problems.length) {
    db.run("update plans set state = 'sent back', answer = ? where id = ?", problems.join('\n'), plan.id);
    return refused(problems);
  }
  const waits = waitsAfter(db, body),
    request = requestOf(db, plan.about),
    stage = request?.kind === 'stage' ? laterOf(db, request.goal!)[0] : ''; // afterwards it does not stand on the list any more
  addNews(db, body, plan.about, plan.breakage, byItself);
  changeFeatures(db, body, plan.about);
  changeOldCards(db, body, waits, now);
  changeLater(db, body, plan.about, now);
  noteBase(db, body);
  answerIdeas(db, body, plan.id);
  for (const text of body.owner) db.run('insert into owner_list(plan, text) values(?, ?)', plan.id, text);
  if (plan.about.startsWith('request:')) db.run("update requests set state = 'planned' where id = ?", Number(plan.about.slice(8)));
  const asks = Object.values(body.proposes).some(Boolean);
  db.run("update plans set state = 'approved', alone = ?, commands = ? where id = ?", byItself ? 1 : 0, asks ? 'waiting' : '', plan.id);
  db.event(now, byItself ? 'plan.counted' : 'plan.approved', '', plan.by, `${plan.about} ${stage}`.trim());
  return { ok: true };
}

/** The owner wants something else. The cards that the plan held are free again. */
export function answerPlan(db: Db, text: string, now: number): Result {
  const plan = waitingPlan(db);
  if (!plan) return no('NO_PLAN');
  db.run("update plans set state = 'sent back', answer = ? where id = ?", text, plan.id);
  letGo(db);
  db.event(now, 'plan.sent_back', '', plan.by, text);
  return { ok: true };
}

/** New commands of a plan count only after a yes of their own, and a new check only from the first card that passes it. */
export function acceptCommands(db: Db, id: number, yes: boolean, now: number): Result {
  const plan = db.one<PlanRow>("select * from plans where id = ? and state = 'approved' and commands = 'waiting'", id);
  if (!plan) return no('NOT_OPEN');
  const { proposes } = bodyOf(plan);
  if (yes) for (const [name, command] of Object.entries(proposes)) if (command) db.set(name === 'check' ? 'new_check' : name, command);
  if (db.text('new_check') === db.text('check')) db.set('new_check', '');
  countFirstCheck(db, now);
  db.run('update plans set commands = ? where id = ?', yes ? 'accepted' : 'refused', id);
  return { ok: true };
}

/** The owner drops a card that nobody works on. Nobody waits for it any more. */
export function dropCard(db: Db, id: string, now: number): Result {
  const card = cardOf(db, id);
  if (!card || card.own || card.held || !['ready', 'stopped'].includes(card.state)) return no('NOT_OPEN');
  // The finish card of a feature, and the card that creates the first check, can only be taken over by a plan.
  if (id === db.text('base') || db.has('select 1 from features where finish_card = ?', id)) return no('NEEDED');
  // The plan that the owner is reading counts on it.
  const waiting = waitingPlan(db);
  if (waiting && [...bodyOf(waiting).news, ...bodyOf(waiting).more].some((other) => other.after.includes(id))) return no('NEEDED');
  const plan: PlanBody = {
    news: [],
    features: [],
    more: [],
    drop: [id],
    later: null,
    owner: [],
    guarded: [],
    proposes: { setup: '', check: '', start: '' },
    ideas: [],
  };
  if (problemsNow(db, plan, false, breakage(db)).length) return no('NEEDED');
  changeOldCards(db, plan, waitsAfter(db, plan), now);
  return { ok: true };
}
