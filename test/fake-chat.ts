// A chat without a brain: it runs the real command, does what the answers say, and writes prepared files.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEXT, TRIED } from '../src/shared/texts.ts';
import type { Site } from './site.ts';

const TOOL = fileURLToPath(new URL('../src/cli/chat.ts', import.meta.url));

interface Ran {
  text: string;
  code: number | null;
}
/** end: the app of the chat ends the command when this comes. */
export function runCrew(cwd: string, args: string[], { end, env = {} }: { end?: Promise<unknown>; env?: Record<string, string> } = {}): Promise<Ran> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [TOOL, ...args], { cwd, env: { ...process.env, CLAUDE_CODE_SESSION_ID: '', ...env }, windowsHide: true });
    let text = '',
      errors = '';
    child.stdout.on('data', (part: Buffer) => (text += part.toString()));
    child.stderr.on('data', (part: Buffer) => (errors += part.toString()));
    child.on('error', fail);
    child.on('close', (code) => (errors ? fail(new Error(errors)) : done({ text: text.trimEnd(), code })));
    void end?.then(() => child.kill(), fail);
  });
}

export interface Ways {
  role?: 'crew' | 'planner';
  app?: string;
  /** It runs its commands and writes its notes from inside the folder of its job. */
  inside?: boolean;
  /** The files of a card, by their path in the project, or the reason why it gives the card back. */
  files?: (card: string) => Record<string, string> | string;
  /** The text of a plan file for this job. */
  plan?: (job: string) => string;
  /** What it writes about each line of a card or each step of a try. */
  evidence?: string;
  /** It hands in without having tried anything. */
  hasty?: boolean;
}

export class FakeChat {
  me = '';
  /** Everything that it has read. */
  readonly read: string[] = [];
  /** What it did, in short: next, submit C01, approve C02 */
  readonly did: string[] = [];
  readonly #root: string;
  readonly #ways: Ways;
  #dir = '';

  private constructor(root: string, ways: Ways) {
    this.#root = root;
    this.#ways = ways;
  }
  static join(site: Site, ways: Ways = {}): Promise<FakeChat> {
    return FakeChat.enter(site.p.root, site.code(ways.role, ways.app), ways);
  }
  /** With the code of a line that the owner has pasted. */
  static async enter(root: string, code: string, ways: Ways = {}): Promise<FakeChat> {
    const chat = new FakeChat(root, ways),
      text = await chat.run('join', code);
    chat.me = /in commands (\S+)\./.exec(text)![1]!;
    return chat;
  }
  get last(): string {
    return this.read.at(-1) ?? '';
  }
  get short(): string {
    return this.me.replace(/-.*/, '');
  }

  async run(command: string, ...words: string[]): Promise<string> {
    const cwd = this.#ways.inside && this.#dir ? path.join(this.#root, this.#dir) : this.#root,
      { text } = await runCrew(cwd, [command, ...words]);
    this.read.push(text);
    return text;
  }
  /** A command with its name behind it. */
  async say(command: string, ...words: string[]): Promise<string> {
    if (command === 'submit' && !this.#ways.hasty) await this.tried();
    return this.run(command, this.me, ...words);
  }
  /** The app ends the command when this comes. */
  async cut(command: string, end: Promise<unknown>): Promise<string> {
    if (command === 'submit') await this.tried();
    return (await runCrew(this.#root, [command, this.me], { end })).text;
  }

  /** Its folder, as the last job names it. */
  get dir(): string {
    return path.join(this.#root, this.#dir);
  }
  async write(files: Record<string, string>, dir = this.dir): Promise<void> {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), text);
    }
  }
  async note(text: string): Promise<void> {
    await this.write({ [`.cardcrew/notes/${this.short}.md`]: text }, this.#ways.inside && this.#dir ? this.dir : this.#root);
  }
  /** Fills in what it has tried itself, unless that is written already. */
  async tried(): Promise<void> {
    const file = path.join(this.#root, '.cardcrew', 'notes', `${this.short}.md`),
      note = await readFile(file, 'utf8').catch(() => '');
    if (note.includes(`${TRIED}\n`)) await writeFile(file, note.replace(TRIED, `${TRIED}I ran it and it does what it says`));
    else if (!note.includes(TRIED)) await writeFile(file, `${TRIED}I ran it and it does what it says\n${NEXT}${note}`);
  }
  noteFile(): Promise<string> {
    return readFile(path.join(this.#root, '.cardcrew', 'notes', `${this.short}.md`), 'utf8');
  }

  /** Does what the text says. The answer is the next command, or null if the chat may stop. */
  async #act(text: string): Promise<string | null> {
    const { files, plan, evidence = 'I ran it and it does what it says' } = this.#ways,
      found = (pattern: RegExp): string => pattern.exec(text)?.[1] ?? '',
      steps = text.split('\n').filter((line) => /^ {2}\d+\. /.test(line)).length;
    this.#dir = found(/^(?:Your folder|Folder with the finished work): (\S+)$/m) || (/^\s*JOB|^\s*REVIEW|PLAN JOB/m.test(text) ? '' : this.#dir);
    if (/^PLAN JOB/m.test(text)) {
      await this.write({ [`.cardcrew/notes/${this.short}-plan.json`]: plan!(text) }, this.#root);
      return 'plan';
    }
    const card = found(/^JOB for \S+: card (\w+),/m);
    if (card) {
      const work = files!(card);
      if (typeof work === 'string') {
        await this.note(work);
        return `giveback ${card}`;
      }
      await this.write(work);
      return `submit ${card}`;
    }
    const review = found(/^REVIEW for \S+: card (\w+),/m);
    if (review) {
      await this.note((await this.noteFile()).replace(/^Line .*: $/gm, (line) => line + evidence));
      return `approve ${review}`;
    }
    const feature = found(/^JOB for \S+: try the feature "(.+)"/m);
    if (feature) {
      await this.note(Array.from({ length: steps }, (_, n) => `${n + 1}. ${evidence}`).join('\n'));
      return `approve ${feature}`;
    }
    if (/you may stop here|so stop here|Stop here/i.test(text)) return null;
    const next = [...text.matchAll(/\.\/\.cardcrew\/crew (\w+) (\S+)/g)].at(-1);
    if (!next || next[2] !== this.me) throw new Error(`no command in:\n${text}`);
    return next[1]!;
  }
  /** Until an answer says that it may stop, or until this is so. */
  async live(enough: () => boolean = () => false): Promise<void> {
    let text = await this.say('next'),
      same = 0;
    while (!enough()) {
      const next = await this.#act(text);
      if (!next) return;
      this.did.push(next);
      const before = text;
      text = await this.say(next.split(' ')[0]!);
      same = text === before ? same + 1 : 0;
      if (same > 3) throw new Error(`${this.me} does not get any further:\n${text}`); // a text for waiting holds the time
    }
  }
  has(file: string): boolean {
    return existsSync(path.join(this.dir, file));
  }
}
