// What each command of a chat does. The job it is about is the one that the chat has in front of it, never simply the one that stands in the database.
import { createHash } from 'node:crypto';
import { isReviewOnly } from '../shared/lint.ts';
import { sideBySide } from '../shared/plan.ts';
import type { Joined } from '../shared/plan-types.ts';
import type { Given, More, Orders, Said, Slip } from './desk.ts';
import type { Engine } from './engine.ts';
import { forOthers, reasonIn, stepsWithout, triedIn, verdictIn } from './notes.ts';
import { no, type FeatureRow, type JobKind, type Result } from './rows.ts';
import { doneWhen } from './rules/done-when.ts';

export interface Hands {
  engine: Engine;
  /** Seconds. */
  now: () => number;
  /** Gives a commit a name, so that git never deletes it. */
  keep(card: string, round: number, sha: string): Promise<void>;
  /** Has nothing that the card needs changed between the start of its chat and this `main`? */
  untouched(card: string, round: number, main: string): Promise<boolean>;
  /** The commit from which a try of a card started. */
  started(card: string, round: number): Promise<string>;
  /** The hand-in counts, and its check begins. note: for the next chats. */
  start(chat: string, card: string, round: number, sha: string, untouched: boolean, note: string): Result;
  /** Only the check. */
  look(chat: string, card: string, round: number, sha: string): Result;
  /** The file that a chat asks for, as the project spells it. */
  file(card: string, round: number, asked: string): Promise<string>;
  /** Reads a plan file and puts it on top of the plan in force. */
  plan(chat: string, text: string): Promise<{ problems: string[] } | { joined: Joined }>;
}

type Job = NonNullable<Given['job']>;
type Outcome = Omit<Said, 'command'>;
const isA = (job: Given['job'], ...kinds: JobKind[]): job is Job => !!job && kinds.includes(job.kind);
const noJob = (): Outcome => ({ about: '', result: no('NOT_OPEN') });
const slip = (code: Slip): Said['result'] => ({ ok: false, code });
/** Only what there is to say. */
const some = (more: More): More => Object.fromEntries(Object.entries(more).filter(([, value]) => value && (!Array.isArray(value) || value.length))) as More;

export function orders(hands: Hands): Orders {
  const { engine, now, keep } = hands,
    { db } = engine;

  /** Does the chat still have the job that it speaks of? */
  const has = (chat: string, { kind, what, try: round, n }: Job): boolean =>
    db.has("select 1 from jobs where chat = ? and kind = ? and try = ? and (card = ? or (card = '' and about = ?))", chat, kind, round, what, what) &&
    (n === undefined || kind !== 'plan' || db.has('select 1 from chats where id = ? and jobs_given = ?', chat, n));

  /** Why the files of a chat cannot be used as they are. */
  function trouble({ sha, trouble = [], unreadable, inRoot }: Given): { code: Slip; more: More } | null {
    const real = trouble.filter(({ why }) => why !== 'nothing');
    if (unreadable !== undefined) return { code: 'UNREADABLE', more: { words: unreadable } };
    if (real.length) return { code: 'TROUBLE', more: { trouble: real } };
    return sha ? null : { code: 'NOTHING', more: { inRoot } };
  }

  const verdict =
    (which: 'approve' | 'changes') =>
    async (chat: string, { job, text = '', touched = [] }: Given) =>
    (): Outcome => {
      if (!isA(job, 'review', 'test')) return noJob();
      const { kind, what: about, try: round, sha = '' } = job,
        end = (result: Said['result'], more: More = {}): Outcome => ({ about, try: round, result, more: some({ kind, ...more }) }),
        test = kind === 'test',
        steps = test ? (JSON.parse(db.list('select try_steps from features where id = ?', about)[0] ?? '[]') as string[]).length : 0,
        lines = test ? steps : doneWhen(db, about).length,
        { missing, problems } = test ? { missing: stepsWithout(text, steps), problems: reasonIn(text) } : verdictIn(text, lines);
      if (which === 'approve' ? missing.length : !problems) {
        if (!has(chat, job)) return end(no('STALE'));
        if (which === 'changes') return end(slip('NO_PROBLEM'));
        return missing.length === lines && !(test ? text.trim() : problems) ? end(slip('EMPTY')) : end(slip('EVIDENCE'), { missing });
      }
      if (which === 'approve' && touched.length && has(chat, job) && !engine.askedBefore(chat, 'touched', now())) return end(slip('TOUCHED'), { touched });
      if (!test) return end(engine.judge(chat, about, round, sha, which, which === 'approve' ? text : problems, now()));
      const result = engine.tried(chat, about, round, which === 'approve', text.trim(), now()),
        state = db.one<FeatureRow>('select * from features where id = ?', about)?.state;
      return end(result, { toOwner: result.ok && which === 'changes' && state === 'try' });
    };

  return {
    stay: {
      need: async (chat, { job, path = '' }) => {
        if (!isA(job, 'work')) return noJob;
        const { what: card, try: round } = job,
          about = await hands.file(card, round, path);
        return () => ({ about, try: round, result: engine.need(chat, card, round, about, now()), more: { kind: 'work', card } });
      },
    },
    goOn: {
      submit: async (chat, given) => {
        const { job, sha, text = '', left, ignored } = given;
        if (!isA(job, 'work')) return noJob;
        const { what: about, try: round } = job,
          wrong = trouble(given),
          main = engine.db.text('main'),
          [free] = await Promise.all([sha && !wrong ? hands.untouched(about, round, main) : false, sha ? keep(about, round, sha) : null]);
        return () => {
          const more = some({ kind: 'work', left, ignored, ...wrong?.more });
          if (wrong && has(chat, job)) return { about, try: round, result: slip(wrong.code), more };
          if (!wrong && sha && !triedIn(text) && has(chat, job)) return { about, try: round, result: slip('UNTRIED'), more: { kind: 'work' } };
          // It is too late for that, so whatever there is is kept.
          if (wrong || !sha)
            return { about, try: round, result: sha ? engine.giveBack(chat, about, round, '', sha, now()) : no('STALE'), more: { kind: 'work' } };
          const untouched = free && main === engine.db.text('main'); // another card may have landed while git was at work
          return { about, try: round, result: hands.start(chat, about, round, sha, untouched, forOthers(text)), more };
        };
      },
      check: async (chat, given) => {
        const { job, sha, left, ignored } = given;
        if (!isA(job, 'work')) return noJob;
        const { what: about, try: round } = job,
          wrong = trouble(given),
          commit = sha || (await hands.started(about, round));
        return () => {
          const end = (result: Said['result'], more: More = {}): Outcome => ({ about, try: round, result, more: some({ kind: 'work', ...more }) }),
            check = db.list('select check_cmd from cards where id = ?', about)[0] ?? '';
          if (!has(chat, job)) return end(no('STALE'));
          if (!check || isReviewOnly(check)) return end(slip('NO_COMMAND'));
          if (wrong && wrong.code !== 'NOTHING') return end(slip(wrong.code), wrong.more);
          return end(hands.look(chat, about, round, commit), { left, ignored });
        };
      },
      giveback: async (chat, { job, sha, text = '', left = [], skipped = [], unreadable }) => {
        if (!job) return noJob;
        const { kind, what: about, try: round } = job,
          saved = (kind === 'work' && sha) || null,
          behind = { files: [...new Set([...skipped, ...left])], unread: unreadable !== undefined },
          reason = reasonIn(text);
        if (saved) await keep(about, round, saved);
        return () => {
          const result = !reason && has(chat, job) ? slip('NO_REASON') : engine.giveBack(chat, about, round, reason, saved, now(), behind);
          return { about, try: round, result, more: { kind } };
        };
      },
      approve: verdict('approve'),
      changes: verdict('changes'),
      plan: async (chat, { job, plan = '' }) => {
        if (!isA(job, 'plan')) return noJob;
        const end = (result: Said['result'], more: More = {}): Outcome => ({ about: job.what, try: 0, result, more: some({ kind: 'plan', ...more }) });
        if (!has(chat, job)) return () => end(no('STALE'));
        const read = await hands.plan(chat, plan);
        return () => {
          if (!has(chat, job)) return end(no('STALE'));
          if ('problems' in read) return end(slip('PROBLEMS'), { problems: read.problems });
          const { joined } = read,
            { warnings, whole, news } = joined;
          if (warnings.length && !engine.askedBefore(chat, createHash('sha256').update(plan).digest('hex'), now()))
            return end(slip('WARNINGS'), { problems: warnings });
          const done = new Set(db.list("select id from cards where state = 'done'")),
            result = engine.sendPlan(chat, joined, now(), plan);
          return end(result, result.ok ? { cards: news.length, side: sideBySide(whole, done).length } : { problems: result.problems });
        };
      },
    },
  };
}
