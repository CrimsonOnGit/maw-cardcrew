// Crowds of chats while the server is killed hard: no card is dealt twice, each lands once, and nobody approves what nobody has seen.
// LONG=1 plays 200 chats, 800 cards and 6 kills; it runs before a release.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Db } from '../src/coordinator/db.ts';
import { makeState } from '../src/shared/state.ts';
import { crowd, Victim, type Seen } from './crowd/chats.ts';
import { CHECK, FILES } from './crew.ts';
import { freePort } from './ports.ts';
import { Project } from './repo.ts';

const long = !!process.env.LONG;
/** Everything that `main` is built from, the newest first. */
const ON_MAIN = `with recursive below(sha, base, card) as (
  select sha, base, card from commits where sha = (select sha from main order by n desc limit 1)
  union all select c.sha, c.base, c.card from commits c join below on c.sha = below.base) select * from below`;

/** What must be true at the end, whatever happened on the way. */
function check(t: TestContext, seen: Seen, state: string, cards: number): void {
  const db = new Db(path.join(state, 'crew.db'));
  try {
    equal(db.count("select count(*) from cards where state = 'done'"), cards);
    deepEqual(
      [...seen.dealt].filter(([, chats]) => chats.size > 1),
      [],
      'no card was dealt to two chats',
    );
    equal(db.count('select count(*) from locks'), 0);
    equal(db.count('select count(*) from jobs'), 0);
    equal(db.count("select count(*) from line where state = 'merged'"), cards, 'each card landed once');
    equal(db.count("select count(distinct card) from line where state = 'merged'"), cards);
    const reviews = db.all<{ chat: string; card: string; try: number; sha: string }>('select chat, card, try, sha from reviews');
    ok(reviews.length >= cards);
    for (const review of reviews) {
      ok(seen.shown.has(`${review.chat} ${review.card}#${review.try} ${review.sha}`), `${review.chat} has read what it reviewed`);
      ok(!seen.dealt.get(`${review.card}#${review.try}`)?.has(review.chat), 'nobody reviews its own work');
    }
    equal(db.count('select count(*) from (select card, try from reviews group by card, try having count(*) > 1)'), 0, 'each try was reviewed once');
  } finally {
    db.close();
  }
  const times = seen.times.sort((a, b) => a - b),
    at = (part: number): string => `${Math.round(times[Math.floor(times.length * part)] ?? 0)} ms`;
  t.diagnostic(
    `${times.length} answers: half within ${at(0.5)}, 95% within ${at(0.95)}, 99% within ${at(0.99)}; ${seen.repeated} given again, ${seen.retries} retries`,
  );
  ok(seen.repeated > 0 && seen.retries > 0, 'a test in which nothing goes wrong proves nothing');
}

const [chats, cards, kills] = long ? [200, 800, 6] : [25, 100, 3];
test(`${chats} chats finish ${cards} cards while the server is killed ${kills} times`, { timeout: long ? 400_000 : 90_000 }, async (t) => {
  const state = await mkdtemp(path.join(tmpdir(), 'crowd é ')),
    port = await freePort(),
    victim = new Victim('fast.ts', state, String(port), String(cards));
  try {
    await victim.start();
    // git.db is a store of its own, and anybody may read it
    const store = new DatabaseSync(path.join(state, 'git.db'));
    const landed = (): string[] => (store.prepare(ON_MAIN).all() as { card: string }[]).map(({ card }) => card);
    const seen = await crowd({
      victim,
      port,
      state,
      chats,
      kills,
      pause: long ? [2000, 8000] : [500, 1400],
      left: async () => cards - landed().length,
      seconds: long ? 300 : 70,
    });
    await sleep(300); // the note about the last landing
    await victim.kill();
    check(t, seen, state, cards);
    deepEqual([landed().length, new Set(landed()).size], [cards, cards], 'main has each card once');
    const onMain = new Set((store.prepare(ON_MAIN).all() as { sha: string }[]).map(({ sha }) => sha));
    for (const { sha } of store.prepare('select sha from main').all() as { sha: string }[]) ok(onMain.has(sha), 'main never lost anything');
    store.close();
  } finally {
    await victim.end();
    await rm(state, { recursive: true, force: true, maxRetries: 5 });
  }
});

const [few, some, twice] = long ? [12, 60, 5] : [5, 10, 2];
test(
  `with real git and real checks: ${few} chats finish ${some} cards while everything is killed ${twice} times`,
  { timeout: long ? 400_000 : 110_000 },
  async (t) => {
    const p = await Project.make({ files: FILES }),
      state = path.join(p.base, 'state'),
      port = await freePort(),
      victim = new Victim('site.ts', p.base, p.root, String(port), String(some), CHECK);
    try {
      await makeState(state);
      await victim.start();
      const vault = new Project(p.base, p.root, path.join(state, 'vault.git'));
      const landed = async (): Promise<string[]> => (await vault.filesIn('refs/heads/main')).filter((file) => file.startsWith('feat/'));
      const seen = await crowd({
        victim,
        port,
        state,
        chats: few,
        kills: twice,
        pause: [2000, 5000],
        left: async () => some - (await landed()).length,
        seconds: long ? 300 : 90,
      });
      await sleep(3000); // the note about the last landing, and the owner's folder
      await victim.kill();
      check(t, seen, state, some);
      deepEqual((await landed()).length, some);
      equal(Number(await vault.ask('rev-list', '--count', '--first-parent', 'refs/heads/main')), some + 1, 'one step on main for each card');
    } finally {
      await victim.end();
      await p.end();
    }
  },
);
