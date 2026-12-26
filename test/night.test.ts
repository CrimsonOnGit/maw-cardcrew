// A night without the owner: chats without a brain run the real command and build a prototype and two stages, and nobody clicks.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { test } from 'node:test';
import type { Picture } from '../src/coordinator/picture.ts';
import { ask } from './ask.ts';
import { CHECK, fine } from './crew.ts';
import { FakeChat } from './fake-chat.ts';
import { card, TRY, type Loose } from './plans.ts';
import { Site } from './site.ts';

/** A stage: each of its cards finishes a small feature, and changes this file. */
const stage = (cards: Record<string, string>, later: string[] | null, more: Loose = {}): string =>
  JSON.stringify({
    features: Object.keys(cards).map((id) => ({ id: `f${id}`, title: `Part ${id}`, finish: id, try: TRY })),
    cards: Object.entries(cards).map(([id, file]) => card(id, [file], { feature: `f${id}`, check: CHECK, proof: { run: CHECK, expect: 'ok' } })),
    ...(later ? { later } : {}),
    ...more,
  });
const PLANS: [RegExp, string][] = [
  [/Leave the check alone\./, stage({ C9: 'feat/C9.js' }, null)],
  [/A stricter check/, stage({ C9: 'feat/C9.js' }, null, { check: `${CHECK} --strict` })],
  [/This stage:\n.*Two/, stage({ C2: 'feat/C2.js', C3: 'package.json' }, ['Three'])],
  [/This stage:\n.*Three/, stage({ C4: 'feat/C4.js' }, [])],
  [/./, stage({ C1: 'feat/C1.js' }, ['Two', 'Three'])],
];

test('with "Keep going without me" a prototype and two stages are built without one click', { timeout: 180_000 }, async () => {
  const site = await Site.make();
  let over = false;
  try {
    await site.startWhole({ waits: () => 3 });
    site.use(CHECK);
    const press = async (name: string, body: object): Promise<void> => {
      const said = await ask(site.c.port, `/o/${name}`, { key: site.c.keys.owner, body });
      ok(said.body.ok !== false && said.status === 200, `${name}: ${JSON.stringify(said.body)}`);
    };
    const look = async (): Promise<Picture> => (await ask(site.c.port, '/o/picture', { key: site.c.keys.owner })).body;
    const ways = {
        plan: (job: string) => PLANS.find(([words]) => words.test(job))![1],
        files: (id: string): Record<string, string> => (id === 'C3' ? { 'package.json': '{ "name": "converter" }\n' } : { [`feat/${id}.js`]: fine }),
      },
      chats = [await FakeChat.join(site, { ...ways, role: 'planner' })];
    for (let n = 0; n < 3; n++) chats.push(await FakeChat.join(site, ways));
    await press('request', { text: 'Three things', prototype: true });
    await press('alone', { on: true });

    // From here on the owner is asleep.
    const living = Promise.all(chats.map((chat) => chat.live(() => over)));
    living.catch(() => {});
    const { db } = site.c.engine,
      so = (what: () => boolean): Promise<unknown> => Promise.race([site.until(what, 60), living]);
    await so(() => db.count("select count(*) from features where state = 'try'") === 3 && db.has("select 1 from cards where id = 'C3' and click = 1"));
    equal(db.count("select count(*) from requests where kind = 'stage'"), 2);
    // The only thing that a night cannot decide: another check for the project.
    site.c.engine.request('A stricter check', false, Math.floor(Date.now() / 1000));
    await so(() => db.has("select 1 from plans where state = 'waiting'"));

    const morning = await look();
    deepEqual(morning.away!.plans, ['Prototype', 'Stage 2: Two', 'Stage 3: Three']);
    deepEqual(morning.away!.landed.map(({ id }) => id).sort(), ['C1', 'C2', 'C4']);
    deepEqual([morning.away!.faults, morning.away!.gone], [[], []]);
    const waits = morning.needs.map(({ kind }) => kind);
    for (const kind of ['plan', 'click'] as const) ok(waits.includes(kind), `${kind} in ${waits.join(', ')}`);
    deepEqual(
      morning.features.map(({ state }) => state),
      ['try', 'try', 'building', 'try'],
      'only the part with the protected file is not finished',
    );
    match(chats[0]!.read.join('\n'), /Your user is away, and your plan counts without a yes\./);

    const job = chats[0]!.read.findLast((text) => text.includes('A stricter check'))!;
    match(job, /Finished features\.[^]*fC1 \(Part C1\)[^]*Cards that are not finished:\n[^\n]*C3 /, 'the planner hears what is there and what is still open');

    // Back again: from now on every plan waits for a yes.
    await press('alone', { on: false });
    const { plan } = morning.needs.find((one) => one.kind === 'plan')!;
    await press('plan/answer', { plan, text: 'Leave the check alone.' });
    await so(() => db.has("select 1 from plans where state = 'waiting' and id > ?", plan));
    equal(db.has("select 1 from cards where id = 'C9'"), false, 'nothing is built before the yes');
    deepEqual((await look()).away!.plans, morning.away!.plans, 'the list stays until it was read');
    await press('away/seen', {});
    equal((await look()).away, null);
    over = true;
    await living;
  } finally {
    over = true;
    await site.end();
  }
});
