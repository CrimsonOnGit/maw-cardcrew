// Collects what a planning job says.
import type { Open } from '../../shared/open.ts';
import type { Card } from '../../shared/plan-types.ts';
import type { Db } from '../db.ts';
import { elsewhereIn } from '../notes.ts';
import { planFileFor } from '../example-plan.ts';
import type { CardRow, FeatureRow, PlanBody, PlanRow } from '../rows.ts';
import { UNFINISHED } from '../rules/cards.ts';
import { buildersIn } from '../rules/crew.ts';
import { laterOf, requestOf } from '../rules/goals.ts';
import { commandsNow, planInForce } from '../rules/plan-job.ts';
import type { PlanAbout, PlanScene } from '../texts/plans.ts';
import { nameOf, type Held, type Scene } from './scene.ts';
import { notesOf, triesOf } from './cards.ts';

const NOTES = 12,
  ELSEWHERE = 8,
  LONG_FILES = 20;
const STATES: Record<string, string> = { ready: 'not started', stopped: 'stopped' };

/** writes: how the PC of the owner writes numbers, dates and lists. */
export async function planningOf(scene: Scene, held: Held, writes: string): Promise<{ about: PlanAbout; scene: PlanScene; open: Open }> {
  const { db, vault, sight, root } = scene,
    last = db.one<PlanRow>('select * from plans where about = ? order by id desc limit 1', held.what),
    again = last?.state === 'sent back',
    { about, later, pictures } = aboutOf(scene, held),
    ideas = (JSON.parse(held.ideas) as number[]).flatMap((id) =>
      db.all<{ id: number; text: string }>("select id, text from ideas where id = ? and state = 'open'", id),
    ),
    cards = db.all<CardRow>('select * from cards where own = 0 order by ord, rowid'),
    unfinished = db.all<CardRow>(`select * from cards where own = 0 and ${UNFINISHED} order by ord, rowid`),
    changes = new Map(unfinished.map(({ id }) => [id, db.list("select path from card_files where card = ? and kind = 'change' order by rowid", id)]));
  const finished = db
    .all<FeatureRow>('select * from features order by rowid')
    .flatMap(({ id, title, finish_card }) =>
      cards
        .filter((card) => card.id === finish_card && card.state === 'done' && card.proof_cmd)
        .map((card) => ({ id, title, run: card.proof_cmd, expect: card.proof_text })),
    );
  const around: PlanScene = {
    project: root,
    check: commandsNow(db).check,
    writes,
    away: !!db.number('alone'),
    again,
    answer: again ? last.answer : '',
    ideas,
    finished,
    open: unfinished.map(({ id, title, state }) => ({ id, title, state: STATES[state] ?? 'a chat is working on it', change: changes.get(id)! })),
    long: [],
    ids: cards.map(({ id }) => id),
    modules: [...new Set(cards.map(({ module }) => module))].filter(Boolean),
    elsewhere: elsewhereOf(db),
    builders: about.kind === 'goal' || about.kind === 'stage' ? buildersIn(db) : 0,
  };
  const long = [...(await sight.long(await vault.main()))].sort((a, b) => b[1] - a[1]).slice(0, LONG_FILES);
  around.long = long.map(([file, lines]) => {
    const wanted = [...changes.values()].filter((files) => files.includes(file)).length;
    return `${file} (${lines} lines${wanted ? `, ${wanted} open ${wanted === 1 ? 'card changes' : 'cards change'} it` : ''})`;
  });
  const file = (again && (JSON.parse(last.body) as PlanBody).file) || planFileFor(later);
  return { about, scene: around, open: { n: held.n, kind: 'plan', about: held.what, file, pictures } };
}

/** What reviewers have written since the last plan that counts, the newest first. */
function elsewhereOf(db: Db): PlanScene['elsewhere'] {
  const since = db.count("select max(at) from plans where state = 'approved'");
  return db
    .all<{ card: string; chat: string; text: string }>('select card, chat, text from reviews where at >= ? order by n desc', since)
    .map(({ card, chat, text }) => ({ card, who: nameOf(db, chat), text: elsewhereIn(text) }))
    .filter(({ text }) => text)
    .slice(0, ELSEWHERE);
}

/** later: what the plan file lists at the beginning. null: it starts empty. */
function aboutOf({ db }: Scene, { what }: Held): { about: PlanAbout; later: string[] | null; pictures: string[] } {
  if (what === 'repair') return { about: { kind: 'repair', output: db.text('broken_output') }, later: null, pictures: [] };
  if (what.startsWith('card:')) {
    const id = what.slice(5),
      card = planInForce(db).cards.find((entry) => entry.id === id)!;
    return { about: { kind: 'card', card: plain(card), why: triesOf(db, id) }, later: null, pictures: [] };
  }
  const request = requestOf(db, what)!,
    { kind, text } = request,
    pictures = JSON.parse(request.pictures) as string[];
  if (kind === 'goal') return { about: { kind, goal: text, prototype: !!request.prototype, pictures }, later: [], pictures };
  if (kind === 'report') return { about: { kind, text, pictures }, later: null, pictures };
  if (kind === 'feature') {
    const { id, title } = db.one<FeatureRow>('select * from features where id = ?', request.feature)!;
    return { about: { kind, id, title, by: request.by && nameOf(db, request.by), text, pictures }, later: null, pictures };
  }
  const goal = request.goal!,
    [stage = '', ...later] = laterOf(db, goal),
    of = db.list('select id from cards where of_goal = ?', goal);
  const about: PlanAbout = {
    kind,
    goal: requestOf(db, `request:${goal}`)?.text ?? '',
    stage,
    first: request.number === 2,
    tried: db.has("select 1 from features where of_goal = ? and (state = 'works' or said <> '')", goal),
    wish: text,
    later,
    notes: notesOf(db, of, NOTES),
  };
  return { about, later, pictures };
}

/** Without what is empty, as a planner would write it. */
const plain = (card: Card): { id: string; feature: string } =>
  Object.fromEntries(Object.entries(card).filter(([, value]) => value !== '' && !(Array.isArray(value) && !value.length))) as { id: string; feature: string };
