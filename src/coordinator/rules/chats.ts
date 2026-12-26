// Joining and leaving: codes, names, chats and PCs.
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { TIMES } from '../times.ts';
import type { Db } from '../db.ts';
import { no, OUT, UNKNOWN, type ChatRow, type JobRow, type Refused, type Result } from '../rows.ts';
import { cardOf } from './cards.ts';
import { takeAway } from './lost.ts';

/** Short, easy to tell apart, and easy to say. Each is used once in a project, because the note file carries it. */
const NAMES =
  'maple birch cedar aspen hazel rowan willow alder linden juniper laurel olive poplar spruce acacia sequoia magnolia cypress elder myrtle clover fern heather ivy jasmine lotus poppy saffron sorrel thistle basil fennel nettle pepper sage tansy thyme amber coral cobalt flint garnet jade marble onyx opal pebble quartz slate topaz'.split(
    ' ',
  );
/** Without I, O, 0 and 1, which look alike. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const hash = (secret: string): string => createHash('sha256').update(secret).digest('hex');
const plainCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** A line for joining. It works for any number of chats, for 12 hours. Only its hash is kept. */
export function newCode(db: Db, role: 'crew' | 'planner', app: string, now: number): string {
  const letters = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  db.run('delete from codes where made_at < ?', now - TIMES.joinCode);
  db.run('insert into codes values(?, ?, ?, ?)', hash(letters), role, app, now);
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

function newName(db: Db): string {
  const used = new Set(db.list('select name from chats'));
  for (let round = 1; ; round++) {
    const left = NAMES.map((name) => (round === 1 ? name : `${name}${round}`)).filter((name) => !used.has(name));
    if (left.length) return left[randomInt(left.length)]!;
  }
}

export type Joined = { ok: true; id: string; name: string; key: string; role: ChatRow['role']; app: string; note?: string } | Refused;

/** mark: what the app says about its session, or ''. A chat that joins a second time with the same mark gets its name back. */
export function join(db: Db, code: string, pc: string, mark: string, now: number): Joined {
  const line = db.one<{ role: ChatRow['role']; app: string; made_at: number }>('select * from codes where code_hash = ?', hash(plainCode(code)));
  if (!line) return no('NOT_OPEN');
  if (now - line.made_at > TIMES.joinCode) return no('OLD');
  if (db.has('select 1 from pcs where id = ? and removed = 1', pc)) return no('NOT_OPEN');
  const key = randomBytes(32).toString('hex'),
    { role, app } = line;
  const same = mark && db.one<ChatRow>('select * from chats where session_mark = ? and pc = ? and role = ? and removed = 0', mark, pc, role);
  if (same) {
    db.run('update chats set key_hash = ?, seen = ?, gone = 0 where id = ?', hash(key), now, same.id);
    return { ok: true, id: same.id, name: same.name, key, role, app: same.app, note: 'again' };
  }
  const name = newName(db),
    id = `${name}-${randomBytes(2).toString('hex')}`;
  db.run(
    'insert into chats(id, name, app, pc, role, key_hash, session_mark, seen) values(?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    name,
    app,
    pc,
    role,
    hash(key),
    mark,
    now,
  );
  db.event(now, 'chat.joined', '', id);
  return { ok: true, id, name, key, role, app };
}

/** The owner says that it is gone. If it asks again, it is back. Its job goes back like that of any silent chat. */
export const chatGone = (db: Db, id: string): Result => (db.run('update chats set gone = 1 where id = ?', id) ? { ok: true } : no('NOT_OPEN'));

/** Its key is good for nothing any more but to hear that. Its job goes back at once. saved: its files, null if it changed nothing, UNKNOWN if nobody can look. */
export function removeChat(db: Db, id: string, saved: string | null, now: number): Result {
  if (!db.run('update chats set gone = 1, removed = 1 where id = ? and removed = 0', id)) return no('NOT_OPEN');
  loseJob(db, id, saved, 'chat removed', now);
  db.event(now, 'chat.removed', '', id);
  return { ok: true };
}
/** Its app gives it no more hours for now. Somebody else gets its job at once, and it is back as soon as it asks again. saved: as above. */
export function chatOut(db: Db, id: string, saved: string | null, now: number): Result {
  if (!db.run('update chats set gone = ?, seen = ? where id = ? and removed = 0', OUT, now, id)) return no('NOT_OPEN');
  loseJob(db, id, saved, 'out of hours', now);
  db.event(now, 'chat.out', '', id);
  return { ok: true };
}
function loseJob(db: Db, id: string, saved: string | null, why: string, now: number): void {
  const job = db.one<JobRow>('select * from jobs where chat = ?', id);
  if (job?.kind === 'work') takeAway(db, cardOf(db, job.card)!, saved === UNKNOWN ? null : saved, why, now);
  else if (job) db.run('delete from jobs where id = ?', job.id);
}

// ---- the second PC ----

/** Its helper reports once a minute. The time in which it was away does not count against its chats, just like the sleep of the main PC. */
export function pcSeen(db: Db, pc: string, now: number): Result {
  const row = db.one<{ seen: number; removed: number }>('select seen, removed from pcs where id = ?', pc);
  if (row?.removed) return no('NOT_OPEN');
  const away = row && row.seen < now - TIMES.pcAway ? now - row.seen : 0;
  if (away) {
    db.run('update chats set idle_since = min(?, idle_since + ?) where pc = ? and idle_since is not null', now, away, pc);
    db.run('update jobs set last_sign = min(?, last_sign + ?) where chat in (select id from chats where pc = ?)', now, away, pc);
  }
  db.run('insert into pcs(id, seen) values(?, ?) on conflict(id) do update set seen = max(seen, excluded.seen)', pc, now);
  return { ok: true };
}
export const pcsAway = (db: Db, now: number, since = TIMES.pcAway): string[] => db.list('select id from pcs where removed = 0 and seen < ?', now - since);

/** Its key ends, and so do all its chats. Their work cannot be looked at any more, so they count as chats that changed their cards. */
export function removePc(db: Db, pc: string, now: number): Result {
  if (!db.run("update pcs set removed = 1, key = '' where id = ? and removed = 0", pc)) return no('NOT_OPEN');
  for (const id of db.list('select id from chats where pc = ? and removed = 0', pc)) removeChat(db, id, UNKNOWN, now);
  return { ok: true };
}
