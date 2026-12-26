// Everything that touches files where chats work, for one project folder. The same class serves the main PC and a second one.
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isClosedOff, setUp } from './apart.ts';
import { writeWhole } from './disk.ts';
import { changedIn, updateFolder, type Folder } from './folder.ts';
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

const INSTALLING =
  'The packages of the project are still being installed in your folder. If a program or a module is not found there, wait a minute and try again.\n\n';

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
      const { sha, left, ignored, trouble } = await this.#take(job),
        nothing = trouble.some(({ why }) => why === 'nothing') || (command === 'giveback' && sha === job.start);
      const inRoot = nothing && command === 'submit' ? await changedIn(this.root, job.files, job.protected) : [];
      return { sha: nothing ? null : sha, left, ignored, trouble, ...(inRoot.length ? { inRoot } : {}) };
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
      await writeWhole(this.#note(chat), open.kind === 'review' ? open.form : '');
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
  ages(): Age[] {
    const now = Date.now();
    return Object.entries(this.#store.now).flatMap(([chat, key]) => {
      const job = this.#store.all[key]!,
        files =
          job.kind === 'work' ? job.files.map((file) => path.join(this.#dir(job), file)) : job.kind === 'plan' ? [this.#planFile(chat)] : this.#notes(job),
        last = Math.max(0, ...files.map(newest));
      return last > job.at ? [{ chat, kind: job.kind, what: whatOf(job), try: roundOf(job), age: Math.max(0, Math.round((now - last) / 1000)) }] : [];
    });
  }
  /** The work in the folder of a chat that is silent, or whose try has ended while this PC was away. sha: null if nothing has changed. null: there is no such folder. */
  async saved(card: string, round: number): Promise<(Pick<Taken, 'left' | 'trouble'> & { sha: string | null }) | null> {
    const job = Object.values(this.#store.all).findLast((entry) => entry.kind === 'work' && entry.card === card && entry.try === round) as Work | undefined;
    if (!job) return null;
    const { sha, left, trouble } = await this.#take(job);
    return { sha: sha && sha !== job.start ? sha : null, left, trouble: trouble.filter(({ why }) => why !== 'nothing') };
  }
  update(sha: string): Promise<Folder> {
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
  #dir(job: Open): string {
    const name = `${whatOf(job)}-${roundOf(job)}${job.kind === 'review' ? '-review' : job.kind === 'test' ? '-try' : ''}`;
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
