// When a chat loses its job: it was silent, or the owner or a repair needs the card. Its work is kept, also if it arrives late.
import { TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import { no, UNKNOWN, type Behind, type CardRow, type JobRow, type Result } from '../rows.ts';
import { cardOf, dropOwn, putBack, save, touch, untouch } from './cards.ts';
import { notLazy, tell } from './crew.ts';
import { endTest } from './features.ts';

export const workOf = (db: Db, chat: string, card: string, round: number): JobRow | undefined =>
  db.one<JobRow>("select * from jobs where chat = ? and card = ? and try = ? and kind = 'work'", chat, card, round);
/** what: the card, the feature, or what a planning job is about. */
export const jobOf = (db: Db, chat: string, what: string, round: number): JobRow | undefined =>
  db.one<JobRow>("select * from jobs where chat = ? and try = ? and (card = ? or (card = '' and about = ?))", chat, round, what, what);

export const overdue = (db: Db, now: number): JobRow[] => db.all<JobRow>('select * from jobs where checking = 0 and last_sign < ?', now - TIMES.quiet);

/**
 * Takes a job back from a silent chat, unless a sign of work came in meanwhile. The coordinator saves the files first.
 * saved: the commit, null if nothing was changed, or UNKNOWN if nobody can look.
 */
export function reclaim(db: Db, chat: string, what: string, round: number, saved: string | null, now: number, behind?: Behind): Result {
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
    leftBehind(db, job.card, round, chat, behind);
    tell(db, chat, { what: 'late', card: job.card, try: round });
    putBack(db, job.card, 'silent', sha, false, now);
  }
  return { ok: true };
}

/** The card names what is in no commit, so that the next chat can look for it. */
export function leftBehind(db: Db, card: string, round: number, chat: string, behind?: Behind): void {
  if (behind?.files.length || behind?.unread)
    db.run('insert or replace into behind values(?, ?, ?, ?, ?)', card, round, chat, JSON.stringify(behind.files), behind.unread ? 1 : 0);
}

/** The other PC is back and sends what lay in a card folder whose try has ended meanwhile, or it is found before the folder goes. null: nothing was changed there. */
export function saveLate(db: Db, chat: string, card: string, round: number, sha: string | null, now: number): Result {
  if (!cardOf(db, card) || workOf(db, chat, card, round)) return no('NOT_OPEN');
  if (!sha) {
    untouch(db, card, chat);
    return { ok: true, note: 'nothing' };
  }
  keepLate(db, card, round, chat, sha, 'found later', now);
  db.event(now, 'work.saved_late', card, chat);
  return { ok: true };
}

/** Work on a card that the chat has lost meanwhile. As long as nobody has started the card again, the next one goes on from it. And whoever worked on a card never reviews it. */
export function keepLate(db: Db, card: string, round: number, chat: string, sha: string, why: string, now: number): void {
  if (!cardOf(db, card)) return;
  if (!db.has('select 1 from saved where sha = ? union select 1 from tries where sha = ?', sha, sha)) save(db, card, round, chat, sha, why, now);
  touch(db, card, chat);
  db.run("delete from jobs where card = ? and chat = ? and kind = 'review'", card, chat);
  db.run("update cards set resume_sha = ? where id = ? and state in ('ready', 'stopped') and try = ?", sha, card, round);
}

/** What is being checked right now is on no other record yet. */
export const handedIn = (job: JobRow | undefined): string | null => (job?.checking === 1 ? job.sha : null);

/** The card is taken from whoever has it, with the work saved. saved: a newer commit of the chat's files, if there is one. */
export function takeAway(db: Db, card: CardRow, saved: string | null, why: string, now: number, behind?: Behind): boolean {
  if (card.state === 'merging' && !db.run("delete from line where card = ? and state = 'waiting'", card.id)) return false; // it is being tested
  if (card.own) {
    dropOwn(db, card.id, now);
    return true;
  }
  const job = db.one<JobRow>("select * from jobs where card = ? and kind = 'work'", card.id),
    newest = saved ?? handedIn(job);
  if (job && newest) save(db, card.id, job.try, job.chat, newest, why, now);
  if (job) leftBehind(db, card.id, job.try, job.chat, behind);
  if (job) tell(db, job.chat, { what: 'late', card: card.id, try: job.try });
  putBack(db, card.id, why, newest ?? card.sha, false, now);
  return true;
}
/** The owner frees a card. Not once the merge line has started testing it. */
export function takeBack(db: Db, id: string, saved: string | null, now: number, behind?: Behind): Result {
  const card = cardOf(db, id);
  if (!card || !['working', 'review', 'merging'].includes(card.state)) return no('NOT_OPEN');
  return takeAway(db, card, saved, 'taken back', now, behind) ? { ok: true } : no('LANDING');
}
