// The picture of a crew without a coordinator around it. For the tests.
import { emptyPicture, picture, type Need, type Picture, type PictureParts } from '../src/coordinator/picture.ts';
import type { World } from './world.ts';

export const PROJECT = { id: 'p1', name: 'converter', root: 'C:/converter', branch: 'main' };

const { setup, packages } = emptyPicture(PROJECT),
  NOTHING = { setup, packages, tryout: { shown: () => null, place: () => PROJECT.root } };

export const look = ({ e }: World, now: number, more: Partial<PictureParts> = {}): Picture =>
  picture({ engine: e, now, project: PROJECT, stopped: null, folder: null, ...NOTHING, ...more });
/** The kinds of what the owner is needed for, in their order. */
export const kinds = (w: World, now: number, more?: Partial<PictureParts>): string =>
  look(w, now, more)
    .needs.map(({ kind }) => kind)
    .join(' ');
/** The only entry of this kind. */
export function need<K extends Need['kind']>(w: World, now: number, kind: K, more?: Partial<PictureParts>): Extract<Need, { kind: K }> {
  const found = look(w, now, more).needs.filter((entry): entry is Extract<Need, { kind: K }> => entry.kind === kind);
  if (found.length !== 1) throw new Error(`${found.length} entries of the kind ${kind}: ${kinds(w, now, more)}`);
  return found[0]!;
}
