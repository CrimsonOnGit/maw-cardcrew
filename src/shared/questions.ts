// Questions that a planner is asked once, and the answers that every idea needs.
import { isReviewOnly } from './lint.ts';
import { fold, foldedClash } from './paths.ts';
import type { Commands } from './plan-types.ts';
import type { Work } from './plan.ts';
import { SIZE } from './shape.ts';

/** Questions about the plan as a whole: does it begin with a prototype, and does it lose or invent something that comes later? */
export function askAboutStages({ sent, news, must, warnings }: Work): void {
  const before = must.later ?? [],
    after = sent.later,
    count = news.length;
  if (after && after.length < before.length) {
    const lost = before
      .filter((line) => !after.includes(line))
      .map((line) => `"${line}"`)
      .join(', ');
    warnings.push(
      `Under "later" there were ${before.length} lines for after this stage. Your plan leaves ${after.length || 'none'}. Gone: ${lost}. That is right only if this plan builds them. Otherwise write them again.`,
    );
  }
  const builders = must.builders ?? 0;
  if (builders > 1 && count > 2 * builders + 1)
    warnings.push(
      `This plan has ${count} cards for ${builders} chats. Every card costs a review, a test run and a merge, so many small ones take longer than one chat alone. Put together what makes one whole result, above all what something does and how it looks. Keep a card for itself only if it is at least 10 minutes of work, which is more than 400 lines.`,
    );
  const leaves = after?.length ?? 0;
  if (must.first && (count > SIZE.firstCards || (count > SIZE.wholeCards && !leaves))) {
    warnings.push(
      `This is the first plan for this goal, and it has ${count} cards${leaves ? '' : ' and leaves nothing for later'}. Plan a prototype first: the smallest version that works from start to finish, usually 3 to 8 cards. Your user tries it before the rest is planned. Put the rest under "later", one line per stage.`,
    );
  }
  if (must.first !== undefined && leaves && count < SIZE.smallCards) {
    warnings.push(
      `This plan has only ${count} ${count === 1 ? 'card' : 'cards'} and still leaves something for later: ${after!.map((line) => `"${line}"`).join(', ')}. Did your user ask for it? If not, write "later": [].`,
    );
  }
}

/** The owner has gone away and lets plans count by themselves. Some things wait all the same, so the planner had better do without them. */
export function askWhileAway({ warnings }: Work, proposes: Commands, guarded: { id: string; files: string[] }[]): void {
  const changed = Object.entries(proposes)
    .filter(([, command]) => command)
    .map(([name]) => `"${name}"`)
    .join(', ');
  if (changed)
    warnings.push(
      `Your user is away. This plan changes ${changed}, so it waits until your user is back, and nothing else can be planned before. Leave the commands as they are if you can.`,
    );
  for (const { id, files } of guarded)
    warnings.push(
      `Your user is away. ${id} changes ${files.join(', ')}, so it waits for your user when it is finished. Do without that if you can, and let as few cards as possible wait for ${id}.`,
    );
}

/** Every idea that the planner was shown needs an answer. */
export function checkIdeas({ sent, fresh, must, problems }: Work): void {
  const asked = must.ideas ?? [],
    answered = new Set<number>();
  for (const idea of sent.ideas) {
    const name = `Idea ${idea.id}`;
    if (!asked.includes(idea.id)) problems.push(`${name} is not on the list of ideas that this job shows.`);
    if (answered.has(idea.id)) problems.push(`${name} has two answers. Give it one.`);
    answered.add(idea.id);
    if (idea.answer === 'included') {
      const unknown = idea.cards.filter((id) => !fresh.has(id));
      if (!idea.cards.length) problems.push(`${name} is included. Say under "cards" which cards of this plan build it.`);
      else if (unknown.length) problems.push(`${name}: "cards" names ${unknown.join(', ')}, which this plan does not have.`);
    } else if (idea.answer !== 'later' && idea.answer !== 'no') problems.push(`${name}: "answer" must be "included", "later" or "no".`);
    else if (!idea.why.trim()) problems.push(`${name}: say under "why", in one sentence, why the answer is "${idea.answer}".`);
  }
  for (const id of asked)
    if (!answered.has(id))
      problems.push(
        `Idea ${id} has no answer. Add it to the list "ideas": {"id": ${id}, "answer": "included", "cards": ["..."]}, or "later" or "no" with a "why".`,
      );
}

/** Cards without a test, and files that git would not take. */
export function warnAboutCards({ news, project, files, warnings }: Work): void {
  const ignored = project.ignored.map((path) => ({ path, key: fold(path) }));
  for (const card of news) {
    if (isReviewOnly(card.check)) warnings.push(`${card.id} has no test, only a review. Keep that only if no command can check this card.`);
    for (const path of card.change) {
      const key = fold(path),
        hit = ignored.find((entry) => foldedClash(entry.key, key));
      if (!hit || files.names.has(key)) continue;
      const inside = hit.key !== key && !key.startsWith(hit.key + '/');
      warnings.push(
        inside
          ? `${card.id} lists the folder ${path}, but git ignores ${hit.path}. Changes there would not become part of the project.`
          : `${card.id} lists ${path}, but git ignores it, so it would not become part of the project.`,
      );
    }
  }
}
