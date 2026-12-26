// The chats as the page shows them: what each one does, and when it gave its last sign.
import { short } from '../shared/texts.ts';
import type { Db } from './db.ts';
import type { ChatRow, JobKind, JobRow } from './rows.ts';
import { pcsAway } from './rules/chats.ts';
import { TIMES } from './times.ts';

export type Word = 'planning' | 'working' | 'checking' | 'reviewing' | 'trying' | 'waiting' | 'quiet' | 'parked' | 'left';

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
  /** Seconds since its last sign of work, or since its last question if it has no job. */
  ago: number;
}

const DOES: Record<JobKind, Word> = { work: 'working', review: 'reviewing', plan: 'planning', test: 'trying' };

export function seats(db: Db, now: number): Seat[] {
  const away = new Set(pcsAway(db, now)),
    jobs = new Map(db.all<JobRow>('select * from jobs').map((job) => [job.chat, job]));
  return db.all<ChatRow>('select * from chats order by rowid').map((chat) => {
    const job = jobs.get(chat.id),
      ago = job?.checking ? 0 : Math.max(0, now - (job?.last_sign ?? chat.seen));
    return {
      id: chat.id,
      name: short(chat.name),
      app: chat.app,
      pc: chat.pc,
      role: chat.role,
      word: wordOf(chat, job, ago, away.has(chat.pc)),
      job: job ? job.card || job.about : '',
      ago,
    };
  });
}

function wordOf(chat: ChatRow, job: JobRow | undefined, ago: number, away: boolean): Word {
  if (chat.removed) return 'left';
  if (!job && (chat.gone || ago > TIMES.left)) return 'left';
  if (away) return 'quiet';
  if (!job) return chat.parked ? 'parked' : ago > TIMES.listening ? 'quiet' : 'waiting';
  if (job.checking) return 'checking';
  return ago > TIMES.still ? 'quiet' : DOES[job.kind];
}
