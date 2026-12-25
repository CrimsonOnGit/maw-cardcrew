// Runs git. Every call is asynchronous, hands over its arguments as a list and never asks anybody anything.
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { deleted } from './disk.ts';

/** Git failed. The message holds what it said. */
export class GitFailed extends Error {}

export interface How {
  /** Options that stand before the command. */
  before?: string[];
  cwd?: string;
  env?: Record<string, string>;
  input?: string | Buffer;
  /** Exit codes that are answers and no failures. */
  fine?: number[];
  /** The owner's own git settings count, because the call looks into the owner's folder. */
  owner?: boolean;
}
export interface Said {
  code: number;
  out: Buffer;
  error: string;
}

const NAME = 'MAW Cardcrew',
  MAIL = 'crew@localhost';
const OURS = {
  GIT_AUTHOR_NAME: NAME,
  GIT_AUTHOR_EMAIL: MAIL,
  GIT_COMMITTER_NAME: NAME,
  GIT_COMMITTER_EMAIL: MAIL,
  GIT_TERMINAL_PROMPT: '0',
  GIT_OPTIONAL_LOCKS: '0',
  LC_ALL: 'C',
};
const NOT_THE_OWNERS = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
/** A GIT_DIR or GIT_INDEX_FILE from outside would lead every call to another project. */
const inherited = Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name));

export function git(args: string[], { before = [], cwd, env = {}, input, fine = [], owner = false }: How = {}): Promise<Said> {
  return new Promise((done, fail) => {
    const failed = (text: string): void => fail(new GitFailed(`git ${args[0]}: ${text}`));
    const child = spawn('git', [...before, ...args], {
      cwd,
      env: { ...Object.fromEntries(inherited), ...OURS, ...(owner ? {} : NOT_THE_OWNERS), ...env },
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const out: Buffer[] = [],
      errors: Buffer[] = [];
    child.stdout!.on('data', (part: Buffer) => out.push(part));
    child.stderr!.on('data', (part: Buffer) => errors.push(part));
    child.on('error', (error) => failed(error.message));
    child.on('close', (code) => {
      const error = Buffer.concat(errors).toString().trim();
      if (code !== null && (code === 0 || fine.includes(code))) done({ code, out: Buffer.concat(out), error });
      else failed(error || `it ended with ${code}`);
    });
    child.stdin?.on('error', () => {}); // git ended before it had read everything; its exit code tells why
    child.stdin?.end(input);
  });
}

/** What git prints with -z: names of any kind, one after the other. */
export const parts = (out: Buffer): string[] => out.toString().split('\0').filter(Boolean);

// ---- settings ----

/** How this PC stores the files of the project. Card folders and hand-ins use the same, or every line would count as changed. */
export type Settings = Record<keyof typeof SETTINGS, string>;
/** The values that count. The first one stands for "not set". */
const SETTINGS = {
  autocrlf: ['false', 'true', 'input'],
  eol: ['native', 'lf', 'crlf'],
  symlinks: ['true', 'false'],
  filemode: ['true', 'false'],
  ignorecase: ['false', 'true'],
};

/** What cannot be used is replaced: by the value in `otherwise`, or as if it were not set. */
export function settingsFrom(given: Record<string, unknown>, otherwise?: Settings): Settings {
  const value = (name: keyof Settings, known: string[]): string => {
    const wanted = String(given[name] ?? '')
      .toLowerCase()
      .replace(/^(yes|on|1)$/, 'true')
      .replace(/^(no|off|0)$/, 'false');
    return known.includes(wanted) ? wanted : (otherwise?.[name] ?? known[0]!);
  };
  return Object.fromEntries(Object.entries(SETTINGS).map(([name, known]) => [name, value(name as keyof Settings, known)])) as Settings;
}

export async function settingsIn(root: string): Promise<Settings> {
  const { out } = await git(['config', '-z', '--get-regexp', `^core\\.(${Object.keys(SETTINGS).join('|')})$`], { cwd: root, owner: true, fine: [1] });
  const given = parts(out).map((entry) => {
    const [key, value = 'true'] = entry.split('\n');
    return [key!.replace('core.', ''), value];
  });
  return settingsFrom(Object.fromEntries(given));
}

/** The settings that git would give a new project in this place. */
export async function settingsHere(probe: string): Promise<Settings> {
  await deleted(probe);
  await mkdir(probe, { recursive: true });
  await git(['init', '-q', '--template='], { cwd: probe, owner: true });
  const settings = await settingsIn(probe);
  await deleted(probe);
  return settings;
}

/** For every call. Nothing that a folder or a person has set may start a program or change what is stored. */
const ALWAYS = {
  'core.longpaths': 'true',
  'core.quotepath': 'false',
  'core.fscache': 'true',
  'core.hooksPath': '/dev/null',
  'core.excludesFile': '/dev/null',
  'core.attributesFile': '/dev/null',
  'gc.auto': '0',
  'maintenance.auto': 'false',
};
export const options = (settings: Settings, more: Record<string, string> = {}): string[] =>
  Object.entries({ ...ALWAYS, ...Object.fromEntries(Object.entries(settings).map(([name, value]) => [`core.${name}`, value])), ...more }).flatMap(
    ([name, value]) => ['-c', `${name}=${value}`],
  );

/** Newer versions of git also know hooks that stand in the settings of a person or a project. core.hooksPath does not reach those. */
export async function withoutHooks(cwd: string): Promise<Record<string, string>> {
  const { out } = await git(['config', '-z', '--name-only', '--get-regexp', '^hook\\.'], { cwd, owner: true, fine: [1] });
  const names = [...new Set(parts(out).map((key) => key.slice('hook.'.length, key.lastIndexOf('.'))))];
  return Object.fromEntries([
    ['GIT_CONFIG_COUNT', String(names.length)],
    ...names.flatMap((name, n) => [
      [`GIT_CONFIG_KEY_${n}`, `hook.${name}.enabled`],
      [`GIT_CONFIG_VALUE_${n}`, 'false'],
    ]),
  ]);
}
