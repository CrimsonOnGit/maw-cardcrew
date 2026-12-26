import { fold, foldedClash, covers, named } from './paths.ts';
import type { Card, CardState, Project, Shared, Wanted } from './plan-types.ts';

export const SIZE = {
  warnFiles: 8, // more files on a card are asked about once
  askFiles: 12, // more need a reason
  maxFiles: 20, // more existing files are refused
  longFile: 500,
  contested: 3, // so many cards on one file need an answer
  shown: 5,
  warnCards: 40,
  maxCards: 60,
  firstCards: 15, // more cards in a first plan are asked about once
  wholeCards: 10, // the same, if the plan leaves nothing for later
  smallCards: 3,
};

const LOCK_FILE = /(^|\/)(go\.sum|bun\.lockb|[^/]+\.lock)$/i;
const DATA = /\.(json|jsonl|csv|tsv|xml|svg|ya?ml|toml|po|geojson)$/i;
const GENERATED = /\.min\.[a-z]+$|\.(map|snap)$|(^|\/)(dist|build|out|vendor|generated)\//i;

/** Files whose length says nothing: lock files, data and generated files. head: the first lines of the file. more: names from the owner. */
export function isExempt(path: string, head: string, more: string[] = []): boolean {
  const file = path.replace(/\\/g, '/');
  return (
    LOCK_FILE.test(file) || DATA.test(file) || GENERATED.test(file) || (/generated/i.test(head) && /do not edit|@generated/i.test(head)) || named(path, more)
  );
}

const endsAsFolder = (path: string): boolean => /[\\/]$/.test(path);

/** Files by their folded path, and which of them lie in which folder. */
export class Files {
  readonly names = new Map<string, string>();
  readonly folders = new Map<string, string[]>([['', []]]);

  constructor(files: Iterable<string>) {
    for (const file of files) this.add(file);
  }

  add(file: string): void {
    const key = fold(file);
    if (this.names.has(key)) return;
    this.names.set(key, file);
    this.folders.get('')!.push(key);
    for (let end = key.indexOf('/'); end > 0; end = key.indexOf('/', end + 1)) {
      const folder = key.slice(0, end);
      const inside = this.folders.get(folder);
      if (inside) inside.push(key);
      else this.folders.set(folder, [key]);
    }
  }

  has(path: string): boolean {
    const key = fold(path);
    return this.names.has(key) || this.folders.has(key);
  }

  /** A listed path is a folder if it is written as one, or if files lie in it. */
  isFolder(path: string): boolean {
    return endsAsFolder(path) || this.folders.has(fold(path));
  }

  /** The files of the project, and those that cards are going to create. */
  with(cards: Card[]): Files {
    const all = new Files(this.names.values());
    for (const card of cards) for (const path of card.change) if (!endsAsFolder(path) && !this.has(path)) all.add(path);
    return all;
  }

  /** Every file a card changes, folded and as it is written: what it lists, and the known files in listed folders. A new folder counts as one. */
  ofCard(card: Card): Map<string, string> {
    const files = new Map<string, string>();
    for (const path of card.change) {
      const inside = this.folders.get(fold(path));
      if (inside) for (const key of inside) files.set(key, this.names.get(key)!);
      else files.set(fold(path), path);
    }
    return files;
  }
}

/** Cards by their id, and who waits for whom, directly or not. */
export class Order {
  private readonly by: Map<string, Card>;

  constructor(cards: Card[]) {
    this.by = new Map(cards.map((card) => [card.id, card]));
  }

  get(id: string): Card | undefined {
    return this.by.get(id);
  }

  waits(id: string, other: string): boolean {
    return this.before(id, other).has(other);
  }

  /** All cards that this one waits for. With `until`, the search ends as soon as that card is found. */
  before(id: string, until?: string): Set<string> {
    const found = new Set<string>();
    const open = [id];
    while (open.length) {
      for (const next of this.by.get(open.pop()!)?.after ?? []) {
        if (found.has(next)) continue;
        found.add(next);
        if (next === until) return found;
        open.push(next);
      }
    }
    return found;
  }
}

function lengthOf(project: Project, file: string): number | undefined {
  const lines = Object.hasOwn(project.lines, file) ? project.lines[file] : undefined;
  if (lines === undefined) return undefined;
  return isExempt(file, Object.hasOwn(project.heads, file) ? project.heads[file]! : '', project.exempt) ? undefined : lines;
}

/** The files that unfinished cards change, most wanted first: who changes them, who only relies on them, how long they are and what the plan says about them. */
export function wantedFiles(cards: Card[], project: Project, files: Files, shared: Shared[]): Wanted[] {
  const all = files.with(cards);
  const list = new Map<string, Wanted>();
  const at = (key: string, file: string): Wanted => {
    let entry = list.get(key);
    if (!entry) list.set(key, (entry = { file, change: [], rely: [] }));
    return entry;
  };
  for (const card of cards) {
    for (const [key, file] of all.ofCard(card)) at(key, file).change.push(card.id);
    for (const path of card.rely_on) if (!all.isFolder(path)) at(fold(path), path).rely.push(card.id);
  }
  const answers = new Map<string, Wanted['answer']>();
  for (const entry of shared) for (const file of entry.files) if (!answers.has(fold(file))) answers.set(fold(file), { split: entry.split, why: entry.why });
  const wanted = [...list].filter(([, entry]) => entry.change.length);
  for (const [key, entry] of wanted) {
    const lines = lengthOf(project, entry.file),
      answer = answers.get(key);
    if (lines !== undefined) entry.lines = lines;
    if (answer) entry.answer = answer;
  }
  return wanted.map(([, entry]) => entry).sort((a, b) => b.change.length - a.change.length || b.rely.length - a.rely.length || (a.file < b.file ? -1 : 1));
}

export interface ShapeInput {
  /** All unfinished cards, old and new. */
  cards: Card[];
  /** The ids of the new ones. Only they can be the reason for a problem or a warning, because the planner cannot change the others. */
  fresh: Set<string>;
  shared: Shared[];
  project: Project;
  files: Files;
  state: (id: string) => CardState | 'new' | null;
  /** An old card, also a finished one. */
  earlier: (id: string) => Card | undefined;
  /** The card that creates the first check. It stands alone for a good reason. */
  alone: Set<string>;
}

interface Said {
  problems: string[];
  warnings: string[];
}

const list = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const many = (names: string[], several: string, one: string): string => (names.length > 1 ? several : one);

/** How many files a card changes, and whether it takes a whole folder. */
function judgeSize(input: ShapeInput, said: Said): void {
  const { cards, fresh, files, project } = input;
  for (const card of cards.filter((c) => fresh.has(c.id))) {
    const mine = files.ofCard(card),
      why = card.why.trim();
    const old = [...mine].filter(([key]) => files.names.has(key));
    const long = old.reduce((sum, [, file]) => sum + (lengthOf(project, file) ?? 0), 0);
    const size = `${mine.size} files${long ? ` with ${long} lines` : ''}`;
    if (old.length > SIZE.maxFiles)
      said.problems.push(
        `${card.id}: "change" covers ${old.length} existing files. The limit is ${SIZE.maxFiles}. Build the heart of the system on one card and the rest on cards that wait for it.`,
      );
    else if (mine.size > SIZE.askFiles && !why)
      said.problems.push(
        `${card.id} changes ${size}. If they only make sense together, keep them on one card and write under "why" what holds them together. If not, make it several cards.`,
      );
    else if (mine.size > SIZE.askFiles)
      said.warnings.push(
        `${card.id} changes ${size}. Your reason: ${why}. Keep it if that is one system. Make it several cards only if each part can be built and tested alone.`,
      );
    else if (mine.size > SIZE.warnFiles)
      said.warnings.push(`${card.id} changes ${size}. Keep it if they only make sense together. Otherwise make it several cards.`);
    if (why) continue;
    for (const path of card.change) {
      const key = fold(path);
      const used =
        key === '' || files.folders.has(key) || cards.some((o) => o !== card && o.change.some((p) => !endsAsFolder(p) && fold(p).startsWith(key + '/')));
      if (used)
        said.problems.push(
          `${card.id} lists the folder ${path}, which already exists or which other cards write into, so nobody else could change anything in it. List the files, or write under "why" what the card needs the whole folder for.`,
        );
    }
  }
}

/** Two cards that create the same file need an order. */
function judgeNewFiles({ fresh, files }: ShapeInput, order: Order, wanted: Wanted[], said: Said): void {
  for (const { file, change } of wanted) {
    if (change.length < 2 || files.names.has(fold(file))) continue;
    for (const a of change) {
      for (const b of change) {
        if (a >= b || (!fresh.has(a) && !fresh.has(b)) || order.waits(a, b) || order.waits(b, a)) continue;
        said.problems.push(`${a} and ${b} both list the new file ${file}. Say with "after" which one comes first.`);
      }
    }
  }
}

/** A card that splits a file must come first, and the others must really use the new files. */
function judgeSplits({ fresh, state, earlier }: ShapeInput, order: Order, wanted: Wanted[], said: Said): void {
  for (const { file, change, answer } of wanted) {
    const split = answer?.split;
    if (!split || !change.some((id) => fresh.has(id))) continue;
    const fits = state(split) === 'done' ? covers(earlier(split)?.change ?? [], file) : change.includes(split);
    if (!fits) {
      said.problems.push(`${file}: "split" names ${split}, which is no card that changes this file.`);
      continue;
    }
    const rest = change.filter((id) => id !== split && !['working', 'review', 'merging'].includes(state(id) ?? '')); // cards in work are finished before the split, because they hold the file
    const early = rest.filter((id) => fresh.has(id) && state(split) !== 'done' && !order.waits(id, split));
    if (early.length)
      said.problems.push(
        `${list(early)} ${many(early, 'change', 'changes')} ${file} but ${many(early, 'do', 'does')} not wait for ${split}, which splits it. Add ${split} to "after".`,
      );
    if (rest.length < SIZE.contested) continue;
    const old = rest.filter((id) => !fresh.has(id));
    const takeOver = old.length
      ? ` ${list(old)} ${many(old, 'are', 'is')} from an earlier plan: write a new card with "replaces" for ${many(old, 'each of them', 'it')}.`
      : '';
    said.problems.push(`${file}: ${split} splits it, but ${list(rest)} still change it. Let them change the new files instead.${takeOver}`);
  }
}

/** Every contested file needs an answer. Files that the same cards want are named together. */
function judgeContested({ fresh }: ShapeInput, wanted: Wanted[], said: Said): void {
  const groups = new Map<string, Wanted[]>();
  for (const entry of wanted) {
    if (entry.change.length < SIZE.contested || !entry.change.some((id) => fresh.has(id)) || entry.answer?.split || entry.answer?.why?.trim()) continue;
    const key = entry.change.join();
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  for (const group of groups.values()) {
    const names = group.map((entry) => entry.file);
    const file = names.length > 1 ? `[${names.map((name) => `"${name}"`).join(', ')}]` : `"${names[0]}"`;
    said.problems.push(
      `${list(group[0]!.change)} all change ${list(names)}, so they would run one after another. If these changes are one system, put them on one card. ` +
        `If they only meet in ${many(names, 'these files', 'this file')}, let an early card split ${many(names, 'them', 'it')} and add to the list "shared": {"file": ${file}, "split": "<that card>"}. ` +
        `If neither makes sense, add {"file": ${file}, "why": "..."}.`,
    );
  }
}

function judgeLongFiles({ fresh }: ShapeInput, wanted: Wanted[], said: Said): void {
  const long = wanted.filter((entry) => (entry.lines ?? 0) > SIZE.longFile && !entry.answer && entry.change.some((id) => fresh.has(id)));
  if (!long.length) return;
  const names = long.slice(0, SIZE.shown).map((entry) => `${entry.file} (${entry.lines} lines, ${entry.change.length} ${many(entry.change, 'cards', 'card')})`);
  const others = long.length > SIZE.shown ? ` and ${long.length - SIZE.shown} more` : '';
  said.warnings.push(
    `Long files that your cards change: ${names.join(', ')}${others}. If a part you need is a topic of its own, let an early card move it into a file of its own.`,
  );
}

/** Small cards that can only follow each other gain nothing from being several cards, but each costs a review, a test run and a merge. */
function judgeSmallCards({ cards, fresh, files, alone }: ShapeInput, order: Order, said: Said): void {
  const all = files.with(cards);
  const waitsFor = (card: Card): string[] => card.after.filter((id) => order.get(id));
  const follower = new Map<string, Card>(),
    followers = new Set<string>();
  const news = cards.filter((card) => fresh.has(card.id));
  for (const card of news) {
    for (const id of waitsFor(card)) {
      if (!fresh.has(id) || alone.has(id) || order.get(id)!.feature !== card.feature) continue;
      if (!waitsFor(card).every((other) => other === id || order.waits(id, other))) continue; // the card waits for something else as well
      if (!cards.every((other) => other === card || !waitsFor(other).includes(id) || order.waits(other.id, card.id))) continue; // something else could start in between
      follower.set(id, card);
      followers.add(card.id);
    }
  }
  for (const first of news.filter((card) => !followers.has(card.id))) {
    let group = [first.id];
    let changed = new Set(all.ofCard(first).keys());
    const say = (): void => {
      if (group.length > 1)
        said.warnings.push(
          `${list(group)} can only be done one after the other, and together they change ${changed.size} files. Every card also costs a review, a test run and a merge. Make them one card, unless each is a good piece of work of its own.`,
        );
    };
    const seen = new Set(group);
    for (let next = follower.get(first.id); next && !seen.has(next.id); next = follower.get(next.id)) {
      seen.add(next.id);
      const own = new Set(all.ofCard(next).keys()),
        both = changed.union(own);
      if (both.size <= SIZE.warnFiles) {
        group.push(next.id);
        changed = both;
      } else {
        say();
        group = [next.id];
        changed = own;
      }
    }
    say();
  }
}

/** Big cards, folders, files that many cards want, long files, tiny cards and large plans have to be explained. */
export function shapePlan(input: ShapeInput): Said & { wanted: Wanted[] } {
  const said: Said = { problems: [], warnings: [] };
  const order = new Order(input.cards);
  const wanted = wantedFiles(input.cards, input.project, input.files, input.shared);
  judgeSize(input, said);
  judgeNewFiles(input, order, wanted, said);
  judgeSplits(input, order, wanted, said);
  judgeContested(input, wanted, said);
  judgeLongFiles(input, wanted, said);
  judgeSmallCards(input, order, said);
  const cards = input.fresh.size;
  if (cards > SIZE.maxCards)
    said.problems.push(
      `This plan has ${cards} cards. Plan at most ${SIZE.maxCards}, better ${SIZE.warnCards}: first the smallest version that works from start to finish. Put the rest under "later", one line per stage.`,
    );
  else if (cards > SIZE.warnCards)
    said.warnings.push(`This plan has ${cards} cards. 20 to ${SIZE.warnCards} at a time work better, because later cards should fit what was really built.`);
  return { ...said, wanted: wanted.slice(0, SIZE.shown) };
}

/** The cards that could be open at the same time. */
export function sideBySide(plan: { cards: Pick<Card, 'id' | 'change' | 'rely_on' | 'after'>[] }, done: Set<string> = new Set()): string[] {
  const open: { id: string; change: string[]; rely: string[] }[] = [];
  for (const card of plan.cards) {
    if (done.has(card.id) || !card.after.every((id) => done.has(id))) continue;
    const change = card.change.map(fold),
      rely = card.rely_on.map(fold);
    const meets = (a: string[], b: string[]): boolean => a.some((x) => b.some((y) => foldedClash(x, y)));
    if (!open.some((other) => meets(change, [...other.change, ...other.rely]) || meets(rely, other.change))) open.push({ id: card.id, change, rely });
  }
  return open.map((card) => card.id);
}
