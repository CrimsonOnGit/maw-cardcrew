// What the PC of each chat remembers in these tests: its job, on the disk, so that it survives when the server is killed.
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Given, Side } from '../../src/coordinator/desk.ts';
import { writeWhole } from '../../src/shared/disk.ts';

type Job = NonNullable<Given['job']>;

export function place(state: string, work: (job: Job) => Promise<string>): Side {
  const folder = path.join(state, 'places'),
    jobs = new Map<string, Job>();
  mkdirSync(folder, { recursive: true });
  const jobOf = (chat: string): Job | undefined => {
    if (!jobs.has(chat))
      try {
        jobs.set(chat, JSON.parse(readFileSync(path.join(folder, chat), 'utf8')) as Job);
      } catch {
        // it never had one
      }
    return jobs.get(chat);
  };
  return {
    before: async (command, chat) => {
      const job = jobOf(chat);
      if (!job) return {};
      return {
        job,
        text: 'What I tried myself, and what I saw: it runs, and it says so\nFor the next chats: \nProblems I found: it does not say what it does',
        ...(command === 'submit' && job.kind === 'work' ? { sha: await work(job) } : {}),
      };
    },
    after: async (chat, { job }) => {
      if (job?.kind !== 'work' && job?.kind !== 'review') return;
      const next: Job = { kind: job.kind, what: job.card, try: job.try, ...(job.kind === 'review' ? { sha: job.sha } : {}) };
      jobs.set(chat, next);
      await writeWhole(path.join(folder, chat), JSON.stringify(next));
    },
  };
}
