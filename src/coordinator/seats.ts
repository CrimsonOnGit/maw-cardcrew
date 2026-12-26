// The chats as the page shows them: what each one does, and for how long.
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';
import { OUT, type ChatRow, type JobKind, type JobRow } from './rows.ts';
import { pcsAway } from './rules/chats.ts';
import { TIMES } from './times.ts';

export type Word = 'planning' | 'working' | 'checking' | 'reviewing' | 'trying' | 'waiting' | 'quiet' | 'parked' | 'out' | 'left';

export interface Seat {
  id: string;
  name: string;
  app: string;
  /** '' for the main PC. */
  pc: string;
  role: ChatRow['role'];
  word: Word;
  /** The card, the feature, or what a planning job is about. */
  job: string;
  /** For so many seconds it has been doing that. */
  since: number;
  /** Seconds without a sign of work, once they are worth a word. Otherwise 0. */
  silent: number;
}

const DOES: Record<JobKind, Word> = { work: 'working', review: 'reviewing', plan: 'planning', test: 'trying' };

export function seats(db: Db, now: number): Seat[] {
  const away = new Set(pcsAway(db, now)),
    jobs = new Map(db.all<JobRow>('select * from jobs').map((job) => [job.chat, job]));
  return db.all<ChatRow>('select * from chats order by rowid').map((chat) => {
    const job = jobs.get(chat.id),
      word = wordOf(chat, job, now, away.has(chat.pc)),
      begun = word === 'checking' ? job!.last_sign : word === 'waiting' ? (chat.idle_since ?? chat.seen) : word === 'quiet' || !job ? chat.seen : job.since,
      still = job && !job.checking && word !== 'quiet' ? now - job.last_sign : 0;
    return {
      id: chat.id,
      name: short(chat.name),
      app: chat.app,
      pc: chat.pc,
      role: chat.role,
      word,
      job: job ? job.card || job.about : '',
      since: Math.max(0, now - begun),
      silent: still > TIMES.still ? still : 0,
    };
  });
}

function wordOf(chat: ChatRow, job: JobRow | undefined, now: number, away: boolean): Word {
  const ago = now - chat.seen;
  if (chat.removed) return 'left';
  if (!job && chat.gone === OUT && ago <= TIMES.left) return 'out';
  if (!job && (chat.gone || ago > TIMES.left)) return 'left';
  if (away) return 'quiet';
  if (!job) return chat.parked ? 'parked' : ago > TIMES.listening ? 'quiet' : 'waiting';
  return job.checking ? 'checking' : DOES[job.kind];
}
