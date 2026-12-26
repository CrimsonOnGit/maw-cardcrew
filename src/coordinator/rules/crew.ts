// Who is here, and who may do what.
import { TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import type { CardRow, ChatRow, Told } from '../rows.ts';
import { hasDeclined, hasTouched } from './cards.ts';

/** A chat, and whether it has a job. */
export type Member = ChatRow & { busy: number };

const FROM = 'select c.*, exists(select 1 from jobs j where j.chat = c.id) busy from chats c where c.gone = 0 and ';
const NEAR = "(c.pc = '' or exists(select 1 from pcs p where p.id = c.pc and p.removed = 0 and p.seen >= ?))";

/** Has a job, or ran a command in the last 30 minutes and was not told to stop. A chat without a job on a PC that is away does not count. */
export const online = (db: Db, now: number): Member[] =>
  db.all<Member>(`${FROM} (busy or (c.parked = 0 and c.seen >= ? and ${NEAR}))`, now - TIMES.online, now - TIMES.pcAway);

/** Online, or told to stop: such a chat can be woken with one word. */
export const here = (db: Db, now: number): Member[] =>
  db.all<Member>(`${FROM} (busy or ((c.parked = 1 or c.seen >= ?) and ${NEAR}))`, now - TIMES.online, now - TIMES.pcAway);

/** Everybody the owner could still reach, the one seen last first. */
export const known = (db: Db, now: number): Member[] => db.all<Member>(`${FROM} (busy or ${NEAR}) order by c.seen desc, c.rowid`, now - TIMES.pcAway);

/** All chats that can build. A planner does, if there is more to do than the others can take. */
export const buildersIn = (db: Db): number => db.count('select count(*) from chats where gone = 0 and removed = 0');

/** Will ask again by itself. */
export const listens = (chat: Member, now: number): boolean => !!chat.busy || (!chat.parked && chat.seen >= now - TIMES.listening);

/** Its key is good for nothing any more, but a command of it may have been on its way. */
export const isRemoved = (db: Db, chat: string): boolean => db.has('select 1 from chats where id = ? and removed = 1', chat);

export const mayReview = (db: Db, card: CardRow, chat: string): boolean =>
  !hasTouched(db, card.id, chat) && !hasDeclined(db, card.id, chat, 'review', card.try);

/** Keeps the last possible reviewer free: a chat that never touched the card leaves it to one that did, if that one is here and has not given it back. */
export function mayWork(db: Db, card: string, chat: string, crew: Member[]): boolean {
  if (hasTouched(db, card, chat)) return true; // it may not review this card anyway
  const others = crew.filter((member) => member.id !== chat);
  if (others.some((member) => !hasTouched(db, card, member.id))) return true;
  return !others.some((member) => hasTouched(db, card, member.id) && !hasDeclined(db, card, member.id, 'work'));
}

/** Without this chat an open card would have nobody left who may review it. */
export function isLastReviewer(db: Db, chat: string, crew: Member[]): boolean {
  return db
    .all<CardRow>("select * from cards where state in ('working', 'review')")
    .some((card) => mayReview(db, card, chat) && !crew.some((member) => member.id !== chat && mayReview(db, card, member.id)));
}

/** Hand-ins that nobody reviews yet. */
export const reviewsWaiting = (db: Db): CardRow[] =>
  db.all<CardRow>("select * from cards c where state = 'review' and click = 0 and not exists(select 1 from jobs j where j.card = c.id) order by ord, rowid");
/** So many of them wait that nobody should start something new. */
export const tooManyReviews = (db: Db, crew: Member[]): boolean => reviewsWaiting(db).length >= 2 * crew.length + 1;

// What a chat has to be told about something it did. It hears it once, with its next command.
const toldTo = (db: Db, chat: string): Told[] => JSON.parse(db.one<{ tell: string }>('select tell from chats where id = ?', chat)?.tell ?? '[]') as Told[];
const setTold = (db: Db, chat: string, told: Told[]): void => void db.run('update chats set tell = ? where id = ?', JSON.stringify(told), chat);
export const tell = (db: Db, chat: string, told: Told): void => setTold(db, chat, [...toldTo(db, chat), told]);
/** It hears that already as the answer to its command. */
export function untell(db: Db, chat: string, what: Told['what'], card: string, round: number): void {
  setTold(
    db,
    chat,
    toldTo(db, chat).filter((told) => told.what !== what || told.card !== card || told.try !== round),
  );
}
export function hear(db: Db, chat: string): Told[] {
  const told = toldTo(db, chat);
  if (told.length) setTold(db, chat, []);
  return told;
}
export const notLazy = (db: Db, chat: string): void => void db.run('update chats set lost_jobs = 0, lazy = 0 where id = ?', chat);
