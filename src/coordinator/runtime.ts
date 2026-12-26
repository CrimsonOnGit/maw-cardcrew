// A copy of MAW Cardcrew itself in the folder of this account. The chats use that one, because the place it was started from may be cleared any time.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole } from '../shared/disk.ts';

/** start: a file of the running program, such as <package>/dist/cli/chat.js. Returns the path of the same file in the copy. */
export async function keepRuntime(home: string, start: string): Promise<string> {
  const code = path.dirname(path.dirname(start)),
    from = path.dirname(code),
    list = await readFile(path.join(from, 'package.json'), 'utf8'),
    to = path.join(home, 'runtime', (JSON.parse(list) as { version: string }).version),
    tool = path.join(to, path.relative(from, start));
  if (path.relative(from, to) === '') return tool;
  const inside = await readdir(code, { recursive: true, withFileTypes: true }),
    files = inside.filter((entry) => entry.isFile()).map((entry) => path.relative(from, path.join(entry.parentPath, entry.name)));
  await Promise.all(
    ['package.json', ...files].map(async (file) => {
      const text = await readFile(path.join(from, file), 'utf8'),
        old = await readFile(path.join(to, file), 'utf8').catch(() => null);
      if (old !== text) await writeWhole(path.join(to, file), text);
    }),
  );
  return tool;
}
