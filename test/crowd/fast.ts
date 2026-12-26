// The real door, desk and card rules, but git is only a table: a separate store on the disk, so that a kill can fall between a landing and the note about it.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Desk } from '../../src/coordinator/desk.ts';
import { Engine, type Repo } from '../../src/coordinator/engine.ts';
import { Keys } from '../../src/coordinator/keys.ts';
import { Live } from '../../src/coordinator/live.ts';
import { orders } from '../../src/coordinator/orders.ts';
import { addCard } from '../../src/coordinator/rules/cards.ts';
import { Server } from '../../src/coordinator/server.ts';
import { saveChatKey } from '../../src/shared/state.ts';
import { place } from './place.ts';

const [state = '', port = '', cards = ''] = process.argv.slice(2),
  now = (): number => Math.floor(Date.now() / 1000),
  soon = (work: () => void): void => void setTimeout(work, Math.random() * 20);

const store = new DatabaseSync(path.join(state, 'git.db'));
store.exec(`pragma journal_mode = wal; pragma synchronous = full;
  create table if not exists commits(sha text primary key, base text, card text);
  create table if not exists main(n integer primary key, sha text);`);
const tip = (): string => (store.prepare('select sha from main order by n desc limit 1').get() as { sha: string } | undefined)?.sha ?? 'start';
const repo: Repo = {
  main: async () => tip(),
  merge: async (base, _sha, card) => {
    const sha = `m-${randomBytes(6).toString('hex')}`;
    store.prepare('insert into commits values(?, ?, ?)').run(sha, base, card);
    return sha;
  },
  contains: async (_tip, sha) => !!store.prepare('select 1 from main where sha = ?').get(sha),
  move: async (expected, to) => {
    if (tip() !== expected) return 'main changed';
    store.prepare('insert into main(sha) values(?)').run(to);
    return 'moved';
  },
};

const engine = new Engine(path.join(state, 'crew.db'));
engine.restarted(now());
if (!engine.db.count('select count(*) from cards'))
  engine.db.tx(() => {
    for (let n = 0; n < Number(cards); n++)
      addCard(engine.db, {
        id: `C${n}`,
        ord: n,
        change: [n % 5 ? `src/f${n}/` : `src/shared/s${n % 25}.ts`],
        rely_on: [],
        after: n % 7 || !n ? [] : [`C${n - 1}`],
      });
  });

const hands = orders({
  engine,
  now,
  keep: async () => {},
  untouched: async () => true,
  started: async () => 'start',
  file: async (_card, _round, asked) => asked,
  look: (chat, card, round, sha) => engine.startLook(chat, card, round, sha, now()),
  plan: async () => ({ problems: [] }),
  start: (chat, card, round, sha, untouched) => {
    const started = engine.startCheck(chat, card, round, sha, untouched, now());
    if (started.ok && started.note !== 'repeat')
      soon(() => {
        // Every twelfth check fails.
        if (parseInt(sha.slice(-4), 16) % 12) engine.checkPassed(chat, card, round, sha, '', now());
        else engine.checkFailed(chat, card, round, sha, 'it broke', now());
      });
    return started;
  },
});
const desk = new Desk({ engine, orders: hands, now, waits: () => 2 }),
  keys = await Keys.open(state, engine.db),
  live = new Live(() => ({}));
engine.changed = () => desk.wake();

await Server.open(
  {
    project: 'crowd',
    keys,
    desk,
    side: place(state, async ({ what, try: round }) => `w-${what}-${round}-${randomBytes(4).toString('hex')}`),
    help: () => '',
    run: async () => null,
    join: async (code) => {
      const joined = engine.join(code, '', '', now());
      if (joined.ok) await saveChatKey(state, joined.id, joined.key);
      return joined;
    },
    owner: {},
    live,
    pages: new Map(),
    show: async () => {},
    log: (error) => {
      console.error(error);
      process.exit(1);
    },
  },
  Number(port),
);

/** The merge line, without tests. */
const line = async (): Promise<void> => {
  const built = await engine.lineBuild(repo, 8, now());
  if (built.length) engine.lineResult(built, true, '', now());
  const untested = engine.lineUntested(); // built before a kill
  if (untested) engine.lineResult([untested.id], true, '', now());
  await engine.lineFinish(repo, now());
  setTimeout(line, 5);
};
void line();
console.log(JSON.stringify({ project: 'crowd', code: engine.newCode('crew', 'test', now()) }));
