// The sh that runs the commands of a project.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { git } from './git.ts';

interface Shell {
  file: string;
  /** Where ls, grep and the like are. */
  folders: string[];
}
let found: Promise<Shell> | undefined;
/** On Windows the sh that comes with Git, so that one command works on every PC. Not bin/sh.exe: that one is only a door to the real one. */
export function shell(): Promise<Shell> {
  if (process.platform !== 'win32') return Promise.resolve({ file: 'sh', folders: [] });
  return (found ??= git(['--exec-path']).then(({ out }) => {
    const own = path.resolve(out.toString().trim(), '..', '..'),
      tools = path.resolve(own, '..', 'usr', 'bin'),
      file = path.join(tools, 'sh.exe');
    if (!existsSync(file)) throw new Error(`The sh.exe of Git for Windows was not found at ${file}.`);
    return { file, folders: [path.join(own, 'bin'), tools] };
  }));
}
