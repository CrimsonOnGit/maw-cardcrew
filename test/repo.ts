// A small project with git, and a vault for it, in folders whose names are as awkward as those of real people.
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Vault, type HandIn, type Taken } from '../src/shared/vault.ts';

export const windows = process.platform === 'win32';
/** Chats call `sh` from Git Bash. When the tests are started from PowerShell it is found this way. */
if (windows) process.env.PATH += path.delimiter + path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../../usr/bin');

const ME = { GIT_AUTHOR_NAME: 'Zoë', GIT_AUTHOR_EMAIL: 'z@localhost', GIT_COMMITTER_NAME: 'Zoë', GIT_COMMITTER_EMAIL: 'z@localhost' };
const execute = promisify(execFile);

/** Runs git as a person or a chat would, in this folder. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execute('git', args, { cwd, env: { ...process.env, ...ME }, maxBuffer: 1 << 28 });
  return stdout.trim();
}
export async function put(dir: string, files: Record<string, string>): Promise<void> {
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), text);
  }
}
export const read = (dir: string, file: string): Promise<string> => readFile(path.join(dir, file), 'utf8');

/** Another program that has the file open. */
export async function hold(file: string): Promise<() => Promise<void>> {
  const open = `$f = [IO.File]::Open('${file.replaceAll("'", "''")}', 'Open', 'Read', 'ReadWrite'); 'ready'; [Console]::In.ReadLine()`,
    child = spawn('powershell.exe', ['-NoProfile', '-Command', open], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  await once(child.stdout, 'data');
  return async () => {
    child.stdin.end('\n');
    await once(child, 'exit');
  };
}

/** Looks like a key and is none. */
export const KEY = `const token = "a1B2c3D4e5F6g7H8i9J0k1L2";`;
/** The trouble in short: what it is, the file and the line. */
export const why = ({ trouble }: Taken): string[] => trouble.map((entry) => [entry.why, entry.path, entry.line].filter((part) => part !== undefined).join(' '));

const START = {
  '.gitignore': 'node_modules/\n*.log\ndist/\n',
  'a.txt': 'one\ntwo\n',
  'old.txt': 'bye\n',
  'src/x.js': 'export const x = 1;\n',
  'run.sh': '#!/bin/sh\necho hi\n',
  'docs/a.md': 'A\n',
};

interface Wanted {
  files?: Record<string, string>;
  /** What the owner has set in this project, such as core.autocrlf. */
  settings?: Record<string, string>;
  /** Commits the files without writing thousands of them into the folder first. */
  large?: boolean;
}
async function commitAll(root: string, files: Record<string, string>): Promise<void> {
  const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`,
    list = Object.entries(files).map(([file, text]) => `M 100644 inline ${file}\n${data(text)}`);
  await new Promise<void>((done, fail) => {
    const child = execFile('git', ['fast-import', '--quiet'], { cwd: root }, (error) => (error ? fail(error) : done()));
    child.stdin!.end(`commit refs/heads/main\ncommitter Z <z@localhost> 1800000000 +0000\n${data('start')}${list.join('')}`);
  });
}

export class Project {
  readonly base: string;
  readonly root: string;
  readonly vaultDir: string;
  vault!: Vault;
  #folders = 0;

  constructor(base: string, root = path.join(base, "Zoë's 100%25 test project"), vaultDir = path.join(base, 'däta', 'vault.git')) {
    this.base = base;
    this.root = root;
    this.vaultDir = vaultDir;
  }

  static async make({ files = START, settings = {}, large = false }: Wanted = {}): Promise<Project> {
    const project = new Project(await mkdtemp(path.join(tmpdir(), 'crew é ')));
    await mkdir(project.root);
    await git(project.root, 'init', '-q', '-b', 'main');
    for (const [key, value] of Object.entries({ 'core.autocrlf': 'false', ...settings })) await git(project.root, 'config', key, value);
    if (large) await commitAll(project.root, files);
    else await project.#fill(files);
    project.vault = await Vault.open(project.vaultDir, project.root);
    await project.vault.importProject(project.root, 'main');
    return project;
  }
  async #fill(files: Record<string, string>): Promise<void> {
    await put(this.root, files);
    if (!windows) await chmod(path.join(this.root, 'run.sh'), 0o755).catch(() => {});
    await git(this.root, 'add', '-A');
    if (files['run.sh']) await git(this.root, 'update-index', '--chmod=+x', 'run.sh');
    await git(this.root, 'commit', '-qm', 'start');
  }

  /** Asks the vault directly, without the code that is tested. */
  ask(...args: string[]): Promise<string> {
    return git(this.base, '--git-dir', this.vaultDir, ...args);
  }
  async file(sha: string, file: string): Promise<string> {
    const { stdout } = await execute('git', ['--git-dir', this.vaultDir, 'cat-file', 'blob', `${sha}:${file}`], { cwd: this.base });
    return stdout;
  }
  async filesIn(sha: string): Promise<string[]> {
    return (await this.ask('-c', 'core.quotepath=false', 'ls-tree', '-r', '--name-only', sha)).split('\n');
  }

  /** A folder for a card that starts from the newest main. */
  async folder(sha?: string): Promise<string> {
    const dir = path.join(this.base, 'work', `C${++this.#folders}-1`);
    await this.vault.folder(dir, sha ?? (await this.vault.main()));
    return dir;
  }
  /** What the vault has to know to take a card's files. */
  async card(files: string[], more: Partial<HandIn> = {}): Promise<HandIn> {
    const main = await this.vault.main();
    return { start: main, main, files, message: 'C1: test', when: 1_800_000_000, ...more };
  }
  /** Changes files in a new folder and hands them in. */
  async handIn(changes: Record<string, string>, more: Partial<HandIn> = {}): Promise<string> {
    const dir = await this.folder(more.start);
    await put(dir, changes);
    const { sha, trouble } = await this.vault.take(dir, await this.card(Object.keys(changes), more));
    if (trouble.length) throw new Error(JSON.stringify(trouble));
    return sha;
  }
  /** A commit made without any folder, as another PC could send it. null removes a file. */
  async commit(files: Record<string, string | Buffer | null>, parent?: string, mode = '100644'): Promise<string> {
    const env = { ...process.env, ...ME, GIT_INDEX_FILE: path.join(this.base, `index-${process.pid}-${++this.#folders}`) }; // a test that is killed leaves its files behind
    const from = parent ?? (await this.vault.main());
    const run = (args: string[], input: string | Buffer = ''): Promise<string> =>
      new Promise((done, fail) => {
        const child = execFile(
          'git',
          ['--git-dir', this.vaultDir, '-c', 'core.protectNTFS=false', '-c', 'core.ignorecase=false', ...args],
          { env },
          (error, out) => (error ? fail(error) : done(out.trim())),
        );
        child.stdin!.on('error', () => {}); // git does not read it for every command, and its exit code tells the rest
        child.stdin!.end(input);
      });
    await run(['read-tree', from]);
    for (const [file, text] of Object.entries(files)) {
      const blob = text === null ? '0'.repeat(40) : mode === '160000' ? '1'.repeat(40) : await run(['hash-object', '-w', '--stdin'], text);
      await run(['update-index', '-z', '--index-info'], `${text === null ? '0' : mode} ${blob}\t${file}\0`);
    }
    return run(['commit-tree', await run(['write-tree']), '-p', from, '-m', 'from the other PC']);
  }

  /** The card lands on `main`, without a check. null removes a file. */
  async land(files: Record<string, string | Buffer | null>): Promise<string> {
    const main = await this.vault.main(),
      merged = await this.vault.merge(main, await this.commit(files), 'C1: test');
    if (!('sha' in merged) || (await this.vault.move(main, merged.sha)) !== 'moved') throw new Error(JSON.stringify(merged));
    return merged.sha;
  }
  /** A vault of its own for this folder, as it is now. */
  async another(root: string, branch: string): Promise<Project> {
    const project = new Project(this.base, root, path.join(this.base, 'däta', `vault ${++this.#folders}.git`));
    project.vault = await Vault.open(project.vaultDir, root);
    await project.vault.importProject(root, branch);
    return project;
  }

  async end(): Promise<void> {
    await rm(this.base, { recursive: true, force: true, maxRetries: 10 });
  }
}

/** A test with a project of its own. */
export const withProject =
  (work: (project: Project) => Promise<void>, options?: Parameters<typeof Project.make>[0]): (() => Promise<void>) =>
  async () => {
    const project = await Project.make(options);
    try {
      await work(project);
    } finally {
      await project.end();
    }
  };
