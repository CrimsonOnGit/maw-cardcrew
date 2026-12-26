// What a planner gets, and what is needed to check its plan.
import type { Card, CardState, Commands, Feature, Must, Plan } from '../../shared/plan-types.ts';
import type { Db } from '../db.ts';
import type { CardRow, FeatureRow, JobRow, PlanRow } from '../rows.ts';
import { buildersIn } from './crew.ts';
import { laterOf, requestOf } from './goals.ts';

/** As the planner sees them: a new check that no card has passed yet is there already. */
export const commandsNow = (db: Db): Commands => ({ setup: db.text('setup'), check: db.text('new_check') || db.text('check'), start: db.text('start') });

/** The plan in force, in the form in which a new plan is put on top of it. */
export function planInForce(db: Db): Pick<Plan, 'features' | 'cards'> {
  const cards = db.all<CardRow>("select * from cards where own = 0 and state <> 'replaced' order by ord, rowid").map((row): Card => {
    const files = (kind: string): string[] => db.list('select path from card_files where card = ? and kind = ? order by rowid', row.id, kind);
    return {
      id: row.id,
      title: row.title,
      feature: row.feature,
      module: row.module,
      goal: row.goal,
      context: row.context,
      why: row.why,
      replaces: '',
      change: files('change'),
      rely_on: files('rely'),
      after: db.list('select needs from card_after where card = ? order by rowid', row.id),
      done_when: db.list('select text from card_lines where card = ? order by n', row.id),
      check: row.check_cmd,
      ...(row.proof_cmd ? { proof: { run: row.proof_cmd, expect: row.proof_text } } : {}),
      ...(row.bug ? { bug: JSON.parse(row.bug) as Card['bug'] } : {}),
    };
  });
  const features = db.all<FeatureRow>('select * from features order by rowid').map((row): Feature => ({
    id: row.id,
    title: row.title,
    finish: row.finish_card,
    try: { say: row.try_say, open: row.try_open, run: row.try_cmd, steps: JSON.parse(row.try_steps) as string[] },
  }));
  return { cards, features };
}

/** What the plan of this job has to answer for. */
function mustOf(db: Db, job: JobRow): Must {
  const request = requestOf(db, job.about),
    commands = commandsNow(db),
    base = db.text('base');
  const must: Must = { commands, alone: !!db.number('alone') };
  if (base) must.base = base;
  else if (!commands.check) must.newCheck = true;
  if (job.about === 'repair') must.repair = true;
  if (job.about.startsWith('card:')) must.card = job.about.slice(5);
  if (request?.kind === 'feature') must.feature = request.feature;
  if (request?.kind === 'report') must.report = true;
  if (request?.kind === 'goal') must.first = !!request.prototype;
  if (request?.kind === 'stage') must.later = laterOf(db, request.goal!).slice(1);
  if (request?.kind === 'goal' || request?.kind === 'stage') {
    must.ideas = JSON.parse(job.ideas) as number[];
    must.builders = buildersIn(db);
  }
  return must;
}

export interface PlanJob {
  about: string;
  old: Pick<Plan, 'features' | 'cards'>;
  state: (id: string) => CardState;
  must: Must;
  /** What the owner said about the last plan for this job, or ''. */
  answer: string;
}
/** Everything that is needed to check the plan of this chat. */
export function planJob(db: Db, chat: string): PlanJob | null {
  const job = db.one<JobRow>("select * from jobs where chat = ? and kind = 'plan'", chat);
  if (!job) return null;
  const states = new Map(db.all<CardRow>('select id, state from cards').map((row) => [row.id, row.state]));
  const last = db.one<PlanRow>('select * from plans where about = ? order by id desc limit 1', job.about);
  return {
    about: job.about,
    old: planInForce(db),
    state: (id) => states.get(id) ?? 'ready',
    must: mustOf(db, job),
    answer: last?.state === 'sent back' ? last.answer : '',
  };
}
