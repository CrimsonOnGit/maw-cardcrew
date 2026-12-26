// Guesses how a project is set up, checked and started, from the files that it holds. The owner confirms or changes it.
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Commands } from '../shared/plan-types.ts';

const NOTHING: Commands = { setup: '', check: '', start: '' };

/** A project folder, as far as a guess needs it. */
interface Look {
  /** '' if there is no such file. */
  text: (name: string) => Promise<string>;
  has: (name: string) => boolean;
  windows: boolean;
  root: string;
}
/** null: this kind of file is not there. */
type Guess = (look: Look) => Promise<Commands | null>;

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : {});
function asJson(text: string): Fields {
  try {
    return fields(JSON.parse(text.replace(/^\ufeff/, '')));
  } catch {
    return {};
  }
}

const javascript: Guess = async ({ text, has }) => {
  if (!has('package.json')) return null;
  const list = asJson(await text('package.json')),
    scripts = fields(list.scripts),
    needs = ['dependencies', 'devDependencies', 'optionalDependencies'].some((name) => Object.keys(fields(list[name])).length) || !!list.workspaces;
  const yarn = has('yarn.lock') && ((await text('yarn.lock')).includes('__metadata') ? 'yarn install --immutable' : 'yarn install --frozen-lockfile');
  const [tool, install] = has('pnpm-lock.yaml')
    ? ['pnpm', 'pnpm install --frozen-lockfile']
    : yarn
      ? ['yarn', yarn]
      : has('bun.lock') || has('bun.lockb')
        ? ['bun', 'bun install --frozen-lockfile']
        : ['npm', has('package-lock.json') || has('npm-shrinkwrap.json') ? 'npm ci' : 'npm install'];
  /** Of these scripts the first that is there. npm knows "test" and "start" without "run"; bun has a test of its own. */
  const script = (...names: string[]): string => {
    const name = names.find((entry) => typeof scripts[entry] === 'string' && !/no test specified/.test(scripts[entry]));
    if (!name) return '';
    return tool !== 'bun' && ['test', 'start'].includes(name) ? `${tool} ${name}` : `${tool} run ${name}`;
  };
  return { setup: needs ? install : '', check: script('test', 'check'), start: script('start', 'dev') };
};

const python: Guess = async ({ text, has, windows, root }) => {
  const project = await text('pyproject.toml'),
    list = await text('requirements.txt');
  if (!has('pyproject.toml') && !has('requirements.txt')) return null;
  const pytest = /pytest/.test(project + list) || has('pytest.ini') || has('conftest.py'),
    names = [...(await readdir(root)), ...(await readdir(path.join(root, 'tests')).catch(() => []))],
    tests = pytest ? 'pytest' : names.some((name) => /^test.*\.py$/.test(name)) ? 'unittest' : '';
  if (has('uv.lock')) return { setup: 'uv sync', check: tests && (pytest ? 'uv run pytest' : 'uv run python -m unittest'), start: '' };
  if (has('poetry.lock')) return { setup: 'poetry install', check: tests && (pytest ? 'poetry run pytest' : 'poetry run python -m unittest'), start: '' };

  const system = windows ? 'python' : 'python3',
    own = windows ? '.venv/Scripts/python' : '.venv/bin/python';
  // Not "pip install -e": it would lead this installation to a test folder that is soon gone.
  const group = /^\s*(test|tests|dev)\s*=\s*\[/m.exec(/\[project\.optional-dependencies\]([^[]*(?:\[[^\]\n]*\][^[]*)*)/.exec(project)?.[1] ?? '')?.[1],
    needs = /^\s*dependencies\s*=\s*\[\s*["'\n]/m.test(project) || !!group;
  const packages = list.trim() ? '-r requirements.txt' : needs ? (group ? `".[${group}]"` : '.') : '';
  return {
    setup: packages && `${system} -m venv .venv && ${own} -m pip install ${packages}`,
    check: tests && `${packages ? own : system} -m ${tests}`,
    start: '',
  };
};

const rust: Guess = async ({ has }) => (has('Cargo.toml') ? { setup: '', check: 'cargo test', start: has('src/main.rs') ? 'cargo run' : '' } : null);
const go: Guess = async ({ has }) => (has('go.mod') ? { setup: '', check: 'go test ./...', start: has('main.go') ? 'go run .' : '' } : null);

const make: Guess = async ({ text }) => {
  const file = (await text('Makefile')) || (await text('makefile'));
  if (!file) return null;
  const targets = [...file.matchAll(/^([\w-]+)\s*:(?![:=])/gm)].map((found) => found[1]!);
  const target = (...names: string[]): string => names.filter((name) => targets.includes(name)).map((name) => `make ${name}`)[0] ?? '';
  return { setup: target('setup', 'deps'), check: target('test', 'check'), start: target('start', 'run') }; // "install" often changes the whole PC
};

export async function guessCommands(root: string, platform: string = process.platform): Promise<Commands> {
  const look: Look = {
    text: (name) => readFile(path.join(root, name), 'utf8').catch(() => ''),
    has: (name) => existsSync(path.join(root, name)),
    windows: platform === 'win32',
    root,
  };
  const found = (await Promise.all([javascript, python, rust, go, make].map((guess) => guess(look)))).filter((commands) => commands !== null);
  return found.find(({ check }) => check) ?? found.find((commands) => Object.values(commands).some(Boolean)) ?? NOTHING;
}
