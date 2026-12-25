// Commands at the wrong moment, about the wrong card, or while git is at work for the merge line. Nothing of that may break a rule.
import type { CardRow, ChatRow, JobRow, Result } from '../../src/coordinator/engine.ts';
import type { Run } from './run.ts';

/** One strange command. */
export function strange(run: Run): void {
  const { e, now } = run,
    { db } = e,
    cards = db.all<CardRow>('select * from cards'),
    chats = db.all<ChatRow>('select * from chats where removed = 0');
  if (!cards.length || !chats.length) return;
  const card = run.pick(cards),
    chat = run.pick(chats),
    round = run.chance(0.7) ? card.try : run.below(card.try + 2),
    job = db.one<JobRow>('select * from jobs where card = ?', card.id);
  const note = (name: string, result: Result): void => run.count(`strange ${name}: ${result.ok ? 'ok' : result.code}`);
  const moves: (() => void)[] = [
    () => note('approval', e.judge(chat.id, card.id, round, run.chance(0.7) ? (card.sha ?? 'none') : 'other', 'approve', '', now)),
    () => !card.click && note('approval of the owner', e.ownerJudge(card.id, 'approve', '', now)),
    () => {
      // A chat on the second PC has gone on in an old folder.
      const had = db.has("select 1 from events where type = 'work.started' and card = ? and chat = ?", card.id, chat.id);
      if (!chat.pc || run.off(chat.id) || !round || !had || (job?.chat === chat.id && job.kind === 'work') || run.isSame(chat.id, card.approver)) return;
      const sha = run.commit('old'),
        result = e.saveLate(chat.id, card.id, round, sha, now);
      if (result.ok) run.handedIn.add(sha);
      note('work from the second PC', result);
    },
    () => card.click === 2 && note('no after a yes', e.clicked(card.id, 'refused', 'no', now)),
    () => note('new cut', e.cutAgain(card.id, now)),
    () => note('drop', e.drop(card.id, now)),
    () => note('clearing of the way', e.clearWay(card.id, round, null, now)),
    () => card.click === 1 && note('yes', e.allow(card.id, [], now)),
    () => note('sign of work', e.sign(chat.id, card.id, round, run.below(5000), now)),
    () => note('result of a check', e.checkPassed(chat.id, card.id, round, 'old', '', now)),
    () => {
      const old = db.list("select id from line where state <> 'built'").map(Number);
      if (old.length) e.lineResult([run.pick(old)], run.chance(0.5), 'red', now);
    },
    () => {
      if (job?.kind !== 'work' || run.off(job.chat)) return;
      const other = db.list('select path from card_files where card = ?', run.pick(cards).id)[0] ?? 'x';
      note(
        'wish for a file',
        e.need(job.chat, card.id, job.try, run.pick([other, run.aFile(), `${run.aFile()}/x.ts`, `${run.aPath()}/`, '../out.ts', 'src']), now),
      );
    },
    () => note('own changes', e.land([run.commit('own')], [run.pick([run.aFile(), run.aPath(), 'src'])], run.chance(0.5), now)),
    () => e.protect(run.chance(0.5) ? [run.pick(['a.ts', 'docs', 'src/ui'])] : [], now),
  ];
  run.pick(moves)();
}

/** While git is at work, everybody goes on. work: one step of somebody. */
export function disturb(run: Run, work: () => void): void {
  const { repo } = run;
  const some = (): void => {
    for (let n = run.calm ? 0 : run.below(3); n > 0; n--) work();
    run.noteRepairer();
  };
  const around =
    <T extends unknown[], R>(real: (...given: T) => Promise<R>) =>
    async (...given: T): Promise<R> => {
      some();
      const result = await real(...given);
      some();
      return result;
    };
  repo.main = around(repo.main.bind(repo));
  repo.merge = around(repo.merge.bind(repo));
  repo.contains = around(repo.contains.bind(repo));
  repo.move = around(repo.move.bind(repo));
}
