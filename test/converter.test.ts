// Four chats without a brain build the whole sample project, with the real command, from the request to the last "Works".
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { FakeChat } from './fake-chat.ts';
import { card, TRY } from './plans.ts';
import { Site } from './site.ts';

const SAMPLE = fileURLToPath(new URL('../samples/converter/', import.meta.url));
const sample = (file: string): string => readFileSync(path.join(SAMPLE, file), 'utf8');
/** Every file below a folder of the sample, by its path in the project. */
function filesIn(dir: string): Record<string, string> {
  const names = readdirSync(path.join(SAMPLE, dir), { recursive: true }) as string[];
  return Object.fromEntries(
    names.filter((name) => statSync(path.join(SAMPLE, dir, name)).isFile()).map((name) => [name.replaceAll('\\', '/'), sample(path.join(dir, name))]),
  );
}

/** The stage after the prototype. */
const PAGE = JSON.stringify({
  features: [{ id: 'page', title: 'Web page', finish: 'C20', try: TRY }],
  cards: [card('C20', ['page/index.html'], { feature: 'page', check: 'node --test', proof: { run: 'node cli.js 5 km m', expect: '5000 m' } })],
  later: [],
});

/** The owner reads every plan and tries every feature. wish: what the owner writes for the next stage, or null for none. Ends when nothing is left to do. */
async function owner(site: Site, wish: string | null, over: () => boolean): Promise<void> {
  const { engine } = site.c;
  while (!over()) {
    const now = Math.floor(Date.now() / 1000),
      { features, stages } = engine.asks(now);
    if (engine.db.has("select 1 from plans where state = 'waiting'")) ok(engine.approvePlan(now).ok);
    for (const id of features) ok(engine.feature(id, true, '', now).ok);
    for (const goal of stages) ok((wish === null ? engine.dropLater(goal, null, now) : engine.nextStage(goal, wish, now)).ok);
    await new Promise((done) => setTimeout(done, 100));
  }
}

describe('the sample project', { concurrency: 2, timeout: 300_000 }, () => {
  for (const inside of [false, true])
    test(`four chats finish it${inside ? ', with every command and note from inside their folders' : ''}`, async () => {
      const site = await Site.make(filesIn('start'));
      try {
        await site.startWhole({ waits: () => 3 });
        site.use('node --test');
        site.c.engine.request('A converter for lengths, weights and temperatures', true, Math.floor(Date.now() / 1000));
        const ways = {
          inside,
          files: (card: string) =>
            card === 'C10' ? sample('files/C10/giveback.md') : card === 'C20' ? { 'page/index.html': '<h1>Converter</h1>\n' } : filesIn(`files/${card}`),
          plan: (job: string) =>
            job.includes('Keep it simple.') ? PAGE : sample(/^PLAN JOB for \S+ Card C10 is stopped/m.test(job) ? 'replan.json' : 'plan.json'),
        };
        const chats: FakeChat[] = [];
        for (const role of ['planner', 'crew', 'crew', 'crew'] as const) chats.push(await FakeChat.join(site, { ...ways, role }));
        let over = false;
        await Promise.all([
          Promise.all(chats.map((chat) => chat.live())).finally(() => (over = true)),
          owner(site, inside ? null : 'Keep it simple.', () => over),
        ]);

        const { db } = site.c.engine;
        deepEqual(db.list("select id from cards where own = 0 and state <> 'done' order by id"), ['C10'], 'every card is done, and one has been replaced');
        equal(site.state_('C10'), 'replaced');
        deepEqual(db.list("select id from features where state <> 'works'"), []);
        const stage = chats[0]!.read.find((text) => text.includes('Keep it simple.'));
        equal(!!stage, !inside);
        if (stage) {
          equal(db.list("select state from cards where id = 'C20'")[0], 'done');
          match(stage, /^PLAN JOB for [^]*A small web page for the converter[^]*\n {0,2}\| Keep it simple\.\n/m);
          match(stage, /\n[^\n]*Command line[^\n]*node cli\.js/, 'it names what is there and how it is proved');
        }
        for (const chat of chats) match(chat.last, /^(?:[^]*\n)?All cards are finished\. You may stop here\. /);
        const { stdout } = await promisify(execFile)(process.execPath, ['cli.js', '5', 'km', 'm'], { cwd: site.p.root });
        match(stdout, /5000 m/, 'the project folder of the owner has everything');

        // Whatever a chat reads ends with a command, or with a clear end.
        for (const chat of chats)
          for (const text of chat.read) {
            const end = text.trimEnd().split('\n').slice(-3).join('\n');
            ok(end.includes(chat.me), `no command at the end of:\n${text}`);
          }
      } finally {
        await site.end();
      }
    });
});
