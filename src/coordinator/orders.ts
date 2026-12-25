// What each command of a chat does. The job it is about is the one that the chat has in front of it, never simply the one that stands in the database.
import type { Given, Orders } from './desk.ts';
import type { Engine } from './engine.ts';
import { no, type JobKind, type Result } from './rows.ts';

export interface Hands {
  engine: Engine;
  /** Seconds. */
  now: () => number;
  /** Gives a commit a name, so that git never deletes it. */
  keep(card: string, round: number, sha: string): Promise<void>;
  /** Has nothing that the card needs changed between the start of its chat and this `main`? */
  untouched(card: string, round: number, main: string): Promise<boolean>;
  /** The hand-in counts, and its check begins. */
  start(chat: string, card: string, round: number, sha: string, untouched: boolean): Result;
}

type Job = NonNullable<Given['job']>;
const isA = (job: Given['job'], ...kinds: JobKind[]): job is Job => !!job && kinds.includes(job.kind);
const noJob = (about = '') => ({ about, result: no('NOT_OPEN') });

export function orders({ engine, now, keep, untouched, start }: Hands): Orders {
  const verdict =
    (which: 'approve' | 'changes') =>
    async (chat: string, { job, text = '' }: Given) =>
    () => {
      if (!isA(job, 'review', 'test')) return noJob();
      const { kind, what: about, try: round, sha = '' } = job;
      const result =
        kind === 'review' ? engine.judge(chat, about, round, sha, which, text, now()) : engine.tried(chat, about, round, which === 'approve', text, now());
      return { about, result };
    };
  return {
    stay: {
      need:
        async (chat, { job, path = '' }) =>
        () =>
          isA(job, 'work') ? { about: path, result: engine.need(chat, job.what, job.try, path, now()) } : noJob(),
    },
    goOn: {
      submit: async (chat, { job, sha }) => {
        if (!isA(job, 'work') || !sha) return () => noJob();
        const { what: about, try: round } = job,
          main = engine.db.text('main'),
          [free] = await Promise.all([untouched(about, round, main), keep(about, round, sha)]);
        return () => ({ about, result: start(chat, about, round, sha, free && main === engine.db.text('main')) }); // another card may have landed while git was at work
      },
      giveback: async (chat, { job, sha, text = '' }) => {
        if (!job) return () => noJob();
        const { what: about, try: round } = job,
          saved = (isA(job, 'work') && sha) || null;
        if (saved) await keep(about, round, saved);
        return () => ({ about, result: engine.giveBack(chat, about, round, text, saved, now()) });
      },
      approve: verdict('approve'),
      changes: verdict('changes'),
    },
  };
}
