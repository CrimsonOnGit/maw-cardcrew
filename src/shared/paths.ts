/** Everything that would end a line or steer a terminal. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The parts of a path without `.` and `..`, in the spelling in which they were written. null if the path leaves the project. */
function partsOf(path: string): string[] | null {
  if (/^[\\/]|^[a-z]:/i.test(path)) return null;
  const parts: string[] = [];
  for (const part of path.normalize('NFC').split(/[\\/]+/)) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) return null;
  }
  return parts;
}

/** Why a path cannot be used in a project, or null if it can. */
export function badPath(path: string): 'control character' | 'leaves the project' | null {
  if (CONTROL.test(path)) return 'control character';
  return partsOf(path) ? null : 'leaves the project';
}

/** One spelling for comparing: forward slashes, no `.` or `..`, one Unicode form, lower case. '' is the whole project. */
export function fold(path: string): string {
  if (CONTROL.test(path)) throw new Error('The path contains a line break or another control character.');
  const parts = partsOf(path);
  if (!parts) throw new Error(`The path leaves the project: ${path}`);
  return parts.join('/').toLowerCase().normalize('NFC');
}

const within = (outer: string, inner: string): boolean => outer === '' || outer === inner || inner.startsWith(outer + '/');

/** Two paths clash when they are the same, or one is inside the other. */
export function clash(a: string, b: string): boolean {
  return foldedClash(fold(a), fold(b));
}

/** The same for paths that are folded already. */
export function foldedClash(a: string, b: string): boolean {
  return within(a, b) || within(b, a);
}

/** May a card with this list change the file? A listed folder never covers a protected file. more: names that the owner protects. */
export function covers(allowed: string[], path: string, more: string[] = []): boolean {
  const file = fold(path);
  const lists = allowed.map(fold);
  return lists.includes(file) || (lists.some((folder) => within(folder, file)) && !isProtected(path, more));
}

/** Files that steer AI tools. */
const STEERING = ['AGENTS.md', 'AGENTS.override.md', 'CLAUDE.md', 'CLAUDE.local.md', 'GEMINI.md', 'opencode.json', 'opencode.jsonc'];
/** Package lists and lock files. The only place where they are listed; `*` stands for any letters. */
const PACKAGES = [
  // JavaScript
  'package.json',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
  'bun.lockb',
  'bunfig.toml',
  'deno.json',
  'deno.jsonc',
  'deno.lock',
  // Python
  'requirements*.txt',
  'pyproject.toml',
  'poetry.lock',
  'uv.lock',
  'Pipfile',
  'Pipfile.lock',
  'setup.py',
  'setup.cfg',
  // Rust, Go, PHP, Ruby, Java
  'Cargo.toml',
  'Cargo.lock',
  'go.mod',
  'go.sum',
  'composer.json',
  'composer.lock',
  'Gemfile',
  'Gemfile.lock',
  'pom.xml',
  'build.gradle*',
  'settings.gradle*',
  // .NET and Unity
  '*.csproj',
  'packages.config',
  'packages.lock.json',
  'Directory.Packages.props',
  'Directory.Build.props',
  'Directory.Build.targets',
  'nuget.config',
  'Packages/manifest.json',
  'Packages/packages-lock.json',
  // Dart, Elixir
  'pubspec.yaml',
  'pubspec.lock',
  'mix.exs',
  'mix.lock',
];

const pattern = (name: string): string => name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
const oneOf = (names: string[]): RegExp => new RegExp(`(^|/)(${names.map((name) => pattern(name.toLowerCase())).join('|')})$`);
const STEERING_FILE = oneOf(STEERING),
  PACKAGE_FILE = oneOf(PACKAGES);

/** Does the file say which packages the project uses? What lies in an installed package does not count. */
export function isPackageList(path: string): boolean {
  if (badPath(path)) return false;
  const file = fold(path);
  return PACKAGE_FILE.test(file) && !/(^|\/)node_modules\//.test(file);
}

/** Does one of the owner's names mean this path? A name without a slash counts at any depth, also for a folder. A name with one counts from the project folder. */
export function named(path: string, names: string[]): boolean {
  const file = fold(path);
  return names.some((name) => {
    const wanted = name.trim() && !badPath(name.trim()) ? fold(name.trim()) : '';
    return wanted !== '' && new RegExp(`${wanted.includes('/') ? '^' : '(^|/)'}${pattern(wanted)}(/|$)`).test(file);
  });
}

/** Protected files are changed only by a card that names them in full. more: names that the owner added. */
export function isProtected(path: string, more: string[] = []): boolean {
  const file = fold(path);
  return /(^|\/)\./.test(file) || STEERING_FILE.test(file) || PACKAGE_FILE.test(file) || named(path, more);
}

/** Names that Windows cannot store: device names, some characters, and a dot or a space at the end. They are refused everywhere, because the crew may sit on two PCs. */
export function unstorable(path: string): boolean {
  return path.split(/[\\/]+/).some((part) => {
    if (part === '' || part === '.' || part === '..') return false;
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part) || /[<>:"|?*]/.test(part) || /[ .]$/.test(part);
  });
}

/** Gives every path the spelling that the project already uses, so that one file never gets two names. files: tracked files first, then paths of other cards. */
export function speller(files: string[]): (path: string) => string {
  const names = new Map<string, string>();
  const learn = (parts: string[]): void => {
    let folded = '';
    for (const part of parts) {
      folded += (folded && '/') + part.toLowerCase().normalize('NFC');
      if (!names.has(folded)) names.set(folded, part);
    }
  };
  for (const file of files) learn(partsOf(file) ?? []);
  return (path) => {
    const parts = partsOf(path) ?? [];
    let folded = '';
    const known = parts.map((part) => {
      folded += (folded && '/') + part.toLowerCase().normalize('NFC');
      return names.get(folded) ?? part;
    });
    learn(known);
    return (known.join('/') || '.') + (known.length && /[\\/]$/.test(path) ? '/' : '');
  };
}
