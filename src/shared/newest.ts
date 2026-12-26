// When was something last written, and which of two files is the newer one?
import { readdirSync, statSync, type Dirent, type Stats } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const look = (place: string): Stats | undefined => {
  try {
    return statSync(place, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};

/** None if it has just gone, or if nobody may look into it. */
const entries = (place: string): Dirent[] => {
  try {
    return readdirSync(place, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Milliseconds. Of a folder, the newest file in it. 0: there is nothing. */
export function newest(place: string): number {
  const found = look(place);
  if (!found?.isDirectory()) return found?.mtimeMs ?? 0;
  let last = 0;
  for (const entry of entries(place))
    if (entry.name !== '.git' && entry.name !== '.cardcrew' && entry.name !== 'node_modules' && !entry.isSymbolicLink())
      last = Math.max(last, newest(path.join(place, entry.name)));
  return last;
}

/** What the newer one of these files says. One without a word does not count if another one has some. */
export async function newerText(files: string[]): Promise<string> {
  const texts = await Promise.all(files.map(async (file) => ({ at: newest(file), text: await readFile(file, 'utf8').catch(() => '') })));
  return texts.toSorted((a, b) => Number(!!b.text.trim()) - Number(!!a.text.trim()) || b.at - a.at)[0]?.text ?? '';
}
