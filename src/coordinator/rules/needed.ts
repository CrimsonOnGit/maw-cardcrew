// What has to pass before something lands: the check of the project, and the proofs of everything that is finished.
import type { Db } from '../db.ts';

export interface Proof {
  card: string;
  title: string;
  run: string;
  expect: string;
}
export interface Needed {
  /** They are tried in this order, and the first that passes is enough. '' stands for no check, and always passes. */
  checks: string[];
  proofs: Proof[];
}

/** The owner said yes to the first check when nobody was there any more to create it. So it counts now, and `main` has to show that it passes. */
export function countFirstCheck(db: Db, now: number): void {
  const fresh = db.text('new_check');
  if (!fresh || db.text('check') || db.text('base')) return;
  db.set('check', fresh);
  db.set('new_check', '');
  db.set('test_main', 1);
  db.event(now, 'check.new', '', '', fresh);
}

/** card: '' for `main` itself. */
export function needed(db: Db, card: string): Needed {
  const check = db.text('check'),
    fresh = card ? db.text('new_check') : '';
  // A new check counts from the first card that passes it. In a project that had none, one card is there to create it, and has to pass it.
  const checks = [fresh, check].filter(Boolean);
  if (!check && !(fresh && card === db.text('base'))) checks.push('');
  const proofs = db.all<Proof>(
    `select id card, title, proof_cmd run, proof_text expect from cards
     where proof_cmd <> '' and (id = ? or (state = 'done' and id in (select finish_card from features))) order by id <> ?, rowid`,
    card,
    card,
  );
  return { checks, proofs: proofs.map((proof) => ({ ...proof })) };
}
