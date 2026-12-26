// Turns every reply to a chat into the text that it reads, and says what has to lie ready for its job.
import type { Open, Prepared } from '../shared/open.ts';
import { needsLimit } from '../shared/apps.ts';
import { COMMANDS } from '../shared/texts.ts';
import type { Reply, Said } from './desk.ts';
import { no, type Answer, type ChatRow, type Told } from './rows.ts';
import { UNFINISHED } from './rules/cards.ts';
import { reviewOf, tryOf, workOn } from './told/cards.ts';
import { planningOf } from './told/planning.ts';
import { heldBy, type Held, type Scene } from './told/scene.ts';
import { again, afterCommand, later, type Around } from './texts/answers.ts';
import { LIMIT, nowRun, others, run } from './texts/common.ts';
import { join, remind, review, tryIt, work } from './texts/jobs.ts';
import { planText } from './texts/plans.ts';
import { waiting } from './texts/waiting.ts';

export interface SpeakerParts extends Scene {
  /** Seconds. */
  now: () => number;
  /** Since when the check of this chat goes on. */
  since: (chat: string) => number | undefined;
  /** How the PC of the owner writes numbers, dates and lists. */
  writes: () => Promise<string>;
}

/** After these the chat goes on with the job it has, and the text says how. */
const GOES_ON = new Set(['TROUBLE', 'UNREADABLE', 'NO_COMMAND', 'NO_REASON', 'NO_PROBLEM', 'EVIDENCE', 'TOUCHED', 'PROBLEMS', 'WARNINGS']);
/** These only make sense for the job that the chat still has. */
const ABOUT_THE_JOB = new Set([...GOES_ON, 'NOTHING', 'EMPTY']);
const OF_ITS_CARD: Told['what'][] = ['failed', 'passed', 'again'];
/** Every so manieth job repeats the rules. */
const REMIND = 5;

export class Speaker {
  readonly #parts: SpeakerParts;
  constructor(parts: SpeakerParts) {
    this.#parts = parts;
  }

  joined(chat: string, app: string): string {
    return join(chat, this.#parts.root, { limit: needsLimit(app) });
  }

  help(chat: string): string {
    const held = heldBy(this.#parts.db, chat),
      kinds = { work: 'card', review: 'the review of card', test: 'trying the feature', plan: 'a plan' };
    const job = held
      ? `Your job now: ${kinds[held.kind]}${held.kind === 'plan' ? '' : ` ${held.what}`}. To read it again, run: ${run('next', chat)}`
      : `You have no job right now.\n${nowRun(chat)}`;
    return `${COMMANDS}\n\n${job}`;
  }

  async say(chat: string, reply: Reply): Promise<Prepared & { text: string }> {
    const { db, root } = this.#parts,
      held = heldBy(db, chat),
      { job } = reply;
    if (job && !matches(job, held)) throw new Error(`The job of ${chat} has changed while its answer was written.`); // it asks again
    const around: Around = {
      me: chat,
      others: others(db.list('select id from chats'), root),
      clicks: (card) => (db.has('select 1 from cards where id = ? and guarded = 1', card) ? 'protected' : 'packages'),
      handedIn: reply.told.some(({ what }) => what === 'in' || what === 'click'),
    };
    const mine = ({ card, try: round }: Told): boolean => held?.what === card && held.try === round,
      said = reply.said && stillTrue(reply.said, held),
      told = reply.told.filter((entry) => !OF_ITS_CARD.includes(entry.what) || mine(entry));
    const lines = [
      ...(reply.again ? [again(reply.notCarriedOut)] : []),
      ...(said ? [afterCommand(said, around)] : []),
      ...told.map((entry) => later(entry, around)),
    ].filter(Boolean);
    const knows = told.some((entry) => OF_ITS_CARD.includes(entry.what)) || (said && !said.result.ok && GOES_ON.has(said.result.code)),
      prepared = held ? await this.#jobOf(chat, held, job, around) : null;
    let below = '';
    if (!job) below = said && !said.result.ok && ['NOT_OPEN', 'STALE'].includes(said.result.code) ? nowRun(chat) : '';
    else if (prepared && job.kind !== 'checking') below = knows ? '' : prepared.text;
    else below = this.#rest(chat, job, held);
    const text = [[...new Set(lines)].join('\n'), below].filter(Boolean).join(job ? '\n\n' : '\n');
    return { text, ...(prepared ? { open: prepared.open } : { idle: true }) };
  }

  /** The words of the job, and what has to be there for it. */
  async #jobOf(chat: string, held: Held, job: Answer | undefined, { others }: Around): Promise<{ text: string; open: Open }> {
    const parts = this.#parts,
      { db } = parts,
      { app } = db.one<ChatRow>('select * from chats where id = ?', chat)!;
    const above = (text: string): string => [...(needsLimit(app) ? [LIMIT] : []), ...(held.n % REMIND === 0 ? [remind] : []), text].join('\n\n');
    if (held.kind === 'work') {
      const { card, open } = await workOn(parts, chat, held);
      return { text: above(work(chat, card, others)), open };
    }
    if (held.kind === 'review') {
      const { card, open } = await reviewOf(parts, held);
      return { text: above(review(chat, card, others)), open };
    }
    if (held.kind === 'test') {
      const { card, open } = tryOf(parts, held, job?.kind === 'test' ? job.sha : db.list("select sha from jobs where chat = ? and kind = 'test'", chat)[0]!);
      return { text: above(tryIt(chat, card)), open };
    }
    const { about, scene, open } = await planningOf(parts, held, await parts.writes());
    return { text: above(planText(chat, about, scene, others)), open };
  }

  /** There is no job, or it is being checked. */
  #rest(chat: string, job: Answer, held: Held | null): string {
    const { db, now, since } = this.#parts,
      { app, role } = db.one<ChatRow>('select * from chats where id = ?', chat)!;
    switch (job.kind) {
      case 'checking':
        return waiting(chat, { kind: 'checking', card: job.card, seconds: Math.max(0, now() - (since(chat) ?? held?.last_sign ?? now())) });
      case 'wait':
        return waiting(chat, {
          kind: 'wait',
          why: job.why,
          clock: new Date(now() * 1000).toLocaleTimeString('sv-SE'),
          open: db.count(`select count(*) from cards where own = 0 and ${UNFINISHED}`),
          planner: role === 'planner',
          planWaits: db.has("select 1 from plans where state = 'waiting'"),
          limit: needsLimit(app),
        });
      case 'park':
      case 'done':
      case 'removed':
        return waiting(chat, job);
      default:
        return '';
    }
  }
}

/** The job can only have changed since the reply was made if the owner took it back at that very moment. */
function matches(job: Answer, held: Held | null): boolean {
  if (job.kind === 'checking') return held?.kind === 'work' && held.what === job.card;
  if (job.kind === 'work' || job.kind === 'review') return held?.kind === job.kind && held.what === job.card && held.try === job.try;
  if (job.kind === 'test') return held?.kind === 'test' && held.what === job.feature;
  if (job.kind === 'plan') return held?.kind === 'plan' && held.what === job.about;
  return !held;
}

/** An answer that is given again may speak of a job that has gone meanwhile. */
function stillTrue(said: Said, held: Held | null): Said {
  const { result, about, try: round = 0 } = said;
  if (result.ok || !ABOUT_THE_JOB.has(result.code) || (held?.what === about && held.try === round)) return said;
  return { ...said, result: no('STALE') };
}
