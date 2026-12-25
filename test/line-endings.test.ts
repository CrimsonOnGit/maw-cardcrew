import { deepEqual, equal } from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Vault } from '../src/shared/vault.ts';
import { git, put, read, withProject } from './repo.ts';

describe('line endings', { concurrency: 4 }, () => {
  for (const autocrlf of ['true', 'input', 'false'])
    test(
      `core.autocrlf=${autocrlf}: one changed line and one new file are handed in as exactly that`,
      withProject(
        async (p) => {
          await git(p.root, 'config', 'core.autocrlf', autocrlf);
          p.vault = await Vault.open(p.vaultDir, p.root);
          const dir = await p.folder(),
            before = await read(dir, 'a.txt'),
            end = autocrlf === 'true' ? '\r\n' : '\n';
          equal(before, `one${end}two${end}three${end}`);
          await put(dir, { 'a.txt': before.replace('two', 'zwei'), 'new.txt': `x${end}y${end}`, 'old.bat': (await read(dir, 'old.bat')).replace('2', '3') });
          const card = await p.card(['a.txt', 'new.txt', 'old.bat']),
            { sha, trouble } = await p.vault.take(dir, card);
          deepEqual(trouble, []);
          equal(await p.ask('diff', '--numstat', card.start, sha), '1\t1\ta.txt\n2\t0\tnew.txt\n1\t1\told.bat');
          equal(await p.file(sha, 'new.txt'), 'x\ny\n');
          // What the chat's own git shows is the same.
          equal(await git(dir, 'config', '--local', 'core.autocrlf'), autocrlf);
          deepEqual((await git(dir, 'diff', '--numstat')).split('\n'), ['1\t1\ta.txt', '1\t1\told.bat']);
        },
        { files: { 'a.txt': 'one\ntwo\nthree\n', 'old.bat': 'echo 1\r\necho 2\r\n' } },
      ),
    );
  test(
    'a folder keeps the settings that it was made with, even if the owner changes them meanwhile',
    withProject(async (p) => {
      await git(p.root, 'config', 'core.autocrlf', 'true');
      p.vault = await Vault.open(p.vaultDir, p.root);
      const dir = await p.folder();
      await git(p.root, 'config', 'core.autocrlf', 'false');
      p.vault = await Vault.open(p.vaultDir, p.root);
      await put(dir, { 'a.txt': 'one\r\n2\r\n' });
      const card = await p.card(['a.txt']);
      equal(await p.ask('diff', '--numstat', card.start, (await p.vault.take(dir, card)).sha), '1\t1\ta.txt');
    }),
  );
});
