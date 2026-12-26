// What the buttons of the owner's page do, over the same door that the page uses.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Feature } from '../src/shared/plan-types.ts';
import { ask } from './ask.ts';
import { CHECK, fine } from './crew.ts';
import { withSite, type Site } from './site.ts';
import { feature, joined, planned, type PlanParts } from './world.ts';

const press = async (site: Site, name: string, body: object = {}): Promise<any> => {
  const said = await ask(site.c.port, `/o/${name}`, { key: site.c.keys.owner, body });
  equal(said.status, 200, `${name}: ${JSON.stringify(said.body)}`);
  return said.body;
};
const picture = async (site: Site): Promise<any> => (await ask(site.c.port, '/o/picture', { key: site.c.keys.owner })).body;
const kinds = async (site: Site): Promise<string[]> => (await picture(site)).needs.map(({ kind }: { kind: string }) => kind);
const db = (site: Site) => site.c.engine.db;
/** A plan of a planner that asks for nothing, so that it does not stand in the way. Returns its number. */
function send(site: Site, about: string, cards: ReturnType<typeof planned>[], parts: PlanParts = {}): number {
  if (!db(site).has("select 1 from chats where id = 'P'"))
    db(site).run("insert into chats(id, name, role, seen) values('P', 'aspen-1234', 'planner', ?)", site.now);
  db(site).run("insert into jobs(chat, kind, about, since, last_sign) values('P', 'plan', ?, ?, ?)", about, site.now, site.now);
  const sent = site.c.engine.sendPlan('P', joined(cards, parts), site.now);
  ok(sent.ok, JSON.stringify(sent));
  return db(site).one<{ id: number }>('select id from plans order by id desc limit 1')!.id;
}
const STALE = 'This has changed in the meantime. The page now shows how it stands.';

describe('the buttons of the page', { concurrency: 4 }, () => {
  test(
    'a request is written, changed and dropped',
    withSite(async (site) => {
      deepEqual(await press(site, 'request', { text: '  A converter  ' }), { ok: true, id: 1 });
      deepEqual(
        site.c.engine.db.all('select text, prototype, state from requests').map((row) => ({ ...(row as object) })),
        [{ text: 'A converter', prototype: 1, state: 'open' }],
      );
      deepEqual(await press(site, 'request', { text: 'A converter' }), { ok: true, id: 1 }, 'the same twice counts once');
      equal((await press(site, 'request/change', { id: 1, text: 'For weights' })).ok, true);
      deepEqual(db(site).list('select text from requests'), ['For weights']);
      for (const text of ['', '   ', 7, undefined])
        deepEqual(await press(site, 'request', { text }), { ok: false, code: 'EMPTY', text: 'Please write something first.' });
      equal((await press(site, 'request/drop', { id: 1 })).ok, true);
      deepEqual(await press(site, 'request/drop', { id: 1 }), { ok: false, code: 'NOT_OPEN', text: STALE });
      await press(site, 'request', { text: 'Small', prototype: false });
      deepEqual(db(site).list('select prototype from requests order by id desc limit 1'), [0 as unknown as string]);
    }),
  );

  test(
    'a plan is sent back and approved, and only the one that the owner has read',
    withSite(async (site) => {
      const first = send(site, '', [planned('C1', ['a.js'])]);
      deepEqual(await press(site, 'plan/answer', { plan: first, text: ' ' }), { ok: false, code: 'EMPTY', text: 'Please write something first.' });
      equal((await press(site, 'plan/answer', { plan: first, text: 'Smaller, please.' })).ok, true);
      equal(db(site).one<{ answer: string }>('select answer from plans')!.answer, 'Smaller, please.');
      const second = send(site, '', [planned('C2', ['a.js'])]);
      deepEqual(await press(site, 'plan/approve', { plan: first }), { ok: false, code: 'STALE', text: STALE });
      deepEqual(await press(site, 'plan/answer', { plan: first, text: 'x' }), { ok: false, code: 'STALE', text: STALE });
      deepEqual(await kinds(site), ['plan']);
      equal((await press(site, 'plan/approve', { plan: second })).ok, true);
      equal(site.state_('C2'), 'ready');
    }),
  );

  test(
    'new commands are allowed or refused',
    withSite(async (site) => {
      const plan = send(site, '', [planned('C1', ['a.js'])], { proposes: { start: 'npm start' } });
      await press(site, 'plan/approve', { plan });
      equal((await press(site, 'accept', { plan })).ok, true);
      equal(db(site).text('start'), 'npm start');
      const other = send(site, '', [planned('C2', ['b.js'])], { proposes: { start: 'rm -rf /' } });
      await press(site, 'plan/approve', { plan: other });
      equal((await press(site, 'refuse', { plan: other })).ok, true);
      equal(db(site).text('start'), 'npm start');
      equal((await press(site, 'accept', { plan: other })).code, 'NOT_OPEN');
    }),
  );

  test(
    'a card with a new package waits for the click, and goes back with the words of the owner',
    withSite(async (site) => {
      site.use(CHECK);
      site.card('C1', ['package.json']);
      const maple = await site.join();
      await maple.submit((await maple.say('next')).job, { 'package.json': '{"dependencies":{"left-pad":"1.0.0"}}' });
      deepEqual(await kinds(site), ['click']);
      const [card] = (await picture(site)).cards;
      deepEqual([card.place, card.try], ['needs', 1]);
      deepEqual(await press(site, 'refuse', { card: 'C1', try: 2, text: 'No.' }), { ok: false, code: 'STALE', text: STALE });
      equal((await press(site, 'refuse', { card: 'C1', try: 1, text: 'Please without it.' })).ok, true);
      equal(site.state_('C1'), 'ready');
      match(db(site).list('select text from reviews').join(), /Please without it\./);
      equal((await press(site, 'accept', { card: 'C1', try: 1 })).ok, false);
      await maple.submit((await maple.say('next')).job, { 'package.json': '{"dependencies":{"left-pad":"1.0.0"}}' });
      equal((await press(site, 'accept', { card: 'C1', try: 2 })).ok, true);
      equal(db(site).has('select 1 from allowed_packages'), true);
    }),
  );

  test(
    'the owner reviews a card, but not another hand-in than the one on the page',
    withSite(async (site) => {
      site.use(CHECK);
      site.card('C1', ['feat/a.js']);
      const maple = await site.join();
      await maple.submit((await maple.say('next')).job, { 'feat/a.js': fine });
      deepEqual(await kinds(site), ['review']);
      deepEqual(await press(site, 'judge', { card: 'C1', try: 2, works: true }), { ok: false, code: 'STALE', text: STALE });
      deepEqual(await press(site, 'judge', { card: 'C1', try: 1, works: false }), { ok: false, code: 'EMPTY', text: 'Please write something first.' });
      equal((await press(site, 'judge', { card: 'C1', try: 1, works: false, text: 'Too small.' })).ok, true);
      equal(site.state_('C1'), 'ready');
      await maple.submit((await maple.say('next')).job, { 'feat/a.js': `${fine}//\n` });
      equal((await press(site, 'judge', { card: 'C1', try: 2, works: true })).ok, true);
      await site.until(() => site.state_('C1') === 'done');
    }),
  );

  const TRY: Feature = { ...feature('entry', 'C1'), title: 'Type numbers' };
  const built = (site: Site): void => {
    const plan = send(site, '', [planned('C1', ['a.js'], { feature: 'entry' })], { features: [TRY] });
    ok(plan && site.c.engine.approvePlan(site.now).ok);
    db(site).run("update cards set state = 'done'");
    db(site).run("update features set state = 'try', round = 1");
  };
  test(
    'works, does not work, and a problem at any time',
    withSite(async (site) => {
      built(site);
      const [shown] = (await picture(site)).features;
      deepEqual([shown.state, shown.round], ['try', 1]);
      deepEqual(await press(site, 'feature', { feature: 'entry', round: 0, works: true }), { ok: false, code: 'STALE', text: STALE });
      equal((await press(site, 'feature', { feature: 'entry', round: 1, works: true })).ok, true);
      equal((await picture(site)).features[0].state, 'works');
      equal((await press(site, 'feature', { feature: 'entry', round: 1, works: false })).code, 'EMPTY');
      const answer = { did: 'I typed 5.', expected: '5000 m', happened: '5 m' };
      equal((await press(site, 'feature', { feature: 'entry', round: 1, works: false, ...answer })).ok, true);
      deepEqual(db(site).list("select text from requests where kind = 'feature'"), ['What I did: I typed 5.\nWhat I expected: 5000 m\nWhat happened: 5 m']);
    }),
  );
  test(
    'a report, with a feature and without',
    withSite(async (site) => {
      built(site);
      equal((await press(site, 'report', { happens: 'It is slow.' })).code, 'EMPTY', 'what should happen is needed too');
      equal((await press(site, 'report', { happens: 'It is slow.', instead: 'Fast.', where: 'lib/a.js' })).ok, true);
      equal((await press(site, 'report', { happens: 'Wrong sum.', instead: 'The right one.', feature: 'entry' })).ok, true);
      deepEqual(
        db(site)
          .all<{ kind: string; text: string }>('select kind, text from requests order by id')
          .map(({ kind, text }) => [kind, text]),
        [
          ['report', 'What happens: It is slow.\nWhat should happen instead: Fast.\nWhere in the code it may be: lib/a.js'],
          ['feature', 'What happens: Wrong sum.\nWhat should happen instead: The right one.'],
        ],
      );
      equal((await press(site, 'report', { happens: 'a', instead: 'b', feature: 'no such one' })).code, 'NOT_OPEN');
    }),
  );

  test(
    'stages and what comes later',
    withSite(async (site) => {
      const { id } = await press(site, 'request', { text: 'A converter' });
      const plan = send(site, `request:${id}`, [planned('C1', ['a.js'])], { later: ['Weights', 'Colours', 'Sounds'] });
      await press(site, 'plan/approve', { plan });
      deepEqual(await press(site, 'later/drop', { goal: id, line: 0, text: 'Colours' }), { ok: false, code: 'STALE', text: STALE }, 'the list has moved');
      equal((await press(site, 'later/drop', { goal: id, line: 1, text: 'Colours' })).ok, true);
      deepEqual(db(site).list('select text from later order by n'), ['Weights', 'Sounds']);
      equal((await press(site, 'stage', { goal: id, text: 'Bigger buttons first.' })).ok, true);
      equal((await press(site, 'later/end', { goal: id })).code, 'NOT_OPEN', 'that stage is being planned');
      await press(site, 'request/drop', { id: 2 });
      equal((await press(site, 'later/end', { goal: id })).ok, true);
      deepEqual(db(site).list('select text from later'), []);
    }),
  );

  test(
    'ideas come, go, come back and become a request',
    withSite(async (site) => {
      equal((await press(site, 'idea/add', { text: 'Dark mode' })).ok, true);
      equal((await press(site, 'idea/add', { text: 'Sounds' })).ok, true);
      deepEqual(await press(site, 'idea/add', { text: 'x'.repeat(501) }), { ok: false, code: 'TOO_MANY', text: 'An idea can have 500 letters at most.' });
      equal((await press(site, 'idea/drop', { id: 1 })).ok, true);
      equal((await press(site, 'idea/open', { id: 1 })).ok, true);
      equal((await press(site, 'idea/plan', { ids: [1, 2] })).ok, true);
      deepEqual(db(site).list('select text from requests'), ['Dark mode\nSounds']);
    }),
  );

  test(
    'both switches, and which app the chats use',
    withSite(async (site) => {
      await press(site, 'pause', { on: true });
      await press(site, 'alone', { on: true });
      let shown = await picture(site);
      deepEqual([shown.paused, shown.alone], [true, true]);
      await press(site, 'pause', { on: false });
      await press(site, 'alone', { on: false });
      shown = await picture(site);
      deepEqual([shown.paused, shown.alone], [false, false]);
      await press(site, 'chats', { app: 'Freebuff', plan: 'free' });
      deepEqual([db(site).text('chats_app'), db(site).text('chats_plan')], ['Freebuff', 'free']);
    }),
  );

  test(
    'a card is taken back with the work that lies in its folder',
    withSite(
      async (site) => {
        site.card('C1', ['feat/a.js']);
        const maple = await site.join();
        await maple.say('next');
        equal((await press(site, 'take-back', { card: 'C1', try: 2 })).code, 'STALE');
        unread = true;
        deepEqual(await press(site, 'take-back', { card: 'C1', try: 1 }), {
          ok: false,
          code: 'UNREAD',
          text: 'The files of this card cannot be read right now. Another program may hold them open. Try again in a minute.',
        });
        equal(site.state_('C1'), 'working');
        unread = false;
        work = await site.commit({ 'feat/a.js': fine });
        equal((await press(site, 'take-back', { card: 'C1', try: 1 })).ok, true);
        equal(site.state_('C1'), 'ready');
        equal(db(site).one<{ resume_sha: string }>('select resume_sha from cards')!.resume_sha, work);
        equal(site.errors.splice(0).length, 1);
      },
      {
        side: () => ({
          before: async () => ({}),
          after: async () => {},
          ages: () => [],
          saved: async () => {
            if (unread) throw new Error('locked');
            return { sha: work, skipped: [], behind: { files: [], unread: false } };
          },
        }),
      },
    ),
  );
  let unread = false,
    work = '';

  test(
    'a chat is gone, or removed with its key, and its work is kept',
    withSite(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await site.join(),
        birch = await site.join();
      await maple.say('next');
      equal((await press(site, 'chat/gone', { chat: birch.id })).ok, true);
      equal((await picture(site)).chats[1].word, 'left');
      equal((await press(site, 'chat/remove', { chat: maple.id })).ok, true);
      equal((await maple.say('next')).job.kind, 'removed');
      equal(site.state_('C1'), 'ready');
      equal((await press(site, 'chat/remove', { chat: maple.id })).code, 'NOT_OPEN');
      equal((await press(site, 'chat/remove', { chat: 'nobody' })).code, 'NOT_OPEN');
    }),
  );

  test(
    'a chat without hours gives its card back with its work, and its key stays good',
    withSite(async (site) => {
      site.card('C1', ['feat/a.js']);
      const maple = await site.join();
      await maple.say('next');
      equal((await press(site, 'chat/out', { chat: maple.id })).ok, true);
      equal((await picture(site)).chats[0].word, 'out');
      equal(site.state_('C1'), 'ready');
      ok((await maple.say('next')).job.kind !== 'removed');
      equal((await press(site, 'chat/out', { chat: 'nobody' })).code, 'NOT_OPEN');
    }),
  );

  test(
    'a card is dropped, or cut anew',
    withSite(async (site) => {
      site.card('C1', ['a.js']);
      site.card('C2', ['b.js']);
      site.card('C3', ['c.js']);
      equal((await press(site, 'drop', { card: 'C1' })).ok, true);
      equal(site.state_('C1'), 'replaced');
      db(site).run("update cards set state = 'stopped', recut = 2 where id = 'C2'");
      equal((await press(site, 'card/again', { card: 'C2' })).ok, true);
      db(site).run("insert into features(id, title, finish_card) values('f', 'f', 'C3')");
      deepEqual(await press(site, 'drop', { card: 'C3' }), {
        ok: false,
        code: 'NEEDED',
        text: 'The plan needs this card, so it cannot be dropped alone. Write a new request instead.',
      });
    }),
  );

  test(
    'a stopped merge line goes on',
    withSite(async (site) => {
      site.use(CHECK);
      await site.until(() => !!db(site).text('main'));
      const sha = await site.commit({ 'feat/z.js': fine });
      await site.c.vault.run(['update-ref', 'refs/heads/main', sha]);
      await press(site, 'pause', { on: false });
      await site.until(() => site.c.line.stopped?.why === 'moved');
      const line = (await picture(site)).needs.find(({ kind }: { kind: string }) => kind === 'line');
      equal(line.why, 'moved');
      equal((await press(site, 'line/adopt')).ok, true);
      await site.until(() => db(site).text('main') === sha);
      equal((await press(site, 'line/restore')).code, 'NOT_OPEN');
      site.c.line.stopped = { why: 'git', text: 'no space' };
      equal((await press(site, 'line/go')).ok, true);
      equal(site.c.line.stopped, null);
    }),
  );

  test(
    'the project is tested again, the folder is updated, and a point on the list is done',
    withSite(async (site) => {
      site.use(CHECK);
      site.c.engine.mainBroken('red', site.now);
      equal((await press(site, 'test-main')).ok, true);
      await site.until(() => !db(site).number('broken'));
      deepEqual(await press(site, 'folder'), { ok: true, folder: { state: 'updated', by: 0 } });
      const plan = send(site, '', [planned('C1', ['a.js'])], { owner: ['Get a key.'] });
      await press(site, 'plan/approve', { plan });
      equal((await press(site, 'list-done', { item: 1 })).ok, true);
      equal((await press(site, 'list-done', { item: 1 })).code, 'NOT_OPEN');
      equal((await press(site, 'note-done')).code, 'NOT_OPEN');
    }),
  );

  test(
    'the key of a chat triggers none of them',
    withSite(async (site) => {
      const maple = await site.join(),
        names = Object.keys(site.c.actions);
      ok(names.length >= 30, String(names.length));
      for (const name of names)
        for (const key of [maple.key, undefined])
          equal((await ask(site.c.port, `/o/${name}`, { ...(key ? { key } : {}), body: { on: true } })).status, 401, name);
      equal((await picture(site)).paused, false);
    }),
  );
});
