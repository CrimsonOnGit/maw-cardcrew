// What a chat is told while there is no job for it.
import { short } from '../../shared/texts.ts';
import type { Waiting } from '../rows.ts';
import { count, LIMIT, nowRun, run } from './common.ts';

export type Rest =
  | { kind: 'checking'; card: string; seconds: number }
  | {
      kind: 'wait';
      why: Waiting;
      /** The time of day, so that no two answers look the same. */
      clock: string;
      /** Cards that are not finished. */
      open: number;
      planner: boolean;
      /** The owner is reading a plan. */
      planWaits?: boolean;
      /** The app ends commands that name no time limit. */
      limit?: boolean;
    }
  | { kind: 'park'; why: 'idle' | 'no work' }
  | { kind: 'done' }
  | { kind: 'removed' };

export function waiting(me: string, rest: Rest): string {
  const name = short(me),
    back = `When your user writes continue, run: ${run('next', me)}`;
  switch (rest.kind) {
    case 'checking':
      return `The check of ${rest.card} is still running (${count(rest.seconds, 'second')} so far). You need not wait here.\n${nowRun(me)}`;
    case 'wait':
      return (rest.limit ? `${LIMIT}\n\n` : '') + wait(me, rest);
    case 'park':
      if (rest.why === 'no work')
        return `Three jobs in a row went back without any result from you, so stop here. Tell your user: "${name} does not get anywhere. Please check whether this chat may run commands and change files." ${back}`;
      return `There has been nothing to do for a while, so you may stop here. Tell your user: "${name} is parked. Write continue when the MAW Cardcrew page asks for me." ${back}`;
    case 'done':
      return `All cards are finished. You may stop here. Tell your user: "${name}: all cards are finished." If there is more to do later, your user writes continue. Then run: ${run('next', me)}`;
    case 'removed':
      return 'Your user has removed you from this crew. Stop here.';
  }
}

function wait(me: string, { why, clock, open, planner, planWaits }: Rest & { kind: 'wait' }): string {
  const same = `Now run the same command again, at once. It waits by itself: ${run('next', me)}`;
  if (why === 'paused') return `Your user has paused the crew (${clock}).\n${same}`;
  if (planner && planWaits) return `Your user has the plan on the MAW Cardcrew page and is reading it (${clock}).\n${same}`;
  const reason = {
    start: 'Your user has not written the first goal yet.',
    plan: 'Your user is reading the next plan.',
    trying: 'Your user is trying what was built, and may find something to repair.',
    cards: open ? `${count(open, 'card')} ${open === 1 ? 'is' : 'are'} still open.` : 'Another chat is trying what was built.',
  }[why];
  return `No job for you right now (${clock}). ${reason}
The project is not finished, so do not stop and do not write to your user. Waiting is your job now, however often you read this.
${same}`;
}
