// The commands of a project, as its own files suggest them.
import { deepEqual } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { guessCommands } from '../src/coordinator/guess.ts';
import { put } from './repo.ts';

/** setup, check, start */
async function guessed(files: Record<string, string | object>, platform = 'linux'): Promise<string[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'crew é '));
  try {
    await put(dir, Object.fromEntries(Object.entries(files).map(([name, text]) => [name, typeof text === 'string' ? text : JSON.stringify(text)])));
    const { setup, check, start } = await guessCommands(dir, platform);
    return [setup, check, start];
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const scripts = { test: 'node --test', start: 'node server.js' },
  devDependencies = { typescript: '7.1.2' };

test('nothing is known: no commands', async () => {
  deepEqual(await guessed({}), ['', '', '']);
  deepEqual(await guessed({ 'package.json': 'broken {', 'index.html': '<p>' }), ['', '', '']);
  deepEqual(await guessed({ 'package.json': '[]' }), ['', '', '']);
});

test('package.json', async () => {
  deepEqual(await guessed({ 'package.json': { scripts } }), ['', 'npm test', 'npm start'], 'without packages there is nothing to install');
  deepEqual(await guessed({ 'package.json': { scripts, devDependencies } }), ['npm install', 'npm test', 'npm start']);
  deepEqual(await guessed({ 'package.json': { scripts, devDependencies }, 'package-lock.json': '{}' }), ['npm ci', 'npm test', 'npm start']);
  const empty = 'echo "Error: no test specified" && exit 1';
  deepEqual(await guessed({ 'package.json': { scripts: { test: empty, check: 'tsc', dev: 'vite' } } }), ['', 'npm run check', 'npm run dev']);
  deepEqual(await guessed({ 'package.json': { scripts: { test: empty } } }), ['', '', '']);
  const all = { 'package.json': { scripts, devDependencies } };
  deepEqual(await guessed({ ...all, 'pnpm-lock.yaml': '' }), ['pnpm install --frozen-lockfile', 'pnpm test', 'pnpm start']);
  deepEqual(await guessed({ ...all, 'yarn.lock': '# yarn lockfile v1' }), ['yarn install --frozen-lockfile', 'yarn test', 'yarn start']);
  deepEqual(await guessed({ ...all, 'yarn.lock': '__metadata:\n' }), ['yarn install --immutable', 'yarn test', 'yarn start']);
  deepEqual(await guessed({ ...all, 'bun.lock': '' }), ['bun install --frozen-lockfile', 'bun run test', 'bun run start']);
  deepEqual((await guessed({ 'package.json': { workspaces: ['packages/*'] } }))[0], 'npm install');
});

test('pyproject.toml: packages go into a folder of their own, and never with -e', async () => {
  const project = '[project]\nname = "x"\n';
  deepEqual(await guessed({ 'pyproject.toml': project, 'tests/test_a.py': '' }), ['', 'python3 -m unittest', '']);
  const needs = `${project}dependencies = ["requests"]\n[project.optional-dependencies]\ntest = ["pytest"]\n`;
  deepEqual(await guessed({ 'pyproject.toml': needs }), [
    `python3 -m venv .venv && .venv/bin/python -m pip install ".[test]"`,
    '.venv/bin/python -m pytest',
    '',
  ]);
  deepEqual(await guessed({ 'pyproject.toml': needs }, 'win32'), [
    `python -m venv .venv && .venv/Scripts/python -m pip install ".[test]"`,
    '.venv/Scripts/python -m pytest',
    '',
  ]);
  deepEqual(await guessed({ 'requirements.txt': 'flask\npytest\n' }), [
    'python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt',
    '.venv/bin/python -m pytest',
    '',
  ]);
  deepEqual(await guessed({ 'pyproject.toml': needs, 'uv.lock': '' }), ['uv sync', 'uv run pytest', '']);
  deepEqual(await guessed({ 'pyproject.toml': needs, 'poetry.lock': '' }), ['poetry install', 'poetry run pytest', '']);
});

test('Cargo.toml, go.mod and a Makefile', async () => {
  deepEqual(await guessed({ 'Cargo.toml': '[package]\n' }), ['', 'cargo test', '']);
  deepEqual(await guessed({ 'Cargo.toml': '[package]\n', 'src/main.rs': '' }), ['', 'cargo test', 'cargo run']);
  deepEqual(await guessed({ 'go.mod': 'module x\n', 'main.go': '' }), ['', 'go test ./...', 'go run .']);
  deepEqual(await guessed({ Makefile: 'CC := gcc\n.PHONY: test\nsetup:\n\techo\ntest: all\n\techo\nrun:\n\t./x\ninstall:\n\tcp x /usr/bin\n' }), [
    'make setup',
    'make test',
    'make run',
  ]);
  deepEqual(await guessed({ Makefile: 'install:\n\tcp x /usr/bin\n' }), ['', '', ''], 'that would change this PC');
});

test('if there are several, the first that knows a check counts', async () => {
  deepEqual(await guessed({ 'package.json': { scripts: {} }, 'go.mod': 'module x\n' }), ['', 'go test ./...', '']);
  deepEqual(await guessed({ 'package.json': { scripts }, 'Cargo.toml': '' }), ['', 'npm test', 'npm start']);
});
