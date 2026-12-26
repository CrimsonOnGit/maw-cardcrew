// The merge line: building a candidate, noting its result, moving `main`. And what happens while `main` is broken.
import { fold, foldedClash } from '../../shared/paths.ts';
import type { Db } from '../db.ts';
import { no, type Behind, type CardRow, type JobRow, type LineRow, type Result } from '../rows.ts';
import { addCard, allPaths, cardOf, dropOwn, finishCard, inEachOthersWay, isFree, lock, locksNow, pathsOf, putBack, UNFINISHED } from './cards.ts';
import { tell } from './crew.ts';
import { featureLanded } from './features.ts';
import { countFirstCheck } from './needed.ts';
import { takeAway } from './lost.ts';

const backToLine = (db: Db, id: number): void => void db.run("update line set state = 'waiting', candidate = null, base = null where id = ?", id);

/** Built, but nobody knows yet whether it passes. */
export const untested = (db: Db): LineRow | undefined => db.one<LineRow>("select * from line where state = 'built' order by id");

/** The next cards to build a candidate from, at most so many. While `main` is broken, only repairs. */
export function toBuild(db: Db, most: number): LineRow[] {
  if (db.has("select 1 from line where state in ('built', 'green')")) return [];
  const only = db.number('broken') ? 'and card in (select id from cards where repair = 1)' : '';
  return db.all<LineRow>(`select * from line where state = 'waiting' ${only} order by id limit ?`, most);
}

/** Notes what git has built. sha: null for a card that did not fit in. Whatever was taken back meanwhile stays out, and then the rest is built again. */
export function noteBuilt(db: Db, base: string, built: { row: LineRow; sha: string | null }[], now: number): number[] {
  const waits = ({ row }: { row: LineRow }): boolean => db.has("select 1 from line where id = ? and state = 'waiting'", row.id);
  for (const { row } of built.filter((entry) => entry.sha === null && waits(entry))) {
    db.run("update line set state = 'conflict' where id = ?", row.id);
    if (cardOf(db, row.card)!.own) dropOwn(db, row.card, now);
    else putBack(db, row.card, 'text conflict', row.sha, false, now);
  }
  const merged = built.filter((entry) => entry.sha !== null);
  if (!merged.every(waits)) return [];
  for (const { row, sha } of merged) db.run("update line set state = 'built', candidate = ?, base = ? where id = ?", sha, base, row.id);
  return merged.map(({ row }) => row.id);
}

/** The result of the full check. If several cards were tested together and it failed, each is tested alone next. check: the one that was passed, or ''. */
export function noteResult(db: Db, ids: number[], passed: boolean, output: string, check: string, now: number): void {
  for (const id of ids) {
    const row = db.one<LineRow>("select * from line where id = ? and state = 'built'", id);
    if (!row) continue;
    if (passed) db.run("update line set state = 'green', passed_with = ? where id = ?", check, id);
    else if (ids.length > 1) backToLine(db, id);
    else {
      db.run("update line set state = 'failed', output = ? where id = ?", output, id);
      const card = cardOf(db, row.card)!;
      db.run('update cards set merge_fails = merge_fails + 1 where id = ?', card.id);
      if (card.own) dropOwn(db, card.id, now);
      else putBack(db, card.id, 'merge failed', row.sha, card.merge_fails > 0, now); // the first time is nobody's fault
    }
  }
}

export const tested = (db: Db): LineRow[] => db.all<LineRow>("select * from line where state = 'green' order by id");
/** `main` has moved meanwhile, so everything is built again. */
export const buildAgain = (db: Db, rows: LineRow[]): void => rows.forEach((row) => backToLine(db, row.id));

/** Git shows these cards as part of `main`. */
export function noteLanded(db: Db, rows: LineRow[], now: number): void {
  for (const { id, card, candidate, passed_with: check } of rows) {
    db.run("update line set state = 'merged' where id = ?", id);
    db.set('main', candidate!);
    finishCard(db, card, now);
    if (cardOf(db, card)!.repair) healed(db);
    if (db.text('base') === card) db.set('base', '');
    if (check && check === db.text('new_check')) {
      db.set('check', check);
      db.set('new_check', '');
      db.event(now, 'check.new', card, '', check);
    }
    countFirstCheck(db, now);
    featureLanded(db, card, now);
  }
}

// ---- main is broken ----

/** The check failed twice on `main` itself. Nobody is blamed, and only a repair may start and land. */
export function mainBroken(db: Db, output: string, now: number): void {
  if (!db.number('broken')) {
    db.set('breakages', db.number('breakages') + 1);
    db.event(now, 'main.broken');
  }
  db.set('broken', 1);
  db.set('broken_output', output);
  db.set('test_main', 0);
  db.run("update cards set repair = 1 where own = 1 and state in ('ready', 'merging')");
  for (const row of db.all<LineRow>("select * from line where state = 'built'")) backToLine(db, row.id);
}
/** It passes again. The cause may have been a port in use, the network or the date. */
export function mainFine(db: Db, now: number): void {
  db.set('test_main', 0);
  if (!db.number('broken')) return;
  healed(db);
  db.event(now, 'main.fine');
}
/** The owner takes over what somebody else has put on `main`. It is tested before anything else lands. */
export function adoptMain(db: Db, sha: string, now: number): void {
  db.set('main', sha);
  db.set('test_main', 1);
  db.event(now, 'main.adopted');
}
/** Repairs that are still open become ordinary cards. Nobody plans one any more. */
function healed(db: Db): void {
  const job = db.one<JobRow>("select * from jobs where kind = 'plan' and about = 'repair'");
  if (job) {
    db.run('delete from jobs where id = ?', job.id);
    tell(db, job.chat, { what: 'fine', card: '', try: 0 });
  }
  db.set('broken', 0);
  db.set('note', 0);
  db.run(`update cards set repair = 0 where ${UNFINISHED}`);
}

/** Who holds a file that a repair waits for. Two cards that only read the same file do not disturb each other. */
export function inTheWay(db: Db): { card: string; try: number; chat: string | null }[] {
  const repairs = db.list("select id from cards where repair = 1 and state = 'ready' and held = 0");
  if (!repairs.length) return [];
  const paths = allPaths(db);
  return db
    .all<CardRow>("select * from cards where repair = 0 and state in ('working', 'review', 'merging')")
    .filter((card) => repairs.some((id) => inEachOthersWay(paths(card.id), paths(id))))
    .map((card) => ({ card: card.id, try: card.try, chat: db.one<JobRow>("select * from jobs where card = ? and kind = 'work'", card.id)?.chat ?? null }));
}
/** It gives way, with the work saved. saved: the newest files of its chat, if there are any. */
export function clearWay(db: Db, id: string, round: number, saved: string | null, now: number, behind?: Behind): Result {
  if (!inTheWay(db).some((entry) => entry.card === id && entry.try === round)) return no('NOT_OPEN');
  return takeAway(db, cardOf(db, id)!, saved, 'gave way', now, behind) ? { ok: true } : no('LANDING');
}

// ---- the owner's own commits ----

/** They go through the same line, as a card that is already approved. While `main` is broken they count as a repair. wait: until the files are free. */
export function land(db: Db, commits: string[], files: string[], wait: boolean, now: number): Result {
  const wanted = files.map(fold),
    busy = locksNow(db).some((other) => wanted.some((path) => foldedClash(other.path, path)));
  if (!commits.length || !files.length) return no('NOT_OPEN');
  if (busy && !wait) return no('BUSY');
  const id = `own-${1 + db.count('select count(*) from cards where own = 1')}`;
  addCard(db, {
    id,
    ord: -2,
    title: 'Your own changes',
    approver: 'OWNER',
    try: 1,
    own: 1,
    repair: db.number('broken') ? 1 : 0,
    sha: commits.at(-1)!,
    waiting_since: now,
    change: files,
    rely_on: [],
    after: [],
  });
  if (!busy) goIn(db, id);
  return { ok: true, note: busy ? 'waits' : id };
}
function goIn(db: Db, id: string): void {
  db.run("update cards set state = 'merging', waiting_since = null where id = ?", id);
  lock(db, id);
  db.run("insert into line(card, try, sha, state) select id, 1, sha, 'waiting' from cards where id = ?", id);
}
/** Own changes that were waiting for a file go as soon as it is free. */
export function ownTurn(db: Db): void {
  for (const id of db.list("select id from cards where own = 1 and state = 'ready' order by rowid"))
    if (isFree(id, pathsOf(db, id), locksNow(db))) goIn(db, id);
}
