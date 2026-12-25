// Verdicts, of chats and of the owner.
import type { Db } from '../db.ts';
import { no, type CardRow, type Result } from '../rows.ts';
import { cardOf, putBack } from './cards.ts';
import { isRemoved, mayReview, notLazy } from './crew.ts';

export function noteReview(db: Db, card: CardRow, chat: string, verdict: string, text: string, now: number): void {
  db.run(
    'insert into reviews(card, try, chat, sha, verdict, text, at) values(?, ?, ?, ?, ?, ?, ?)',
    card.id,
    card.try,
    chat,
    card.sha ?? '',
    verdict,
    text,
    now,
  );
}
function decide(db: Db, card: CardRow, chat: string, approve: boolean, text: string, now: number): Result {
  db.run('delete from jobs where card = ?', card.id);
  noteReview(db, card, chat, approve ? 'approve' : 'changes', text, now);
  if (!approve) putBack(db, card.id, 'changes', card.sha, true, now);
  else {
    db.run("update cards set state = 'merging', approver = ? where id = ?", chat, card.id);
    db.run("insert into line(card, try, sha, state) values(?, ?, ?, 'waiting')", card.id, card.try, card.sha);
    db.event(now, 'card.approved', card.id, chat);
  }
  return { ok: true };
}
const inReview = (card: CardRow | undefined, round: number, sha: string): card is CardRow =>
  card?.state === 'review' && !card.click && card.sha === sha && card.try === round;

/** A verdict that comes late counts if nobody else took the review meanwhile. */
export function judge(db: Db, chat: string, id: string, round: number, sha: string, approve: boolean, text: string, now: number): Result {
  db.run('update chats set seen = ? where id = ?', now, chat);
  const card = cardOf(db, id);
  if (approve && card?.approver === chat && card.try === round && ['merging', 'done'].includes(card.state)) return { ok: true, note: 'repeat' };
  if (!inReview(card, round, sha)) return no('STALE');
  const mine = db.has("select 1 from jobs where card = ? and chat = ? and try = ? and kind = 'review'", id, chat, round);
  const late = !mine && card.reviewer === chat && !isRemoved(db, chat) && mayReview(db, card, chat);
  if (!mine && !late) return no('STALE');
  notLazy(db, chat);
  return decide(db, card, chat, approve, text, now);
}
export function ownerJudge(db: Db, id: string, approve: boolean, text: string, now: number): Result {
  const card = cardOf(db, id);
  return card && inReview(card, card.try, card.sha ?? '') ? decide(db, card, 'OWNER', approve, text, now) : no('NOT_OPEN');
}
