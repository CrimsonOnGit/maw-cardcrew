// The files of the owner's page. They hold nothing private, so they come without a key.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Page {
  type: string;
  text: string;
}
/** Under the name that stands in the address. '' is the page itself. */
export type Pages = Map<string, Page>;

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

/** Read once, so that the page fits to the running program also while a newer version is put in its place. */
export async function pagesIn(dir: string): Promise<Pages> {
  const names = (await readdir(dir)).filter((name) => Object.hasOwn(TYPES, path.extname(name)));
  return new Map(
    await Promise.all(
      names.map(async (name): Promise<[string, Page]> => {
        const page = { type: `${TYPES[path.extname(name)]}; charset=utf-8`, text: await readFile(path.join(dir, name), 'utf8') };
        return [name === 'index.html' ? '' : name, page];
      }),
    ),
  );
}

export const ownPages = (): Promise<Pages> => pagesIn(fileURLToPath(new URL('../board/', import.meta.url)));

/** Nothing from anywhere else, no script inside the page, and nobody may put the page into one of their own. */
export const SAFE = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
};
