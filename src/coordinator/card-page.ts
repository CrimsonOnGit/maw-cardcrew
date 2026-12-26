// One card in full, for the owner: what it is for, what was tried, what it has changed and what it brings.
import type { Bug } from '../shared/plan-types.ts';
import { isPackageList, isProtected } from '../shared/paths.ts';
import type { Vault } from '../shared/vault.ts';
import type { Db } from './db.ts';
import type { Package } from './packages.ts';
import { cardOf } from './rules/cards.ts';
import { doneWhen } from './rules/done-when.ts';
import type { CardRow } from './rows.ts';
import { names } from './story.ts';
import { triesOf } from './told/cards.ts';

export interface CardPage {
  card: string;
  try: number;
  goal: string;
  /** What it is good for. */
  context: string;
  lines: string[];
  change: string[];
  rely: string[];
  check: string;
  bug: Bug | null;
  /** Why earlier tries came to nothing, the oldest first. */
  tries: { who: string; text: string }[];
  /** What the chat has said about its last hand-in, and which chat that was. */
  note: string;
  by: string;
  /** What reviewers said when they approved it. */
  reviews: { who: string; text: string }[];
  /** Its work, as far as it is kept. files: those that it has really changed. */
  files: string[];
  diff: string;
  cut: boolean;
  /** It waits for somebody, and its work so far is kept. */
  saved: boolean;
  /** What the owner has not allowed yet. locked: what those packages need themselves, from the lock file. */
  packages: string[];
  locked: string[];
  protected: string[];
}

/** So much of a change a page can show. */
const SHOWN = 120_000;
const LOCK = /lock|shrinkwrap/i;

export async function cardPage(db: Db, vault: Vault, id: string, news: (card: string) => Promise<Package[]>): Promise<CardPage | null> {
  const card = cardOf(db, id);
  if (!card) return null;
  const who = names(db),
    paths = (kind: string): string[] => db.list('select path from card_files where card = ? and kind = ? order by rowid', id, kind),
    last = db.one<{ chat: string; note: string; sha: string }>('select chat, note, sha from tries where card = ? order by at desc, rowid desc limit 1', id),
    { files, diff } = await workOf(vault, card, last?.sha ?? null),
    packages = await news(id),
    named = packages.some(({ file }) => !LOCK.test(file)) ? packages.filter(({ file }) => !LOCK.test(file)) : packages;
  return {
    card: id,
    try: card.try,
    goal: card.goal,
    context: card.context,
    lines: doneWhen(db, id),
    change: paths('change'),
    rely: paths('rely'),
    check: card.check_cmd,
    bug: card.bug ? (JSON.parse(card.bug) as Bug) : null,
    tries: triesOf(db, id).map((entry) => (entry.who === 'your user' ? { ...entry, who: 'you' } : entry)),
    note: last?.note ?? '',
    by: last ? who(last.chat) : '',
    reviews: db
      .all<{ chat: string; text: string }>("select chat, text from reviews where card = ? and verdict = 'approve' and text <> '' order by n", id)
      .map(({ chat, text }) => ({ who: who(chat), text })),
    files,
    diff: diff.slice(0, SHOWN).toWellFormed(),
    cut: diff.length > SHOWN,
    saved: !!card.resume_sha && ['ready', 'stopped'].includes(card.state),
    packages: named.map(({ entry }) => entry),
    locked: packages.filter((entry) => !named.includes(entry)).map(({ entry }) => entry),
    protected: files.filter((file) => isProtected(file, db.names('protected')) && !isPackageList(file)),
  };
}

/** Compared with the project as it was when the work on it began, so that a finished card still shows what it has done. */
async function workOf(vault: Vault, card: CardRow, last: string | null): Promise<{ files: string[]; diff: string }> {
  const sha = card.sha ?? card.resume_sha ?? last;
  if (!sha) return { files: [], diff: '' };
  try {
    const main = await vault.main(),
      fork = await vault.forkOf(main, sha),
      before = fork === sha ? (await vault.started(card.id, card.try))?.main : fork;
    if (!before) return { files: [], diff: '' };
    const { files, diff } = await vault.change(before, sha);
    return { files: files.map(({ path }) => path), diff };
  } catch {
    return { files: [], diff: '' }; // the store does not have that work any more
  }
}
