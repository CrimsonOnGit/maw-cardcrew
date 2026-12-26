// `maw-cardcrew up`: looks at the folder, asks what it has to ask, tests the project and starts the crew.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GITHUB, githubLogin, gitVersion, lookAtFolder, programsMissing, warnings, type Folder } from '../coordinator/before.ts';
import { Coordinator } from '../coordinator/coordinator.ts';
import { firstVersion, saveFirst, type First } from '../coordinator/first-version.ts';
import { guessCommands } from '../coordinator/guess.ts';
import { choosePort, comesBack, lastStart, noteStart } from '../coordinator/port.ts';
import { keepRuntime } from '../coordinator/runtime.ts';
import { noteProject, tryProject, type Found } from '../coordinator/try-project.ts';
import type { Commands } from '../shared/plan-types.ts';
import { projectId } from '../shared/state.ts';

export interface Start {
  root: string;
  /** The folder for all projects of this account. */
  home: string;
  args: string[];
  say: (text: string) => void;
  /** null: nobody is there to answer. */
  ask: (question: string) => Promise<string | null>;
  /** It runs from here on, and whoever ends the program has to stop it. */
  started: (site: Coordinator) => void;
  /** Opens the page in the browser. */
  open: (address: string) => Promise<void>;
  github?: () => Promise<boolean>;
}
type Options = ReturnType<typeof read>;

/** The owner has said no, or something is in the way. The text says what. */
class Stop extends Error {}

function read(args: string[]) {
  const text = { type: 'string' } as const,
    flag = { type: 'boolean' } as const;
  return parseArgs({
    args,
    options: { yes: flag, setup: text, check: text, start: text, 'no-check': flag, 'no-page': flag, copy: { ...text, multiple: true } },
  }).values;
}

/** The answer is the exit code. */
export async function up(start: Start): Promise<number> {
  let site: Coordinator | null = null;
  try {
    let options: Options;
    try {
      options = read(start.args);
    } catch (error) {
      throw new Stop((error as Error).message);
    }
    site = await begin(start, options);
    if (site) {
      await prepare(start, options, site);
      await site.showPage().catch(() => start.say('The page could not be opened in your browser.'));
    }
    return 0;
  } catch (error) {
    await site?.stop();
    if (!(error instanceof Stop || /already running for this project|another version of MAW Cardcrew|test of the project was stopped/.test(String(error))))
      throw error;
    start.say((error as Error).message);
    return 1;
  }
}

/** Everything up to the running crew. null: it runs already. */
async function begin(start: Start, options: Options): Promise<Coordinator | null> {
  const { root, home, say, started, open, github = githubLogin } = start,
    missing = programsMissing(process.versions.node, await gitVersion());
  if (missing.length) throw new Stop(missing.join('\n'));
  let folder = await lookAtFolder(root);
  if (folder.kind === 'no') throw new Stop(folder.why!);
  const project = await projectId(root),
    state = path.join(home, project);
  if (await comesBack(state, project)) {
    say('MAW Cardcrew already runs for this project, in another window. Its page is open in your browser.');
    return null;
  }

  say(`Project: ${root}`);
  const notes = [...(await warnings(root, folder)), ...((await github()) ? [GITHUB] : [])];
  for (const note of notes) say(`\nPlease note: ${note}`);
  if (folder.kind === 'plain') folder = await makeFirst(start, options, state, folder);

  const crew = fileURLToPath(new URL(`./chat${path.extname(import.meta.url)}`, import.meta.url)),
    program = { node: process.execPath, tool: await keepRuntime(home, crew) },
    last = await lastStart(state),
    branch = last?.branch ?? folder.branch;
  if (branch !== folder.branch)
    say(`\nThe crew works on the branch ${branch}, but ${folder.branch} is open here. Finished cards reach this folder when you open ${branch} again.`);
  for (let tries = 1; ; tries++) {
    const port = await choosePort(state, project);
    try {
      const site = await Coordinator.start({ root, branch, state, port, program, ...(options['no-page'] ? {} : { open }) });
      started(site);
      await noteStart(state, { port, branch });
      if (last && last.port !== port) say(`\nAnother program uses port ${last.port}, so the crew uses ${port} now. The chats find it by themselves.`);
      return site;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || tries === 3) throw error; // somebody was faster
    }
  }
}

/** Is it a yes? Without anybody there, nothing goes on. */
async function agreed({ ask }: Start, question: string): Promise<boolean> {
  const answer = await ask(`${question} [yes/no] `);
  if (answer === null) throw new Stop('Nobody is here to answer, so nothing was done. To say yes to all of this, add: --yes');
  return /^(y|yes)$/i.test(answer.trim());
}

// ---- the first version ----

const SHOWN = 20;
const some = (lines: string[]): string =>
  [...lines.slice(0, SHOWN), ...(lines.length > SHOWN ? [`and ${lines.length - SHOWN} more`] : [])].map((line) => `  ${line}`).join('\n');
function shown({ files, bytes, left }: First): string {
  const size = bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${Math.round(bytes / 1e6)} MB`;
  return [
    '\nThis folder has no saved version yet. The crew needs one to start from.',
    files.length
      ? `It would hold ${files.length === 1 ? '1 file' : `${files.length} files`} (${size}):\n${some(files)}`
      : 'The folder is empty, so the first version is empty too.',
    ...(left.length ? [`These stay out, and stay where they are:\n${some(left.map((entry) => `${entry.path}  (${entry.why})`))}`] : []),
  ].join('\n');
}
async function makeFirst(start: Start, options: Options, state: string, folder: Folder): Promise<Folder> {
  const { root, say } = start,
    scratch = `${state}.first`;
  for (;;) {
    const first = await firstVersion(root, scratch);
    say(shown(first));
    if (!options.yes && !(await agreed(start, 'Save this first version?'))) throw new Stop('Nothing was saved.');
    if ((await saveFirst(root, scratch, folder.branch, first)) === 'saved') break;
    say('\nThe folder has changed in the meantime. Please look again.');
  }
  say('Saved.');
  return lookAtFolder(root);
}

// ---- the commands, and the first test ----

const NAMES: Record<keyof Commands, string> = { setup: 'Install packages', check: 'Check', start: 'Start' };
const table = (commands: Commands): string =>
  Object.entries(NAMES)
    .map(([name, words]) => `  ${`${words}:`.padEnd(18)} ${commands[name as keyof Commands] || '(none)'}`)
    .join('\n');

async function prepare(start: Start, options: Options, site: Coordinator): Promise<void> {
  const { say } = start,
    { db } = site.engine,
    given = { ...(options['no-check'] ? { check: '' } : {}), ...pick(options) };
  if (db.number('tried') && !Object.keys(given).length && !options.copy) return end(start);
  const known = db.text('check') || db.text('setup') || db.text('start') || db.number('tried'),
    stored: Commands = { setup: db.text('setup'), check: db.text('check'), start: db.text('start') };
  const commands = await confirmed(start, options, { ...(known ? stored : await guessCommands(start.root)), ...given });
  site.engine.useCommands(commands, now());
  if (options.copy) site.engine.copyInto(options.copy, now());

  if (commands.check) say(`\nTesting the project in a new folder: ${commands.check}`);
  let found = await tryProject(site.parts);
  if (found.missing.length && (await mayCopy(start, options, found))) {
    site.engine.copyInto([...new Set([...db.names('copies'), ...found.missing])], now());
    say('\nTesting once more.');
    found = await tryProject(site.parts);
  }
  noteProject(site.parts, found);
  say(result(found));
  end(start);
}
const now = (): number => Math.floor(Date.now() / 1000);
const pick = ({ setup, check, start }: Options): Partial<Commands> =>
  Object.fromEntries(Object.entries({ setup, check, start }).filter(([, command]) => command !== undefined));

async function confirmed(start: Start, options: Options, commands: Commands): Promise<Commands> {
  const { say, ask } = start;
  say(`\nThe commands of this project:\n${table(commands)}`);
  if (options.yes) return commands;
  const answer = await ask('Use these? Press Enter for yes, or type "change": ');
  if (answer === null) throw new Stop('Nobody is here to answer. To use these commands, add: --yes. To use others, add for example: --check "npm test"');
  if (/^(|y|yes)$/i.test(answer.trim())) return commands;
  if (!/^c(hange)?$/i.test(answer.trim())) throw new Stop('The crew was not started.');
  say('For each one: press Enter to keep it, type another command, or type - for none.');
  const chosen = { ...commands };
  for (const name of Object.keys(NAMES) as (keyof Commands)[]) {
    const typed = (await ask(`  ${NAMES[name]} (${commands[name] || 'none'}): `))?.trim();
    if (typed) chosen[name] = typed === '-' ? '' : typed;
  }
  return chosen;
}

/** Never by a general yes, because chats can read these files. */
async function mayCopy(start: Start, options: Options, { missing }: Found): Promise<boolean> {
  const { say } = start;
  say(`\nThe check passes in your own folder, but not in a new one. Git ignores these files, so a new folder does not have them:\n${some(missing)}`);
  say('Every chat and its AI provider can read what you copy. Use a test file with made-up values.');
  if (!options.yes) return agreed(start, `Copy ${missing.length === 1 ? missing[0] : `these ${missing.length}`} into every folder of the crew?`);
  say(`They were not copied. To copy one, start again with: ${missing.map((file) => `--copy "${file}"`)[0]}`);
  return false;
}

function result({ state, inTurn, output, unsaved }: Found): string {
  if (state === 'no check') return '\nThis project has no check yet, so nothing tests what the crew builds until one is there.';
  if (state === 'green') return `\nThe check passes.${inTurn ? ' Two at the same time disturb each other, so the crew runs one after the other.' : ''}`;
  return [
    `\nThe check fails:\n${output}`,
    ...(unsaved.length ? [`In your own folder it passes. Maybe these files are missing, because they are not saved in git:\n${some(unsaved)}`] : []),
    'The crew starts all the same. The planner gets the job to repair this first, and nothing else is built until then.',
  ].join('\n');
}
function end({ say }: Start): void {
  say('\nMAW Cardcrew is running. Keep this window open. Run the same command again to come back.');
}
