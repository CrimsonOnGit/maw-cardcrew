// What lies in .cardcrew/ besides the work: the short command `crew`, a note where the crew is, and what keeps git out of all of it.
import { chmod, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole } from './disk.ts';

/** Which program the short command starts. Both with their full path. */
export interface Program {
  node: string;
  tool: string;
}
/** What `crew` needs to find MAW Cardcrew. */
export interface Where {
  /** The project folder on this PC. */
  root: string;
  project: string;
  /** The state folder of the project. The keys of the chats lie there. */
  state: string;
  port: number;
}

/** In sh these letters mean something, also between double quotes. */
const forSh = (file: string): string => file.replaceAll('\\', '/').replace(/[$`"]/g, '\\$&');
const forCmd = (file: string): string => file.replaceAll('%', '%%');

/** On Windows another program stands between the shell and the command, so the command could not see that the shell is gone. And Git Bash makes Windows paths out of words that look like its own, but what a chat wants to run must stay as it is. */
const shText = ({ node, tool }: Program): string => `#!/bin/sh
CREW_SHELL=
{ read -r CREW_SHELL < /proc/$PPID/winpid; } 2> /dev/null
export CREW_SHELL
[ "$1" = run ] && export MSYS2_ARG_CONV_EXCL='*'
exec "${forSh(node)}" "${forSh(tool)}" "$@"
`;
/** cmd reads a file in the letters of the country, unless it is told otherwise. */
function cmdText({ node, tool }: Program): string {
  const letters = /[^\x00-\x7f]/.test(node + tool) ? '@chcp 65001 >nul\r\n' : '';
  return `${letters}@"${forCmd(node)}" "${forCmd(tool)}" %*\r\n`;
}

/** `look`, the browser of the chats. It lies beside the program for `crew`. */
const lookOf = (tool: string): string => path.join(path.dirname(tool), `look${path.extname(tool)}`);
const lookText = ({ node, tool }: Program): string => `#!/bin/sh\nexec "${forSh(node)}" "${forSh(lookOf(tool))}" "$@"\n`;

/** Writes a file only if it does not hold this text yet. */
async function keepAs(file: string, text: string): Promise<void> {
  if ((await readFile(file, 'utf8').catch(() => null)) !== text) await writeWhole(file, text);
}

/** The short command in the .cardcrew/ of this folder, the project or a card folder. So the same words work in both. */
export async function launchersIn(dir: string, program: Program, where: Where): Promise<void> {
  const place = path.join(dir, '.cardcrew');
  await mkdir(path.join(place, 'notes'), { recursive: true });
  await Promise.all([
    keepAs(path.join(place, 'crew'), shText(program)),
    keepAs(path.join(place, 'crew.cmd'), cmdText(program)),
    keepAs(path.join(place, 'look'), lookText(program)),
    keepAs(path.join(place, 'look.cmd'), cmdText({ ...program, tool: lookOf(program.tool) })),
    keepAs(path.join(place, 'where.json'), JSON.stringify(where)),
  ]);
  await Promise.all(['crew', 'look'].map((name) => chmod(path.join(place, name), 0o755)));
}

/** Lays out .cardcrew/ in the project, or puts back what is missing. Card folders that are there learn where the crew is now. */
export async function layOut(root: string, program: Program, where: Where): Promise<void> {
  const place = path.join(root, '.cardcrew'),
    work = path.join(place, 'work');
  await mkdir(work, { recursive: true });
  // The project does not see this folder. And git that is called inside of it, where no other git folder is, ends here instead of reaching the project.
  await Promise.all([keepAs(path.join(place, '.gitignore'), '*\n'), keepAs(path.join(place, '.git'), 'gitdir: /nonexistent\n')]);
  await launchersIn(root, program, where);
  for (const name of await readdir(work)) {
    const known = await readFile(path.join(work, name, '.cardcrew', 'where.json')).catch(() => null);
    if (known) await launchersIn(path.join(work, name), program, where);
  }
}

/** What MAW Cardcrew puts into a card folder is hidden from the git of that folder. closed: also its package.json, which only closes the folder off. */
export async function hideIn(dir: string, closed = false): Promise<void> {
  const file = path.join(dir, '.git', 'info', 'exclude'),
    before = (await readFile(file, 'utf8').catch(() => '')).split('\n').filter(Boolean),
    missing = ['/.cardcrew/', '/node_modules/', ...(closed ? ['/package.json'] : [])].filter((line) => !before.includes(line));
  if (missing.length) await writeWhole(file, [...before, ...missing, ''].join('\n'));
}
