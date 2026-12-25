// Where a try of a card starts: from the newest `main`, with the saved work of an earlier try on top if there is any.
import { covers } from './paths.ts';
import type { Vault } from './vault.ts';

/** Where a try of a card starts. aside: saved work that did not fit the newest `main`. */
export interface Start {
  start: string;
  main: string;
  aside: string | null;
}
/** Work of an earlier try. Only what lies on the card is taken from it. */
export interface Saved {
  sha: string;
  files: string[];
  protected?: string[];
}
/** The start has names in the vault, all written at once. So it is the same after a restart, and git never deletes it. */
export async function findStart(vault: Vault, card: string, round: number, saved?: Saved): Promise<Start> {
  const known = await started(vault, card, round);
  if (known) return known;
  const main = await vault.main(),
    from: Start = { start: main, main, aside: null },
    earlier = saved && (await onlyItsFiles(vault, main, saved));
  if (earlier) {
    const merged = earlier.fits ? await vault.mergeTree(main, earlier.sha) : { conflict: [] };
    if ('conflict' in merged) from.aside = earlier.sha;
    else if (merged.tree !== (await vault.treeOf(main))) from.start = await vault.commit(merged.tree, [main], `${card}: work of an earlier try`);
  }
  const names = Object.entries(from).filter(([, sha]) => sha);
  await vault.run(['update-ref', '--stdin'], { input: names.map(([name, sha]) => `update refs/crew/${card}/${round}/${name} ${sha}\n`).join('') });
  return from;
}

export async function started(vault: Vault, card: string, round: number): Promise<Start | null> {
  const { out } = await vault.run(['for-each-ref', '--format=%(refname:lstrip=4) %(objectname)', `refs/crew/${card}/${round}/`]);
  const names = new Map(
    out
      .toString()
      .split('\n')
      .map((entry) => entry.split(' ') as [string, string]),
  );
  const start = names.get('start'),
    main = names.get('main');
  return start && main ? { start, main, aside: names.get('aside') ?? null } : null;
}

/** The saved work without the files that are not on the card, based on the `main` it was made from. null: nothing of it is for this card. */
async function onlyItsFiles(vault: Vault, main: string, saved: Saved): Promise<{ sha: string; fits: boolean } | null> {
  const shared = (await vault.run(['merge-base', main, saved.sha], { fine: [1] })).out.toString().trim(),
    base = shared || main; // the owner has rewritten the history
  const mine = (await vault.changes(base, saved.sha)).filter((file) => covers(saved.files, file.path, saved.protected));
  if (!mine.length) return null;
  const list = mine.map(({ mode, blob, path }) => `${mode} ${blob}\t${path}\0`);
  const tree = await vault.withIndex(async (env) => {
    await vault.run(['read-tree', base], { env });
    await vault.run(['update-index', '-z', '--index-info'], { env, input: list.join('') });
    return (await vault.run(['write-tree'], { env })).out.toString().trim();
  });
  return { sha: await vault.commit(tree, [base], 'work of an earlier try'), fits: !!shared };
}
