import type { Bug, Card, Feature, IdeaAnswer, Plan, Shared } from './plan-types.ts';

/** What a card that repairs a bug has to say, besides the words of the owner, which MAW Cardcrew adds itself. */
export const BUG_PARTS = {
  steps: 'how to see the bug',
  expected: 'what should happen',
  actual: 'what happens instead',
  cause: 'why it happens, with file and function',
  cause_is: '"confirmed" or "suspected"',
};
export const BUG_EXAMPLE =
  '{"steps": "node cli.js 5 km m", "expected": "5000 m", "actual": "5 m", "cause": "lib/length.js, convert(): the factor is never used", "cause_is": "confirmed"}';
const TRY_EXAMPLE = '{"say": "Convert 5 km to m. It shows 5000 m.", "run": "node cli.js 5 km m", "steps": ["Run node cli.js 5 km m. It shows 5000 m."]}';

type Json = Record<string, unknown>;
const isText = (value: unknown): boolean => value === undefined || typeof value === 'string';
const isThing = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((x) => typeof x === 'string');
const isThings = (value: unknown): value is Json[] => Array.isArray(value) && value.every(isThing);

/** An entry that is null counts as missing. Nothing in a plan lies deeper than 5 levels. */
function withoutNull(value: unknown, depth = 0): unknown {
  if (depth > 5) return value;
  if (Array.isArray(value)) return value.map((x) => withoutNull(x, depth + 1));
  if (!isThing(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, x]) => x !== null)
      .map(([key, x]) => [key, withoutNull(x, depth + 1)]),
  );
}

function wrongCard(card: Json): string[] {
  const problems: string[] = [];
  const name = typeof card.id === 'string' && card.id ? card.id : 'A card';
  if (card.id === undefined || card.id === '') problems.push('A card has no id.');
  for (const key of ['id', 'title', 'goal', 'context', 'check', 'feature', 'module', 'why', 'replaces'])
    if (!isText(card[key])) problems.push(`${name}: "${key}" must be a text.`);
  for (const key of ['change', 'rely_on', 'after', 'done_when'])
    if (card[key] !== undefined && !isTexts(card[key])) problems.push(`${name}: "${key}" must be a list of texts.`);
  const { proof, bug } = card;
  if (proof !== undefined && !(isThing(proof) && isText(proof.run) && isText(proof.expect)))
    problems.push(`${name}: "proof" looks like this, with two texts: {"run": "node cli.js 5 km m", "expect": "5000 m"}.`);
  if (bug !== undefined && !(isThing(bug) && [...Object.keys(BUG_PARTS), 'output'].every((key) => isText(bug[key]))))
    problems.push(`${name}: "bug" looks like this, with texts: ${BUG_EXAMPLE}.`);
  return problems;
}

function wrongFeature(feature: Json): string[] {
  const problems: string[] = [];
  const name = typeof feature.id === 'string' && feature.id ? `Feature "${feature.id}"` : 'A feature';
  if (feature.id === undefined || feature.id === '') problems.push('A feature has no id.');
  for (const key of ['id', 'title', 'finish']) if (!isText(feature[key])) problems.push(`${name}: "${key}" must be a text.`);
  const how = feature.try;
  if (how === undefined) return problems;
  if (!isThing(how) || !['say', 'open', 'run'].every((key) => isText(how[key]))) problems.push(`${name}: "try" looks like this: ${TRY_EXAMPLE}.`);
  else if (how.steps !== undefined && !(isTexts(how.steps) && how.steps.length <= 6 && how.steps.every((step) => step.trim())))
    problems.push(`${name}: "steps" under "try" must be a list of at most 6 texts.`);
  return problems;
}

/** Wrong types and missing ids, all of them, each with its name. Nothing else is judged before they are right. */
function wrongTypes(plan: Json): string[] {
  const problems: string[] = [];
  const things = (key: string): Json[] => {
    if (plan[key] === undefined) return [];
    if (isThings(plan[key])) return plan[key];
    problems.push(`"${key}" must be a list of entries: "${key}": [ {...} ].`);
    return [];
  };
  const [cards, features, shared, ideas] = [things('cards'), things('features'), things('shared'), things('ideas')];
  for (const key of ['drop', 'later', 'for_owner'])
    if (plan[key] !== undefined && !isTexts(plan[key])) problems.push(`"${key}" must be a list of texts: "${key}": ["..."].`);
  for (const key of ['setup', 'check', 'start']) if (!isText(plan[key])) problems.push(`"${key}" must be one command, written as a text.`);
  problems.push(...cards.flatMap(wrongCard), ...features.flatMap(wrongFeature));
  for (const entry of shared)
    if (!(typeof entry.file === 'string' || isTexts(entry.file)) || !isText(entry.split) || !isText(entry.why))
      problems.push('An entry under "shared" looks like this: {"file": "src/app.js", "split": "C01"} or {"file": "src/app.js", "why": "..."}.');
  for (const idea of ideas)
    if (!Number.isSafeInteger(idea.id) || !isText(idea.answer) || !isText(idea.why) || (idea.cards !== undefined && !isTexts(idea.cards)))
      problems.push('An entry under "ideas" looks like this: {"id": 3, "answer": "included", "cards": ["C02"]} or {"id": 4, "answer": "later", "why": "..."}.');
  return [...new Set(problems)];
}

// From here on the types are right. What is missing becomes an empty text or an empty list, so that nobody has to ask again.
const text = (value: unknown): string => (value as string | undefined) ?? '';
const texts = (value: unknown): string[] => (value as string[] | undefined) ?? [];
const things = (value: unknown): Json[] => (value as Json[] | undefined) ?? [];

function toBug(bug: Json): Bug {
  return {
    steps: text(bug.steps),
    expected: text(bug.expected),
    actual: text(bug.actual),
    cause: text(bug.cause),
    cause_is: text(bug.cause_is).trim().toLowerCase(),
    output: text(bug.output),
  };
}

function toCard(card: Json): Card {
  const full: Card = {
    id: text(card.id),
    title: text(card.title),
    feature: text(card.feature),
    module: text(card.module),
    goal: text(card.goal),
    context: text(card.context),
    why: text(card.why),
    replaces: text(card.replaces),
    change: texts(card.change),
    rely_on: texts(card.rely_on),
    after: texts(card.after),
    done_when: texts(card.done_when),
    check: text(card.check),
  };
  if (isThing(card.proof)) full.proof = { run: text(card.proof.run), expect: text(card.proof.expect) };
  if (isThing(card.bug)) full.bug = toBug(card.bug);
  return full;
}

function toFeature(feature: Json): Feature {
  const how = isThing(feature.try) ? feature.try : {};
  return {
    id: text(feature.id),
    title: text(feature.title),
    finish: text(feature.finish),
    try: { say: text(how.say), open: text(how.open).trim(), run: text(how.run).trim(), steps: texts(how.steps) },
  };
}

const toShared = (entry: Json): Shared => ({ files: [entry.file].flat() as string[], split: text(entry.split), why: text(entry.why) });
const toIdea = (idea: Json): IdeaAnswer => ({
  id: idea.id as number,
  answer: text(idea.answer).trim().toLowerCase(),
  cards: texts(idea.cards),
  why: text(idea.why),
});

/** Reads the file of a planner. Either there is a plan with the right types, or there are problems. */
export function readPlan(file: string): { plan?: Plan; problems: string[] } {
  let json: unknown;
  try {
    json = withoutNull(JSON.parse(file.replace(/^\ufeff/, '')));
  } catch (error) {
    return { problems: [`The file is not valid JSON: ${(error as Error).message}`] };
  }
  if (!isThing(json)) return { problems: ['The file is not a JSON object.'] };
  const problems = wrongTypes(json);
  if (problems.length) return { problems };
  const plan: Plan = {
    features: things(json.features).map(toFeature),
    cards: things(json.cards).map(toCard),
    shared: things(json.shared).map(toShared),
    ideas: things(json.ideas).map(toIdea),
    drop: texts(json.drop),
    for_owner: texts(json.for_owner),
    later: (json.later as string[] | undefined) ?? null,
    setup: text(json.setup),
    check: text(json.check),
    start: text(json.start),
  };
  return { plan, problems };
}
