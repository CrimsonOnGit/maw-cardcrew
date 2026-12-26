// Starts the browser of this PC without a window and talks to it. Nothing has to be installed for that.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Where a browser usually lies. Every Windows has Edge. */
export function browserOf(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  there: (file: string) => boolean = existsSync,
): string | undefined {
  const places: string[] = [];
  if (platform === 'win32') {
    const programs = env.ProgramFiles ?? 'C:\\Program Files',
      roots = [programs, `${programs} (x86)`, env.LOCALAPPDATA ?? ''].filter(Boolean);
    for (const name of ['Google\\Chrome\\Application\\chrome.exe', 'Microsoft\\Edge\\Application\\msedge.exe'])
      places.push(...roots.map((root) => path.win32.join(root, name)));
  } else if (platform === 'darwin') {
    for (const name of ['Google Chrome', 'Microsoft Edge', 'Chromium']) places.push(`/Applications/${name}.app/Contents/MacOS/${name}`);
  } else {
    const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
    for (const name of names)
      places.push(
        ...(env.PATH ?? '')
          .split(':')
          .filter(Boolean)
          .map((dir) => path.posix.join(dir, name)),
      );
  }
  return places.find(there);
}

type Heard = (params: any) => void;
const PATIENCE = 20_000;

export class Chrome {
  readonly #child: ChildProcess;
  readonly #socket: WebSocket;
  readonly #profile: string;
  readonly #asked = new Map<number, { done: (result: any) => void; fail: (error: Error) => void }>();
  readonly #hears = new Map<string, Heard[]>();
  #count = 0;
  #page = '';

  private constructor(child: ChildProcess, socket: WebSocket, profile: string) {
    this.#child = child;
    this.#socket = socket;
    this.#profile = profile;
    socket.addEventListener('message', ({ data }) => this.#hear(JSON.parse(String(data))));
    socket.addEventListener('close', () => {
      for (const { fail } of this.#asked.values()) fail(new Error('The browser has ended.'));
      this.#asked.clear();
    });
  }

  static async start(file: string): Promise<Chrome> {
    const profile = await mkdtemp(path.join(tmpdir(), 'crew-look-')),
      flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio'],
      child = spawn(file, [...flags, '--disable-extensions', '--enable-unsafe-swiftshader', 'about:blank'], {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
    try {
      const socket = new WebSocket(await addressOf(child));
      await once(socket, 'open', { signal: AbortSignal.timeout(PATIENCE) });
      const chrome = new Chrome(child, socket, profile);
      const { targetId } = await chrome.ask('Target.createTarget', { url: 'about:blank' });
      chrome.#page = (await chrome.ask('Target.attachToTarget', { targetId, flatten: true })).sessionId as string;
      return chrome;
    } catch (error) {
      child.kill();
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
      throw error;
    }
  }

  /** One command of the DevTools protocol, to the page as soon as there is one. */
  ask(method: string, params: object = {}): Promise<any> {
    const id = ++this.#count;
    return new Promise((done, fail) => {
      this.#asked.set(id, { done, fail });
      this.#socket.send(JSON.stringify({ id, method, params, ...(this.#page ? { sessionId: this.#page } : {}) }));
    });
  }
  on(event: string, heard: Heard): void {
    this.#hears.set(event, [...(this.#hears.get(event) ?? []), heard]);
  }
  #hear({ id, result, error, method, params }: { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: unknown }): void {
    if (method) for (const heard of this.#hears.get(method) ?? []) heard(params);
    const asked = id === undefined ? undefined : this.#asked.get(id);
    if (!asked) return;
    this.#asked.delete(id!);
    if (error) asked.fail(new Error(error.message));
    else asked.done(result);
  }

  /** Its folder is gone when this comes. */
  async end(): Promise<void> {
    const over = this.#child.exitCode === null ? once(this.#child, 'exit', { signal: AbortSignal.timeout(5000) }) : null;
    this.#page = '';
    this.ask('Browser.close').catch(() => {});
    await over?.catch(() => this.#child.kill());
    this.#socket.close();
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {}); // it lies among the temporary files
  }
}

/** It says on its error output where it listens. */
function addressOf(child: ChildProcess): Promise<string> {
  return new Promise((done, fail) => {
    let said = '';
    const late = setTimeout(() => fail(new Error(`The browser did not start in time.\n${said.trim()}`)), PATIENCE);
    child.once('error', fail);
    child.once('exit', (code) => fail(new Error(`The browser ended with code ${code}.\n${said.trim()}`)));
    child.stderr!.on('data', (part: Buffer) => {
      said = (said + part.toString()).slice(-4000);
      const found = /DevTools listening on (ws:\S+)/.exec(said);
      if (!found) return;
      clearTimeout(late);
      done(found[1]!);
    });
  });
}
