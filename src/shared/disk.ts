// Folders that must be complete or not there at all.
import { existsSync } from 'node:fs';
import { mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/**
 * Deletes a folder with everything in it. On Windows another program, such as a virus scanner, may hold a file for a moment, so it is tried for about a second.
 * The option maxRetries of Node is no help here: it starts anew on every level, so that one held file deep inside takes hours.
 */
export async function deleted(dir: string): Promise<void> {
  for (let tries = 1; ; tries++)
    try {
      return await rm(dir, { recursive: true, force: true });
    } catch (error) {
      if (tries === 10) throw error;
      await sleep(100);
    }
}

/** On Windows a virus scanner may still be looking at a new file, or somebody reads the old one. So it is tried for about three seconds. */
export async function renamed(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries++)
    try {
      return await rename(from, to);
    } catch (error) {
      if (tries === 30) throw error;
      await sleep(100);
    }
}

/** Builds a folder under another name and renames it when it is complete. So a folder that is there is complete, and is left alone. */
export async function makeOnce(dir: string, make: (draft: string) => Promise<void>): Promise<'made' | 'left alone'> {
  if (existsSync(dir)) return 'left alone';
  const draft = `${dir}.new`;
  await deleted(draft);
  await mkdir(draft, { recursive: true });
  await make(draft);
  await renamed(draft, dir);
  return 'made';
}

/** Deletes everything in this folder and returns the path of a new one in it, which is not made yet. If another program still holds an old one, that stays and has another name. */
export async function emptied(place: string): Promise<string> {
  const old = await readdir(place).catch((): string[] => []);
  await Promise.all(old.map((name) => deleted(path.join(place, name)).catch(() => {})));
  for (let n = 1; ; n++) if (!existsSync(path.join(place, String(n)))) return path.join(place, String(n));
}

/** The file holds the old text or the new one, whatever happens. */
export async function writeWhole(file: string, text: string | Uint8Array): Promise<void> {
  const draft = `${file}.new`;
  await mkdir(path.dirname(file), { recursive: true });
  const handle = await open(draft, 'w');
  try {
    await handle.writeFile(text);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await renamed(draft, file);
}

/** What a crash has left behind. Only one program works in the vault, so nobody holds them any more. */
export async function removeLocks(dir: string): Promise<void> {
  const old = (await readdir(dir)).filter((name) => name.endsWith('.lock') || name.startsWith('index-')),
    refs = (await readdir(path.join(dir, 'refs'), { recursive: true })).filter((name) => name.endsWith('.lock'));
  for (const name of [...old, ...refs.map((ref) => path.join('refs', ref))]) await rm(path.join(dir, name), { force: true });
}
