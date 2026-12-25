// What must be true after every single step, whatever has happened. The numbers in the messages are those of this list.
import { foldedClash } from '../../src/shared/paths.ts';
import type { CardRow, FeatureRow, JobRow, PlanRow, RequestRow } from '../../src/coordinator/engine.ts';
import type { Run } from './run.ts';

const OPEN = ['working', 'review', 'merging'];

export function check(run: Run): void {
  const { db } = run.e,
    cards = db.all<CardRow>('select * from cards'),
    open = cards.filter((card) => OPEN.includes(card.state)),
    byId = new Map(cards.map((card) => [card.id, card]));
  const wrong = (text: string): never => {
    throw new Error(text);
  };
  const group = <T extends { card: string }>(rows: T[]): Map<string, T[]> => Map.groupBy(rows, (row) => row.card);
  const files = group(db.all<{ card: string; kind: string; key: string }>('select card, kind, key from card_files')),
    locks = group(db.all<{ card: string }>('select card from locks')),
    jobs = group(db.all<JobRow>('select * from jobs')),
    after = group(db.all<{ card: string; needs: string }>('select * from card_after')),
    line = group(db.all<{ card: string; state: string; sha: string }>('select card, state, sha from line'));

  // 1. Two open cards never clash.
  open.forEach((a, n) => {
    for (const b of open.slice(n + 1))
      for (const x of files.get(a.id) ?? [])
        for (const y of files.get(b.id) ?? [])
          if ((x.kind === 'change' || y.kind === 'change') && foldedClash(x.key, y.key)) wrong(`1: ${a.id} and ${b.id} share ${x.key} and ${y.key}`);
  });

  const works = new Map<string, Set<string>>();
  for (const { card, chat } of db.all<{ card: string; chat: string }>('select card, chat from tries union select card, chat from saved'))
    works.set(card, (works.get(card) ?? new Set()).add(chat));
  /** Everybody whose work may be in this card, also from cards that it took over. */
  const authors = (id: string, seen = new Set<string>()): Set<string> => {
    const all = new Set(works.get(id));
    seen.add(id);
    for (const old of cards)
      if (old.resume_sha && !seen.has(old.id) && (JSON.parse(old.replaced_by) as string[]).includes(id))
        for (const chat of authors(old.id, seen)) all.add(chat);
    return all;
  };

  for (const card of cards) {
    const { id, state } = card,
      mine = jobs.get(id) ?? [],
      isOpen = OPEN.includes(state);
    // 2. A card has locks exactly while it is open.
    if (isOpen !== locks.has(id)) wrong(`2: ${id} is ${state}, locks: ${locks.get(id)?.length ?? 0}`);
    // 3. A card in work has exactly one job, of this try.
    if (state === 'working' && !(mine.length === 1 && mine[0]!.kind === 'work' && mine[0]!.try === card.try)) wrong(`3: ${id}`);
    if (mine.length && state !== 'working' && !(state === 'review' && mine[0]!.kind === 'review')) wrong(`3: ${id} is ${state} and has a job`);
    // 4. Nobody approves work that contains something of its own.
    if (card.approver && card.approver !== 'OWNER' && ['merging', 'done'].includes(state)) {
      const { approver } = card;
      if ([...authors(id)].some((chat) => run.isSame(chat, approver))) wrong(`4: ${approver} approved ${id}, which contains its work`);
      if (db.list('select chat from touched where card = ?', id).some((chat) => run.isSame(chat, approver)))
        wrong(`4: ${approver} approved ${id} although it worked on it`);
    }
    const landed = (line.get(id) ?? []).filter((row) => row.state === 'merged');
    // 5. A finished card is part of `main`, and landed once.
    if (state === 'done' && !(landed.length === 1 && run.repo.has(run.repo.head, landed[0]!.sha))) wrong(`5: ${id}`);
    // 11. Only cards that nobody works on are held by a plan.
    if (card.held && !['ready', 'stopped'].includes(state)) wrong(`11: ${id} is held and ${state}`);
    // 12. A replaced card has never landed, and nobody waits for one.
    if (state === 'replaced' && !card.own && (line.get(id) ?? []).some((row) => ['waiting', 'built', 'green', 'merged'].includes(row.state)))
      wrong(`12: ${id} was replaced although it lands`);
    for (const { needs } of state === 'replaced' ? [] : (after.get(id) ?? [])) {
      const other = byId.get(needs);
      if (!other || other.state === 'replaced') wrong(`12: ${id} waits for ${needs}, which is gone`);
      // 15. Everything that an open card waits for is done.
      if (isOpen && other!.state !== 'done') wrong(`15: ${id} is ${state} although ${needs} is not done`);
    }
    // 16. A card that waits for the owner's click has no chat.
    if (card.click && (state !== 'review' || mine.length)) wrong(`16: ${id} waits for a click and is ${state}`);
  }
  if (cards.some((card) => card.held) && !db.has("select 1 from plans where state = 'waiting'")) wrong('11: cards are held without a plan');

  // 6. `main` never loses history and only moves to what passed.
  run.repo.log.forEach((sha, n) => {
    if (!run.passed.has(sha)) wrong(`6: ${sha} was never tested`);
    if (n && !run.repo.has(sha, run.repo.log[n - 1]!)) wrong('6: history is lost');
  });
  // 9. Work that was handed in or saved is on record.
  const recorded = new Set(db.list('select sha from tries union select sha from saved'));
  for (const sha of run.handedIn) if (!recorded.has(sha)) wrong(`9: ${sha} is nowhere on record`);

  // 18. Nobody tries a feature whose finish card it made, and only the owner says that a feature works.
  const features = db.all<FeatureRow>('select * from features');
  for (const feature of features) {
    if (feature.state === 'works' && !run.works.has(`${feature.id} ${feature.round}`)) wrong(`18: nobody has said that ${feature.id} works`);
    if (!byId.has(feature.finish_card) || byId.get(feature.finish_card)!.state === 'replaced') wrong(`18: the finish card of ${feature.id} is gone`);
    if ((byId.get(feature.finish_card)!.state === 'done') === (feature.state === 'building')) wrong(`18: ${feature.id} is ${feature.state}`);
    const open = db.count("select count(*) from requests where kind = 'feature' and state = 'open' and feature = ?", feature.id);
    if (open > 1 || (feature.state === 'broken' && !open)) wrong(`18: ${feature.id} is ${feature.state} and has ${open} repairs`);
  }
  for (const job of db.all<JobRow>("select * from jobs where kind = 'test'")) {
    const feature = features.find(({ id }) => id === job.about);
    if (feature?.state !== 'test' || feature.round !== job.try) wrong(`18: ${job.chat} tries ${job.about}, which is ${feature?.state}`);
    if (db.list('select chat from touched where card = ?', feature!.finish_card).some((chat) => run.isSame(chat, job.chat)))
      wrong(`18: ${job.chat} tries its own feature ${feature!.id}`);
  }

  // 19. What needs the owner never counts or lands without the owner. Every stage makes the list of what comes later shorter.
  const later = new Map(db.all<{ goal: number; n: number }>('select goal, count(*) n from later group by goal').map(({ goal, n }) => [goal, n]));
  for (const plan of db.all<PlanRow>('select * from plans where alone = 1')) {
    const { guarded, proposes } = JSON.parse(plan.body) as { guarded: string[]; proposes: Record<string, string> };
    if (!run.counted.has(plan.id)) {
      run.counted.add(plan.id);
      const request = db.one<RequestRow>("select * from requests where 'request:' || id = ?", plan.about);
      if (request?.kind === 'stage' && (later.get(request.goal!) ?? 0) >= (run.later.get(request.goal!) ?? 0))
        wrong(`19: plan ${plan.id} made the list no shorter`);
    }
    if (Object.values(proposes).some(Boolean)) wrong(`19: plan ${plan.id} brought commands and counted by itself`);
    for (const id of guarded)
      if (['merging', 'done'].includes(byId.get(id)?.state ?? '') && !run.allowed.has(id)) wrong(`19: ${id} was approved although the owner never saw it`);
    for (const id of guarded) if (jobs.get(id)?.[0]?.kind === 'review' && !run.allowed.has(id)) wrong(`19: ${id} is reviewed although the owner never saw it`);
  }
  run.later = later;

  // 20. A new check counts from the first card that has landed with it. Projects that had one from the start have 'c'.
  // The first check of a project counts at once if the card that creates it is through, so that nothing lands without it any more.
  const check = db.text('check'),
    fresh = db.text('new_check'),
    base = db.text('base');
  const shown =
    db.has("select 1 from line where state = 'merged' and passed_with = ?", check) ||
    db.has("select 1 from events where type = 'check.new' and card = '' and text = ? and seq = (select min(seq) from events where type = 'check.new')", check);
  if (check && check !== 'c' && !shown) wrong(`20: no card has passed "${check}"`);
  if (check && check === fresh) wrong('20: a check that counts is still new');
  if (fresh && !check && !base) wrong(`20: "${fresh}" counts for nobody`);
  if (base && !['ready', 'working', 'review', 'merging', 'stopped'].includes(byId.get(base)?.state ?? ''))
    wrong(`20: nobody creates the first check any more: ${base}`);

  // 22. What counts for a goal is a plan for its newest words.
  for (const [id, before] of run.changed) {
    const about = `request:${id}`;
    if (
      db.has("select 1 from requests where id = ? and state = 'planned'", id) &&
      !db.has("select 1 from plans where about = ? and state = 'approved' and id > ?", about, before)
    )
      wrong(`22: the plan for ${about} is older than its words`);
  }
}

/** 13. "All is finished" is told only if that is true. */
export function checkDone(run: Run): void {
  const { db } = run.e;
  const left = [
    ...db.list("select id from cards where state not in ('done', 'replaced')"),
    ...db.all<RequestRow>("select * from requests where state = 'open'").map(({ text }) => text),
    ...db.list("select id from features where state <> 'works'"),
    ...db.list('select text from later'),
    ...db.list("select about from plans where state = 'waiting'"),
  ];
  if (left.length || db.number('broken')) throw new Error(`13: "all is finished" although this is left: ${left.join(', ') || 'main is broken'}`);
}
