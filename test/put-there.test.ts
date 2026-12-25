// What MAW Cardcrew itself puts into the folder of a chat is no change of that chat.
import { deepEqual, equal, ok } from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { closeOff, linkOwn } from '../src/shared/apart.ts';
import { put, read, why, withProject } from './repo.ts';

const PACKAGES = { files: { 'a.txt': 'one\n', 'packages/tool/index.js': '1\n', 'packages/tool/package.json': '{"name": "tool"}\n' } };

test(
  'neither the package.json that closes a folder off nor the links to its own packages count, whatever git ignores',
  withProject(async (p) => {
    await mkdir(path.join(p.root, 'node_modules'));
    await symlink(path.join(p.root, 'packages', 'tool'), path.join(p.root, 'node_modules', 'tool'), 'junction');
    const dir = await p.folder();
    await closeOff(p.root, dir);
    await linkOwn(p.root, dir);
    ok(existsSync(path.join(dir, 'node_modules', 'tool', 'index.js')));
    ok(existsSync(path.join(dir, 'package.json')));

    const untouched = await p.vault.take(dir, await p.card(['a.txt', 'package.json']));
    deepEqual([why(untouched), untouched.files, untouched.left], [['nothing'], [], []]);
    await put(dir, { 'a.txt': 'two\n', 'other.txt': 'x\n' });
    const taken = await p.vault.take(dir, await p.card(['.']));
    deepEqual([taken.files, taken.left, why(taken)], [['a.txt', 'other.txt'], [], []]);
  }, PACKAGES),
);

test(
  'a package.json that a chat writes itself in its place is handed in',
  withProject(async (p) => {
    await mkdir(path.join(p.root, 'node_modules'));
    const dir = await p.folder();
    await closeOff(p.root, dir);
    await put(dir, { 'package.json': '{"name": "mine"}\n' });
    const taken = await p.vault.take(dir, await p.card(['package.json']));
    deepEqual([taken.files, why(taken)], [['package.json'], []]);
    equal(await p.file(taken.sha, 'package.json'), '{"name": "mine"}\n');
    deepEqual((await p.vault.take(dir, await p.card(['a.txt']))).left, ['package.json']);
    equal(await read(dir, 'a.txt'), 'one\n');
  }, PACKAGES),
);
