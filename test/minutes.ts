// A whole running project whose clock a test moves ahead. For the tests of what happens once a minute.
import { readdir, utimes } from 'node:fs/promises';
import path from 'node:path';
import { CHECK } from './crew.ts';
import { Site } from './site.ts';

export class Clock {
  /** Seconds. */
  ahead = 0;
  readonly #site: Site;
  constructor(site: Site) {
    this.#site = site;
  }
  now = (): number => Math.floor(Date.now() / 1000) + this.ahead;
  /** Minutes go by, and each time the crew looks after everything. before: what happens in each of them. */
  async minutes(count: number, before?: () => Promise<unknown>): Promise<void> {
    for (let n = 0; n < count; n++) {
      await before?.();
      this.ahead += 60;
      await this.#site.c.minute();
    }
  }
}
export const inTime = (work: (site: Site, clock: Clock) => Promise<void>) => async (): Promise<void> => {
  const site = await Site.make(),
    clock = new Clock(site);
  try {
    await site.startWhole({ waits: () => 1, now: clock.now });
    site.use(CHECK);
    await work(site, clock);
  } finally {
    await site.end();
  }
};
/** The folder of a card, a review or a try. */
export const folder = (site: Site, name: string): string => path.join(site.p.root, '.cardcrew', 'work', name);
/** Nobody has written into it for some hours. */
export async function untouched(dir: string, hours = 3): Promise<void> {
  const then = Date.now() / 1000 - hours * 3600;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true }))
    if (entry.isFile() && !entry.parentPath.includes('.git')) await utimes(path.join(entry.parentPath, entry.name), then, then);
}
