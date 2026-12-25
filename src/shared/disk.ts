// Folders that must be complete or not there at all.
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const GONE = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

/** Builds a folder under another name and renames it when it is complete. So a folder that is there is complete, and is left alone. */
export async function makeOnce(dir: string, make: (draft: string) => Promise<void>): Promise<'made' | 'left alone'> {
  if (existsSync(dir)) return 'left alone';
  const draft = `${dir}.new`;
  await rm(draft, GONE);
  await mkdir(draft, { recursive: true });
  await make(draft);
  for (let tries = 1; ; tries++)
    try {
      await rename(draft, dir);
      return 'made';
    } catch (error) {
      if (tries === 30) throw error;
      await sleep(100); // on Windows a virus scanner may still be looking at the new files
    }
}

/** What a crash has left behind. Only one program works in the vault, so nobody holds them any more. */
export async function removeLocks(dir: string): Promise<void> {
  const old = (await readdir(dir)).filter((name) => name.endsWith('.lock') || name.startsWith('index-')),
    refs = (await readdir(path.join(dir, 'refs'), { recursive: true })).filter((name) => name.endsWith('.lock'));
  for (const name of [...old, ...refs.map((ref) => path.join('refs', ref))]) await rm(path.join(dir, name), { force: true });
}
