// What the texts for chats are made from, and the job that a chat has.
import { short } from '../../shared/texts.ts';
import type { Vault } from '../../shared/vault.ts';
import type { Db } from '../db.ts';
import type { ChatRow, JobRow } from '../rows.ts';
import type { Sight } from '../sight.ts';

export interface Scene {
  db: Db;
  vault: Vault;
  sight: Sight;
  /** The full path of the project, with plain slashes. */
  root: string;
}

/** The job as it stands in the database. n: the how manieth it is for this chat. */
export type Held = Pick<JobRow, 'kind' | 'try' | 'ideas' | 'checking' | 'last_sign'> & { what: string; n: number };
export function heldBy(db: Db, chat: string): Held | null {
  const job = db.one<JobRow>('select * from jobs where chat = ?', chat);
  if (!job) return null;
  const { kind, ideas, checking, last_sign } = job;
  return { kind, ideas, checking, last_sign, try: job.try, what: job.card || job.about, n: db.count('select jobs_given from chats where id = ?', chat) };
}

/** Who did something, as a chat reads it. */
export function nameOf(db: Db, chat: string | null): string {
  if (chat === 'OWNER') return 'your user';
  if (chat === 'CHECK') return 'the check';
  const known = db.one<ChatRow>('select * from chats where id = ?', chat ?? '');
  return known ? short(known.id) : 'another chat';
}

const LONGEST = 3000;
/** A very long note is cut, or a job would be all notes. */
export const cut = (text: string, longest = LONGEST): string => (text.length > longest ? `${text.slice(0, longest).toWellFormed()} ...` : text);
