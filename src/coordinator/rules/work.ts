// The way of a card: signs of work, hand-in, check, one more file, and back to the deck.
import { badPath, covers, fold, foldedClash, isProtected, unstorable } from '../../shared/paths.ts';
import { LIMITS, TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import type { Package } from '../packages.ts';
import { no, type Behind, type CardRow, type JobRow, type Result } from '../rows.ts';
import { behindClick, cardOf, decline, isFree, lock, locksNow, allPaths, pathsOf, putBack, save, stopCard, touch, untouch, waitingCards } from './cards.ts';
import { isRemoved, notLazy, tell, untell } from './crew.ts';
import { endTest } from './features.ts';
import { handedIn, jobOf, keepLate, leftBehind, workOf } from './lost.ts';
import { bodyOf, waitingPlan } from './plans.ts';
import { noteReview } from './review.ts';

const seen = (db: Db, chat: string, now: number): void => void db.run('update chats set seen = max(seen, ?) where id = ?', now, chat);

/** A changed file, a command or a running check. The last sign of work only ever moves forward, whatever the clock of another PC says. */
export function sign(db: Db, chat: string, what: string, round: number, age: number, now: number): Result {
  const job = jobOf(db, chat, what, round);
  if (!job) return no('STALE');
  db.run('update jobs set last_sign = max(last_sign, ?) where id = ?', now - age, job.id);
  seen(db, chat, now - age);
  return { ok: true };
}

// ---- handing in ----

/**
 * The chat hands in a commit, and the coordinator now runs the card's check. The check has its own limit, so silence does not count meanwhile.
 * untouched: none of the card's files, `rely_on` included, has changed on `main` since the chat started.
 * The note "ask" means: nothing of it may run before the owner has clicked, so call needsClick instead of the check.
 */
export function startCheck(db: Db, chat: string, card: string, round: number, sha: string, untouched: boolean, now: number): Result {
  db.run('update chats set seen = ?, idle_since = null where id = ?', now, chat);
  if (db.has('select 1 from tries where card = ? and try = ? and sha = ? and chat = ?', card, round, sha, chat)) return { ok: true, note: 'repeat' };
  const job = workOf(db, chat, card, round),
    row = cardOf(db, card);
  if (job) {
    if (job.checking === 1 && job.sha === sha) return no('CHECKING');
    db.run('update jobs set checking = 1, sha = ?, last_sign = ? where id = ?', sha, now, job.id);
    return { ok: true, note: row!.guarded ? 'ask' : job.checking ? 'replaced' : undefined };
  }
  if (!row || !mayHaveItBack(db, row, chat, round, untouched)) return tooLate(db, card, round, chat, sha, now);
  lock(db, card);
  touch(db, card, chat);
  db.run("update cards set state = 'working', back_why = '', waiting_since = null where id = ?", card);
  db.run("insert into jobs(chat, kind, card, try, since, last_sign, checking, sha) values(?, 'work', ?, ?, ?, ?, 1, ?)", chat, card, round, now, now, sha);
  untell(db, chat, 'late', card, round);
  db.event(now, 'work.late', card, chat);
  return { ok: true, note: row.guarded ? 'ask' : 'late' };
}

/** The card went back only because the chat was silent, and nothing has happened to it since. */
function mayHaveItBack(db: Db, card: CardRow, chat: string, round: number, untouched: boolean): boolean {
  return (
    card.state === 'ready' &&
    !card.held &&
    card.try === round &&
    card.back_why === 'silent' &&
    card.worker === chat &&
    untouched &&
    (!db.number('broken') || !!card.repair) &&
    !db.has('select 1 from jobs where chat = ?', chat) &&
    !isRemoved(db, chat) &&
    !waitingCards(db).has(card.id) &&
    isFree(card.id, pathsOf(db, card.id), locksNow(db))
  );
}

/** Refused, but kept. */
function tooLate(db: Db, card: string, round: number, chat: string, sha: string, now: number): Result {
  untell(db, chat, 'late', card, round); // it hears that now, as the answer to its command
  keepLate(db, card, round, chat, sha, 'too late', now);
  return no('STALE');
}

/** Only the commit that the job waits for counts. A check that was replaced or stopped changes nothing. */
function waitsFor(db: Db, chat: string, card: string, round: number, sha: string): JobRow | null {
  const job = workOf(db, chat, card, round);
  return job?.checking === 1 && job.sha === sha ? job : null;
}

function receive(db: Db, job: JobRow, note: string, click: boolean, now: number): void {
  notLazy(db, job.chat);
  db.run('insert into tries(card, try, chat, sha, note, at) values(?, ?, ?, ?, ?, ?)', job.card, job.try, job.chat, job.sha, note, now);
  // A protected file that the owner has not seen yet waits for a click, whatever the coordinator did.
  db.run(
    "update cards set state = 'review', sha = ?, back_why = '', waiting_since = null, click = max(?, guarded) where id = ?",
    job.sha,
    click ? 1 : 0,
    job.card,
  );
  db.run('delete from jobs where id = ?', job.id);
  db.event(now, 'work.in', job.card, job.chat);
}

/** The check of a handed-in commit passed: it is handed in for the chat. note: what the next chats should know. */
export function checkPassed(db: Db, chat: string, card: string, round: number, sha: string, note: string, now: number): Result {
  const job = waitsFor(db, chat, card, round, sha);
  if (!job) return no('OLD');
  const guarded = !!cardOf(db, card)!.guarded;
  receive(db, job, note, false, now);
  tell(db, chat, { what: guarded ? 'click' : 'in', card, try: round });
  return { ok: true };
}

/** A failed check goes back to the same chat. The fifth in one try ends the try as a failed round. */
export function checkFailed(db: Db, chat: string, card: string, round: number, sha: string, output: string, now: number): Result {
  const job = waitsFor(db, chat, card, round, sha);
  if (!job) return no('OLD');
  save(db, card, round, chat, sha, 'check failed', now);
  if (job.bad_checks + 1 >= LIMITS.checks) {
    noteReview(db, cardOf(db, card)!, 'CHECK', 'changes', output, now);
    putBack(db, card, 'checks failed', sha, true, now);
    tell(db, chat, { what: 'over', card, try: round, text: output });
    return no('TRY_OVER');
  }
  db.run('update jobs set checking = 0, bad_checks = bad_checks + 1, last_sign = ? where id = ?', now, job.id);
  tell(db, chat, { what: 'failed', card, try: round, text: output });
  return { ok: true };
}

/** New packages, or a protected file that the owner has not seen. The card waits, not the chat. */
export function needsClick(db: Db, chat: string, card: string, round: number, sha: string, note: string, now: number): Result {
  const job = waitsFor(db, chat, card, round, sha);
  if (!job) return no('OLD');
  receive(db, job, note, true, now);
  tell(db, chat, { what: 'click', card, try: round });
  return { ok: true };
}
/** The owner said yes. These packages need no second click, and the check of the card runs now. */
export function allow(db: Db, id: string, packages: Package[], now: number): Result {
  if (!db.run("update cards set click = 2 where id = ? and click = 1 and state = 'review'", id)) return no('NOT_OPEN');
  for (const { file, entry } of packages) db.run('insert or ignore into allowed_packages values(?, ?)', file, entry);
  db.event(now, 'card.allowed', id);
  return { ok: true };
}
/** Its check could not run, so the owner is asked once more. */
export const askAgain = (db: Db, id: string): void => void db.run('update cards set click = 1 where id = ? and click = 2', id);
/** What became of it: the owner said yes and the check passed or failed, or the owner said no. */
export function clicked(db: Db, id: string, end: 'passed' | 'failed' | 'refused', text: string, now: number): Result {
  const card = cardOf(db, id);
  if (!card?.click || card.state !== 'review') return no('NOT_OPEN');
  if (end === 'passed') db.run('update cards set click = 0, guarded = 0 where id = ?', id);
  else {
    noteReview(db, card, end === 'failed' ? 'CHECK' : 'OWNER', 'changes', text, now);
    putBack(db, id, end === 'failed' ? 'checks failed' : 'the owner said no', card.sha, true, now);
  }
  return { ok: true };
}

/** The chat wants to know whether its check passes. Nothing is handed in, and a hand-in that is being checked goes on. */
export function startLook(db: Db, chat: string, card: string, round: number, sha: string): Result {
  const job = workOf(db, chat, card, round);
  if (!job) return no('STALE');
  if (job.checking === 1) return no('CHECKING');
  db.run('update jobs set checking = 2, sha = ? where id = ?', sha, job.id);
  return { ok: true, note: job.checking ? 'replaced' : undefined };
}
/** It is over. The time that it took does not count against the chat. output: null if it passed. */
export function endLook(db: Db, chat: string, card: string, round: number, sha: string, output: string | null, seconds: number, now: number): Result {
  const job = workOf(db, chat, card, round);
  if (job?.checking !== 2 || job.sha !== sha) return no('OLD');
  db.run('update jobs set checking = 0, last_sign = min(?, last_sign + ?) where id = ?', now, seconds, job.id);
  tell(db, chat, output === null ? { what: 'passed', card, try: round } : { what: 'failed', card, try: round, text: output });
  return { ok: true };
}
/** Something that a chat is asked once: a plan with warnings, or a review folder that was changed. Is it the second time? */
export function askedBefore(db: Db, chat: string, about: string): boolean {
  const job = db.one<JobRow>('select * from jobs where chat = ?', chat);
  if (!job || job.asked === about) return true;
  db.run('update jobs set asked = ? where id = ?', about, job.id);
  return false;
}

/** After a restart no check is running any more. */
export function restarted(db: Db, now: number): void {
  for (const job of db.all<JobRow>('select * from jobs where checking <> 0')) again(db, job, now);
}
function again(db: Db, job: JobRow, now: number): void {
  tell(db, job.chat, { what: 'again', card: job.card, try: job.try, ...(job.checking === 2 ? { text: 'check' } : {}) });
  db.run('update jobs set checking = 0, last_sign = ? where id = ?', now, job.id);
}
/** The check could not run, and that is not the fault of the chat. It hands in again. */
export function checkLost(db: Db, chat: string, card: string, round: number, sha: string, now: number): Result {
  const job = workOf(db, chat, card, round);
  if (!job?.checking || job.sha !== sha) return no('OLD');
  again(db, job, now);
  return { ok: true };
}

// ---- one more file, and giving a job back ----

/** One more single file, yes at once or no. The coordinator writes a slash behind the name of a folder. */
export function need(db: Db, chat: string, id: string, round: number, path: string, now: number): Result {
  const job = workOf(db, chat, id, round);
  if (!job) return no('STALE');
  const card = cardOf(db, id)!,
    mine = pathsOf(db, id),
    others = allPaths(db);
  const file = badPath(path) || unstorable(path) ? '' : fold(path);
  if (!file || /[\\/]$/.test(path)) return no('NOT_A_FILE');
  if (covers(mine.change, path, db.names('protected'))) return { ok: true, note: 'already yours' };
  if (db.has('select 1 from card_files where substr(key, 1, ?) = ?', file.length + 1, file + '/')) return no('NOT_A_FILE');
  const refuse = (code: 'PROTECTED' | 'TOO_MANY' | 'BUSY'): Result => {
    db.run('update jobs set refused = 1 where id = ?', job.id);
    return no(code);
  };
  if (isProtected(path, db.names('protected'))) return refuse('PROTECTED');
  if (card.extra >= LIMITS.extra) return refuse('TOO_MANY');
  if (locksNow(db).some((other) => other.card !== id && foldedClash(other.path, file))) return refuse('BUSY');
  const clashes = (paths: string[]): boolean => paths.some((other) => foldedClash(other, file));
  // A card that has waited long enough has a claim to its files.
  const blocked = waitingCards(db),
    waitsForOwner = behindClick(db, locksNow(db));
  const patient = db.list("select id from cards where state = 'ready' and held = 0 and waiting_since < ?", now - TIMES.patience);
  if (patient.some((other) => !blocked.has(other) && clashes([...others(other).change, ...others(other).rely]) && !waitsForOwner(other, others(other))))
    return refuse('BUSY');
  // The owner is reading a plan that counts on this file.
  const plan = waitingPlan(db);
  if (plan && bodyOf(plan).news.some((other) => clashes([...other.change, ...other.rely_on].map(fold)))) return refuse('BUSY');
  db.run('update jobs set last_sign = ? where id = ?', now, job.id);
  db.run('update cards set extra = extra + 1 where id = ?', id);
  db.run("insert or replace into card_files(card, kind, path, key, extra) values(?, 'change', ?, ?, 1)", id, path, file);
  db.run("delete from locks where card = ? and kind = 'rely' and path = ?", id, file);
  db.run("insert or ignore into locks values(?, 'change', ?)", id, file);
  db.event(now, 'work.widened', id, chat, path);
  return { ok: true };
}

/** saved: the chat's files, or null if it changed nothing. */
export function giveBack(db: Db, chat: string, what: string, round: number, text: string, saved: string | null, now: number, behind?: Behind): Result {
  const job = jobOf(db, chat, what, round);
  if (!job && saved) keepLate(db, what, round, chat, saved, 'given back too late', now);
  if (!job) return no('STALE');
  if (job.kind === 'test') {
    endTest(db, job, text, now);
    return { ok: true };
  }
  if (job.kind === 'plan') {
    decline(db, `PLAN:${job.about}`, chat, 'plan', 0, text);
    db.run('delete from jobs where id = ?', job.id);
    notLazy(db, chat);
    db.event(now, 'plan.given_back', '', chat, text);
    return { ok: true };
  }
  decline(db, job.card, chat, job.kind, round, text);
  db.event(now, `${job.kind}.given_back`, job.card, chat, text);
  if (job.kind === 'review') {
    db.run('delete from jobs where id = ?', job.id);
    return { ok: true };
  }
  const newest = saved ?? handedIn(job);
  if (newest) save(db, job.card, round, chat, newest, 'given back', now);
  else if (!behind?.unread) untouch(db, job.card, chat);
  leftBehind(db, job.card, round, chat, behind);
  notLazy(db, chat);
  putBack(db, job.card, 'given back', newest, false, now);
  const chats = db.count("select count(distinct chat) from declined where card = ? and kind = 'work'", job.card);
  if (job.refused || chats >= LIMITS.givenBack) stopCard(db, job.card, 'given back', now);
  return { ok: true };
}
