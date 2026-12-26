// What the owner wants: goals, their stages, reports and ideas. And what a planner should do next.
import { LIMITS } from '../times.ts';
import type { Db } from '../db.ts';
import { no, type About, type FeatureRow, type RequestRow, type Result } from '../rows.ts';
import { hasDeclined, letGo, UNFINISHED, workLeft } from './cards.ts';
import { known } from './crew.ts';
import { failsAgain, ownerTried } from './features.ts';

export const requestOf = (db: Db, about: string): RequestRow | undefined =>
  about.startsWith('request:') ? db.one<RequestRow>('select * from requests where id = ?', Number(about.slice(8))) : undefined;
/** Which breakage of `main` is this? 0 while it is fine. A plan is a repair only for the breakage that it was written for. */
export const breakage = (db: Db): number => (db.number('broken') ? db.number('breakages') : 0);

/** Something new. The same words sent again while they are open count once. */
export function addGoal(db: Db, text: string, prototype: boolean, pictures: string[], now: number): number {
  const same = db.one<RequestRow>("select * from requests where kind = 'goal' and state = 'open' and text = ?", text);
  if (same) return same.id;
  const id = db.add(
    "insert into requests(kind, prototype, text, pictures, at) values('goal', ?, ?, ?, ?)",
    prototype ? 1 : 0,
    text,
    JSON.stringify(pictures),
    now,
  );
  db.run('update requests set goal = id where id = ?', id);
  db.event(now, 'goal.new', '', '', text);
  return id;
}

/** A problem that the owner reports at any time, with a feature or without. */
export function report(db: Db, text: string, pictures: string[], feature: string, now: number): Result {
  if (feature) return ownerTried(db, feature, false, text, pictures, now);
  if (db.has("select 1 from requests where kind = 'report' and state = 'open' and text = ?", text)) return { ok: true, note: 'repeat' };
  db.run("insert into requests(kind, text, pictures, at) values('report', ?, ?, ?)", text, JSON.stringify(pictures), now);
  db.event(now, 'report.new', '', '', text);
  return { ok: true };
}

/** The owner has changed the words. A plan for the old ones is worth nothing any more, whether it is being written or waits for an answer. And every planner may be asked again. */
export function changeRequest(db: Db, id: number, text: string): Result {
  if (!db.run("update requests set text = ? where id = ? and state = 'open'", text, id)) return no('NOT_OPEN');
  const about = `request:${id}`;
  db.run("delete from declined where card = ? and kind = 'plan'", `PLAN:${about}`);
  db.run("delete from jobs where kind = 'plan' and about = ?", about);
  if (db.run("update plans set state = 'sent back' where state = 'waiting' and about = ?", about)) letGo(db);
  return { ok: true };
}
export function dropRequest(db: Db, id: number): Result {
  const request = db.one<RequestRow>("select * from requests where id = ? and state = 'open'", id);
  if (!request || db.has('select 1 from jobs where about = ?', `request:${id}`)) return no('NOT_OPEN');
  if (db.has("select 1 from plans where state = 'waiting' and about = ?", `request:${id}`)) return no('NOT_OPEN');
  db.run("update requests set state = 'dropped' where id = ?", id);
  if (request.kind === 'feature') db.run("update features set state = 'try', faults = 0 where id = ? and state = 'broken'", request.feature);
  return { ok: true };
}

// ---- what comes later ----
export const laterOf = (db: Db, goal: number): string[] => db.list('select text from later where goal = ? order by n', goal);
export function setLater(db: Db, goal: number, lines: string[]): void {
  db.run('delete from later where goal = ?', goal);
  lines.forEach((line, n) => db.run('insert into later values(?, ?, ?)', goal, n, line));
}
const isPlanned = (db: Db, goal: number): boolean => db.has("select 1 from requests where kind = 'stage' and state = 'open' and goal = ?", goal);

/** The next stage of a goal may be planned. Allowed at any time; the page offers it when it makes sense. */
export function nextStage(db: Db, goal: number, text: string, now: number): Result {
  if (!laterOf(db, goal).length || isPlanned(db, goal)) return no('NOT_OPEN');
  const number = 2 + db.count("select count(*) from requests where kind = 'stage' and goal = ?", goal);
  db.run("insert into requests(kind, goal, number, text, at) values('stage', ?, ?, ?, ?)", goal, number, text, now);
  db.event(now, 'stage.next', '', '', String(goal));
  return { ok: true };
}
/** The owner has enough: one line of what comes later, or all of it. Not while that stage is being planned. */
export function dropLater(db: Db, goal: number, line: number | null, now: number): Result {
  const lines = laterOf(db, goal);
  if (isPlanned(db, goal) || !lines.length || (line !== null && !(line in lines))) return no('NOT_OPEN');
  setLater(db, goal, line === null ? [] : lines.toSpliced(line, 1));
  db.event(now, 'later.dropped', '', '', line === null ? lines.join(' | ') : lines[line]);
  return { ok: true };
}

/** What can be offered now: goals whose next stage may be planned, and goals whose prototype the owner should try first. */
export function offers(db: Db, now: number): { stages: number[]; prototypes: number[] } {
  const stages: number[] = [],
    prototypes: number[] = [];
  if (db.number('broken')) return { stages, prototypes };
  const left = workLeft(db, givenUp(db)),
    chats = known(db, now).filter((chat) => chat.role === 'crew').length;
  for (const { id, prototype } of db.all<RequestRow>("select * from requests where kind = 'goal' and id in (select goal from later) order by id")) {
    if (isPlanned(db, id)) continue;
    const features = db.all<FeatureRow>('select * from features where of_goal = ?', id);
    const ownerIsHappy = features.length > 0 && features.every((feature) => feature.state === 'works');
    if (!prototype || ownerIsHappy || db.has("select 1 from requests where kind = 'stage' and goal = ?", id)) {
      if (left <= chats) stages.push(id); // waiting for the last card would let the crew run dry
      continue;
    }
    const busy =
      db.has(`select 1 from cards where of_goal = ? and ${UNFINISHED}`, id) ||
      db.has("select 1 from requests where goal = ? and state = 'open'", id) ||
      features.some((feature) => ['building', 'test', 'broken'].includes(feature.state));
    if (busy) continue;
    // Without the owner it is enough that chats have tried it.
    if (db.number('alone') && !features.some(failsAgain)) stages.push(id);
    else prototypes.push(id);
  }
  return { stages, prototypes };
}

/** A card that was cut anew again and again. While the owner is away it waits for the owner. */
export const givenUp = (db: Db): string[] =>
  db.number('alone') ? db.list("select id from cards where state = 'stopped' and recut >= ? order by ord, rowid", LIMITS.recuts) : [];

/** The owner wants the planner to try it once more. */
export function cutAgain(db: Db, id: string): Result {
  if (!db.run("update cards set recut = 0 where id = ? and state = 'stopped'", id)) return no('NOT_OPEN');
  db.run("delete from declined where card = ? and kind = 'plan'", `PLAN:card:${id}`);
  return { ok: true };
}

/** What a planner should do next, or null. */
export function planWork(db: Db): About | null {
  if (db.number('hold_plans')) return null;
  if (db.has("select 1 from plans where state = 'waiting'") || db.has("select 1 from jobs where kind = 'plan'")) return null;
  if (db.number('broken') && !db.number('note') && !db.has(`select 1 from cards where repair = 1 and own = 0 and ${UNFINISHED}`)) return 'repair';
  const tooOften = givenUp(db);
  const stopped = db.list("select id from cards where state = 'stopped' and held = 0 order by ord, rowid").find((id) => !tooOften.includes(id));
  if (stopped) return `card:${stopped}`;
  const request = db.one<RequestRow>(
    "select * from requests where state = 'open' order by case kind when 'feature' then 0 when 'report' then 0 when 'goal' then 1 else 2 end, id limit 1",
  );
  return request ? `request:${request.id}` : null;
}
/** This planner gave this job back, and the owner has not changed anything since. */
export const wontPlan = (db: Db, about: string, chat: string): boolean => hasDeclined(db, `PLAN:${about}`, chat, 'plan');

/** Nothing has been asked for yet. Chats often join before the first goal is written. */
export const nothingYet = (db: Db): boolean => !db.has('select 1 from requests') && !db.has('select 1 from cards');

/** Everything is finished: no card, plan or request is left, nothing comes later, every feature works, and `main` is fine. */
export const nothingLeft = (db: Db): boolean =>
  !nothingYet(db) &&
  !db.number('broken') &&
  !db.has(`select 1 from cards where ${UNFINISHED}`) &&
  !db.has("select 1 from plans where state = 'waiting'") &&
  !db.has("select 1 from requests where state = 'open'") &&
  !db.has('select 1 from later') &&
  !db.has("select 1 from features where state <> 'works'");

// ---- ideas: thoughts that disturb nobody ----
export const openIdeas = (db: Db): number[] =>
  db.all<{ id: number }>("select id from ideas where state = 'open' order by id limit ?", LIMITS.ideas).map(({ id }) => id);
export function addIdea(db: Db, text: string, now: number): Result {
  if (!text.trim() || text.length > LIMITS.ideaLength) return no('TOO_MANY');
  if (db.has("select 1 from ideas where state = 'open' and text = ? and at >= ?", text, now - 10)) return { ok: true, note: 'repeat' };
  db.run('insert into ideas(text, at) values(?, ?)', text, now);
  return { ok: true };
}
const moveIdea = (db: Db, id: number, from: string, to: string): Result =>
  db.run(`update ideas set state = ? where id = ? and state in (${from})`, to, id) ? { ok: true } : no('NOT_OPEN');
export const dropIdea = (db: Db, id: number): Result => moveIdea(db, id, "'open'", 'crossed out');
export const openIdea = (db: Db, id: number): Result => moveIdea(db, id, "'included', 'no', 'crossed out'", 'open');
/** The owner does not want to wait for the next plan: these ideas become one request. */
export function planIdeas(db: Db, ids: number[], now: number): Result {
  const ideas = ids.map((id) => db.one<{ id: number; text: string }>("select id, text from ideas where id = ? and state = 'open'", id));
  if (!ideas.length || ideas.some((idea) => !idea)) return no('NOT_OPEN');
  addGoal(db, ideas.map((idea) => idea!.text).join('\n'), false, [], now);
  for (const id of ids) moveIdea(db, id, "'open'", 'requested');
  return { ok: true };
}

/** Nothing else is left to plan, so the page may say once that ideas are open. */
export const ideasWait = (db: Db): number =>
  planWork(db) || db.has("select 1 from jobs where kind = 'plan'") || db.has("select 1 from plans where state = 'waiting'") || db.has('select 1 from later')
    ? 0
    : db.count("select count(*) from ideas where state = 'open'");
