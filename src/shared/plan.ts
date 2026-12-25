import { isReviewOnly, lintPlan, openProblem, pathProblem, usablePaths } from './lint.ts';
import { badPath, fold, foldedClash, isProtected, speller } from './paths.ts';
import type { Card, CardState, Feature, Joined, Must, Plan, Project, Shared, Wanted } from './plan-types.ts';
import { BUG_EXAMPLE } from './read-plan.ts';
import { Files, Order, shapePlan, SIZE, wantedFiles } from './shape.ts';

export type * from './plan-types.ts';
export { readPlan } from './read-plan.ts';
export { isExempt, sideBySide } from './shape.ts';

const unique = <T>(items: Iterable<T>): T[] => [...new Set(items)];
const IN_WORK = ['working', 'review', 'merging'];
const NOT_STARTED = ['ready', 'stopped'];

/** The checks of joinPlan share what they found so far. */
interface Work {
  old: Pick<Plan, 'features' | 'cards'>;
  sent: Plan;
  news: Card[];
  fresh: Set<string>;
  state: (id: string) => CardState;
  must: Must;
  project: Project;
  files: Files;
  /** Old cards that end with this plan, because it drops them or takes them over. */
  gone: Set<string>;
  problems: string[];
  warnings: string[];
}

/** Which old cards the plan takes over or drops, and whether it may. */
function checkEnded(work: Work): void {
  const { old, sent, news, state, must, gone, problems } = work;
  const known = new Set(old.cards.map((card) => card.id)),
    numbers = new Set(old.cards.map((card) => card.id.toLowerCase()));
  for (const card of news) if (numbers.has(card.id.toLowerCase())) problems.push(`${card.id}: this number is taken. Use a new one.`);
  for (const id of gone) {
    const dropped = sent.drop.includes(id);
    if (!known.has(id)) problems.push(`"${dropped ? 'drop' : 'replaces'}" names ${id}, which does not exist.`);
    else if (IN_WORK.includes(state(id))) problems.push(`${id}: a chat is working on it. Leave it as it is.`);
    else if (state(id) === 'done') problems.push(`${id}: it is finished. Leave it as it is.`);
    if (dropped && news.some((card) => card.replaces === id)) problems.push(`${id}: a card cannot be dropped and taken over.`);
  }
  if (must.base && sent.drop.includes(must.base))
    problems.push(`${must.base}: this card creates the project's check, so it cannot be dropped. Let a new card take it over with "replaces".`);
  if (must.card && !gone.has(must.card))
    problems.push(`No card says "replaces": "${must.card}". If nobody needs that card any more, write "drop": ["${must.card}"].`);
}

/** Puts the features of the plan on top of the old ones. */
function joinFeatures(work: Work, heirs: (id: string) => string[]): { features: Feature[]; changes: string[]; ended: boolean } {
  const { old, sent, news, state, must, gone, problems } = work;
  const again = new Map(sent.features.filter((f) => old.features.some((o) => o.id === f.id)).map((f) => [f.id, f]));
  const named = new Set<string>();
  for (const feature of sent.features) {
    if (named.has(feature.id)) problems.push(`Feature "${feature.id}": this id is used twice.`);
    named.add(feature.id);
  }
  for (const feature of again.values())
    if (!news.some((card) => card.id === feature.finish))
      problems.push(`Feature "${feature.id}" already exists. To change it, give it a finish card from this plan. For something new, use a new id.`);
  if (must.feature && !again.has(must.feature))
    problems.push(`Name the feature "${must.feature}" again under "features", with a new finish card and a new proof.`);
  // Somebody who has not seen the bug has to repair it, so the plan says what it looks like and why it happens.
  if ((must.feature || (must.repair && news.length)) && !news.some((card) => card.bug))
    problems.push(
      `At least one card has to describe the bug that it repairs: "bug": ${BUG_EXAMPLE}. If you are not sure about the cause, write "cause_is": "suspected".`,
    );

  const features: Feature[] = [];
  let ended = false;
  for (const feature of old.features) {
    if (again.has(feature.id)) features.push(again.get(feature.id)!);
    else if (heirs(feature.finish).length) features.push({ ...feature, finish: heirs(feature.finish).at(-1)! });
    else if (sent.drop.includes(feature.finish)) {
      // Without its finish card a feature ends, but only if nothing of it is left to do.
      const left = old.cards.some((card) => card.feature === feature.id && !gone.has(card.id) && state(card.id) !== 'done');
      if (left || news.some((card) => card.feature === feature.id))
        problems.push(`${feature.finish} finishes feature "${feature.id}". Give the feature a new finish card, or drop its other cards too.`);
      ended = true;
    } else features.push(feature);
  }
  features.push(...sent.features.filter((feature) => !again.has(feature.id)));
  return { features, changes: [...again.keys()], ended };
}

/** The finish card waits for all other cards of its feature. MAW Cardcrew adds that itself, unless somebody has started the finish card. */
function finishLast(work: Work, features: Feature[], cards: Card[], order: Order): void {
  const { fresh, state, problems } = work;
  for (const feature of features) {
    const finish = order.get(feature.finish);
    if (!finish) continue;
    const others = cards.filter((card) => card.feature === feature.id && card !== finish);
    if (fresh.has(finish.id) || NOT_STARTED.includes(state(finish.id))) finish.after = unique([...finish.after, ...others.map((card) => card.id)]);
    else if (others.some((card) => fresh.has(card.id) && !finish.after.includes(card.id))) {
      const how = state(finish.id) === 'done' ? 'done' : 'already being worked on';
      problems.push(
        `Feature "${feature.id}": its finish card ${finish.id} is ${how}. To change the feature, name it again under "features" with a new finish card and a new proof.`,
      );
    }
  }
}

/** Old cards that nobody has started wait for a new card that splits their file. Those in work are finished first, because they hold the file. */
function waitForSplits(work: Work, shared: Shared[], cards: Card[], order: Order): void {
  const { fresh, state, project, files } = work;
  const open = cards.filter((card) => fresh.has(card.id) || state(card.id) !== 'done');
  if (!shared.some((entry) => entry.split)) return;
  for (const { change, answer } of wantedFiles(open, project, files, shared)) {
    const split = answer?.split;
    if (!split || !change.includes(split)) continue;
    for (const id of change) {
      if (id === split || fresh.has(id) || !NOT_STARTED.includes(state(id)) || order.waits(split, id) || order.waits(id, split)) continue;
      order.get(id)!.after.push(split);
    }
  }
}

/** A project without a check gets one from its first card. Until that card has landed nothing else could pass, so everybody waits for it. Returns the cards that start first. */
function checkFirst(work: Work, cards: Card[], order: Order): Set<string> {
  const { sent, news, fresh, state, must, gone, problems } = work;
  const parts = must.base && gone.has(must.base) ? news.filter((card) => card.replaces === must.base) : must.newCheck && sent.check.trim() ? news : [];
  const starts = parts
    .map((part) => part.id)
    .filter((id) => !order.get(id)!.after.some((d) => parts.some((part) => part.id === d) || (order.get(d) && (fresh.has(d) || state(d) !== 'done'))));
  if (starts.length > 1) {
    const needs = sent.check.trim() ? `"${sent.check.trim()}"` : 'the check';
    problems.push(
      `This project has no check yet, so one small card has to come first and create what ${needs} needs. ${starts.slice(0, -1).join(', ')} and ${starts.at(-1)} start at the same time. Let all other cards wait for that first card with "after".`,
    );
  }
  if (must.newCheck && starts.length === 1 && !must.repair) {
    for (const card of cards)
      if (!fresh.has(card.id) && NOT_STARTED.includes(state(card.id)) && !order.waits(starts[0]!, card.id) && !order.waits(card.id, starts[0]!))
        card.after.push(starts[0]!);
  }
  return new Set(starts);
}

/** Questions about the plan as a whole: does it begin with a prototype, and does it lose or invent something that comes later? */
function askAboutStages({ sent, news, must, warnings }: Work): void {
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
  const leaves = after?.length ?? 0;
  if (must.first && (count > SIZE.firstCards || (count > SIZE.wholeCards && !leaves))) {
    warnings.push(
      `This is the first plan for this goal, and it has ${count} cards${leaves ? '' : ' and leaves nothing for later'}. Plan a prototype first: the smallest version that works from start to finish, about 5 to ${SIZE.firstCards} cards. Your user tries it before the rest is planned. Put the rest under "later", one line per stage.`,
    );
  }
  if (must.first !== undefined && leaves && count < SIZE.smallCards) {
    warnings.push(
      `This plan has only ${count} ${count === 1 ? 'card' : 'cards'} and still leaves something for later: ${after!.map((line) => `"${line}"`).join(', ')}. Did your user ask for it? If not, write "later": [].`,
    );
  }
}

/** What the owner will see and press when a feature is ready to try. */
function checkTry({ sent, files, problems, warnings }: Work, cards: Card[]): void {
  for (const feature of sent.features) {
    const name = `Feature "${feature.id}"`,
      { open, run, steps } = feature.try;
    const problem = openProblem(feature, cards, files);
    if (problem) problems.push(problem);
    if (!open && !run)
      warnings.push(
        `${name}: "try" has neither "open" nor "run", so your user gets no button for the result. Add what to open or which command to run, if there is anything.`,
      );
    if (!steps.length)
      warnings.push(
        `${name}: "try" has no "steps". Your user does not know what to click. Write 2 to 6 short steps in plain words, each with what to do and what your user should see.`,
      );
  }
}

/** Every idea that the planner was shown needs an answer. */
function checkIdeas({ sent, fresh, must, problems }: Work): void {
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
function warnAboutCards({ news, project, files, warnings }: Work): void {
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

function commandsOf({ sent, news }: Work): string[] {
  const all = [
    sent.setup,
    sent.check,
    sent.start,
    ...news.flatMap((card) => [isReviewOnly(card.check) ? '' : card.check, card.proof?.run ?? '']),
    ...sent.features.map((feature) => feature.try.run),
  ];
  return unique(all.map((command) => command.trim()).filter(Boolean));
}

/**
 * Puts a new plan on top of the one in force, and names every problem at once.
 * It runs when the plan arrives and again at the owner's yes. Then (atYes) nothing is judged a second time that may have changed because the crew went on working meanwhile: size, folders, wanted files and ideas.
 */
export function joinPlan(
  old: Pick<Plan, 'features' | 'cards'>,
  plan: Plan,
  state: (id: string) => CardState,
  must: Must,
  project: Project,
  atYes = false,
): Joined {
  const files = new Files(project.files),
    problems: string[] = [],
    warnings: string[] = [];
  const spell = speller([...project.files, ...old.cards.flatMap((card) => [...card.change, ...card.rely_on])]);
  const spellOpen = (open: string): string => (!open || /^[a-z][a-z0-9+.-]*:/i.test(open) || badPath(open) ? open : spell(open));
  const sent: Plan = { ...plan, features: plan.features.map((feature) => ({ ...feature, try: { ...feature.try, open: spellOpen(feature.try.open) } })) };
  const news = sent.cards.map((card) => {
    const usable = usablePaths(card, files, project, problems);
    const after = must.base && !must.repair && card.replaces !== must.base ? [...card.after, must.base] : card.after; // nothing can pass before the project's check exists
    return { ...usable, change: unique(usable.change.map(spell)), rely_on: unique(usable.rely_on.map(spell)), after: unique(after) };
  });
  const shared = sent.shared.map((entry) => ({
    ...entry,
    files: entry.files
      .filter((file) => {
        const problem = pathProblem('"shared"', file, files);
        if (problem) problems.push(problem);
        return !problem;
      })
      .map(spell),
  }));
  const drop = unique(sent.drop),
    fresh = new Set(news.map((card) => card.id));
  const gone = new Set([...news.map((card) => card.replaces).filter(Boolean), ...drop]);
  const work: Work = { old, sent, news, fresh, state, must, project, files, gone, problems, warnings };

  const note = !!must.repair && !news.length && !drop.length && sent.for_owner.length > 0;
  if (!news.length && !drop.length && !note)
    problems.push(
      must.repair ? 'There are no cards. If the cause lies outside the project, write under "for_owner" what your user has to do.' : 'There are no cards.',
    );
  checkEnded(work);

  // Whoever waited for a card that ends waits for the cards that take over.
  const heirs = (id: string): string[] => news.filter((card) => card.replaces === id).map((card) => card.id);
  const forward = (ids: string[]): string[] => unique(ids.flatMap((id) => (gone.has(id) ? heirs(id) : [id])));
  const { features, changes, ended } = joinFeatures(work, heirs);
  const cards = [...old.cards.filter((card) => !gone.has(card.id)), ...news].map((card) => ({ ...card, after: forward(card.after) }));
  const order = new Order(cards);
  finishLast(work, features, cards, order);
  waitForSplits(work, shared, cards, order);
  const starts = checkFirst(work, cards, order);

  const before = new Map(old.cards.map((card) => [card.id, card]));
  const more = cards
    .filter((card) => !fresh.has(card.id))
    .map((card) => {
      const had = new Set(forward(before.get(card.id)!.after));
      return { id: card.id, after: card.after.filter((id) => !had.has(id) && (fresh.has(id) || !before.has(id) || state(id) !== 'done')) };
    })
    .filter((entry) => entry.after.length);

  let wanted: Wanted[] = [];
  if (!atYes) {
    const shape = shapePlan({
      cards: cards.filter((card) => fresh.has(card.id) || state(card.id) !== 'done'),
      fresh,
      shared,
      project,
      files,
      alone: starts,
      state: (id) => (fresh.has(id) ? 'new' : before.has(id) ? state(id) : null),
      earlier: (id) => before.get(id),
    });
    wanted = shape.wanted;
    problems.push(...shape.problems);
    warnings.push(...shape.warnings);
    askAboutStages(work);
    checkIdeas(work);
  }
  checkTry(work, cards);
  warnAboutCards(work);
  const done = new Set(old.cards.filter((card) => state(card.id) === 'done').map((card) => card.id));
  problems.push(
    ...lintPlan({ cards, features }, { fresh, done, changed: new Set(sent.features.map((feature) => feature.id)), endsFeature: ended, repair: !!must.repair }),
  );

  return {
    whole: { features, cards },
    news: cards.filter((card) => fresh.has(card.id)),
    more,
    drop,
    changes,
    later: sent.later,
    owner: sent.for_owner,
    note,
    wanted,
    problems: unique(problems),
    warnings: unique(warnings),
    approvals: news.flatMap((card) => card.change.filter((path) => isProtected(path, project.protected)).map((path) => `${path} (${card.id})`)),
    commands: commandsOf(work),
  };
}
