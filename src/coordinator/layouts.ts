// Brings the database of an earlier version up to date. A copy of the old one stays beside it.
import { rmSync } from 'node:fs';
import type { Db } from './db.ts';
import type { PlanBody, PlanRow, RequestRow } from './rows.ts';

const STEPS: Record<number, (db: Db) => void> = { 1: toSecond };

/** Returns false if there is no way from its layout to this one. */
export function bringUp(db: Db, file: string, to: number): boolean {
  const from = db.number('layout');
  for (let n = from; n !== to; n++) if (n > to || !STEPS[n]) return false;
  if (from === to) return true;
  const copy = `${file}.layout-${from}`;
  rmSync(copy, { force: true }); // from an attempt that has not come to its end
  db.copyTo(copy);
  db.tx(() => {
    for (let n = from; n < to; n++) STEPS[n]!(db);
    db.set('layout', to);
  });
  return true;
}

/** Cards know their module, the request that brought them and the version they belong to. The plans still tell the last two. */
function toSecond(db: Db): void {
  db.run("alter table cards add column module text not null default ''");
  db.run('alter table cards add column request integer');
  db.run('alter table cards add column version integer');
  type Row = { request: number | null; version: number | null };
  const row = (id: string): Row | undefined => db.one<Row>('select request, version from cards where id = ?', id);
  let latest: number | null = null;
  for (const { about, body } of db.all<PlanRow>("select * from plans where state = 'approved' order by id")) {
    const asked = about.startsWith('request:') ? db.one<RequestRow>('select * from requests where id = ?', Number(about.slice(8))) : undefined,
      begins = asked?.kind === 'goal' || asked?.kind === 'stage',
      from = (about.startsWith('card:') && row(about.slice(5))) || { request: asked?.id ?? null, version: begins ? asked.id : latest };
    for (const { id, replaces } of (JSON.parse(body) as PlanBody).news) {
      const { request, version } = (replaces && row(replaces)) || from;
      db.run('update cards set request = ?, version = ? where id = ?', request, version, id);
    }
    if (begins) latest = asked.id;
  }
}
