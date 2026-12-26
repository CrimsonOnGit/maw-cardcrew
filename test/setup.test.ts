// The commands of the project on the page: they are proposed, confirmed, tested, and nothing is planned before that.
import { deepEqual, equal, match } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ask } from './ask.ts';
import { CHECK, fine } from './crew.ts';
import { put } from './repo.ts';
import { withSite, type Site } from './site.ts';

const press = async (site: Site, name: string, body: object = {}): Promise<any> =>
  (await ask(site.c.port, `/o/${name}`, { key: site.c.keys.owner, body })).body;
const shown = async (site: Site): Promise<any> => (await ask(site.c.port, '/o/picture', { key: site.c.keys.owner })).body.setup;
const COMMANDS = { setup: '', check: CHECK, start: '' };

describe('the commands of the project', { concurrency: 4 }, () => {
  test(
    'they are proposed, and no planner gets anything before the project was tested with them',
    withSite(async (site) => {
      await put(site.p.root, { 'package.json': JSON.stringify({ scripts: { test: CHECK, start: 'node cli.js' } }) });
      await site.c.setup.begin({ setup: 'echo hi' });
      deepEqual(await shown(site), {
        state: 'ask',
        commands: { setup: 'echo hi', check: 'npm test', start: 'npm start' },
        protected: [],
        exempt: [],
        found: null,
        trouble: '',
      });
      await press(site, 'request', { text: 'A converter' });
      const maple = await site.join('planner');
      equal((await maple.say('next')).job.kind, 'wait');
      equal(site.c.engine.db.text('check'), '', 'not before the yes');

      const names = { protected: [' lib\\words.js ', ''], exempt: ['data/'] };
      deepEqual(await press(site, 'commands', { ...COMMANDS, check: ` ${CHECK} `, ...names }), { ok: true });
      equal((await shown(site)).state, 'testing');
      equal((await maple.say('next')).job.kind, 'wait');
      equal((await press(site, 'commands', COMMANDS)).code, 'BUSY');
      await site.c.setup.over();
      deepEqual(await shown(site), {
        state: 'ready',
        commands: COMMANDS,
        protected: ['lib/words.js'],
        exempt: ['data/'],
        found: { state: 'green', inTurn: false, output: '', missing: [], unsaved: [] },
        trouble: '',
      });
      equal((await maple.say('next')).job.kind, 'plan');
    }),
  );

  test(
    'a check that needs a file which git ignores: the owner says whether the chats get it',
    withSite(async (site) => {
      await put(site.p.root, { 'private.txt': 'made up\n' });
      const commands = { ...COMMANDS, check: `node -e "require('fs').readFileSync('private.txt')"` };
      await site.c.setup.begin({});
      await press(site, 'commands', commands);
      await site.c.setup.over();
      let now = await shown(site);
      deepEqual([now.state, now.found.missing], ['missing', ['private.txt']]);
      equal(site.c.engine.db.number('broken'), 0, 'it is not decided yet');
      equal((await press(site, 'commands/copy', { files: ['cli.js'] })).code, 'STALE', 'only what was asked');
      await press(site, 'commands/copy', { files: [] });
      await site.c.setup.over();
      now = await shown(site);
      deepEqual([now.state, now.found.state], ['ready', 'red']);
      equal(site.c.engine.db.number('broken'), 1);

      await press(site, 'commands', commands);
      await site.c.setup.over();
      await press(site, 'commands/copy', { files: ['private.txt'] });
      await site.c.setup.over();
      now = await shown(site);
      deepEqual([now.state, now.found.state], ['ready', 'green']);
      deepEqual([site.c.engine.db.number('broken'), site.c.engine.db.names('copies')], [0, ['private.txt']]);
      equal((await press(site, 'commands/copy', { files: [] })).code, 'NOT_OPEN');
    }),
  );

  test(
    'while the crew is at work, new commands only have the project tested again',
    withSite(async (site) => {
      site.use(CHECK);
      site.card('C1', ['feat/a.js']);
      const maple = await site.join(),
        { job } = await maple.say('next');
      equal(job.kind, 'work');
      deepEqual(await press(site, 'commands', { ...COMMANDS, check: 'echo so red; exit 1' }), { ok: true });
      await site.until(() => !!site.c.engine.db.number('broken'));
      match(site.c.engine.db.text('broken_output'), /so red/);
      equal((await shown(site)).state, 'ready');
      await press(site, 'commands', COMMANDS);
      await site.until(() => !site.c.engine.db.number('broken'));
      await maple.submit((await maple.say('next')).job, { 'feat/a.js': fine });
    }),
  );

  test(
    'a project without a check',
    withSite(async (site) => {
      await site.c.setup.begin({});
      await press(site, 'commands', { setup: '', check: '', start: '' });
      await site.c.setup.over();
      const now = await shown(site);
      deepEqual([now.state, now.found.state], ['ready', 'no check']);
    }),
  );

  test(
    'the end of the crew does not wait for the test',
    withSite(async (site) => {
      await site.c.setup.begin({});
      await press(site, 'commands', { ...COMMANDS, check: 'node -e "setTimeout(() => {}, 60000)"' });
      const begun = performance.now();
      await site.c.stop();
      equal(performance.now() - begun < 10_000, true);
    }),
  );
});
