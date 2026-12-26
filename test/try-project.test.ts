// The project shows whether its own check passes in a new folder, before the first chat begins.
import { deepEqual, equal, match, ok } from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';
import { noteProject, tryProject, type Found } from '../src/coordinator/try-project.ts';
import { Runner } from '../src/coordinator/runner.ts';
import { FILES, withCrew, type Crew } from './crew.ts';
import { put, read } from './repo.ts';

const partsOf = (crew: Crew) => ({
  engine: crew.w.e,
  vault: crew.p.vault,
  runner: crew.runner,
  root: crew.p.root,
  branch: 'main',
  now: () => crew.now,
});
const tried = async (crew: Crew): Promise<Found> => tryProject(partsOf(crew));
/** Passes only if this file lies in the folder. */
const needs = (file: string): string => `node -e "require('fs').readFileSync('${file}')"`;

test(
  'a check that passes in a new folder: nothing else is needed, and nothing is left behind',
  withCrew(async (crew) => {
    crew.use({ setup: 'echo x > made.txt' });
    const found = await tried(crew);
    deepEqual(found, { state: 'green', always: false, inTurn: false, output: '', missing: [], unsaved: [] });
    ok(!crew.ran.includes('echo x > made.txt'));
    deepEqual(await crew.left('start'), []);
    noteProject(partsOf(crew), found);
    deepEqual([crew.broken, crew.w.e.db.number('tried')], [false, 1]);
  }),
);

test(
  'every new folder needs the setup',
  withCrew(async (crew) => {
    crew.use({ setup: 'echo x > made.txt', check: needs('made.txt') });
    const found = await tried(crew);
    deepEqual([found.state, found.always], ['green', true]);
    noteProject(partsOf(crew), found);
    equal(crew.w.e.db.number('setup_always'), 1);
  }),
);

test(
  'a project without a check',
  withCrew(async (crew) => {
    crew.use({ check: '' });
    deepEqual([(await tried(crew)).state, (await tried(crew)).always], ['no check', false]);
    crew.use({ check: '', setup: 'echo x' });
    equal((await tried(crew)).always, true, 'nobody can tell, so it is done');
  }),
);

test(
  'a check that fails everywhere: only its repair goes on',
  withCrew(async (crew) => {
    crew.use({ check: 'echo it is red; exit 1' });
    const found = await tried(crew);
    deepEqual([found.state, found.missing], ['red', []]);
    match(found.output, /it is red/);
    noteProject(partsOf(crew), found);
    equal(crew.broken, true);
    match(crew.w.e.db.text('broken_output'), /it is red/);
  }),
);

test(
  'a setup that fails is named',
  withCrew(async (crew) => {
    crew.use({ setup: 'echo no network; exit 1', check: 'exit 1' });
    const found = await tried(crew);
    deepEqual([found.state, found.always], ['red', false]);
    match(found.output, /^Setup failed[^]*no network/);
  }),
);

test(
  'one failure alone does not count',
  withCrew(async (crew) => {
    crew.use({ check: `test -f "${crew.outside('flag')}" || { echo x > "${crew.outside('flag')}"; exit 1; }` });
    equal((await tried(crew)).state, 'green');
  }),
);

test(
  'a file that git ignores is missing: it is named, and once the owner allows it, every folder gets it and no hand-in does',
  withCrew(
    async (crew) => {
      await crew.write({ 'private.txt': 'made up\n', 'node_modules/x/index.js': '1\n', 'new.js': '1\n' });
      crew.use({ check: needs('private.txt') });
      const found = await tried(crew);
      deepEqual([found.state, found.missing, found.unsaved], ['red', ['private.txt'], ['new.js']]);

      crew.w.e.copyInto(['private.txt'], crew.now);
      equal((await tried(crew)).state, 'green');

      const { vault } = crew.p,
        sha = await vault.main(),
        dir = await crew.p.folder(sha);
      await crew.hand.prepare(dir, sha);
      equal(await read(dir, 'private.txt'), 'made up\n');
      await put(dir, { 'cli.js': 'changed\n' });
      const taken = await vault.take(dir, await crew.p.card(['.']));
      deepEqual([taken.files, taken.left, taken.ignored, taken.trouble], [['cli.js'], [], [], []]);
    },
    { files: FILES },
  ),
);

test(
  'two checks that need the same port run one after the other from now on',
  withCrew(async (crew) => {
    await crew.runner.end();
    crew.runner = new Runner({ atOnce: 4 });
    const free = createServer().listen(0, '127.0.0.1');
    await once(free, 'listening');
    const { port } = free.address() as { port: number };
    free.close();
    await once(free, 'close');
    // The first time it runs alone and passes. After that, whoever has the port keeps it until the other one has met it, however late that one starts.
    const script = `const net = require('net'), fs = require('fs'), flag = ${JSON.stringify(crew.outside('alone'))};
      if (!fs.existsSync(flag)) { fs.writeFileSync(flag, ''); process.exit(); }
      net.createServer(() => process.exit()).on('error', () => net.connect(${port}, '127.0.0.1', () => process.exit(1))).listen(${port}, '127.0.0.1');`;
    await crew.write({ 'port.cjs': script });
    crew.use({ check: `node "${path.join(crew.p.root, 'port.cjs').replaceAll('\\', '/')}"` });
    const found = await tried(crew);
    deepEqual([found.state, found.inTurn, crew.runner.atOnce], ['green', true, 1]);
    noteProject(partsOf(crew), found);
    equal(crew.w.e.db.number('one_at_a_time'), 1);
  }),
);
