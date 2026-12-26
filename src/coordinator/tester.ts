// Tests one commit in a folder of its own: setup if the packages are not there, the check, and the proofs.
import { closeOff, copyInto, linkOwn, noteReady, pythonPath } from '../shared/apart.ts';
import { deleted } from '../shared/disk.ts';
import { failed, proofOf } from '../shared/texts.ts';
import type { Vault } from '../shared/vault.ts';
import type { Engine, Needed } from './engine.ts';
import { markOf } from './packages.ts';
import type { Runner, State } from './runner.ts';
import { TIMES } from './times.ts';

/** What the merge line and the hand-ins work with. */
export interface Parts {
  engine: Engine;
  vault: Vault;
  runner: Runner;
  /** The project folder of the owner, and the branch that the crew works on. */
  root: string;
  branch: string;
  /** Seconds. */
  now: () => number;
  /** How long the merge line waits before it tries something again that git could not do. */
  pauseMs?: number;
}
export interface Order extends Needed {
  /** The name of its commands in the runner. */
  id: string;
  /** Made anew. Whoever orders the test deletes it. */
  dir: string;
  sha: string;
  /** The merge line does not queue behind the others. */
  front?: boolean;
  /** The proofs run one after the other, because together they are in each other's way. */
  inTurn?: boolean;
  /** With packages of its own, even if those in the owner's folder would do. */
  setUp?: boolean;
  signal?: AbortSignal;
}
export interface Tested {
  passed: boolean;
  /** The check that passed, or '' if there was none. */
  check: string;
  /** What failed, for the chats to read. */
  output: string;
  /** It did not even get to the check. */
  noSetup?: true;
}

export class Tester {
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  /** Before the first card lands, the owner's folder has the packages that `main` names. */
  async begin(): Promise<void> {
    const { engine, vault, now } = this.#parts;
    if (!engine.db.text('installed')) engine.noteInstalled(await markOf(vault, await vault.main()), now());
  }

  /** null: it was stopped before it knew. */
  async test({ id, dir, sha, checks, proofs, front, inTurn, setUp, signal }: Order): Promise<Tested | null> {
    const { engine, vault, runner, root } = this.#parts,
      { db } = engine;
    const proofJob = (n: number): string => `${id} proof ${n}`;
    const run = async (command: string, limit: number, job = id): Promise<State | null> => {
      if (signal?.aborted) return null;
      const stop = (): void => void runner.stop(job);
      signal?.addEventListener('abort', stop);
      runner.run({ id: job, cmd: command, dir, limitMs: limit * 1000, front, places: pythonPath(dir) });
      const state = await runner.over(job);
      signal?.removeEventListener('abort', stop);
      await runner.stop(job);
      return state;
    };
    const no = (what: string, command: string, { state, output }: State, limit: number, expected?: string): Tested => ({
      passed: false,
      check: '',
      output: failed({ what, command, output, expected, stopped: state === 'timeout' ? limit : undefined }),
    });
    const limit = db.number('limit_check') || TIMES.check,
      limitOfProof = db.number('limit_proof') || TIMES.proof;

    await deleted(dir);
    await vault.folder(dir, sha);
    await closeOff(root, dir);
    await this.copyInto(dir);
    const setup = setUp ? db.text('setup') : await this.#setupFor(sha);
    if (setup) {
      const state = await run(setup, limit);
      if (!state) return null;
      if (state.state !== 'passed') return { ...no('Setup', setup, state, limit), noSetup: true };
    }
    await linkOwn(root, dir);
    await noteReady(dir);
    let check = '',
      bad: Tested | undefined;
    for (const command of checks) {
      bad = undefined;
      if (!command) break;
      const state = await run(command, limit);
      if (!state) return null;
      if (state.state === 'passed') {
        check = command;
        break;
      }
      bad = no('The check', command, state, limit);
    }
    if (bad) return bad;
    const shown: Promise<State | null>[] = [];
    /** The other proofs may still be running. They would keep their port and this folder from the next try. */
    const over = async (result: Tested | null): Promise<Tested | null> => {
      await Promise.all(proofs.map((_, n) => runner.stop(proofJob(n))));
      await Promise.all(shown);
      return result;
    };
    for (const [n, proof] of proofs.entries()) {
      shown.push(run(proof.run, limitOfProof, proofJob(n)));
      if (inTurn) await shown[n];
    }
    for (const [n, { card, title, run: command, expect }] of proofs.entries()) {
      const state = await shown[n];
      if (!state) return over(null);
      const lines = (text: string): string => text.replaceAll('\r\n', '\n');
      if (state.state === 'timeout' || !lines(state.output).includes(lines(expect)))
        return over(no(proofOf(card, title), command, state, limitOfProof, expect));
    }
    return { passed: true, check, output: '' };
  }

  /** The ignored files that the owner allows in every folder. */
  copyInto(dir: string): Promise<void> {
    return copyInto(this.#parts.root, dir, this.#parts.engine.db.names('copies'));
  }
  async setUp(dir: string, sha: string): Promise<void> {
    const { engine, runner } = this.#parts,
      cmd = await this.#setupFor(sha),
      id = `setup of ${dir}`;
    if (!cmd) return;
    runner.run({ id, cmd, dir, limitMs: (engine.db.number('limit_check') || TIMES.check) * 1000, places: pythonPath(dir) });
    await runner.over(id);
    await runner.stop(id);
  }

  /** The command that installs packages, if a new folder does not find what this commit needs. */
  async #setupFor(sha: string): Promise<string> {
    const { engine, vault } = this.#parts,
      setup = engine.db.text('setup');
    if (!setup || engine.db.number('setup_always')) return setup;
    await this.begin();
    return (await markOf(vault, sha)) === engine.db.text('installed') ? '' : setup;
  }
}
