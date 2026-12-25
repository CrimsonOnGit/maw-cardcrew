// The way of a card: hand-in, check, one more file, back to the deck. And the clock that takes silent jobs back.
import { badPath, covers, fold, foldedClash, isProtected, unstorable } from '../../shared/paths.ts';
import { LIMITS, TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import type { Package } from '../packages.ts';
import { no, UNKNOWN, type CardRow, type JobRow, type Result } from '../rows.ts';
import {
  behindClick,
  cardOf,
  decline,
  dropOwn,
  isFree,
  lock,
  locksNow,
  allPaths,
  pathsOf,
  putBack,
  save,
  stopCard,
  touch,
  untouch,
  waitingCards,
} from './cards.ts';
import { notLazy, tell, untell } from './crew.ts';
import { endTest } from './features.ts';
import { bodyOf, waitingPlan } from './plans.ts';
import { noteReview } from './review.ts';

const workOf = (db: Db, chat: string, card: string, round: number): JobRow | undefined =>
  db.one<JobRow>("select * from jobs where chat = ? and card = ? and try = ? and kind = 'work'", chat, card, round);
/** what: the card, the feature, or what a planning job is about. */
export const jobOf = (db: Db, chat: string, what: string, round: number): JobRow | undefined =>
  db.one<JobRow>("select * from jobs where chat = ? and try = ? and (card = ? or (card = '' and about = ?))", chat, round, what, what);
const seen = (db: Db, chat: string, now: number): void => void db.run('update chats set seen = max(seen, ?) where id = ?', now, chat);

/** A changed file, a command or a running check. The last sign of work only ever moves forward, whatever the clock of another PC says. */
export function sign(db: Db, chat: string, what: string, round: number, age: number, now: number): Result {
  const job = jobOf(db, chat, what, round);
  if (!job) return no('STALE');
  db.run('update jobs set last_sign = max(last_sign, ?) where id = ?', now - age, job.id);
  seen(db, chat, now - age);
  return { ok: true };
}

// ---- silent chats ----
export const overdue = (db: Db, now: number): JobRow[] => db.all<JobRow>('select * from jobs where checking = 0 and last_sign < ?', now - TIMES.quiet);

/**
 * Takes a job back from a silent chat, unless a sign of work came in meanwhile. The coordinator saves the files first.
 * saved: the commit, null if nothing was changed, or UNKNOWN if the PC of the chat is away.
 */
export function reclaim(db: Db, chat: string, what: string, round: number, saved: string | null, now: number): Result {
  const job = jobOf(db, chat, what, round);
  if (!job || job.checking || job.last_sign >= now - TIMES.quiet) return no('CAME_BACK');
  const unknown = saved === UNKNOWN,
    sha = unknown ? null : saved;
  if (!saved) db.run('update chats set lost_jobs = lost_jobs + 1 where id = ?', chat);
  else if (!unknown) notLazy(db, chat);
  db.event(now, 'job.silent', job.card, chat, job.kind);
  if (job.kind === 'test') endTest(db, job, '', now);
  else if (job.kind !== 'work') db.run('delete from jobs where id = ?', job.id);
  else {
    if (sha) save(db, job.card, round, chat, sha, 'silent', now);
    else if (!unknown) untouch(db, job.card, chat);
    tell(db, chat, { what: 'late', card: job.card, try: round });
    putBack(db, job.card, 'silent', sha, false, now);
  }
  return { ok: true };
}

/** The other PC is back and sends what lay in a card folder whose try has ended meanwhile. null: nothing was changed there. */
export function saveLate(db: Db, chat: string, card: string, round: number, sha: string | null, now: number): Result {
  if (!cardOf(db, card) || workOf(db, chat, card, round)) return no('NOT_OPEN');
  if (!sha) {
    untouch(db, card, chat);
    return { ok: true, note: 'nothing' };
  }
  if (!db.has('select 1 from saved where sha = ? union select 1 from tries where sha = ?', sha, sha)) save(db, card, round, chat, sha, 'other PC', now);
  touch(db, card, chat);
  db.run("update cards set resume_sha = ? where id = ? and state = 'ready' and held = 0 and try = ?", sha, card, round);
  db.event(now, 'work.saved_late', card, chat);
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
    if (job.checking && job.sha === sha) return no('CHECKING');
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
    !waitingCards(db).has(card.id) &&
    isFree(card.id, pathsOf(db, card.id), locksNow(db))
  );
}

/** Refused, but kept. The chat did work on this card, so it can never review it. */
function tooLate(db: Db, card: string, round: number, chat: string, sha: string, now: number): Result {
  untell(db, chat, 'late', card, round); // it hears that now, as the answer to its command
  if (cardOf(db, card)) {
    if (!db.has('select 1 from saved where sha = ?', sha)) save(db, card, round, chat, sha, 'too late', now);
    touch(db, card, chat);
    db.run("delete from jobs where card = ? and chat = ? and kind = 'review'", card, chat);
    db.run("update cards set resume_sha = ? where id = ? and state = 'ready' and try = ?", sha, card, round);
  }
  return no('STALE');
}

/** Only the commit that the job waits for counts. A check that was replaced or stopped changes nothing. */
function waitsFor(db: Db, chat: string, card: string, round: number, sha: string): JobRow | null {
  const job = workOf(db, chat, card, round);
  return job?.checking && job.sha === sha ? job : null;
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
    noteReview(db, card, 'OWNER', 'changes', text, now);
    putBack(db, id, end === 'failed' ? 'checks failed' : 'the owner said no', card.sha, true, now);
  }
  return { ok: true };
}

/** After a restart no check is running any more. */
export function restarted(db: Db, now: number): void {
  for (const job of db.all<JobRow>('select * from jobs where checking = 1')) again(db, job, now);
}
function again(db: Db, job: JobRow, now: number): void {
  tell(db, job.chat, { what: 'again', card: job.card, try: job.try });
  db.run('update jobs set checking = 0, last_sign = ? where id = ?', now, job.id);
}
/** The check could not run, and that is not the fault of the chat. It hands in again. */
export function checkLost(db: Db, chat: string, card: string, round: number, sha: string, now: number): Result {
  const job = waitsFor(db, chat, card, round, sha);
  if (!job) return no('OLD');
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
export function giveBack(db: Db, chat: string, what: string, round: number, text: string, saved: string | null, now: number): Result {
  const job = jobOf(db, chat, what, round);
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
  if (saved) save(db, job.card, round, chat, saved, 'given back', now);
  else untouch(db, job.card, chat);
  notLazy(db, chat);
  putBack(db, job.card, 'given back', saved, false, now);
  const chats = db.count("select count(distinct chat) from declined where card = ? and kind = 'work'", job.card);
  if (job.refused || chats >= LIMITS.givenBack) stopCard(db, job.card, 'given back', now);
  return { ok: true };
}

/** The card is taken from whoever has it, with the work saved. saved: a newer commit of the chat's files, if there is one. */
export function takeAway(db: Db, card: CardRow, saved: string | null, why: string, now: number): boolean {
  if (card.state === 'merging' && !db.run("delete from line where card = ? and state = 'waiting'", card.id)) return false; // it is being tested
  if (card.own) {
    dropOwn(db, card.id, now);
    return true;
  }
  const job = db.one<JobRow>("select * from jobs where card = ? and kind = 'work'", card.id),
    newest = saved ?? (job?.checking ? job.sha : null);
  if (job && newest) save(db, card.id, job.try, job.chat, newest, why, now);
  if (job) tell(db, job.chat, { what: 'late', card: card.id, try: job.try });
  putBack(db, card.id, why, newest ?? card.sha, false, now);
  return true;
}
/** The owner frees a card. Not once the merge line has started testing it. */
export function takeBack(db: Db, id: string, saved: string | null, now: number): Result {
  const card = cardOf(db, id);
  if (!card || !['working', 'review', 'merging'].includes(card.state)) return no('NOT_OPEN');
  return takeAway(db, card, saved, 'taken back', now) ? { ok: true } : no('LANDING');
}
