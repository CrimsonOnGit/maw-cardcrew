// Finished features: a chat tries each one first, then the owner says whether it works.
import { LIMITS } from '../times.ts';
import type { Db } from '../db.ts';
import { no, type FeatureRow, type JobRow, type RequestRow, type Result } from '../rows.ts';
import { cardOf, decline, hasBuiltFor, hasDeclined, hasTouched } from './cards.ts';
import { lastLines } from '../notes.ts';
import { known, notLazy, tell, type Member } from './crew.ts';
import { stepsOf } from './done-when.ts';

export const featureOf = (db: Db, id: string): FeatureRow | undefined => db.one<FeatureRow>('select * from features where id = ?', id);
const topic = (feature: string): string => `TRY:${feature}`;
const madeFinish = (db: Db, feature: FeatureRow, chat: string): boolean => hasTouched(db, feature.finish_card, chat);
const hasRefused = (db: Db, feature: FeatureRow, chat: string): boolean => hasDeclined(db, topic(feature.id), chat, 'test', feature.round);
const builtNothing = (db: Db, feature: FeatureRow, chat: string): boolean => !hasBuiltFor(db, feature.id, chat);

/** Best is a chat that has worked on none of the feature's cards. If none of those online fits, one that did not make the finish card. */
export function mayTry(db: Db, feature: FeatureRow, chat: string, crew: Member[]): boolean {
  if (hasRefused(db, feature, chat) || madeFinish(db, feature, chat)) return false;
  return (
    builtNothing(db, feature, chat) ||
    !crew.some(
      (member) => member.id !== chat && builtNothing(db, feature, member.id) && !madeFinish(db, feature, member.id) && !hasRefused(db, feature, member.id),
    )
  );
}

/** Finished features that nobody is trying yet. */
export const untried = (db: Db): FeatureRow[] =>
  db.all<FeatureRow>(
    "select * from features f where state = 'test' and not exists(select 1 from jobs j where j.kind = 'test' and j.about = f.id) order by rowid",
  );

/** The finish card has landed. The chat that reviewed it has gone through the steps of the owner, so nobody else has to. If the owner has reviewed it, a chat tries it. */
export function featureLanded(db: Db, finishCard: string, now: number): void {
  const card = cardOf(db, finishCard),
    by = card?.approver && card.approver !== 'OWNER' ? card.approver : '',
    note = db.list("select text from reviews where card = ? and verdict = 'approve' order by n desc limit 1", finishCard)[0] ?? '',
    features = stepsOf(db, finishCard),
    said = lastLines(note, features.flatMap(({ steps }) => steps).length);
  for (const { feature: id, steps } of features) {
    db.run("update features set state = 'test', round = round + 1, tried_by = '', tried_text = '' where id = ?", id);
    db.event(now, 'feature.built', finishCard, '', id);
    const mine = said.splice(0, steps.length);
    if (!by || !mine.length || mine.length < steps.length || mine.some((text) => !text || /^NOT TRIED/i.test(text))) continue;
    db.run('update features set faults = 0 where id = ?', id);
    toOwner(db, id, by, mine.map((text, n) => `Step ${n + 1}: ${text}`).join('\n'), now);
  }
}

function toOwner(db: Db, id: string, chat: string, text: string, now: number): void {
  db.run("update features set state = 'try', tried_by = ?, tried_text = ? where id = ?", chat, text, id);
  db.event(now, 'feature.to_try', '', chat, id);
}

/** A feature that no chat may try, or that two chats could not try, goes to the owner as it is. */
export function handOver(db: Db, now: number): void {
  for (const feature of untried(db)) {
    const refused = db.count("select count(*) from declined where card = ? and kind = 'test' and try = ?", topic(feature.id), feature.round);
    const possible = known(db, now).some((chat) => !madeFinish(db, feature, chat.id) && !hasRefused(db, feature, chat.id));
    if (refused >= LIMITS.givenBack || !possible) toOwner(db, feature.id, '', '', now);
  }
}

/** The chat gives the job back, or went silent. */
export function endTest(db: Db, job: JobRow, text: string, now: number): void {
  decline(db, topic(job.about), job.chat, 'test', job.try, text);
  db.run('delete from jobs where id = ?', job.id);
  db.event(now, 'test.ended', '', job.chat, job.about);
}

/** Nobody needs the answer of the chat any more: the owner was faster, or a plan changes the feature. */
export function stopTest(db: Db, feature: string): void {
  const job = db.one<JobRow>("select * from jobs where kind = 'test' and about = ?", feature);
  if (!job) return;
  db.run('delete from jobs where id = ?', job.id);
  tell(db, job.chat, { what: 'answered', card: feature, try: job.try });
}

/** Somebody says that a feature does not work. The planner gets it. by: the chat that found it, or '' for the owner. */
function breakFeature(db: Db, feature: FeatureRow, by: string, text: string, pictures: string[], now: number): void {
  db.run("update features set state = 'broken' where id = ?", feature.id);
  // Another plan may have rebuilt it while its repair was still to be planned. Then the new words join the old ones.
  const open = db.one<RequestRow>("select * from requests where kind = 'feature' and state = 'open' and feature = ?", feature.id);
  if (open) {
    const all = [...(JSON.parse(open.pictures) as string[]), ...pictures];
    db.run('update requests set text = ?, pictures = ? where id = ?', `${open.text}\n\n${text}`, JSON.stringify(all), open.id);
  } else
    db.run(
      "insert into requests(kind, feature, goal, by, text, pictures, at) values('feature', ?, ?, ?, ?, ?, ?)",
      feature.id,
      feature.of_goal,
      by,
      text,
      JSON.stringify(pictures),
      now,
    );
  db.event(now, 'feature.broken', '', by, feature.id);
}

/** A chat has gone through the steps. A chat can never say for the owner that a feature works. */
export function tried(db: Db, chat: string, id: string, round: number, works: boolean, text: string, now: number): Result {
  const feature = featureOf(db, id);
  const job = db.one<JobRow>("select * from jobs where chat = ? and kind = 'test' and about = ? and try = ?", chat, id, round);
  if (!feature || !job) return no('STALE');
  db.run('delete from jobs where id = ?', job.id);
  notLazy(db, chat);
  const faults = works ? 0 : feature.faults + 1;
  db.run('update features set faults = ?, tried_by = ?, tried_text = ? where id = ?', faults, chat, text, id);
  if (works || faults >= LIMITS.faults) toOwner(db, id, chat, text, now);
  else breakFeature(db, feature, chat, text, [], now);
  return { ok: true };
}

/** The owner's answer counts more than that of a chat, and can come at any time once the feature is built. */
export function ownerTried(db: Db, id: string, works: boolean, text: string, pictures: string[], now: number): Result {
  const feature = featureOf(db, id);
  if (!feature || !(works ? ['test', 'try'] : ['test', 'try', 'works']).includes(feature.state)) return no('NOT_OPEN');
  stopTest(db, id);
  db.run('update features set faults = 0, said = ? where id = ?', text, id);
  if (works) {
    db.run("update features set state = 'works' where id = ?", id);
    db.event(now, 'feature.works', '', '', id);
  } else breakFeature(db, feature, '', text, pictures, now);
  return { ok: true };
}

/** Chats found a fault in it three times in a row, so the owner decides. */
export const failsAgain = (feature: FeatureRow): boolean => feature.state === 'try' && feature.faults >= LIMITS.faults;
