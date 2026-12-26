// The page before there is a crew: the folder has no saved version yet, so the owner first says what is in it. Then the crew takes over at the same address.
import { firstVersion, saveFirst, type First } from './first-version.ts';
import { Keys } from './keys.ts';
import { Live } from './live.ts';
import { ownPages } from './pages.ts';
import { emptyPicture, type Picture } from './picture.ts';
import { Server } from './server.ts';

export interface PorchParts {
  root: string;
  /** The state folder of this project. */
  state: string;
  project: Picture['project'];
  port: number;
  open?: (address: string) => Promise<void>;
  log?: (error: unknown) => void;
}

/** So many names are shown. */
const SHOWN = 200;

export class Porch {
  readonly #parts: PorchParts;
  readonly #scratch: string;
  readonly #live: Live;
  readonly #saved = Promise.withResolvers<boolean>();
  readonly #keys: Keys;
  #first: First;
  #server!: Server;
  /** One look or one save at a time. */
  #turn: Promise<unknown> = Promise.resolve();

  private constructor(parts: PorchParts, scratch: string, first: First, keys: Keys) {
    this.#parts = parts;
    this.#scratch = scratch;
    this.#first = first;
    this.#keys = keys;
    this.#live = new Live(() => ({ ...emptyPicture(parts.project), first: shown(this.#first) }));
  }
  static async open(parts: PorchParts): Promise<Porch> {
    const scratch = `${parts.state}.first`,
      keys = await Keys.open(parts.state, { all: () => [], one: () => undefined }),
      porch = new Porch(parts, scratch, await firstVersion(parts.root, scratch), keys);
    porch.#server = await Server.open(
      {
        project: parts.project.id,
        keys,
        desk: { knows: () => false, carryOut: async () => null },
        side: { before: async () => ({}), after: async () => {} },
        help: () => '',
        run: async () => null,
        join: async () => ({ ok: false, text: 'The project is not ready yet. Ask your user.' }),
        owner: {
          'first-version': () => porch.#next(() => porch.#save()),
          'first-version/look': () => porch.#next(() => porch.#look()),
        },
        live: porch.#live,
        pages: await ownPages(),
        show: () => porch.showPage(),
        log: parts.log ?? console.error,
      },
      parts.port,
    );
    return porch;
  }

  /** The page that is open now stays signed in with it. */
  get owner(): string {
    return this.#keys.owner;
  }
  /** false: it was stopped before that. */
  get saved(): Promise<boolean> {
    return this.#saved.promise;
  }
  async showPage(): Promise<void> {
    await this.#parts.open?.(`http://127.0.0.1:${this.#server.port}/#${this.#keys.ticket()}`);
  }
  async stop(): Promise<void> {
    this.#saved.resolve(false);
    await this.#server.finish();
    this.#live.end();
    await this.#server.close();
  }

  #next<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(work);
    this.#turn = turn.catch(() => {});
    return turn;
  }
  async #look(): Promise<object> {
    this.#first = await firstVersion(this.#parts.root, this.#scratch);
    this.#live.changed();
    return { ok: true };
  }
  async #save(): Promise<object> {
    const { root, project } = this.#parts;
    if ((await saveFirst(root, this.#scratch, project.branch, this.#first)) === 'saved') {
      this.#saved.resolve(true);
      return { ok: true };
    }
    await this.#look();
    return { ok: false, code: 'STALE', text: 'The folder has changed in the meantime. Please look again.' };
  }
}

const shown = ({ files, bytes, left }: First): Picture['first'] => ({
  files: files.toSorted().slice(0, SHOWN),
  count: files.length,
  bytes,
  left: left.slice(0, SHOWN),
});
