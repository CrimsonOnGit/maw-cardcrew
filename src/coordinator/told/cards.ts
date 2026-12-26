// Collects what the jobs about a card say: working on it, reviewing it, and trying a finished feature.
import type { Open } from '../../shared/open.ts';
import type { Bug } from '../../shared/plan-types.ts';
import type { Db } from '../db.ts';
import type { CardRow, ChatRow, FeatureRow, PlanBody, PlanRow } from '../rows.ts';
import { workForm } from '../../shared/texts.ts';
import { cardOf } from '../rules/cards.ts';
import { doneWhen, upstream } from '../rules/done-when.ts';
import { requestOf } from '../rules/goals.ts';
import { form, type Report, type ReviewCard, type TryCard, type WorkCard } from '../texts/jobs.ts';
import { cut, nameOf, type Held, type Scene } from './scene.ts';

const filesOf = (db: Db, card: string, kind: 'change' | 'rely'): string[] =>
  db.list('select path from card_files where card = ? and kind = ? order by rowid', card, kind);
const folder = (held: Held): string => `.cardcrew/work/${held.what}-${held.try}`;

/** What every job about a card says. */
function basics(db: Db, card: CardRow) {
  const { id, title, goal, context, proof_cmd: run, proof_text: expect, bug } = card,
    wish = wishOf(db, card),
    said = bug ? reportOf(db, id) : undefined;
  return {
    id,
    title,
    goal,
    context,
    done_when: doneWhen(db, id),
    ...(run ? { proof: { run, expect } } : {}),
    ...(bug ? { bug: JSON.parse(bug) as Bug } : {}),
    ...(said ? { said } : {}),
    ...(wish ? { wish } : {}),
  };
}

const WISH = 6000;
/** What the owner has asked for in the first place, and what they wanted to change with this stage. */
function wishOf(db: Db, { of_goal, request }: CardRow): string {
  const asked = [of_goal, request].map((id) => (id === null ? undefined : requestOf(db, `request:${id}`))),
    texts = asked.flatMap((entry) => (entry && ['goal', 'stage'].includes(entry.kind) && entry.text.trim() ? [entry.text.trim()] : []));
  return cut([...new Set(texts)].join('\n\n'), WISH);
}

/** The words with which the fault was reported that this card repairs. A card that took over from another one has them from there. */
function reportOf(db: Db, card: string): Report | undefined {
  const plan = db
    .all<PlanRow>("select * from plans where state = 'approved' order by id desc")
    .find(({ body }) => (JSON.parse(body) as PlanBody).news.some(({ id }) => id === card));
  if (plan?.about.startsWith('card:')) return reportOf(db, plan.about.slice(5));
  const request = plan && requestOf(db, plan.about);
  if (request?.kind !== 'feature' && request?.kind !== 'report') return undefined;
  return { who: request.by && nameOf(db, request.by), text: cut(request.text), pictures: JSON.parse(request.pictures) as string[] };
}

/** Why earlier tries of a card came to nothing, the oldest first. */
export function triesOf(db: Db, card: string): { who: string; text: string }[] {
  type Entry = { round: number; order: number; who: string; text: string };
  const entries = [
    ...db
      .all<Entry>("select try round, 1 'order', chat who, text from reviews where card = ? and verdict = 'changes' and text <> '' order by n", card)
      .map((entry) => ({
        ...entry,
        who: nameOf(db, entry.who),
        text: entry.who === 'CHECK' ? entry.text : `sent it back: ${entry.text}`,
      })),
    ...db
      .all<Entry>("select try round, 0 'order', chat who, text from declined where card = ? and kind = 'work' and text <> '' order by rowid", card)
      .map((entry) => ({ ...entry, who: nameOf(db, entry.who), text: `gave it back: ${entry.text}` })),
    ...db
      .all<Entry & { state: string }>(
        "select try round, 2 'order', state, output text from line where card = ? and state in ('failed', 'conflict') order by id",
        card,
      )
      .map((entry) => ({
        ...entry,
        who: 'the merge line',
        text:
          entry.state === 'conflict'
            ? 'It changes the same lines as a card that was added to the project before it.'
            : `Together with the newest version of the project it failed:\n${entry.text}`,
      })),
  ];
  return entries.sort((a, b) => a.round - b.round || a.order - b.order).map(({ who, text }) => ({ who, text: cut(text) }));
}

/** Notes that chats left for the next ones, the newest first. */
export const notesOf = (db: Db, cards: string[], most: number): { card: string; who: string; text: string }[] =>
  db
    .all<{ card: string; chat: string; note: string }>("select card, chat, note from tries where note <> '' order by at desc, rowid desc")
    .filter(({ card }) => cards.includes(card))
    .slice(0, most)
    .map(({ card, chat, note }) => ({ card, who: nameOf(db, chat), text: note }));

/** What the last try that could not be saved as a whole has left in its folder, if that lies on the PC of this chat. */
function behindOf(db: Db, card: string, chat: string): WorkCard['behind'] {
  const last = db.one<{ try: number; chat: string; files: string }>('select * from behind where card = ? order by try desc limit 1', card),
    pcOf = (id: string): string | undefined => db.one<ChatRow>('select * from chats where id = ?', id)?.pc;
  return last && pcOf(last.chat) === pcOf(chat) ? { dir: `.cardcrew/work/${card}-${last.try}`, files: JSON.parse(last.files) as string[] } : undefined;
}

const NOTES = 5;
export async function workOn({ db, vault, sight }: Scene, chat: string, held: Held): Promise<{ card: WorkCard; open: Open }> {
  const row = cardOf(db, held.what)!,
    { id, why, resume_sha: sha } = row,
    names = db.names('protected'),
    files = filesOf(db, id, 'change'),
    known = basics(db, row),
    dir = folder(held);
  const when = db.count("select coalesce(max(at), 0) from events where type = 'work.started' and card = ? and chat = ?", id, chat),
    before = notesOf(db, [...upstream(db, id)], NOTES),
    notes = triesOf(db, id),
    lines = db.list('select line from allowed where card = ?', id);
  const rely_on = filesOf(db, id, 'rely');
  const { start, main, aside } = await vault.startCommit(id, held.try, sha ? { sha, files, protected: names } : undefined),
    long = await sight.long(start);
  return {
    card: {
      ...known,
      dir,
      why,
      change: files.map((path) => ({ path, long: long.get(path) })),
      rely_on,
      before,
      notes,
      behind: behindOf(db, id, chat),
      ...(aside ? { saved: 'aside' as const } : start !== main ? { saved: 'inside' as const } : {}),
    },
    open: {
      n: held.n,
      kind: 'work',
      card: id,
      try: held.try,
      start,
      main,
      aside,
      files,
      message: `${id}: ${row.title}`,
      when,
      protected: names,
      lines,
      form: workForm(),
      pictures: known.said?.pictures ?? [],
    },
  };
}

/** So much of a change is shown. */
const SHOWN = 9000;
export async function reviewOf({ db, vault, sight }: Scene, held: Held): Promise<{ card: ReviewCard; open: Open }> {
  const row = cardOf(db, held.what)!,
    { id } = row,
    sha = row.sha!,
    known = basics(db, row),
    added = db.list('select path from card_files where card = ? and extra = 1 order by rowid', id),
    author = nameOf(db, db.list('select chat from tries where card = ? and try = ? order by rowid desc', id, held.try)[0] ?? null);
  const main = await vault.forkOf(await vault.main(), sha),
    [{ files, diff }, now, then] = await Promise.all([vault.change(main, sha), sight.long(sha), sight.long(main)]),
    long = files.filter(({ path }) => now.has(path) && !then.has(path)).map(({ path }) => ({ path, lines: now.get(path)! })),
    isCut = diff.length > SHOWN;
  return {
    card: { ...known, dir: `${folder(held)}-review`, author, diff: isCut ? diff.slice(0, SHOWN).toWellFormed() : diff, cut: isCut, added, long },
    open: { n: held.n, kind: 'review', card: id, try: held.try, sha, form: form(known.done_when.length), ...(isCut ? { diff } : {}) },
  };
}

export function tryOf({ db }: Scene, held: Held, sha: string): { card: TryCard; open: Open } {
  const { id, title, try_say: say, try_cmd: run, try_open: open, try_steps: steps } = db.one<FeatureRow>('select * from features where id = ?', held.what)!;
  return {
    card: { title, say, dir: `${folder(held)}-try`, run, open, steps: JSON.parse(steps) as string[] },
    open: { n: held.n, kind: 'test', feature: id, try: held.try, sha },
  };
}
