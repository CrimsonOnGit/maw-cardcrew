// Tests the project as it is, before the first chat begins: does its check pass in a new folder, what does it need for that, and may two run at once?
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { pythonPath } from '../shared/apart.ts';
import { emptied } from '../shared/disk.ts';
import { ignoredIn } from '../shared/folder.ts';
import { lookAtFolder } from './before.ts';
import { folderToLeave } from './first-version.ts';
import { Tester, type Parts, type Tested } from './tester.ts';
import { TIMES } from './times.ts';

export interface Found {
  /** red: it fails in a new folder. */
  state: 'green' | 'red' | 'no check';
  /** Every new folder needs the setup. */
  always: boolean;
  /** Two checks at the same time disturb each other, for example because both need the same port. */
  inTurn: boolean;
  /** What failed. */
  output: string;
  /** In the owner's folder the check passes. These files are there and not in a new folder: ignored by git, and not saved in git. */
  missing: string[];
  unsaved: string[];
}

/** For the moment before anything else runs. The commands are those that the owner has confirmed. */
export async function tryProject(parts: Parts): Promise<Found> {
  const { engine, vault, runner, root, now } = parts,
    { db } = engine,
    tester = new Tester(parts),
    setup = db.text('setup'),
    check = db.text('check'),
    limit = (db.number('limit_check') || TIMES.check) * 1000,
    place = path.join(root, '.cardcrew', 'start'),
    found: Found = { state: 'green', always: false, inTurn: false, output: '', missing: [], unsaved: [] };
  if (!check) return { ...found, state: 'no check', always: !!setup };

  const sha = await vault.main();
  /** In a new folder, which stays. */
  const test = async (always: boolean, checks = [check]): Promise<Tested & { dir: string }> => {
    engine.noteProject(always, runner.atOnce === 1, now(), false);
    const dir = path.join(place, String(++count)),
      tested = await tester.test({ id: 'start', dir, sha, checks, proofs: [] });
    if (!tested) throw new Error('The test of the project was stopped.');
    return { ...tested, dir };
  };
  let count = 0;
  try {
    await emptied(place);
    let first = await test(false);
    if (!first.passed) {
      first = await test(!!setup); // without a setup it gets a second try, because one failure alone does not count
      found.always = !!setup && !first.noSetup;
    }
    if (!first.passed) return { ...found, state: 'red', output: first.output, ...(await onlyHere(parts, check, limit)) };
    if (runner.atOnce > 1) {
      const second = await test(found.always, []);
      found.inTurn = !(await runner.sideBySide(check, [first.dir, second.dir], limit, pythonPath));
    }
    return found;
  } finally {
    await emptied(place);
  }
}

/** Does it pass in the owner's folder? Then something lies there that a new folder does not have. */
async function onlyHere({ runner, root }: Parts, cmd: string, limitMs: number): Promise<Pick<Found, 'missing' | 'unsaved'>> {
  const id = 'start here';
  runner.run({ id, cmd, dir: root, limitMs, places: pythonPath(root) });
  const over = await runner.over(id);
  await runner.stop(id);
  if (over?.state !== 'passed') return { missing: [], unsaved: [] };
  const beside = await readdir(root),
    ignored = await ignoredIn(root);
  const isKnown = (name: string): boolean => {
    const names = name.replace(/\/$/, '').split('/');
    return (
      names[0] === '.cardcrew' ||
      (name.endsWith('/') && (folderToLeave(names.at(-1)!, beside) !== undefined || /^\.?(venv|env)$/.test(names.at(-1)!))) ||
      /\.log$/.test(name)
    );
  };
  return { missing: ignored.filter((name) => !isKnown(name)), unsaved: (await lookAtFolder(root)).unsaved };
}

/** From now on the crew works with what was found. If the project is red, only its repair goes on. */
export function noteProject({ engine, now }: Parts, { state, always, inTurn, output }: Found): void {
  engine.noteProject(always, inTurn, now(), true);
  if (state === 'red') engine.mainBroken(output, now());
  else engine.mainFine(now());
}
