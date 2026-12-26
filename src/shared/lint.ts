import { badPath, fold, foldedClash, isProtected, unstorable } from './paths.ts';
import type { Card, Feature, Plan, Project } from './plan-types.ts';
import { BUG_PARTS } from './read-plan.ts';
import { type Files, Order } from './shape.ts';

const MAX_LINES = 5;
export const isReviewOnly = (check: string): boolean => check.trim().toLowerCase() === 'review only';

/** Is something wrong with a path that a plan names? who: the card or the entry that names it. */
export function pathProblem(who: string, path: string, files: Files): string | null {
  const bad = badPath(path);
  if (bad === 'control character') return `${who}: a path contains a line break or another control character.`;
  if (/[*?]/.test(path)) return `${who}: "${path}" has a wildcard. Name files or whole folders.`;
  if (bad) return `${who}: "${path}" leaves the project.`;
  if (unstorable(path) && !files.has(path)) return `${who}: Windows cannot store the name "${path}". Use another one.`;
  return null;
}

/** Checks the paths of a new card and leaves out those that cannot be used, so that everything after this may rely on them. */
export function usablePaths(card: Card, files: Files, project: Project, problems: string[]): Card {
  const usable = (paths: string[]): string[] =>
    paths.filter((path) => {
      const problem = pathProblem(card.id, path, files);
      if (problem) problems.push(problem);
      return !problem;
    });
  if (!card.change.length) problems.push(`${card.id}: "change" lists no files.`);
  const change = usable(card.change);
  for (const path of change)
    if (files.isFolder(path) && isProtected(path, project.protected))
      problems.push(`${card.id}: ${path} is a protected folder. Name every file in it that the card changes.`);
  return { ...card, change, rely_on: usable(card.rely_on) };
}

function titleProblem(title: string): string | null {
  if (/[\\/@]/.test(title)) return 'the title may not contain / \\ or @, because it is shown on the shared board.';
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(title)) return 'the title must be one line.';
  return null;
}

function lintBug(card: Card): string[] {
  const { bug } = card;
  if (!bug) return [];
  const missing = (Object.keys(BUG_PARTS) as (keyof typeof BUG_PARTS)[]).filter((key) => !bug[key].trim());
  if (missing.length) return [`${card.id}: "bug" does not say ${missing.map((key) => `${BUG_PARTS[key]} ("${key}")`).join(', ')}.`];
  if (bug.cause_is !== 'confirmed' && bug.cause_is !== 'suspected')
    return [`${card.id}: "cause_is" must be "confirmed" (you saw it happen and found the place) or "suspected".`];
  return [];
}

/** The id is also the name of a folder and of commits. */
function idProblem(id: string): string | null {
  const no = `"${id}" cannot be the id of a card`;
  if (!/^[a-z0-9][a-z0-9_-]{0,19}$/i.test(id)) return `${no}. Use a short one of letters, digits, - and _, such as C01.`;
  if (unstorable(id)) return `${no}, because Windows cannot use it as a name. Use one such as C01.`;
  if (/^own-/i.test(id)) return `${no}, because the changes of your user are called that. Use one such as C01.`;
  return null;
}
/** Without a text to look for, every output would do. */
const isProof = (proof: Card['proof']): boolean => !!proof?.run.trim() && !!proof.expect.trim();

function lintCard(card: Card, repair: boolean): string[] {
  const problems: string[] = [],
    id = idProblem(card.id);
  if (id) problems.push(id);
  const title = titleProblem(card.title);
  if (title) problems.push(`${card.id}: ${title}`);
  for (const key of ['title', 'goal', 'context', 'check', 'feature'] as const) {
    if (card[key].trim() || (repair && key === 'feature')) continue;
    problems.push(`${card.id}: "${key}" is missing.${key === 'context' ? ' One sentence: what is this card good for in the product?' : ''}`);
  }
  if (!card.done_when.some((line) => line.trim())) problems.push(`${card.id}: "done_when" is empty.`);
  else if (card.done_when.length > MAX_LINES)
    problems.push(`${card.id}: "done_when" has ${card.done_when.length} lines. The limit is ${MAX_LINES}, so split the card.`);
  const relies = card.rely_on.map(fold);
  for (const path of card.change)
    if (relies.some((other) => foldedClash(fold(path), other))) problems.push(`${card.id}: "${path}" is in both "change" and "rely_on".`);
  return [...problems, ...lintBug(card)];
}

function lintFeature(feature: Feature): string[] {
  const problems: string[] = [],
    name = `Feature "${feature.id}"`;
  if (!feature.title.trim()) problems.push(`${name}: "title" is missing.`);
  const title = titleProblem(feature.title);
  if (title) problems.push(`${name}: ${title}`);
  if (!feature.try.say.trim()) problems.push(`${name} needs "try" with "say": one sentence that tells your user how to see that it works.`);
  return problems;
}

/** Cards that wait for each other in a circle can never start. */
function circles(cards: Card[], order: Order): string[] {
  const problems: string[] = [],
    state = new Map<string, 'open' | 'done'>();
  const walk = (id: string, path: string[]): void => {
    if (state.get(id) === 'done') return;
    if (state.get(id) === 'open') {
      problems.push(
        `Cards wait for each other in a circle: ${[...path.slice(path.indexOf(id)), id].join(' > ')}. A finish card always waits for the other cards of its feature.`,
      );
      return;
    }
    state.set(id, 'open');
    for (const next of order.get(id)!.after) if (order.get(next)) walk(next, [...path, id]);
    state.set(id, 'done');
  };
  for (const card of cards) walk(card.id, []);
  return problems;
}

/** A card that relies on a file which another unfinished card changes must say which of them comes first. */
function unordered(cards: Card[], order: Order, fresh: Set<string>, done: Set<string>): string[] {
  const problems: string[] = [];
  const open = cards
    .filter((card) => !done.has(card.id))
    .map((card) => ({ id: card.id, change: card.change.map(fold), rely: card.rely_on.map((path) => ({ path, key: fold(path) })) }));
  for (const card of open) {
    for (const { path, key } of card.rely) {
      for (const other of open) {
        if (other === card || (!fresh.has(card.id) && !fresh.has(other.id)) || !other.change.some((file) => foldedClash(file, key))) continue;
        if (order.waits(card.id, other.id) || order.waits(other.id, card.id)) continue;
        problems.push(
          fresh.has(card.id)
            ? `${card.id} relies on ${path}, which ${other.id} changes. Say with "after" which one comes first.`
            : `${other.id} changes ${path}, which ${card.id} relies on. Add ${card.id} to the "after" of ${other.id}, or replace ${card.id}.`,
        );
      }
    }
  }
  return problems;
}

export interface LintInput {
  /** The new cards. Only problems that involve one of them are named, because the planner cannot change the others. */
  fresh: Set<string>;
  done: Set<string>;
  /** The features that this plan names. */
  changed: Set<string>;
  /** A plan may consist of nothing but the end of a feature. */
  endsFeature: boolean;
  /** A repair of the project itself needs no feature and no proof. */
  repair: boolean;
}

/** What has to be right in every plan, whatever its size. The paths are checked before this. */
export function lintPlan(plan: Pick<Plan, 'cards' | 'features'>, input: LintInput): string[] {
  const { fresh, done, changed, endsFeature, repair } = input,
    { cards, features } = plan;
  const problems: string[] = [],
    order = new Order(cards);
  const ids = new Set<string>(),
    featureIds = new Set<string>();
  for (const card of cards) {
    if (ids.has(card.id.toLowerCase())) problems.push(`${card.id}: this id is used twice.`);
    ids.add(card.id.toLowerCase());
    if (fresh.has(card.id)) problems.push(...lintCard(card, repair));
    if (fresh.has(card.id) && card.proof && !isProof(card.proof) && !features.some((feature) => feature.finish === card.id))
      problems.push(`${card.id}: its "proof" needs "run" and "expect": a command, and a text that it prints only if the card works.`);
    for (const id of card.after) if (!order.get(id)) problems.push(`${card.id}: "after" names ${id}, which does not exist.`);
  }
  problems.push(...circles(cards, order));
  if (!features.length && !endsFeature && !repair) problems.push('There are no features.');
  for (const feature of features) {
    if (featureIds.has(feature.id)) problems.push(`Feature "${feature.id}": this id is used twice.`);
    featureIds.add(feature.id);
    if (changed.has(feature.id)) problems.push(...lintFeature(feature));
    const finish = order.get(feature.finish);
    if (!finish) problems.push(`Feature "${feature.id}": its finish card ${feature.finish} does not exist.`);
    else if (fresh.has(finish.id) && !isProof(finish.proof))
      problems.push(`${finish.id}: it finishes feature "${feature.id}", so it needs "proof" with "run" and "expect".`);
  }
  for (const card of cards)
    if (fresh.has(card.id) && card.feature && !featureIds.has(card.feature))
      problems.push(`${card.id}: feature "${card.feature}" is not in the list of features.`);
  return [...problems, ...unordered(cards, order, fresh, done)];
}

/** Kinds of files that are only shown. Opening any other kind could start a program. */
const SHOWN = /\.(html?|svg|png|jpe?g|gif|webp|pdf|txt|md|csv|mp3|wav|mp4|webm)$/i;
export const isShown = (file: string): boolean => SHOWN.test(file);
const LOCAL_ADDRESS = /^http:\/\/(127\.0\.0\.1|localhost):(\d{1,5})(?:[/?#][^\s"'`<>\\]*)?$/;
/** Where an address on this PC leads to. null: it is no such address. */
export function localAddress(open: string): { host: string; port: number } | null {
  const [, host = '', port = ''] = LOCAL_ADDRESS.exec(open) ?? [];
  return Number(port) > 0 && Number(port) < 65536 ? { host, port: Number(port) } : null;
}

/** What the button "Open it" would open. cards: all cards of the plan, because the file may not exist yet. */
export function openProblem(feature: Feature, cards: Card[], files: Files): string | null {
  const name = `Feature "${feature.id}"`,
    { open, run } = feature.try;
  if (!open) return null;
  if (localAddress(open)) return run ? null : `${name}: nothing answers at ${open} until something is started. Write the command for that under "run".`;
  if (/^[a-z][a-z0-9+.-]+:/i.test(open))
    return `${name}: "open" is a file in the project or an address on this PC, such as http://127.0.0.1:3000/, but not "${open}".`;
  const bad = pathProblem(`${name}, "open"`, open, files);
  if (bad) return bad;
  if (!isShown(open))
    return `${name}: "open" names ${open}, which is not a kind of file that is only shown. Opening it could start a program. Write a command under "run" instead.`;
  const key = fold(open);
  if (files.names.has(key) || cards.some((card) => card.change.some((path) => fold(path) === key || (/[\\/]$/.test(path) && key.startsWith(fold(path) + '/')))))
    return null;
  return `${name}: "open" names ${open}, which does not exist and which no card changes.`;
}
