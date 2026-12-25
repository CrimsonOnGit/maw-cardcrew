import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const root = path.join(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
const pack = JSON.parse(read('package.json')) as { version: string; scripts: Record<string, string>; bin: Record<string, string>; dependencies?: object };
const main = (...args: string[]) => spawnSync(process.execPath, [path.join(root, 'src/cli/main.ts'), ...args], { encoding: 'utf8' });

test('there are no packages at run time', () => {
  assert.equal(pack.dependencies, undefined);
});

test('the start command has its source file', () => {
  const source = pack.bin['maw-cardcrew']!.replace(/^dist/, 'src').replace(/js$/, 'ts');
  assert.ok(existsSync(path.join(root, source)), source);
});

test('every command in the README exists', () => {
  const blocks = [...read('README.md').matchAll(/```sh\r?\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const lines = blocks
    .flatMap((b) => b.split('\n'))
    .map((l) => l.trim())
    .filter(Boolean);
  assert.ok(lines.length >= 5);
  const listed = [...main('help').stdout.matchAll(/^ {2}maw-cardcrew (\S+)/gm)].map((m) => m[1]);
  for (const line of lines) {
    const [program, command, name] = line.split(/\s+/);
    if (program === 'maw-cardcrew') assert.ok(listed.includes(command), line);
    else if (program === 'npm' && command === 'run') assert.ok(name && pack.scripts[name], line);
    else if (program === 'npm' && command === 'test') assert.ok(pack.scripts.test, line);
    else assert.match(line, /^(winget install|cd|npm (install|pack|uninstall)) ?/, line);
    if (line.includes('.tgz')) assert.ok(line.includes(`maw-cardcrew-${pack.version}.tgz`), line);
  }
});

test('an unknown command says what to do', () => {
  const result = main('constructor');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no command "constructor"\. Run: maw-cardcrew help/);
});
