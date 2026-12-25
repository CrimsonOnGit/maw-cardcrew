// Which packages a commit uses. Nothing of a new one may run before the owner has seen it.
import { createHash } from 'node:crypto';
import { files } from '../shared/look.ts';
import { isPackageList } from '../shared/paths.ts';
import type { Vault } from '../shared/vault.ts';

/** One entry of a package list. A package in another version is another entry. */
export interface Package {
  file: string;
  entry: string;
}
type Fields = Record<string, unknown>;

const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'],
  RULES = ['overrides', 'resolutions', 'packageManager', 'pnpm'],
  /** npm runs these by itself while it installs. */
  SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepublish', 'preprepare', 'prepare', 'postprepare'];

const fields = (value: unknown): [string, unknown][] => (typeof value === 'object' && value !== null ? Object.entries(value) : []);
const plain = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));

function inPackageJson(list: Fields): string[] {
  return [
    ...SECTIONS.flatMap((name) => fields(list[name]).map(([entry, version]) => `${entry} ${plain(version)}`)),
    ...RULES.filter((name) => plain(list[name] ?? {}) !== '{}').map((name) => `${name} ${plain(list[name])}`),
    ...fields(list.scripts)
      .filter(([name]) => SCRIPTS.includes(name))
      .map(([name, command]) => `${name}: ${plain(command)}`),
  ];
}
function inLockFile(list: Fields): string[] {
  if (!list.packages) return fields(list.dependencies).map(([name, entry]) => `${name} ${plain(entry)}`);
  return fields(list.packages)
    .filter(([place]) => place)
    .map(([place, entry]) => {
      const { version, resolved, integrity } = entry as Fields;
      return [place, version, resolved, integrity].filter(Boolean).join(' ');
    });
}
const JSON_LISTS: Record<string, (list: Fields) => string[]> = {
  'package.json': inPackageJson,
  'package-lock.json': inLockFile,
  'npm-shrinkwrap.json': inLockFile,
};

/** The packages that a list names. What is not understood counts line by line, so that nothing slips through. */
export function packagesIn(file: string, text: string): string[] {
  const name = file.split('/').at(-1)!.toLowerCase(),
    read = JSON_LISTS[name];
  if (read)
    try {
      const list = JSON.parse(text.replace(/^\ufeff/, '')) as unknown;
      if (typeof list === 'object' && list !== null && !Array.isArray(list)) return read(list as Fields);
    } catch {
      // It is broken, so it counts as it stands.
    }
  if (name === 'pyproject.toml' && !/dependencies|requires/i.test(text.replace(/requires-python|dependencies\s*=\s*\[\s*\]/gi, ''))) return [];
  const comment = name.endsWith('.txt') ? /(^|\s)#.*/ : /^$/;
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(comment, '').trim())
    .filter(Boolean);
}

/** All packages of a commit. only: these files. */
export async function packagesOf(vault: Vault, sha: string, only?: Set<string>): Promise<Package[]> {
  const lists = [...(await files(vault, sha))].filter(([file]) => (only ? only.has(file) : isPackageList(file))),
    texts = await vault.blobs(lists.map(([, blob]) => blob));
  return lists.flatMap(([file], n) => packagesIn(file, texts[n]!.toString()).map((entry) => ({ file, entry })));
}

/** The packages that this work adds or changes. What has changed on `main` meanwhile is not its doing. */
export async function packagesAdded(vault: Vault, sha: string): Promise<Package[]> {
  const main = await vault.main(),
    base = await vault.forkOf(main, sha),
    lists = (await vault.changes(base, sha)).filter(({ path, mode }) => mode !== '000000' && isPackageList(path)).map(({ path }) => path);
  if (!lists.length) return [];
  const only = new Set(lists),
    mark = ({ file, entry }: Package): string => `${file}\0${entry}`,
    known = new Set([...(await packagesOf(vault, base, only)), ...(await packagesOf(vault, main, only))].map(mark));
  return (await packagesOf(vault, sha, only)).filter((entry) => !known.has(mark(entry)));
}

/** Two commits with the same packages have the same mark. */
export async function markOf(vault: Vault, sha: string): Promise<string> {
  return createHash('sha256')
    .update(JSON.stringify(await packagesOf(vault, sha)))
    .digest('hex');
}
