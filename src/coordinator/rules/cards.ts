// Cards, their files and the locks on them. Paths in locks and in `Paths` are folded: one spelling for comparing.
import { fold, foldedClash } from '../../shared/paths.ts';
import { LIMITS } from '../times.ts';
import type { Db } from '../db.ts';
import type { CardRow } from '../rows.ts';

export interface Paths {
  change: string[];
  rely: string[];
}
export interface Lock {
  card: string;
  kind: 'change' | 'rely';
  path: string;
}

export const cardOf = (db: Db, id: string): CardRow | undefined => db.one<CardRow>('select * from cards where id = ?', id);
export const UNFINISHED = "state not in ('done', 'replaced')";

/** A card as the database needs it. Everything else has a value to begin with. */
export type NewCard = Pick<CardRow, 'id' | 'ord'> & Partial<CardRow> & { change: string[]; rely_on: string[]; after: string[]; done_when?: string[] };

export function addCard(db: Db, { change, rely_on, after, done_when, ...columns }: NewCard): void {
  const names = Object.keys(columns);
  db.run(`insert into cards(${names.join(', ')}) values(${names.map(() => '?').join(', ')})`, ...(Object.values(columns) as (string | number | null)[]));
  for (const path of change) db.run("insert or ignore into card_files(card, kind, path, key) values(?, 'change', ?, ?)", columns.id, path, fold(path));
  for (const path of rely_on) db.run("insert or ignore into card_files(card, kind, path, key) values(?, 'rely', ?, ?)", columns.id, path, fold(path));
  for (const id of after) db.run('insert or ignore into card_after values(?, ?)', columns.id, id);
  done_when?.forEach((line, n) => db.run('insert into card_lines values(?, ?, ?)', columns.id, n + 1, line));
}

/** The files of all cards that are not finished, read once for a whole question. */
export function allPaths(db: Db): (card: string) => Paths {
  const paths = new Map<string, Paths>();
  for (const { card, kind, key } of db.all<{ card: string; kind: 'change' | 'rely'; key: string }>(
    `select card, kind, key from card_files where card in (select id from cards where ${UNFINISHED})`,
  )) {
    let entry = paths.get(card);
    if (!entry) paths.set(card, (entry = { change: [], rely: [] }));
    entry[kind].push(key);
  }
  return (card) => paths.get(card) ?? { change: [], rely: [] };
}
export function pathsOf(db: Db, card: string): Paths {
  const rows = db.all<{ kind: string; key: string }>('select kind, key from card_files where card = ?', card);
  const some = (kind: string): string[] => rows.filter((row) => row.kind === kind).map((row) => row.key);
  return { change: some('change'), rely: some('rely') };
}

export const locksNow = (db: Db): Lock[] => db.all<Lock>('select * from locks');

/** Could this card be open beside everything that is open now? */
export function isFree(card: string, { change, rely }: Paths, locks: Lock[]): boolean {
  return !locks.some(
    (lock) =>
      lock.card !== card &&
      (change.some((path) => foldedClash(path, lock.path)) || (lock.kind === 'change' && rely.some((path) => foldedClash(path, lock.path)))),
  );
}
/** Do two cards want the same file, so that they cannot be open at once? */
export function inEachOthersWay(a: Paths, b: Paths): boolean {
  return (
    a.change.some((path) => [...b.change, ...b.rely].some((other) => foldedClash(path, other))) ||
    a.rely.some((path) => b.change.some((other) => foldedClash(path, other)))
  );
}
/** Does a card that waits for the owner's click hold one of these files? That can take all night, so nobody keeps a place behind it. */
export function behindClick(db: Db, locks: Lock[]): (card: string, paths: Paths) => boolean {
  const clicks = new Set(db.list('select id from cards where click = 1')),
    theirs = locks.filter((lock) => clicks.has(lock.card));
  return (card, paths) => !isFree(card, paths, theirs);
}
export function lock(db: Db, card: string): void {
  db.run('insert or ignore into locks select card, kind, key from card_files where card = ?', card);
}
/** The only place that releases locks. */
function unlock(db: Db, card: string): void {
  db.run('delete from locks where card = ?', card);
}

/** Cards that still have to wait for another one. */
export function waitingCards(db: Db): Set<string> {
  return new Set(db.list("select distinct a.card from card_after a left join cards c on c.id = a.needs where c.state is null or c.state <> 'done'"));
}

/** How many cards the crew can still get done by itself. Those that wait for the owner do not count, nor what waits behind them. */
export function workLeft(db: Db, givenUp: string[]): number {
  const cards = db.all<Pick<CardRow, 'id' | 'state' | 'click'>>(`select id, state, click from cards where ${UNFINISHED}`),
    after = Map.groupBy(db.all<{ card: string; needs: string }>('select * from card_after'), (row) => row.card),
    paths = allPaths(db),
    waitsForOwner = behindClick(db, locksNow(db)),
    stuck = new Set(
      cards
        .filter((card) => card.click === 1 || givenUp.includes(card.id) || (card.state === 'ready' && waitsForOwner(card.id, paths(card.id))))
        .map((card) => card.id),
    );
  for (let before = -1; before !== stuck.size;) {
    before = stuck.size;
    for (const { id } of cards) if (after.get(id)?.some((row) => stuck.has(row.needs))) stuck.add(id);
  }
  return cards.length - stuck.size;
}

/** The card goes back to the deck, or to the planner after the third failed round. A commit that is given is what the next chat goes on from. */
export function putBack(db: Db, id: string, why: string, sha: string | null, failed: boolean, now: number): void {
  const card = cardOf(db, id)!;
  const fails = card.fails + (failed ? 1 : 0);
  db.run(
    'update cards set state = ?, fails = ?, approver = null, resume_sha = coalesce(?, resume_sha), sha = null, back_why = ?, waiting_since = null, click = 0 where id = ?',
    fails >= LIMITS.fails ? 'stopped' : 'ready',
    fails,
    sha,
    why,
    id,
  );
  db.run('delete from jobs where card = ?', id);
  unlock(db, id);
  db.event(now, 'card.back', id, '', why);
}
export function stopCard(db: Db, id: string, why: string, now: number): void {
  db.run("update cards set state = 'stopped', back_why = ? where id = ?", why, id);
  db.event(now, 'card.stopped', id, '', why);
}
/** No plan that waits for the owner holds a card any more. */
export const letGo = (db: Db): void => void db.run('update cards set held = 0 where held = 1');
/** It is part of the project now. */
export function finishCard(db: Db, id: string, now: number): void {
  db.run("update cards set state = 'done' where id = ?", id);
  unlock(db, id);
  db.event(now, 'card.done', id);
}
/** The owner's own change could not land, or was taken back: it leaves the line. */
export function dropOwn(db: Db, id: string, now: number): void {
  db.run("update cards set state = 'replaced', back_why = 'own change did not land' where id = ?", id);
  unlock(db, id);
  db.event(now, 'own.dropped', id);
}

// Who worked on what. A chat that changed something on a card may never review it.

/** Did this chat do it, or the same chat under another name? Then its app has given both the same mark. The PC does not count: one that comes back after it was removed has a new name. */
const IT =
  "(t.chat = ? or exists(select 1 from chats a join chats b on b.session_mark = a.session_mark where a.id = t.chat and b.id = ? and a.session_mark <> ''))";
export const hasTouched = (db: Db, card: string, chat: string): boolean => db.has(`select 1 from touched t where t.card = ? and ${IT}`, card, chat, chat);
export const hasBuiltFor = (db: Db, feature: string, chat: string): boolean =>
  db.has(`select 1 from touched t join cards c on c.id = t.card where c.feature = ? and ${IT}`, feature, chat, chat);
export const touch = (db: Db, card: string, chat: string): void => void db.run('insert or ignore into touched(card, chat) values(?, ?)', card, chat);
/** This chat had the card but changed nothing on it, so it may review it. A mark that came with saved work stays. */
export function untouch(db: Db, card: string, chat: string): void {
  if (db.has('select 1 from tries where card = ? and chat = ? union select 1 from saved where card = ? and chat = ?', card, chat, card, chat)) return;
  db.run('delete from touched where card = ? and chat = ? and kept = 0', card, chat);
}
export const hasDeclined = (db: Db, card: string, chat: string, kind: string, round?: number): boolean =>
  round === undefined
    ? db.has('select 1 from declined where card = ? and chat = ? and kind = ?', card, chat, kind)
    : db.has('select 1 from declined where card = ? and chat = ? and kind = ? and try = ?', card, chat, kind, round);
export function decline(db: Db, card: string, chat: string, kind: string, round: number, text = ''): void {
  db.run('insert or replace into declined values(?, ?, ?, ?, ?)', card, chat, kind, round, text);
}
export function save(db: Db, card: string, round: number, chat: string, sha: string, why: string, now: number): void {
  db.run('insert into saved(card, try, chat, sha, why, at) values(?, ?, ?, ?, ?, ?)', card, round, chat, sha, why, now);
}
