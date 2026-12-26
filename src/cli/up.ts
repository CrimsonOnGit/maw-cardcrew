// `maw-cardcrew up`: looks at the folder and starts the crew. Whatever has to be asked, the page asks; with --yes nobody is asked.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GITHUB, githubLogin, gitVersion, lookAtFolder, programsMissing, warnings, type Folder } from '../coordinator/before.ts';
import { Coordinator } from '../coordinator/coordinator.ts';
import { firstVersion, saveFirst, type First } from '../coordinator/first-version.ts';
import { Porch } from '../coordinator/porch.ts';
import { choosePort, comesBack, lastStart, noteStart } from '../coordinator/port.ts';
import { keepRuntime } from '../coordinator/runtime.ts';
import type { SetUp } from '../coordinator/setup.ts';
import type { Commands } from '../shared/plan-types.ts';
import type { Programs } from '../shared/programs.ts';
import { projectId } from '../shared/state.ts';
import { steady as steadyGit } from '../shared/steady.ts';

export interface Start {
  root: string;
  /** The folder for all projects of this account. */
  home: string;
  args: string[];
  say: (text: string) => void;
  /** It runs from here on, and whoever ends the program has to stop it. */
  started: (running: Coordinator | Porch) => void;
  /** Opens the page in the browser. */
  open: (address: string) => Promise<void>;
  /** What shows the owner the results. folder: for its own small files. */
  programs?: (folder: string) => Programs;
  github?: () => Promise<boolean>;
  /** Do the small programs that come with Git start? They have to go on doing so. */
  steady?: () => Promise<boolean>;
}
type Options = ReturnType<typeof read>;

/** Something is in the way. The text says what. */
class Stop extends Error {}
const STUCK =
  'The small programs that come with Git do not start on this PC right now, and the crew needs them. This is a known fault of Git for Windows. Restart your PC, then start MAW Cardcrew again.';
const NOBODY = 'The page has something to ask, and it was left out with --no-page. To say yes to everything, add: --yes';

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
    const begun = await begin(start, options);
    if (begun) {
      const { asked } = begun;
      ({ site } = begun);
      const open = await prepare(start, options, site);
      if (!asked) await showPage(start, site);
      if (open) start.say('\nGo on in your browser. The page asks you for the commands of this project.');
      start.say('\nMAW Cardcrew is running. Keep this window open. Run the same command again to come back.');
    }
    return 0;
  } catch (error) {
    await site?.stop();
    if (!(error instanceof Stop || /already running for this project|another version of MAW Cardcrew/.test(String(error)))) throw error;
    start.say((error as Error).message);
    return 1;
  }
}

const showPage = ({ say }: Start, place: Coordinator | Porch): Promise<void> =>
  place.showPage().catch(() => say('\nThe page could not be opened in your browser. To start without it, add: --yes'));

/** Everything up to the running crew. null: it runs already, or it was stopped before that. asked: the page is open, because it had something to ask. */
async function begin(start: Start, options: Options): Promise<{ site: Coordinator; asked: boolean } | null> {
  const { root, home, say, started, open, github = githubLogin, steady = steadyGit } = start,
    missing = programsMissing(process.versions.node, await gitVersion());
  if (missing.length) throw new Stop(missing.join('\n'));
  if (!(await steady())) throw new Stop(STUCK);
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
  const page = options['no-page'] ? {} : { open };
  let owner: string | undefined;
  if (folder.kind === 'plain') {
    if (options.yes) await makeFirst(start, state, folder);
    else if (options['no-page']) throw new Stop(NOBODY);
    else if (!(owner = await askFirst(start, page, project, state, folder))) return null;
    folder = await lookAtFolder(root);
  }

  const crew = fileURLToPath(new URL(`./chat${path.extname(import.meta.url)}`, import.meta.url)),
    program = { node: process.execPath, tool: await keepRuntime(home, crew) },
    last = await lastStart(state),
    branch = last?.branch ?? folder.branch;
  if (branch !== folder.branch)
    say(`\nThe crew works on the branch ${branch}, but ${folder.branch} is open here. Finished cards reach this folder when you open ${branch} again.`);
  for (let tries = 1; ; tries++) {
    const port = await choosePort(state, project);
    try {
      const programs = start.programs?.(path.join(state, 'window'));
      const site = await Coordinator.start({ root, branch, state, port, program, ...page, ...(programs ? { programs } : {}), ...(owner ? { owner } : {}) });
      started(site);
      await noteStart(state, { port, branch });
      if (last && last.port !== port) say(`\nAnother program uses port ${last.port}, so the crew uses ${port} now. The chats find it by themselves.`);
      return { site, asked: !!owner };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || tries === 3) throw error; // somebody was faster
    }
  }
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
async function makeFirst({ root, say }: Start, state: string, folder: Folder): Promise<void> {
  const scratch = `${state}.first`;
  for (;;) {
    const first = await firstVersion(root, scratch);
    say(shown(first));
    if ((await saveFirst(root, scratch, folder.branch, first)) === 'saved') return say('Saved.');
    say('\nThe folder has changed in the meantime.');
  }
}
/** The page asks. Its key goes on with the crew. undefined: it was stopped before the yes. */
async function askFirst(start: Start, page: Partial<Start>, project: string, state: string, { branch }: Folder): Promise<string | undefined> {
  const { root, say, started } = start,
    port = await choosePort(state, project);
  const porch = await Porch.open({ root, state, port, project: { id: project, name: path.basename(root), root: root.replaceAll('\\', '/'), branch }, ...page });
  started(porch);
  await noteStart(state, { port, branch });
  await showPage(start, porch);
  say('\nThis folder has no saved version yet. Go on in your browser: the page shows what the first one would hold.');
  const saved = await porch.saved;
  await porch.stop();
  return saved ? porch.owner : undefined;
}

// ---- the commands, and the first test ----

const NAMES: Record<keyof Commands, string> = { setup: 'Install packages', check: 'Check', start: 'Start' };
const table = (commands: Commands): string =>
  Object.entries(NAMES)
    .map(([name, words]) => `  ${`${words}:`.padEnd(18)} ${commands[name as keyof Commands] || '(none)'}`)
    .join('\n');

/** true: the owner has to confirm the commands on the page. */
async function prepare({ say }: Start, options: Options, { setup, engine }: Coordinator): Promise<boolean> {
  const given = { ...(options['no-check'] ? { check: '' } : {}), ...pick(options) },
    { copy, yes } = options;
  if (setup.known && !Object.keys(given).length && !copy) return false;
  if (!yes && options['no-page']) throw new Stop(NOBODY);
  if (copy) engine.copyInto(copy, now());
  if (!yes) {
    await setup.begin(given);
    return true;
  }
  const commands = await setup.proposal(given);
  say(`\nThe commands of this project:\n${table(commands)}`);
  if (commands.check) say(`\nTesting the project in a new folder: ${commands.check}`);
  setup.use(commands);
  await setup.over();
  const { state, found, trouble } = setup.shown;
  if (state === 'testing') throw new Stop('The test of the project was stopped.');
  if (trouble) throw new Stop(trouble);
  if (found?.missing.length) {
    // Never by a general yes, because chats can read these files.
    say(`\nThe check passes in your own folder, but not in a new one. Git ignores these files, so a new folder does not have them:\n${some(found.missing)}`);
    say('Every chat and its AI provider can read what you copy. Use a test file with made-up values.');
    say(`They were not copied. To copy one, start again with: --yes --copy "${found.missing[0]}"`);
    setup.copy([]);
  }
  if (found) say(result(found));
  return false;
}
const now = (): number => Math.floor(Date.now() / 1000);
const pick = ({ setup, check, start }: Options): Partial<Commands> =>
  Object.fromEntries(Object.entries({ setup, check, start }).filter(([, command]) => command !== undefined));

function result({ state, inTurn, output, unsaved }: NonNullable<SetUp['found']>): string {
  if (state === 'no check') return '\nThis project has no check yet, so nothing tests what the crew builds until one is there.';
  if (state === 'green') return `\nThe check passes.${inTurn ? ' Two at the same time disturb each other, so the crew runs one after the other.' : ''}`;
  return [
    `\nThe check fails:\n${output}`,
    ...(unsaved.length ? [`In your own folder it passes. Maybe these files are missing, because they are not saved in git:\n${some(unsaved)}`] : []),
    'The crew starts all the same. The planner gets the job to repair this first, and nothing else is built until then.',
  ].join('\n');
}
