// What lies in .cardcrew/: the short command, hidden from git, and a fence that keeps git inside.
import { deepEqual, equal, match, rejects } from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { hideIn, launchersIn, layOut } from '../src/shared/launch.ts';
import { git, put, read, windows, withProject, type Project } from './repo.ts';

const execute = promisify(execFile);
/** A program that says in which folder it runs and what it was told. */
const TOOL = 'console.log(JSON.stringify({ at: process.cwd(), words: process.argv.slice(2) }));\n';

async function toolOf(p: Project): Promise<{ node: string; tool: string }> {
  const tool = path.join(p.base, 'the tôol', 'say $it.mjs');
  await put(path.dirname(tool), { [path.basename(tool)]: TOOL });
  return { node: process.execPath, tool };
}
const where = { root: 'C:/x', project: 'x-12345678', state: 'C:/state', port: 4711 };

test(
  'the short command works in sh and in cmd, with its words as they were, from the project and from a card folder',
  withProject(async (p) => {
    const program = await toolOf(p),
      card = await p.folder();
    await layOut(p.root, program, where);
    await launchersIn(card, program, where);
    for (const dir of [p.root, card]) {
      const { stdout } = await execute('sh', ['-c', './.cardcrew/crew need maple-8f2a "my file.js"'], { cwd: dir });
      deepEqual(JSON.parse(stdout).words, ['need', 'maple-8f2a', 'my file.js']);
      // Git Bash would make a Windows path out of a word that looks like one of its own.
      const run = await execute('sh', ['-c', `./.cardcrew/crew run maple-8f2a '/usr/x --to=/tmp/y' /c/z`], { cwd: dir });
      deepEqual(JSON.parse(run.stdout).words, ['run', 'maple-8f2a', '/usr/x --to=/tmp/y', '/c/z']);
      deepEqual(JSON.parse(await read(dir, '.cardcrew/where.json')), where);
      if (!windows) continue;
      const cmd = await execute('cmd.exe', ['/d', '/c', '.\\.cardcrew\\crew.cmd next maple-8f2a'], { cwd: dir });
      deepEqual(JSON.parse(cmd.stdout.trim()).words, ['next', 'maple-8f2a']);
    }
  }),
);

test(
  'git does not see it, neither in the project nor in a card folder',
  withProject(async (p) => {
    const program = await toolOf(p),
      card = await p.folder();
    await layOut(p.root, program, where);
    await launchersIn(card, program, where);
    await hideIn(card);
    await hideIn(card);
    await put(card, { 'node_modules/x/index.js': '1\n' });
    equal(await git(p.root, 'status', '--porcelain', '--untracked-files=all'), '');
    equal(await git(card, 'status', '--porcelain', '--untracked-files=all'), '');
    equal((await readFile(path.join(card, '.git/info/exclude'), 'utf8')).match(/cardcrew/g)!.length, 1);
  }),
);

test(
  'git in a folder without a git folder of its own does not reach the project of the owner',
  withProject(async (p) => {
    await layOut(p.root, await toolOf(p), where);
    await put(p.root, { 'a.txt': 'unsaved\n' });
    const bare = path.join(p.root, '.cardcrew', 'work', 'C9-1');
    await mkdir(bare, { recursive: true });
    await rejects(git(bare, 'stash'), /fatal: /);
    await rejects(git(bare, 'checkout', '--', '.'), /fatal: /);
    equal(await read(p.root, 'a.txt'), 'unsaved\n');
    equal(await git(p.root, 'status', '--porcelain'), 'M a.txt');
  }),
);

test(
  'what is missing is put back, and what is there already is not written again',
  withProject(async (p) => {
    const program = await toolOf(p),
      place = path.join(p.root, '.cardcrew');
    await layOut(p.root, program, where);
    await put(place, { 'notes/maple.md': 'my notes\n' });
    await rm(path.join(place, 'crew'));
    await writeFile(path.join(place, '.git'), 'gitdir: ../.git\n');
    await layOut(p.root, program, where);
    match(await read(place, 'crew'), /^#!\/bin\/sh\n[^]*\nexec "/);
    equal(await read(place, '.git'), 'gitdir: /nonexistent\n');
    equal(await read(place, 'notes/maple.md'), 'my notes\n');
    // The port or the program has changed, and card folders are there already.
    await launchersIn(path.join(place, 'work', 'C1-1'), program, where);
    await put(place, { 'work/C2-1-saved/a.txt': 'old\n' });
    await layOut(p.root, program, { ...where, port: 4712 });
    for (const dir of [place, path.join(place, 'work', 'C1-1', '.cardcrew')]) equal(JSON.parse(await read(dir, 'where.json')).port, 4712);
    deepEqual(await readdir(path.join(place, 'work', 'C2-1-saved')), ['a.txt']);
  }),
);
