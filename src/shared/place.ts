// Everything that touches files where chats work, for one project folder. The same class serves the main PC and a second one.
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isClosedOff, setUp } from './apart.ts';
import { deleted, writeWhole } from './disk.ts';
import { changedIn, updateFolder, type Folder as OwnersFolder } from './folder.ts';
import { GitFailed } from './git.ts';
import type { Taken } from './hand-in.ts';
import { hideIn, launchersIn, layOut, type Program, type Where } from './launch.ts';
import { newest, newerText } from './newest.ts';
import type { Given, JobKind, JobRef, Open, Prepared } from './open.ts';
import { short } from './texts.ts';
import type { Vault } from './vault.ts';

export interface PlaceParts {
  root: string;
  /** The branch that the owner's folder follows. */
  branch?: string;
  vault: Vault;
  /** The file in which it remembers the jobs. */
  store: string;
  program: Program;
  /** Installs packages in a new folder, if it needs that. sha: the commit that lies in it. */
  setup?: (dir: string, sha: string) => Promise<void>;
  /** For so long an answer waits for an installation. */
  patienceMs?: number;
}

/** An entry for every folder of a chat, also of jobs that are over. */
type Kept = Open & {
  chat: string;
  /** Milliseconds. */
  at: number;
};
type Work = Kept & { kind: 'work' };
interface Store {
  /** The current job of each chat, as a key of `all`. */
  now: Record<string, string>;
  all: Record<string, Kept>;
}

/** How long ago a chat gave its last sign of work: an age and not a time, because the clocks of two PCs differ. */
export interface Age {
  chat: string;
  kind: JobKind;
  what: string;
  try: number;
  /** Seconds. */
  age: number;
}

/** The folder of a job, also of one that is over. */
export type Folder = Omit<Age, 'age'>;

/** What lies in the folder of a card. sha: null if nothing has changed. */
export interface Saved {
  sha: string | null;
  /** What is not in that commit. skipped: the part of it that is on the card. */
  behind: { files: string[]; unread: false };
  skipped: string[];
}

const INSTALLING =
  'The packages of the project are still being installed in your folder. If a program or a module is not found there, wait a minute and try again.\n\n';

/** What a folder is called while it is being deleted. */
const OLD = '.old';

const whatOf = (open: Open): string => (open.kind === 'plan' ? open.about : open.kind === 'test' ? open.feature : open.card);
const roundOf = (open: Open): number => (open.kind === 'plan' ? 0 : open.try);
const refOf = (open: Open): JobRef => ({
  n: open.n,
  kind: open.kind,
  what: whatOf(open),
  try: roundOf(open),
  ...('sha' in open ? { sha: open.sha } : {}),
});
const keyOf = (chat: string, open: Open): string => [chat, open.n, open.kind, whatOf(open), roundOf(open)].join(' ');

export class Place {
  readonly root: string;
  readonly #parts: PlaceParts;
  #where: Where | null = null;
  #store: Store = { now: {}, all: {} };
  #writing: Promise<unknown> = Promise.resolve();
  /** Folders in which packages are being installed. */
  readonly #installing = new Map<string, Promise<void>>();

  constructor(parts: PlaceParts) {
    this.root = parts.root;
    this.#parts = parts;
  }

  /** Before the first command. where: how `crew` finds MAW Cardcrew. */
  async open(where: Omit<Where, 'root'>): Promise<void> {
    const text = await readFile(this.#parts.store, 'utf8').catch(() => '');
    if (text) this.#store = JSON.parse(text) as Store;
    this.#where = { root: this.root, ...where };
    await this.layOut();
    const work = path.join(this.root, '.cardcrew', 'work');
    for (const name of (await readdir(work).catch(() => [])).filter((entry) => entry.endsWith(OLD))) await deleted(path.join(work, name)).catch(() => {});
  }
  /** Puts back what is missing in .cardcrew/. */
  async layOut(): Promise<void> {
    await layOut(this.root, this.#parts.program, this.#where!);
  }
  /** Comes when no packages are being installed any more. */
  async idle(): Promise<void> {
    await Promise.all(this.#installing.values());
  }

  // ---- before a command ----

  async before(command: string, chat: string): Promise<Given> {
    const job = this.#jobOf(chat);
    if (!job) return { text: await newerText([this.#note(chat)]) };
    const given: Given = { job: refOf(job), text: await newerText(this.#notes(job)) };
    if (command === 'plan') given.plan = await newerText([this.#planFile(chat)]);
    if (job.kind === 'work' && ['submit', 'check', 'giveback'].includes(command)) Object.assign(given, await this.#handIn(job, command));
    if (job.kind === 'review' && command === 'approve') {
      const dir = this.#dir(job);
      given.touched = (await this.#make(dir, job.sha)) === 'made' ? [] : await this.#parts.vault.reviewerChanged(dir, job.sha);
    }
    return given;
  }
  async #handIn(job: Work, command: string): Promise<Given> {
    try {
      const { sha, left, ignored, skipped, trouble } = await this.#take(job),
        nothing = trouble.some(({ why }) => why === 'nothing') || (command === 'giveback' && sha === job.start);
      const inRoot = nothing && command === 'submit' ? await changedIn(this.root, job.files, job.protected) : [];
      return { sha: nothing ? null : sha, left, ignored, trouble, ...(skipped.length ? { skipped } : {}), ...(inRoot.length ? { inRoot } : {}) };
    } catch (error) {
      if (!(error instanceof GitFailed)) throw error;
      return { sha: null, unreadable: error.message };
    }
  }
  async #take(job: Work): Promise<Taken> {
    const dir = this.#dir(job);
    await this.#make(dir, job.start);
    return this.#parts.vault.take(dir, job);
  }

  // ---- after an answer ----

  /** Makes folders and prepares the note file. A folder is made once, and a note file is emptied once for each job, whatever happens in between. */
  async after(chat: string, answer: Prepared): Promise<void> {
    const { open } = answer;
    if (!open) {
      if (answer.idle && this.#store.now[chat]) {
        delete this.#store.now[chat];
        await this.#save();
      }
      return;
    }
    const key = keyOf(chat, open),
      known = this.#store.now[chat] === key,
      job: Kept = { ...open, chat, at: this.#store.all[key]?.at ?? Date.now() };
    if (open.kind !== 'plan') await this.#make(this.#dir(job), open.kind === 'work' ? open.start : open.sha);
    if (open.kind === 'work' && open.aside) await this.#parts.vault.putAside(`${this.#dir(job)}-saved`, open.aside);
    if (open.kind === 'review' && open.diff !== undefined) await writeWhole(`${this.#dir(job)}.diff`, open.diff);
    if ('pictures' in open) await this.#copyPictures(open.pictures ?? []);
    if (!known) {
      for (const file of this.#notes(job).slice(1)) await rm(file, { force: true });
      await writeWhole(this.#note(chat), (open.kind === 'review' || open.kind === 'work') && open.form ? open.form : '');
      if (open.kind === 'plan') await writeWhole(this.#planFile(chat), open.file);
      job.at = Date.now();
    }
    if (job.kind === 'review') delete job.diff;
    if (job.kind === 'plan') job.file = '';
    if (!known || JSON.stringify(this.#store.all[key]) !== JSON.stringify(job)) {
      this.#store.now[chat] = key;
      this.#store.all[key] = job;
      await this.#save();
    }
    if (open.kind !== 'plan' && answer.text && !(await this.#installed(this.#dir(job)))) answer.text = INSTALLING + answer.text;
  }

  /** A new folder is kept apart from the owner's, and gets the short command. What is put there is hidden from git. */
  async #make(dir: string, sha: string): Promise<'made' | 'left alone'> {
    const { vault, program, setup } = this.#parts,
      made = await vault.folder(dir, sha);
    await launchersIn(dir, program, this.#where!);
    await hideIn(dir, await isClosedOff(dir));
    if (!this.#installing.has(dir)) {
      const ready = setUp(this.root, dir, async () => {
        await hideIn(dir, await isClosedOff(dir));
        await setup?.(dir, sha);
      }).catch(() => {}); // the chat sees for itself what is missing, and its check says why
      this.#installing.set(dir, ready);
      void ready.then(() => this.#installing.delete(dir));
    }
    return made;
  }
  #installed(dir: string): Promise<boolean> {
    const ready = this.#installing.get(dir);
    return ready ? Promise.race([ready.then(() => true), sleep(this.#parts.patienceMs ?? 5000, false, { ref: false })]) : Promise.resolve(true);
  }
  /** They lie in the state folder, and never in a commit. */
  async #copyPictures(names: string[]): Promise<void> {
    if (!names.length) return;
    const place = path.join(this.root, '.cardcrew', 'pictures');
    await mkdir(place, { recursive: true });
    for (const name of names.map((entry) => path.basename(entry)))
      await copyFile(path.join(this.#where!.state, 'pictures', name), path.join(place, name)).catch(() => {});
  }

  // ---- signs of work, saving, and the owner's folder ----

  /** Only chats that have done something since their job began. */
  ages(only?: string): Age[] {
    const now = Date.now();
    return Object.entries(this.#store.now).flatMap(([chat, key]) => {
      if (only !== undefined && chat !== only) return [];
      const job = this.#store.all[key]!,
        files =
          job.kind === 'work' ? job.files.map((file) => path.join(this.#dir(job), file)) : job.kind === 'plan' ? [this.#planFile(chat)] : this.#notes(job),
        last = Math.floor(Math.max(0, ...files.map(newest))); // `at` has no fractions either
      return last > job.at ? [{ chat, kind: job.kind, what: whatOf(job), try: roundOf(job), age: Math.max(0, Math.round((now - last) / 1000)) }] : [];
    });
  }
  /** The work in the folder of a chat that is silent, or whose try has ended while this PC was away. null: it never had one. */
  async saved(card: string, round: number): Promise<Saved | null> {
    const job = Object.values(this.#store.all).findLast((entry) => entry.kind === 'work' && entry.card === card && entry.try === round) as Work | undefined;
    if (!job) return null;
    const { sha, left, skipped } = await this.#take(job);
    return { sha: sha && sha !== job.start ? sha : null, behind: { files: [...new Set([...skipped, ...left])], unread: false }, skipped };
  }
  /** For a command that a chat runs there. For a moment it waits until the packages are installed. */
  async folderOf({ kind, what, try: round }: Omit<Folder, 'chat'>): Promise<string | null> {
    if (kind === 'plan') return this.root;
    const dir = this.#folder(kind, what, round);
    await this.#installed(dir);
    return existsSync(dir) ? dir : null;
  }
  folders(): Folder[] {
    const found = new Map<string, Folder>();
    for (const job of Object.values(this.#store.all))
      if (job.kind !== 'plan') found.set(this.#dir(job), { chat: job.chat, kind: job.kind, what: whatOf(job), try: roundOf(job) });
    return [...found].filter(([dir]) => existsSync(dir) && !this.#installing.has(dir)).map(([, folder]) => folder);
  }
  quiet({ kind, what, try: round }: Folder): number {
    return (Date.now() - newest(this.#folder(kind, what, round))) / 1000;
  }
  /** It gets another name first. That fails if a program still uses it, and then all of it stays for now. */
  async clear({ kind, what, try: round }: Folder): Promise<void> {
    const dir = this.#folder(kind, what, round),
      old = dir + OLD;
    await deleted(old);
    if (
      !(await rename(dir, old).then(
        () => true,
        () => false,
      ))
    )
      return;
    await Promise.all([old, `${dir}-saved`, `${dir}.diff`].map((entry) => deleted(entry).catch(() => {})));
    const current = new Set(Object.values(this.#store.now));
    for (const [key, job] of Object.entries(this.#store.all))
      if (!current.has(key) && job.kind !== 'plan' && this.#dir(job) === dir) delete this.#store.all[key];
    await this.#save();
  }
  update(sha: string): Promise<OwnersFolder> {
    return updateFolder(this.#parts.vault, this.root, this.#parts.branch ?? 'main', sha);
  }

  // ---- inside ----

  #jobOf(chat: string): Kept | undefined {
    return this.#store.all[this.#store.now[chat] ?? ''];
  }
  /** One after the other, because several chats may get a job at the same time. */
  #save(): Promise<void> {
    const written = this.#writing.then(() => writeWhole(this.#parts.store, JSON.stringify(this.#store)));
    this.#writing = written.catch(() => {});
    return written;
  }
  #dir = (job: Open): string => this.#folder(job.kind, whatOf(job), roundOf(job));
  #folder(kind: JobKind, what: string, round: number): string {
    const name = `${what}-${round}${kind === 'review' ? '-review' : kind === 'test' ? '-try' : ''}`;
    return path.join(this.root, '.cardcrew', 'work', name);
  }
  #note = (chat: string): string => path.join(this.root, '.cardcrew', 'notes', `${short(chat)}.md`);
  #planFile = (chat: string): string => path.join(this.root, '.cardcrew', 'notes', `${short(chat)}-plan.json`);
  /** A chat that works inside the folder of its job may write the same path there. */
  #notes(job: Kept): string[] {
    const note = this.#note(job.chat);
    return job.kind === 'plan' ? [note] : [note, path.join(this.#dir(job), '.cardcrew', 'notes', path.basename(note))];
  }
}
