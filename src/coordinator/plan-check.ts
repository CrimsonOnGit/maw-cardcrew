// Everything that is looked at before a plan goes to the owner.
import { joinPlan, readPlan } from '../shared/plan.ts';
import type { Joined } from '../shared/plan-types.ts';
import type { Engine } from './engine.ts';
import { isExample } from './example-plan.ts';
import type { Sight } from './sight.ts';

interface Parts {
  engine: Engine;
  sight: Sight;
  /** What is wrong with the proofs of a plan that repairs something. */
  notShown: (chat: string, joined: Joined) => Promise<string[]>;
}

/** text: the file as the planner has written it. */
export async function checkPlan({ engine, sight, notShown }: Parts, chat: string, text: string): Promise<{ problems: string[] } | { joined: Joined }> {
  if (!text.trim()) return { problems: ['The file is empty. Write your plan into it.'] };
  if (isExample(text)) return { problems: ['This is still the example. Write your own plan.'] };
  const { plan, problems } = readPlan(text);
  if (!plan) return { problems };
  const project = await sight.project(),
    job = engine.planJob(chat);
  if (!job) return { problems: [] }; // it has lost its job meanwhile, and hears that
  const joined = joinPlan(job.old, plan, job.state, job.must, project);
  if (joined.problems.length) return { problems: joined.problems };
  const hidden = await notShown(chat, joined);
  return hidden.length ? { problems: hidden } : { joined };
}
