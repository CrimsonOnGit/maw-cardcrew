// What the chats of the random test do: ask, work, review, try features and write plans. Not always well, and not always in time.
import type { Card, Feature } from '../../src/shared/plan-types.ts';
import type { CardRow, FeatureRow, Job, RequestRow } from '../../src/coordinator/engine.ts';
import { joined, planned } from '../world.ts';
import { checkDone } from './always.ts';
import type { Player, Run } from './run.ts';

const isJob = (kind: string): boolean => ['work', 'review', 'test', 'plan'].includes(kind);
const roundOf = (job: Job): number => ('try' in job ? job.try : 0);
const about = (job: Job): string => ('card' in job ? job.card : job.kind === 'plan' ? job.about : job.feature);

export function asks(run: Run, player: Player): void {
  const answer = run.ask(player.id);
  // 7. Asking twice gives the same job.
  if (isJob(answer.kind)) {
    const { told, ...again } = run.e.next(player.id, run.now);
    if (told.length || JSON.stringify(again) !== JSON.stringify(answer)) throw new Error(`7: ${player.id} got two answers`);
  }
  player.job = isJob(answer.kind) ? (answer as Job) : null;
  player.asleep = ['park', 'done', 'removed'].includes(answer.kind);
  if (player.asleep) run.count(answer.kind === 'park' ? 'chat was told to stop' : `chat heard "${answer.kind}"`);
  if (answer.kind === 'done') checkDone(run);
  if (player.job) player.start = run.e.db.count('select coalesce(max(seq), 0) from events');
}
export function signOfWork(run: Run, player: Player): void {
  if (player.job) run.e.sign(player.id, about(player.job), roundOf(player.job), 0, run.now);
}

/** What it does at the end of its job. The message may arrive much later. good: how likely it finds nothing wrong. */
export function finish(run: Run, player: Player, good: number): () => void {
  const job = player.job!,
    { id, start } = player;
  let sent = '';
  return () => {
    const out = !run.isIn(id);
    if (run.off(id) || (out && (job.kind === 'plan' || run.chance(0.3)))) return; // nothing gets through, unless its command was on the way when it was removed
    if (job.kind === 'plan') writePlan(run, player, job.about, good < 0.9);
    if (job.kind === 'review') {
      const result = run.e.judge(id, job.card, job.try, job.sha, run.chance(good) ? 'approve' : 'changes', '', run.now);
      if (out && result.ok && result.note !== 'repeat') throw new Error(`21: the verdict of ${id} counts, which was removed`);
      run.count(out ? 'verdict of a chat that was removed' : result.ok ? 'verdict' : 'verdict too late');
    }
    if (job.kind === 'test') {
      const result = run.e.tried(id, job.feature, job.try, run.chance(good), 'what it saw', run.now);
      if (result.ok) run.testing.delete(id);
      run.count(result.ok ? 'chat tried a feature' : 'chat tried a feature too late');
    }
    if (job.kind === 'work' && !run.unchanged.has(`${id} ${job.card} ${job.try}`)) {
      sent ||= run.commit('w');
      handIn(run, id, job.card, job.try, sent, run.untouched(job.card, start));
    }
  };
}

export function handIn(run: Run, chat: string, card: string, round: number, sha: string, untouched: boolean): void {
  const start = run.e.startCheck(chat, card, round, sha, untouched, run.now);
  if (start.ok && start.note !== 'repeat' && !run.isIn(chat)) throw new Error(`21: ${chat} got ${card} back, and it was removed`);
  if (!start.ok) {
    if (start.code === 'CHECKING') return;
    run.paid(chat, 'late', card, round);
    run.handedIn.add(sha);
    run.count('hand-in too late, kept');
    return;
  }
  if (start.note === 'repeat') return run.count('hand-in repeated');
  if (start.note === 'replaced') run.stopCheck(card);
  else run.paid(chat, 'late', card, round);
  if (start.note === 'ask') {
    if (!run.e.needsClick(chat, card, round, sha, '', run.now).ok) throw new Error(`${card} should wait for the owner`);
    run.handedIn.add(sha);
    run.owe(chat, 'click', card, round);
    return run.count('a protected file waits for the owner');
  }
  run.count(start.note === 'late' ? 'late work got its card back' : start.note ? 'a newer hand-in replaced the older' : 'hand-in');
  run.checks.push({ chat, card, try: round, sha });
  if (run.chance(0.35)) run.checkOver();
}

export function givesBack(run: Run, player: Player): void {
  const job = player.job!,
    saved = job.kind === 'work' ? run.save(player.id, job.card, job.try, 0.7, 'back') : null,
    checked = job.kind === 'work' ? run.workOf(job.card) : undefined;
  if (saved) run.handedIn.add(saved);
  if (run.e.giveBack(player.id, about(job), roundOf(job), 'I cannot do this.', saved, run.now).ok) {
    if (!saved && checked?.checking) run.handedIn.add(checked.sha);
    if (checked) run.stopCheck(checked.card);
    if (job.kind === 'test') run.testing.delete(player.id);
    run.count(`${job.kind} given back`);
  } else if (job.kind === 'work') {
    run.unchanged.delete(`${player.id} ${job.card} ${job.try}`);
    if (saved) run.count('work given back too late, kept');
  }
  player.job = null;
}
export function needsFile(run: Run, player: Player): void {
  if (player.job?.kind !== 'work') return;
  const result = run.e.need(player.id, player.job.card, player.job.try, run.chance(0.9) ? run.aFile() : run.aPath(), run.now);
  run.count(result.ok ? 'one more file' : `one more file refused: ${result.code}`);
}

// ---- plans ----

/** Writes a plan for the job. wildly: it also reaches for cards that others may be busy with, and lets cards wait for anything. */
function writePlan(run: Run, player: Player, job: string, wildly: boolean): void {
  const { db } = run.e,
    { now } = run;
  const mine = db.has("select 1 from jobs where chat = ? and kind = 'plan' and about = ?", player.id, job);
  if (job === 'repair' && run.chance(0.3)) {
    const sent = run.e.sendPlan(player.id, joined([], { note: true, owner: ['Close the other program.'] }), now);
    if (sent.ok) {
      run.count('note instead of a repair');
      player.job = null;
    }
    return;
  }
  const cards = db.all<CardRow>('select * from cards'),
    features = db.all<FeatureRow>('select * from features');
  const request = db.one<RequestRow>("select * from requests where 'request:' || id = ?", job);
  const news: Card[] = [],
    changed = new Map<string, Feature>();
  const add = (change: string[], more: Partial<Card> = {}): Card => {
    const card = planned(`${job === 'repair' ? 'r' : 'p'}${run.number()}`, change, more);
    news.push(card);
    return card;
  };
  const describe = (id: string, finish: string): void =>
    void changed.set(id, { id, title: id, finish, try: { say: 'Try it.', open: '', run: '', steps: ['Look.'] } });
  const any = (): string => run.pick(cards).id;

  const over = new Set<CardRow>(cards.filter((card) => `card:${card.id}` === job));
  if (wildly && cards.length && run.chance(0.5)) over.add(run.pick(cards));
  if (job === 'repair') add([run.aFile()], { after: wildly && cards.length && run.chance(0.2) ? [any()] : [] });
  for (const old of over) {
    const files = db.list("select path from card_files where card = ? and kind = 'change'", old.id),
      after = db.list('select needs from card_after where card = ?', old.id),
      parts = files.length > 1 && run.chance(0.4) ? [files.slice(0, 1), files.slice(1)] : [files];
    const heirs = parts.map((part) => add(part, { feature: old.feature, replaces: old.id, after: wildly && run.chance(0.3) ? [any()] : [...after] }));
    // Whoever takes over the finish card of a feature finishes it.
    for (const feature of features.filter((one) => one.finish_card === old.id)) {
      const last = heirs.at(-1)!;
      last.after = [...new Set([...last.after, ...heirs.slice(0, -1).map((card) => card.id)])];
      describe(feature.id, last.id);
    }
  }
  if (request || (wildly && run.chance(0.2))) {
    const feature =
      request?.kind === 'feature'
        ? request.feature
        : request?.kind === 'report' && features.length && run.chance(0.6)
          ? run.pick(features).id
          : run.chance(0.6)
            ? `f${run.number()}`
            : '';
    const own: Card[] = [];
    for (let n = 1 + run.below(3); n > 0; n--) own.push(add([run.aFile()], { feature, after: wildly && cards.length && run.chance(0.3) ? [any()] : [] }));
    if (feature) {
      own.at(-1)!.after.push(...own.slice(0, -1).map((card) => card.id));
      if (changed.has(feature)) own.at(-1)!.after.push(changed.get(feature)!.finish);
      describe(feature, own.at(-1)!.id);
    }
  }
  const loose = (card: CardRow): boolean => !card.own && !over.has(card);
  const drop =
    wildly && cards.length && run.chance(0.15) ? [run.pick(cards)].filter((card) => loose(card) && card.id !== db.text('base')).map((card) => card.id) : [];
  const more =
    wildly && cards.length && news.length && run.chance(0.3)
      ? [run.pick(cards)].filter((card) => loose(card) && !drop.includes(card.id)).map((card) => ({ id: card.id, after: [news[0]!.id] }))
      : [];
  const must = mine ? run.e.planJob(player.id)!.must : {};
  const result = run.e.sendPlan(
    player.id,
    joined(news, {
      features: [...changed.values()],
      more,
      drop,
      later: later(run, request),
      owner: run.chance(0.05) ? ['Get a key.'] : [],
      guarded: news.filter(() => run.chance(0.08)).map((card) => card.id),
      proposes: must.newCheck || run.chance(0.04) ? { check: `check ${run.number()}` } : {},
      ideas: (must.ideas ?? []).map((id) => ({ id, answer: run.pick(['included', 'later', 'no']), cards: [], why: '' })),
    }),
    now,
  );
  if (result.ok) {
    run.count(`plan for ${request?.kind ?? (job === 'repair' ? 'a repair' : 'a stopped card')} ${result.note === 'counts' ? 'counted by itself' : 'sent'}`);
    player.job = null;
  } else for (const problem of result.problems ?? [result.code]) run.count(`plan refused: ${problem.replace(/^\S+: /, '').replace(/\b(own-|c|p|r)\d+/g, 'X')}`);
}
/** Now and then a stage makes the list no shorter. */
function later(run: Run, request: RequestRow | undefined): string[] | null {
  if (request?.kind === 'goal') return Array.from({ length: run.chance(0.5) ? 1 + run.below(3) : 0 }, (_, n) => `wish ${n}`);
  if (request?.kind !== 'stage') return run.chance(0.1) ? ['must be ignored'] : null;
  if (run.chance(0.7)) return null;
  return Array.from({ length: run.below(4) }, (_, n) => `wish ${n}`);
}
