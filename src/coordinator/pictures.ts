// Pictures that the owner sends with a problem. They lie beside the store and never become part of the project.
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { writeWhole } from '../shared/disk.ts';

const MOST = 3,
  LARGEST = 5 << 20;

/** How each kind begins. What a file is called says nothing. */
const KINDS: [ext: string, fits: (content: Buffer) => boolean][] = [
  ['.png', (content) => content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['.jpg', (content) => content.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))],
  ['.gif', (content) => /^GIF8[79]a/.test(content.toString('latin1', 0, 6))],
  ['.webp', (content) => content.toString('latin1', 0, 4) === 'RIFF' && content.toString('latin1', 8, 12) === 'WEBP'],
];

/** given: each one in base64. Either all of them are kept, or none. Returns their names, or why not. */
export async function keepPictures(state: string, given: unknown): Promise<string[] | string> {
  const all = Array.isArray(given) ? given : [];
  if (all.length > MOST) return 'Three pictures at most, please.';
  const read: [name: string, content: Buffer][] = [];
  for (const [n, one] of all.entries()) {
    const content = Buffer.from(typeof one === 'string' ? one : '', 'base64'),
      kind = KINDS.find(([, fits]) => fits(content));
    if (!kind) return `File ${n + 1} is no picture of the kind PNG, JPG, WEBP or GIF.`;
    if (content.length > LARGEST) return `Picture ${n + 1} is larger than 5 MB.`;
    read.push([`${randomBytes(8).toString('hex')}${kind[0]}`, content]);
  }
  if (!read.length) return [];
  const place = path.join(state, 'pictures');
  await mkdir(place, { recursive: true, mode: 0o700 });
  await Promise.all(read.map(([name, content]) => writeWhole(path.join(place, name), content)));
  return read.map(([name]) => name);
}
