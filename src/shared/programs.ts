// The programs of the owner's PC: the one that shows a file, the one for folders, and a terminal window.
import { spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { environment } from './command.ts';
import { writeWhole } from './disk.ts';
import { shell } from './shell.ts';

export interface Programs {
  /** A file or an address, in the program that this account uses for it. */
  open: (what: string) => Promise<void>;
  /** The folder in a window. file: marked in it. */
  show: (folder: string, file?: string) => Promise<void>;
  /** A command in a terminal window that stays open at the end. */
  window: (command: string, dir: string) => Promise<void>;
}

const windows = process.platform === 'win32';

/** Comes when the program has started. */
function begin(program: string, args: string[], how: SpawnOptions = {}): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(program, args, { stdio: 'ignore', detached: true, ...how });
    child.once('error', fail).once('spawn', () => {
      child.unref();
      done();
    });
  });
}

/** No name of a file stands in the command line, so no letter in it can mean something. */
const OPEN = ['-NoProfile', '-NonInteractive', '-Command', 'Invoke-Item -LiteralPath $env:CREW_OPEN'];
export function open(what: string): Promise<void> {
  if (!windows) return begin('xdg-open', [what]);
  if (/^http:/.test(what)) return begin('rundll32', ['url.dll,FileProtocolHandler', what]);
  return begin('powershell.exe', OPEN, { detached: false, windowsHide: true, env: { ...process.env, CREW_OPEN: what } });
}

function show(folder: string, file?: string): Promise<void> {
  if (!windows) return begin('xdg-open', [folder]);
  return begin('explorer.exe', [file ? `/select,"${file}"` : `"${folder}"`], { windowsVerbatimArguments: true });
}

const SCRIPT = `cd "$CREW_DIR" && eval "$CREW_RUN"
echo
echo "It has ended. Press Enter to close this window."
read -r _
`;
const TERMINALS: [string, string[]][] = [
  ['x-terminal-emulator', ['-e']],
  ['gnome-terminal', ['--']],
  ['konsole', ['-e']],
  ['xterm', ['-e']],
];
/** folder: where the small script for it may lie. */
async function window(folder: string, command: string, dir: string): Promise<void> {
  const env = { ...(await environment()), CREW_DIR: windows ? dir.replaceAll('\\', '/') : dir, CREW_RUN: command },
    { file: sh } = await shell();
  await mkdir(folder, { recursive: true });
  await writeWhole(path.join(folder, 'window.sh'), SCRIPT);
  if (windows)
    return begin('cmd.exe', ['/d', '/s', '/c', `"start "MAW Cardcrew" "${sh}" window.sh"`], {
      cwd: folder,
      env,
      windowsHide: true,
      windowsVerbatimArguments: true,
    });
  const more = Object.fromEntries(
      ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].map((name) => [name, process.env[name]]),
    ),
    known = TERMINALS.find(([name]) => spawnSync('which', [name], { stdio: 'ignore' }).status === 0);
  if (!known) throw new Error('no terminal program');
  return begin(known[0], [...known[1], sh, path.join(folder, 'window.sh')], { env: { ...env, ...more } });
}

/** folder: for what the window needs. */
export const programs = (folder: string): Programs => ({ open, show, window: (command, dir) => window(folder, command, dir) });
