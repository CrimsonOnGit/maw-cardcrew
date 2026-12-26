// MAW Cardcrew keeps a copy of itself, so that the short command of the chats works even if the place it was started from is gone.
import { deepEqual, equal } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { keepRuntime } from '../src/coordinator/runtime.ts';
import { put, read } from './repo.ts';

test('the copy runs without the original, gets what has changed, and is not written again otherwise', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'crew é ')),
    from = path.join(base, 'cache'),
    home = path.join(base, 'the hôme');
  try {
    await put(from, {
      'package.json': '{ "type": "module", "version": "1.2.3" }',
      'dist/cli/chat.js': `import { word } from '../shared/a.js'; console.log(word);`,
      'dist/shared/a.js': `export const word = 'one';`,
      'node_modules/x/a.js': '',
      'src/x.ts': '',
    });
    const start = path.join(from, 'dist', 'cli', 'chat.js');
    const tool = await keepRuntime(home, start);
    equal(tool, path.join(home, 'runtime', '1.2.3', 'dist', 'cli', 'chat.js'));
    deepEqual((await readdir(path.join(home, 'runtime', '1.2.3'))).toSorted(), ['dist', 'package.json']);

    const { mtimeMs } = await stat(tool);
    equal(await keepRuntime(home, start), tool);
    equal((await stat(tool)).mtimeMs, mtimeMs);

    await put(from, { 'dist/shared/a.js': `export const word = 'two';` });
    await keepRuntime(home, start);
    equal(await keepRuntime(home, tool), tool, 'it may also run from the copy itself');
    await rm(from, { recursive: true });
    equal((await promisify(execFile)(process.execPath, [tool])).stdout, 'two\n');
    equal(await read(home, 'runtime/1.2.3/dist/shared/a.js'), `export const word = 'two';`);
  } finally {
    await rm(base, { recursive: true, force: true, maxRetries: 10 });
  }
});
